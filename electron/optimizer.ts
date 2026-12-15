import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { screen } from 'electron';
import { findGameExecutables } from './scanners';
import {
  activateGameOverlay,
  deactivateGameOverlay,
  deactivateGameOverlaySync,
} from './overlay';
import type {
  ActiveOptimizationSessionInfo,
  AmdDriverProfile,
  GameEntry,
  GameOptimizationProfile,
  GpuVendor,
  NvidiaDriverProfile,
  SystemGpuFeatureSupport,
  SystemOptimizationInfo,
  TriStateToggle,
} from './types';

interface AmdLiveSnapshot {
  ok: boolean;
  gpuName?: string;
  vramMB?: number;
  supported: {
    antiLag: boolean;
    afmf: boolean;
    imageSharpening: boolean;
    enhancedSync: boolean;
    boost: boolean;
    chill: boolean;
    frtc: boolean;
    rsr: boolean;
  };
  state: {
    antiLag: boolean;
    afmf: boolean;
    imageSharpening: boolean;
    sharpness: number;
    enhancedSync: boolean;
    boost: boolean;
    boostMinRes: number;
    chill: boolean;
    chillMinFps: number;
    chillMaxFps: number;
    frtcEnabled: boolean;
    frtcMaxFps: number;
    rsr: boolean;
  };
}

interface InternalActiveSession {
  info: ActiveOptimizationSessionInfo;
  game: GameEntry;
  profile: GameOptimizationProfile;
  previousPowerPlanGuid?: string;
  amdSnapshot?: AmdLiveSnapshot['state'];
  overlayActivated?: boolean;
  priorityApplied: boolean;
}

const ULTIMATE_PERF_GUID = 'e9a42b02-d5df-448d-aa00-03f14749eb61';
const HIGH_PERF_GUID = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';

let cachedSystemInfo: SystemOptimizationInfo | null = null;
const activeSessions = new Map<string, InternalActiveSession>();
let sessionListener: ((sessions: ActiveOptimizationSessionInfo[]) => void) | null = null;

export function setOptimizationSessionListener(
  cb: (sessions: ActiveOptimizationSessionInfo[]) => void
): void {
  sessionListener = cb;
}

export function getActiveOptimizationSessions(): ActiveOptimizationSessionInfo[] {
  return Array.from(activeSessions.values()).map((s) => s.info);
}

function emitSessionsChanged(): void {
  sessionListener?.(getActiveOptimizationSessions());
}

export function getDefaultOptimizationProfile(): GameOptimizationProfile {
  return {
    preset: 'none',
    highPerfGpu: false,
    disableFullscreenOpt: false,
    highDpiOverride: false,
    autoPowerPlan: false,
    processPriority: 'normal',
    launcherEcoMode: false,
    minimizeLauncherOnLaunch: false,
    launchFlags: [],
    overlay: {
      mode: 'off',
      position: 'top-left',
      compact: false,
    },
    amd: {
      antiLag: 'default',
      afmf: 'default',
      imageSharpening: 'default',
      sharpness: 70,
      enhancedSync: 'default',
      boost: 'default',
      boostMinRes: 83,
      chill: 'default',
      chillMinFps: 60,
      chillMaxFps: 144,
      frtcEnabled: 'default',
      frtcMaxFps: 144,
      rsr: 'default',
    },
    nvidia: {
      lowLatencyMode: 'default',
      powerManagement: 'default',
      maxFrameRate: 0,
      vsyncMode: 'default',
      anisotropicFiltering: 'default',
    },
  };
}

function toTri(val: unknown): TriStateToggle {
  if (val === 'on' || val === 'off' || val === 'default') return val;
  if (val === true) return 'on';
  return 'default';
}

/**
 * Safely normalizes stored profiles (including migrating v1.6.0 schemas).
 */
export function normalizeOptimizationProfile(
  raw?: Partial<GameOptimizationProfile> & { enabled?: boolean } | null
): GameOptimizationProfile {
  const def = getDefaultOptimizationProfile();
  if (!raw) return def;
  // Migrate v1.6.0 profiles that were explicitly disabled -> completely untouched default
  if (raw.enabled === false) return def;

  const rawAmd = (raw.amd ?? {}) as Record<string, unknown>;
  return {
    preset: raw.preset ?? def.preset,
    highPerfGpu: Boolean(raw.highPerfGpu),
    disableFullscreenOpt: Boolean(raw.disableFullscreenOpt),
    highDpiOverride: Boolean(raw.highDpiOverride),
    autoPowerPlan: Boolean(raw.autoPowerPlan),
    processPriority:
      raw.processPriority === 'above_normal' || raw.processPriority === 'high'
        ? raw.processPriority
        : 'normal',
    launcherEcoMode: Boolean(raw.launcherEcoMode),
    minimizeLauncherOnLaunch: Boolean(raw.minimizeLauncherOnLaunch),
    launchFlags: Array.isArray(raw.launchFlags) ? raw.launchFlags : [],
    overlay: {
      mode:
        raw.overlay?.mode === 'aurora_hud' || raw.overlay?.mode === 'amd_native'
          ? raw.overlay.mode
          : 'off',
      position: raw.overlay?.position ?? 'top-left',
      compact: Boolean(raw.overlay?.compact),
    },
    amd: {
      antiLag: toTri(rawAmd.antiLag),
      afmf: toTri(rawAmd.afmf),
      imageSharpening: toTri(rawAmd.imageSharpening),
      sharpness: typeof rawAmd.sharpness === 'number' ? rawAmd.sharpness : 70,
      enhancedSync: toTri(rawAmd.enhancedSync),
      boost: toTri(rawAmd.boost),
      boostMinRes: typeof rawAmd.boostMinRes === 'number' ? rawAmd.boostMinRes : 83,
      chill: toTri(rawAmd.chill),
      chillMinFps: typeof rawAmd.chillMinFps === 'number' ? rawAmd.chillMinFps : 60,
      chillMaxFps: typeof rawAmd.chillMaxFps === 'number' ? rawAmd.chillMaxFps : 144,
      frtcEnabled: toTri(rawAmd.frtcEnabled),
      frtcMaxFps: typeof rawAmd.frtcMaxFps === 'number' ? rawAmd.frtcMaxFps : 144,
      rsr: toTri(rawAmd.rsr),
    },
    nvidia: {
      ...def.nvidia,
      ...(raw.nvidia ?? {}),
    },
    updatedAt: raw.updatedAt,
  };
}

export function hasAmdOverrides(amd?: AmdDriverProfile | null): boolean {
  if (!amd) return false;
  return (
    amd.antiLag !== 'default' ||
    amd.afmf !== 'default' ||
    amd.imageSharpening !== 'default' ||
    amd.enhancedSync !== 'default' ||
    amd.boost !== 'default' ||
    amd.chill !== 'default' ||
    amd.frtcEnabled !== 'default' ||
    amd.rsr !== 'default'
  );
}

export function hasNvidiaOverrides(nv?: NvidiaDriverProfile | null): boolean {
  if (!nv) return false;
  return (
    nv.lowLatencyMode !== 'default' ||
    nv.powerManagement !== 'default' ||
    nv.maxFrameRate > 0 ||
    nv.vsyncMode !== 'default' ||
    nv.anisotropicFiltering !== 'default'
  );
}

/**
 * Returns true ONLY if the user customized at least one optimization setting for this game.
 * If false, AuroraPlay acts completely transparently as if no optimizer exists for the game.
 */
export function hasActiveOptimizations(profile?: GameOptimizationProfile | null): boolean {
  if (!profile) return false;
  return (
    profile.highPerfGpu ||
    profile.disableFullscreenOpt ||
    profile.highDpiOverride ||
    profile.autoPowerPlan ||
    profile.processPriority !== 'normal' ||
    profile.launcherEcoMode ||
    profile.minimizeLauncherOnLaunch ||
    (profile.launchFlags && profile.launchFlags.length > 0) ||
    (profile.overlay && profile.overlay.mode !== 'off') ||
    hasAmdOverrides(profile.amd) ||
    hasNvidiaOverrides(profile.nvidia)
  );
}

function writeTempPs1(script: string): string {
  const fileName = `auroraplay-opt-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.ps1`;
  const filePath = path.join(os.tmpdir(), fileName);
  fs.writeFileSync(filePath, '\uFEFF' + script, 'utf8');
  return filePath;
}

function cleanupTempPs1(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

function runPowerShellEncoded(script: string, timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve('');
      return;
    }
    let tmpFile = '';
    try {
      tmpFile = writeTempPs1(script);
    } catch {
      resolve('');
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpFile],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => {
        cleanupTempPs1(tmpFile);
        resolve((stdout ?? '').trim());
      }
    );
  });
}

function runPowerShellEncodedSync(script: string, timeoutMs = 8000): string {
  if (process.platform !== 'win32') return '';
  let tmpFile = '';
  try {
    tmpFile = writeTempPs1(script);
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpFile],
      { windowsHide: true, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }
    ).trim();
  } catch {
    return '';
  } finally {
    if (tmpFile) cleanupTempPs1(tmpFile);
  }
}

function isAdlxDllPresent(): boolean {
  if (process.platform !== 'win32') return false;
  return fs.existsSync('C:\\Windows\\System32\\amdadlx64.dll');
}

function isNvapiDllPresent(): boolean {
  if (process.platform !== 'win32') return false;
  return fs.existsSync('C:\\Windows\\System32\\nvapi64.dll');
}

/**
 * Embedded C# bridge for AMD ADLX (amdadlx64.dll).
 * Uses verified official GPUOpen ADLX C vtable layouts.
 */
const ADLX_CSHARP_SOURCE = `
using System;
using System.Globalization;
using System.Runtime.InteropServices;

public static class AuroraAdlxBridge {
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnQueryFullVersion(out ulong fullVersion);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnInitialize(ulong version, out IntPtr pSystem);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnTerminate();

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnSysGetGPUs(IntPtr pThis, out IntPtr ppGPUs);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnSysGet3D(IntPtr pThis, out IntPtr pp3D);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnRelease(IntPtr pThis);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnQueryInterface(IntPtr pThis, [MarshalAs(UnmanagedType.LPWStr)] string iid, out IntPtr ppIface);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate uint FnListSize(IntPtr pThis);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnListAt(IntPtr pThis, uint loc, out IntPtr ppItem);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGpuName(IntPtr pThis, out IntPtr pName);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGpuVram(IntPtr pThis, out uint vramMB);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGetFeatureGpu(IntPtr pThis, IntPtr pGpu, out IntPtr ppFeat);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGetFeatureGlobal(IntPtr pThis, out IntPtr ppFeat);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGetBool(IntPtr pThis, out byte val);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnSetBool(IntPtr pThis, byte val);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnGetInt(IntPtr pThis, out int val);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int FnSetInt(IntPtr pThis, int val);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibrary(string lpFileName);
    [DllImport("kernel32.dll", CharSet = CharSet.Ansi)]
    static extern IntPtr GetProcAddress(IntPtr hModule, string procName);
    [DllImport("kernel32.dll")]
    static extern bool FreeLibrary(IntPtr hModule);

    static T VCall<T>(IntPtr obj, int slot) where T : class {
        IntPtr vtbl = Marshal.ReadIntPtr(obj);
        IntPtr fn = Marshal.ReadIntPtr(vtbl, slot * IntPtr.Size);
        return Marshal.GetDelegateForFunctionPointer(fn, typeof(T)) as T;
    }

    static void SafeRelease(IntPtr p) {
        if (p != IntPtr.Zero) {
            try { VCall<FnRelease>(p, 1)(p); } catch {}
        }
    }

    static string Esc(string s) {
        if (s == null) return "";
        return s.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
    }

    static string B(bool v) { return v ? "true" : "false"; }

    static void ReadBoolPair(IntPtr feat, out bool sup, out bool ena) {
        sup = false; ena = false;
        if (feat == IntPtr.Zero) return;
        byte s = 0, e = 0;
        if (VCall<FnGetBool>(feat, 3)(feat, out s) == 0) sup = s != 0;
        if (sup && VCall<FnGetBool>(feat, 4)(feat, out e) == 0) ena = e != 0;
    }

    public static string Query() {
        IntPtr mod = LoadLibrary("amdadlx64.dll");
        if (mod == IntPtr.Zero) return "{\\"ok\\":false}";
        try {
            var qVer = (FnQueryFullVersion)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXQueryFullVersion"), typeof(FnQueryFullVersion));
            var init = (FnInitialize)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXInitialize"), typeof(FnInitialize));
            var term = (FnTerminate)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXTerminate"), typeof(FnTerminate));

            ulong ver;
            if (qVer(out ver) != 0) return "{\\"ok\\":false}";
            IntPtr sys;
            if (init(ver, out sys) != 0 || sys == IntPtr.Zero) return "{\\"ok\\":false}";

            try {
                IntPtr gpus = IntPtr.Zero, gpu = IntPtr.Zero, svc3d = IntPtr.Zero, svc3d1 = IntPtr.Zero;
                try {
                    if (VCall<FnSysGetGPUs>(sys, 1)(sys, out gpus) != 0 || gpus == IntPtr.Zero) return "{\\"ok\\":false}";
                    uint cnt = VCall<FnListSize>(gpus, 3)(gpus);
                    if (cnt == 0) return "{\\"ok\\":false}";
                    VCall<FnListAt>(gpus, 11)(gpus, 0, out gpu);

                    string gpuName = "AMD Radeon GPU";
                    uint vramMB = 0;
                    if (gpu != IntPtr.Zero) {
                        IntPtr pName;
                        if (VCall<FnGpuName>(gpu, 7)(gpu, out pName) == 0 && pName != IntPtr.Zero)
                            gpuName = Marshal.PtrToStringAnsi(pName) ?? gpuName;
                        VCall<FnGpuVram>(gpu, 11)(gpu, out vramMB);
                    }

                    if (VCall<FnSysGet3D>(sys, 7)(sys, out svc3d) != 0 || svc3d == IntPtr.Zero) return "{\\"ok\\":false}";

                    bool sAL = false, eAL = false;
                    bool sCh = false, eCh = false; int chMin = 60, chMax = 144;
                    bool sBo = false, eBo = false; int boRes = 83;
                    bool sSh = false, eSh = false; int shVal = 70;
                    bool sEs = false, eEs = false;
                    bool sFr = false, eFr = false; int frMax = 144;
                    bool sRs = false, eRs = false;
                    bool sAf = false, eAf = false;

                    IntPtr f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 3)(svc3d, gpu, out f) == 0) { ReadBoolPair(f, out sAL, out eAL); SafeRelease(f); }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 4)(svc3d, gpu, out f) == 0) {
                        ReadBoolPair(f, out sCh, out eCh);
                        if (sCh) { VCall<FnGetInt>(f, 6)(f, out chMin); VCall<FnGetInt>(f, 7)(f, out chMax); }
                        SafeRelease(f);
                    }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 5)(svc3d, gpu, out f) == 0) {
                        ReadBoolPair(f, out sBo, out eBo);
                        if (sBo) { VCall<FnGetInt>(f, 6)(f, out boRes); }
                        SafeRelease(f);
                    }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 6)(svc3d, gpu, out f) == 0) {
                        ReadBoolPair(f, out sSh, out eSh);
                        if (sSh) { VCall<FnGetInt>(f, 6)(f, out shVal); }
                        SafeRelease(f);
                    }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 7)(svc3d, gpu, out f) == 0) { ReadBoolPair(f, out sEs, out eEs); SafeRelease(f); }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGpu>(svc3d, 9)(svc3d, gpu, out f) == 0) {
                        ReadBoolPair(f, out sFr, out eFr);
                        if (sFr) { VCall<FnGetInt>(f, 6)(f, out frMax); }
                        SafeRelease(f);
                    }
                    f = IntPtr.Zero;
                    if (VCall<FnGetFeatureGlobal>(svc3d, 14)(svc3d, out f) == 0) { ReadBoolPair(f, out sRs, out eRs); SafeRelease(f); }
                    if (VCall<FnQueryInterface>(svc3d, 2)(svc3d, "IADLX3DSettingsServices1", out svc3d1) == 0 && svc3d1 != IntPtr.Zero) {
                        f = IntPtr.Zero;
                        if (VCall<FnGetFeatureGlobal>(svc3d1, 17)(svc3d1, out f) == 0) { ReadBoolPair(f, out sAf, out eAf); SafeRelease(f); }
                    }

                    return string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\\"ok\\":true,\\"gpuName\\":\\"{0}\\",\\"vramMB\\":{1},\\"supported\\":{{\\"antiLag\\":{2},\\"afmf\\":{3},\\"imageSharpening\\":{4},\\"enhancedSync\\":{5},\\"boost\\":{6},\\"chill\\":{7},\\"frtc\\":{8},\\"rsr\\":{9}}},\\"state\\":{{\\"antiLag\\":{10},\\"afmf\\":{11},\\"imageSharpening\\":{12},\\"sharpness\\":{13},\\"enhancedSync\\":{14},\\"boost\\":{15},\\"boostMinRes\\":{16},\\"chill\\":{17},\\"chillMinFps\\":{18},\\"chillMaxFps\\":{19},\\"frtcEnabled\\":{20},\\"frtcMaxFps\\":{21},\\"rsr\\":{22}}}}}",
                        Esc(gpuName), vramMB,
                        B(sAL), B(sAf), B(sSh), B(sEs), B(sBo), B(sCh), B(sFr), B(sRs),
                        B(eAL), B(eAf), B(eSh), shVal, B(eEs), B(eBo), boRes, B(eCh), chMin, chMax, B(eFr), frMax, B(eRs)
                    );
                } finally {
                    SafeRelease(svc3d1);
                    SafeRelease(svc3d);
                    SafeRelease(gpu);
                    SafeRelease(gpus);
                }
            } finally {
                term();
            }
        } finally {
            FreeLibrary(mod);
        }
    }

    public static string Apply(
        bool antiLag, bool afmf, bool imgSharp, int sharpness,
        bool enhancedSync, bool boost, int boostMinRes,
        bool chill, int chillMinFps, int chillMaxFps,
        bool frtcEnabled, int frtcMaxFps, bool rsr
    ) {
        IntPtr mod = LoadLibrary("amdadlx64.dll");
        if (mod == IntPtr.Zero) return "NO_DLL";
        try {
            var qVer = (FnQueryFullVersion)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXQueryFullVersion"), typeof(FnQueryFullVersion));
            var init = (FnInitialize)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXInitialize"), typeof(FnInitialize));
            var term = (FnTerminate)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXTerminate"), typeof(FnTerminate));

            ulong ver;
            if (qVer(out ver) != 0) return "QVER_FAIL";
            IntPtr sys;
            if (init(ver, out sys) != 0 || sys == IntPtr.Zero) return "INIT_FAIL";

            try {
                IntPtr gpus = IntPtr.Zero, gpu = IntPtr.Zero, svc3d = IntPtr.Zero, svc3d1 = IntPtr.Zero;
                try {
                    if (VCall<FnSysGetGPUs>(sys, 1)(sys, out gpus) != 0 || gpus == IntPtr.Zero) return "GPUS_FAIL";
                    if (VCall<FnListSize>(gpus, 3)(gpus) == 0) return "NO_GPU";
                    VCall<FnListAt>(gpus, 11)(gpus, 0, out gpu);
                    if (VCall<FnSysGet3D>(sys, 7)(sys, out svc3d) != 0 || svc3d == IntPtr.Zero) return "3D_FAIL";

                    IntPtr fAL = IntPtr.Zero, fCh = IntPtr.Zero, fBo = IntPtr.Zero, fSh = IntPtr.Zero, fEs = IntPtr.Zero, fFr = IntPtr.Zero, fRs = IntPtr.Zero, fAf = IntPtr.Zero;
                    VCall<FnGetFeatureGpu>(svc3d, 3)(svc3d, gpu, out fAL);
                    VCall<FnGetFeatureGpu>(svc3d, 4)(svc3d, gpu, out fCh);
                    VCall<FnGetFeatureGpu>(svc3d, 5)(svc3d, gpu, out fBo);
                    VCall<FnGetFeatureGpu>(svc3d, 6)(svc3d, gpu, out fSh);
                    VCall<FnGetFeatureGpu>(svc3d, 7)(svc3d, gpu, out fEs);
                    VCall<FnGetFeatureGpu>(svc3d, 9)(svc3d, gpu, out fFr);
                    VCall<FnGetFeatureGlobal>(svc3d, 14)(svc3d, out fRs);
                    if (VCall<FnQueryInterface>(svc3d, 2)(svc3d, "IADLX3DSettingsServices1", out svc3d1) == 0 && svc3d1 != IntPtr.Zero) {
                        VCall<FnGetFeatureGlobal>(svc3d1, 17)(svc3d1, out fAf);
                    }

                    try {
                        byte sup;
                        // Phase 1: Disable mutually-exclusive features first so enables never conflict
                        if (!chill && fCh != IntPtr.Zero && VCall<FnGetBool>(fCh, 3)(fCh, out sup) == 0 && sup != 0)
                            VCall<FnSetBool>(fCh, 8)(fCh, 0);
                        if (!boost && fBo != IntPtr.Zero && VCall<FnGetBool>(fBo, 3)(fBo, out sup) == 0 && sup != 0)
                            VCall<FnSetBool>(fBo, 7)(fBo, 0);
                        if (!antiLag && fAL != IntPtr.Zero && VCall<FnGetBool>(fAL, 3)(fAL, out sup) == 0 && sup != 0)
                            VCall<FnSetBool>(fAL, 5)(fAL, 0);
                        if (!frtcEnabled && fFr != IntPtr.Zero && VCall<FnGetBool>(fFr, 3)(fFr, out sup) == 0 && sup != 0)
                            VCall<FnSetBool>(fFr, 7)(fFr, 0);

                        // Phase 2: Apply desired enabled states & numeric parameters
                        if (chill && fCh != IntPtr.Zero && VCall<FnGetBool>(fCh, 3)(fCh, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fCh, 8)(fCh, 1);
                            int cMin = Math.Max(30, Math.Min(300, chillMinFps));
                            int cMax = Math.Max(cMin, Math.Min(300, chillMaxFps));
                            VCall<FnSetInt>(fCh, 9)(fCh, cMin);
                            VCall<FnSetInt>(fCh, 10)(fCh, cMax);
                        }
                        if (boost && fBo != IntPtr.Zero && VCall<FnGetBool>(fBo, 3)(fBo, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fBo, 7)(fBo, 1);
                            VCall<FnSetInt>(fBo, 8)(fBo, Math.Max(50, Math.Min(83, boostMinRes)));
                        }
                        if (antiLag && fAL != IntPtr.Zero && VCall<FnGetBool>(fAL, 3)(fAL, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fAL, 5)(fAL, 1);
                        }
                        if (fSh != IntPtr.Zero && VCall<FnGetBool>(fSh, 3)(fSh, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fSh, (byte)(imgSharp ? 1 : 0));
                            if (imgSharp) {
                                int sh = Math.Max(10, Math.Min(100, (sharpness / 10) * 10));
                                VCall<FnSetInt>(fSh, 8)(fSh, sh);
                            }
                        }
                        if (fEs != IntPtr.Zero && VCall<FnGetBool>(fEs, 3)(fEs, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fEs, 5)(fEs, (byte)(enhancedSync ? 1 : 0));
                        }
                        if (frtcEnabled && fFr != IntPtr.Zero && VCall<FnGetBool>(fFr, 3)(fFr, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fFr, 7)(fFr, 1);
                            VCall<FnSetInt>(fFr, 8)(fFr, Math.Max(30, Math.Min(300, frtcMaxFps)));
                        }
                        if (fRs != IntPtr.Zero && VCall<FnGetBool>(fRs, 3)(fRs, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fRs, 5)(fRs, (byte)(rsr ? 1 : 0));
                        }
                        if (fAf != IntPtr.Zero && VCall<FnGetBool>(fAf, 3)(fAf, out sup) == 0 && sup != 0) {
                            VCall<FnSetBool>(fAf, 5)(fAf, (byte)(afmf ? 1 : 0));
                        }
                        return "OK";
                    } finally {
                        SafeRelease(fAf); SafeRelease(fRs); SafeRelease(fFr); SafeRelease(fEs);
                        SafeRelease(fSh); SafeRelease(fBo); SafeRelease(fCh); SafeRelease(fAL);
                    }
                } finally {
                    SafeRelease(svc3d1);
                    SafeRelease(svc3d);
                    SafeRelease(gpu);
                    SafeRelease(gpus);
                }
            } finally {
                term();
            }
        } finally {
            FreeLibrary(mod);
        }
    }
}
`;

/**
 * Embedded C# bridge for NVIDIA NVAPI DRS (nvapi64.dll) per-application profiles.
 */
const NVAPI_DRS_CSHARP_SOURCE = `
using System;
using System.Runtime.InteropServices;

public static class AuroraNvapiDrsBridge {
    const uint NVAPI_INITIALIZE = 0x0150E828;
    const uint NVAPI_UNLOAD = 0xD22BDD7E;
    const uint NVAPI_DRS_CREATE_SESSION = 0x0694D52E;
    const uint NVAPI_DRS_DESTROY_SESSION = 0xDAD9CFF8;
    const uint NVAPI_DRS_LOAD_SETTINGS = 0x375DBD6B;
    const uint NVAPI_DRS_SAVE_SETTINGS = 0xFCBC7E14;
    const uint NVAPI_DRS_FIND_APP = 0xEEE566B2;
    const uint NVAPI_DRS_CREATE_PROFILE = 0xCC176068;
    const uint NVAPI_DRS_CREATE_APP = 0x4347A9DE;
    const uint NVAPI_DRS_SET_SETTING = 0x577DD202;
    const uint NVAPI_DRS_DELETE_SETTING = 0xE4A26362;

    const uint ID_PREFERRED_PSTATE = 0x1057EB71;
    const uint ID_FRL_FPS = 0x10835002;
    const uint ID_VSYNCMODE = 0x00A879CF;
    const uint ID_PRERENDERLIMIT = 0x007BA09E;
    const uint ID_ANISO_MODE_SELECTOR = 0x00D2205D;
    const uint ID_ANISO_MODE_LEVEL = 0x101E61A9;

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate IntPtr FnQueryInterface(uint id);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnVoid();
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnOutPtr(out IntPtr p);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnPtr(IntPtr p);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnFindApp(IntPtr hSession, [MarshalAs(UnmanagedType.LPWStr)] string appName, out IntPtr hProfile, ref NVDRS_APPLICATION_V1 app);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnCreateProfile(IntPtr hSession, ref NVDRS_PROFILE_V1 info, out IntPtr hProfile);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnCreateApp(IntPtr hSession, IntPtr hProfile, ref NVDRS_APPLICATION_V1 app);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnSetSetting(IntPtr hSession, IntPtr hProfile, ref NVDRS_SETTING_V1 setting);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int FnDeleteSetting(IntPtr hSession, IntPtr hProfile, uint settingId);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NVDRS_PROFILE_V1 {
        public uint version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 2048)]
        public string profileName;
        public uint gpuSupport;
        public uint isPredefined;
        public uint numOfApps;
        public uint numOfSettings;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NVDRS_APPLICATION_V1 {
        public uint version;
        public uint isPredefined;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 2048)]
        public string appName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 2048)]
        public string userFriendlyName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 2048)]
        public string launcher;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NVDRS_SETTING_V1 {
        public uint version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 2048)]
        public string settingName;
        public uint settingId;
        public uint settingType; // 0 = DWORD
        public uint settingLocation;
        public uint isCurrentPredefined;
        public uint isPredefinedValid;
        public uint predefinedValue;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 4096)]
        public byte[] predefinedPad;
        public uint currentValue;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 4096)]
        public byte[] currentPad;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibrary(string lpFileName);
    [DllImport("kernel32.dll", CharSet = CharSet.Ansi)]
    static extern IntPtr GetProcAddress(IntPtr hModule, string procName);
    [DllImport("kernel32.dll")]
    static extern bool FreeLibrary(IntPtr hModule);

    static T GetFn<T>(FnQueryInterface qi, uint id) where T : class {
        IntPtr p = qi(id);
        return p == IntPtr.Zero ? null : Marshal.GetDelegateForFunctionPointer(p, typeof(T)) as T;
    }

    static void SetDword(FnSetSetting setFn, IntPtr session, IntPtr profile, uint id, uint val) {
        var s = new NVDRS_SETTING_V1 {
            version = (uint)Marshal.SizeOf(typeof(NVDRS_SETTING_V1)) | (1u << 16),
            settingName = "",
            settingId = id,
            settingType = 0,
            currentValue = val,
            predefinedPad = new byte[4096],
            currentPad = new byte[4096]
        };
        setFn(session, profile, ref s);
    }

    public static string ApplyForExe(
        string exeName, string profileLabel, bool enabled,
        string lowLatency, string powerMgmt, int maxFps, string vsync, string aniso
    ) {
        IntPtr mod = LoadLibrary("nvapi64.dll");
        if (mod == IntPtr.Zero) return "NO_DLL";
        try {
            IntPtr qiPtr = GetProcAddress(mod, "nvapi_QueryInterface");
            if (qiPtr == IntPtr.Zero) return "NO_QI";
            var qi = (FnQueryInterface)Marshal.GetDelegateForFunctionPointer(qiPtr, typeof(FnQueryInterface));
            var init = GetFn<FnVoid>(qi, NVAPI_INITIALIZE);
            var unload = GetFn<FnVoid>(qi, NVAPI_UNLOAD);
            var createSession = GetFn<FnOutPtr>(qi, NVAPI_DRS_CREATE_SESSION);
            var destroySession = GetFn<FnPtr>(qi, NVAPI_DRS_DESTROY_SESSION);
            var loadSettings = GetFn<FnPtr>(qi, NVAPI_DRS_LOAD_SETTINGS);
            var saveSettings = GetFn<FnPtr>(qi, NVAPI_DRS_SAVE_SETTINGS);
            var findApp = GetFn<FnFindApp>(qi, NVAPI_DRS_FIND_APP);
            var createProfile = GetFn<FnCreateProfile>(qi, NVAPI_DRS_CREATE_PROFILE);
            var createApp = GetFn<FnCreateApp>(qi, NVAPI_DRS_CREATE_APP);
            var setSetting = GetFn<FnSetSetting>(qi, NVAPI_DRS_SET_SETTING);
            var delSetting = GetFn<FnDeleteSetting>(qi, NVAPI_DRS_DELETE_SETTING);

            if (init == null || createSession == null || loadSettings == null || saveSettings == null) return "API_MISSING";
            if (init() != 0) return "INIT_FAIL";
            try {
                IntPtr session;
                if (createSession(out session) != 0) return "SESSION_FAIL";
                try {
                    if (loadSettings(session) != 0) return "LOAD_FAIL";
                    IntPtr hProfile = IntPtr.Zero;
                    var app = new NVDRS_APPLICATION_V1 {
                        version = (uint)Marshal.SizeOf(typeof(NVDRS_APPLICATION_V1)) | (1u << 16),
                        appName = exeName,
                        userFriendlyName = profileLabel,
                        launcher = "AuroraPlay"
                    };

                    int found = findApp(session, exeName, out hProfile, ref app);
                    if (found != 0 || hProfile == IntPtr.Zero) {
                        if (!enabled) return "OK_NOT_FOUND";
                        var profInfo = new NVDRS_PROFILE_V1 {
                            version = (uint)Marshal.SizeOf(typeof(NVDRS_PROFILE_V1)) | (1u << 16),
                            profileName = "AuroraPlay - " + profileLabel,
                            gpuSupport = 1
                        };
                        if (createProfile(session, ref profInfo, out hProfile) != 0) return "CREATE_PROFILE_FAIL";
                        createApp(session, hProfile, ref app);
                    }

                    if (!enabled) {
                        delSetting(session, hProfile, ID_PREFERRED_PSTATE);
                        delSetting(session, hProfile, ID_FRL_FPS);
                        delSetting(session, hProfile, ID_VSYNCMODE);
                        delSetting(session, hProfile, ID_PRERENDERLIMIT);
                        delSetting(session, hProfile, ID_ANISO_MODE_SELECTOR);
                        delSetting(session, hProfile, ID_ANISO_MODE_LEVEL);
                        saveSettings(session);
                        return "OK_CLEARED";
                    }

                    // Power Management
                    if (powerMgmt == "max_perf") SetDword(setSetting, session, hProfile, ID_PREFERRED_PSTATE, 1);
                    else if (powerMgmt == "optimal") SetDword(setSetting, session, hProfile, ID_PREFERRED_PSTATE, 5);
                    else delSetting(session, hProfile, ID_PREFERRED_PSTATE);

                    // Frame Rate Limiter V3
                    if (maxFps >= 20 && maxFps <= 1000) SetDword(setSetting, session, hProfile, ID_FRL_FPS, (uint)maxFps);
                    else delSetting(session, hProfile, ID_FRL_FPS);

                    // Low Latency (Pre-rendered frames: 0=off/default, 1=on, 0x00000001+Ultra)
                    if (lowLatency == "on") SetDword(setSetting, session, hProfile, ID_PRERENDERLIMIT, 1);
                    else if (lowLatency == "ultra") SetDword(setSetting, session, hProfile, ID_PRERENDERLIMIT, 1);
                    else if (lowLatency == "off") SetDword(setSetting, session, hProfile, ID_PRERENDERLIMIT, 0);
                    else delSetting(session, hProfile, ID_PRERENDERLIMIT);

                    // V-Sync
                    if (vsync == "off") SetDword(setSetting, session, hProfile, ID_VSYNCMODE, 0x08416747);
                    else if (vsync == "on") SetDword(setSetting, session, hProfile, ID_VSYNCMODE, 0x47814940);
                    else if (vsync == "fast") SetDword(setSetting, session, hProfile, ID_VSYNCMODE, 0x60925292);
                    else delSetting(session, hProfile, ID_VSYNCMODE);

                    // Anisotropic Filtering
                    if (aniso == "4x" || aniso == "8x" || aniso == "16x") {
                        SetDword(setSetting, session, hProfile, ID_ANISO_MODE_SELECTOR, 1);
                        uint lvl = aniso == "4x" ? 4u : aniso == "8x" ? 8u : 16u;
                        SetDword(setSetting, session, hProfile, ID_ANISO_MODE_LEVEL, lvl);
                    } else if (aniso == "off") {
                        SetDword(setSetting, session, hProfile, ID_ANISO_MODE_SELECTOR, 1);
                        SetDword(setSetting, session, hProfile, ID_ANISO_MODE_LEVEL, 1);
                    } else {
                        delSetting(session, hProfile, ID_ANISO_MODE_SELECTOR);
                        delSetting(session, hProfile, ID_ANISO_MODE_LEVEL);
                    }

                    saveSettings(session);
                    return "OK";
                } finally {
                    destroySession?.Invoke(session);
                }
            } finally {
                unload?.Invoke();
            }
        } finally {
            FreeLibrary(mod);
        }
    }
}
`;

export async function readLiveAmdSnapshot(): Promise<AmdLiveSnapshot | null> {
  if (!isAdlxDllPresent()) return null;
  const ps = `
$code = @'
${ADLX_CSHARP_SOURCE}
'@
Add-Type -TypeDefinition $code -ErrorAction Stop
[AuroraAdlxBridge]::Query()
`;
  const out = await runPowerShellEncoded(ps, 12_000);
  if (!out) return null;
  try {
    const parsed = JSON.parse(out) as AmdLiveSnapshot;
    return parsed.ok ? parsed : null;
  } catch {
    return null;
  }
}

async function applyAmdDriverState(amd: AmdLiveSnapshot['state']): Promise<boolean> {
  if (!isAdlxDllPresent()) return false;
  const b = (v: boolean) => (v ? '$true' : '$false');
  const ps = `
$code = @'
${ADLX_CSHARP_SOURCE}
'@
Add-Type -TypeDefinition $code -ErrorAction Stop
[AuroraAdlxBridge]::Apply(
  ${b(amd.antiLag)}, ${b(amd.afmf)}, ${b(amd.imageSharpening)}, ${Math.round(amd.sharpness || 70)},
  ${b(amd.enhancedSync)}, ${b(amd.boost)}, ${Math.round(amd.boostMinRes || 83)},
  ${b(amd.chill)}, ${Math.round(amd.chillMinFps || 60)}, ${Math.round(amd.chillMaxFps || 144)},
  ${b(amd.frtcEnabled)}, ${Math.round(amd.frtcMaxFps || 144)}, ${b(amd.rsr)}
)
`;
  const out = await runPowerShellEncoded(ps, 12_000);
  return out === 'OK';
}

function applyAmdDriverStateSync(amd: AmdLiveSnapshot['state']): boolean {
  if (!isAdlxDllPresent()) return false;
  const b = (v: boolean) => (v ? '$true' : '$false');
  const ps = `
$code = @'
${ADLX_CSHARP_SOURCE}
'@
Add-Type -TypeDefinition $code -ErrorAction Stop
[AuroraAdlxBridge]::Apply(
  ${b(amd.antiLag)}, ${b(amd.afmf)}, ${b(amd.imageSharpening)}, ${Math.round(amd.sharpness || 70)},
  ${b(amd.enhancedSync)}, ${b(amd.boost)}, ${Math.round(amd.boostMinRes || 83)},
  ${b(amd.chill)}, ${Math.round(amd.chillMinFps || 60)}, ${Math.round(amd.chillMaxFps || 144)},
  ${b(amd.frtcEnabled)}, ${Math.round(amd.frtcMaxFps || 144)}, ${b(amd.rsr)}
)
`;
  const out = runPowerShellEncodedSync(ps, 7000);
  return out === 'OK';
}

async function applyNvidiaDrsProfile(
  exeName: string,
  gameName: string,
  enabled: boolean,
  nv: NvidiaDriverProfile
): Promise<boolean> {
  if (!isNvapiDllPresent() || !exeName) return false;
  const safeExe = exeName.replace(/'/g, "''");
  const safeLabel = gameName.replace(/'/g, "''").slice(0, 64);
  const ps = `
$code = @'
${NVAPI_DRS_CSHARP_SOURCE}
'@
Add-Type -TypeDefinition $code -ErrorAction Stop
[AuroraNvapiDrsBridge]::ApplyForExe(
  '${safeExe}', '${safeLabel}', ${enabled ? '$true' : '$false'},
  '${nv.lowLatencyMode}', '${nv.powerManagement}', ${Math.round(nv.maxFrameRate || 0)},
  '${nv.vsyncMode}', '${nv.anisotropicFiltering}'
)
`;
  const out = await runPowerShellEncoded(ps, 12_000);
  return out.startsWith('OK');
}

function detectGpuVendorFromStrings(name: string, pnp: string): GpuVendor {
  const s = `${name} ${pnp}`.toUpperCase();
  if (s.includes('VEN_1002') || s.includes('AMD') || s.includes('RADEON')) return 'amd';
  if (s.includes('VEN_10DE') || s.includes('NVIDIA') || s.includes('GEFORCE') || s.includes('RTX') || s.includes('GTX')) return 'nvidia';
  if (s.includes('VEN_8086') || s.includes('INTEL')) return 'intel';
  return 'unknown';
}

function execQuick(cmd: string, args: string[], timeoutMs = 2500): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      resolve(!err && stdout ? stdout.trim() : '');
    });
  });
}

async function getLinuxSystemOptimizationInfo(): Promise<SystemOptimizationInfo> {
  const cpus = os.cpus();
  const cpuName = (cpus[0]?.model || 'Linux CPU').trim();
  const cpuCores = cpus.length || 0;
  const ramGB = Math.round(os.totalmem() / (1024 * 1024 * 1024));

  let vendor: GpuVendor = 'unknown';
  let gpuName = 'Linux GPU';
  let driverVersion = `Linux ${os.release().split('-')[0]}`;
  let vramMB = 0;

  // 1) Try NVIDIA via nvidia-smi
  const nvOut = await execQuick('nvidia-smi', [
    '--query-gpu=name,driver_version,memory.total',
    '--format=csv,noheader,nounits',
  ]);
  if (nvOut) {
    const firstLine = nvOut.split(/\r?\n/)[0] ?? '';
    const parts = firstLine.split(',').map((s) => s.trim());
    if (parts.length >= 3) {
      vendor = 'nvidia';
      gpuName = parts[0] || 'NVIDIA GPU';
      driverVersion = parts[1] || driverVersion;
      vramMB = Math.round(Number(parts[2]) || 0);
    }
  }

  // 2) Inspect /sys/class/drm for AMD / Intel / fallback PCI GPUs
  if (vendor === 'unknown') {
    try {
      const cards = fs
        .readdirSync('/sys/class/drm')
        .filter((c) => /^card\d+$/.test(c));
      for (const card of cards) {
        const devDir = path.join('/sys/class/drm', card, 'device');
        const vendorId = fs.existsSync(path.join(devDir, 'vendor'))
          ? fs.readFileSync(path.join(devDir, 'vendor'), 'utf8').trim().toLowerCase()
          : '';
        if (vendorId === '0x1002') {
          vendor = 'amd';
          gpuName = 'AMD Radeon GPU';
        } else if (vendorId === '0x10de') {
          vendor = 'nvidia';
          gpuName = 'NVIDIA GeForce GPU';
        } else if (vendorId === '0x8086' && vendor === 'unknown') {
          vendor = 'intel';
          gpuName = 'Intel Graphics';
        }
        const vramFile = path.join(devDir, 'mem_info_vram_total');
        if (fs.existsSync(vramFile)) {
          const bytes = Number(fs.readFileSync(vramFile, 'utf8').trim()) || 0;
          if (bytes > 0) vramMB = Math.round(bytes / (1024 * 1024));
        }
        if (vendor === 'amd' || vendor === 'nvidia') break;
      }
    } catch {
      // ignore sysfs read errors
    }

    // Enrich GPU model name from lspci if available
    const lspciOut = await execQuick('lspci', []);
    if (lspciOut) {
      const gpuLines = lspciOut
        .split('\n')
        .filter((l) => /VGA compatible controller|3D controller|Display controller/i.test(l));
      const preferred =
        gpuLines.find((l) => /AMD|ATI|Radeon|NVIDIA|GeForce/i.test(l)) ?? gpuLines[0];
      if (preferred) {
        const afterColon = preferred.split(':').slice(2).join(':').replace(/\(rev [0-9a-f]+\)/i, '').trim();
        if (afterColon) {
          gpuName = afterColon;
          if (vendor === 'unknown') {
            vendor = detectGpuVendorFromStrings(afterColon, '');
          }
        }
      }
    }
  }

  let refreshRateHz = 60;
  try {
    const hz = screen.getPrimaryDisplay().displayFrequency;
    if (hz && hz > 0) refreshRateHz = Math.round(hz);
  } catch {
    // ignore if screen not ready
  }

  const activePower = (await execQuick('powerprofilesctl', ['get'])) || 'Standard';
  const powerList = await execQuick('powerprofilesctl', ['list']);
  const hasHighPerfPowerPlan = /performance:/i.test(powerList);
  const gameModeEnabled = fs.existsSync('/usr/bin/gamemoded') || fs.existsSync('/usr/bin/gamemoderun');

  return {
    gpu: {
      vendor,
      name: gpuName,
      driverVersion,
      vramMB,
      adlxAvailable: false,
      nvapiAvailable: false,
      supportedFeatures: {
        antiLag: false,
        afmf: false,
        imageSharpening: false,
        enhancedSync: false,
        boost: false,
        chill: false,
        frtc: false,
        rsr: false,
        nvDrs: false,
      },
    },
    cpuName,
    cpuCores,
    ramGB,
    refreshRateHz,
    gameModeEnabled,
    hagsEnabled: false,
    activePowerPlanName: activePower,
    hasHighPerfPowerPlan,
    platform: 'linux',
  };
}

export async function getSystemOptimizationInfo(forceRefresh = false): Promise<SystemOptimizationInfo> {
  if (cachedSystemInfo && !forceRefresh) return cachedSystemInfo;

  if (process.platform === 'linux') {
    cachedSystemInfo = await getLinuxSystemOptimizationInfo();
    return cachedSystemInfo;
  }

  const probeScript = `
$ErrorActionPreference = 'SilentlyContinue'
$gpus = @(Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion, AdapterRAM, PNPDeviceID, CurrentRefreshRate)
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name, NumberOfCores
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1 TotalPhysicalMemory
$gm = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -ErrorAction SilentlyContinue).AutoGameModeEnabled
$hags = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue).HwSchMode
$activeScheme = (powercfg /getactivescheme) -join ' '
$allSchemes = (powercfg /list) -join "\`n"
[PSCustomObject]@{
  gpus = $gpus
  cpuName = [string]$cpu.Name
  cpuCores = [int]$cpu.NumberOfCores
  ramBytes = [double]$cs.TotalPhysicalMemory
  gameMode = if ($null -eq $gm) { $true } else { [int]$gm -ne 0 }
  hags = [int]$hags -eq 2
  activeScheme = $activeScheme
  allSchemes = $allSchemes
} | ConvertTo-Json -Depth 4 -Compress
`;

  const [rawSys, amdLive] = await Promise.all([
    runPowerShellEncoded(probeScript, 10_000),
    isAdlxDllPresent() ? readLiveAmdSnapshot() : Promise.resolve(null),
  ]);

  let parsed: {
    gpus?: Array<{
      Name?: string;
      DriverVersion?: string;
      AdapterRAM?: number;
      PNPDeviceID?: string;
      CurrentRefreshRate?: number;
    }>;
    cpuName?: string;
    cpuCores?: number;
    ramBytes?: number;
    gameMode?: boolean;
    hags?: boolean;
    activeScheme?: string;
    allSchemes?: string;
  } = {};

  try {
    if (rawSys) parsed = JSON.parse(rawSys);
  } catch {
    // ignore parse failure
  }

  const gpuList = Array.isArray(parsed.gpus) ? parsed.gpus : [];
  // Prefer dedicated real PCI GPU (AMD/NVIDIA) over virtual display adapters (StarDesk, Parsec, Basic Display)
  const scoreGpu = (g: { Name?: string; PNPDeviceID?: string }) => {
    const n = (g.Name ?? '').toLowerCase();
    const p = (g.PNPDeviceID ?? '').toUpperCase();
    if (/virtual|stardesk|parsec|microsoft basic|remote|citrix|idd|spacedesk/i.test(n)) return 0;
    if (p.includes('VEN_1002') || p.includes('VEN_10DE')) return 100;
    if (p.includes('PCI\\')) return 60;
    return 10;
  };
  const primaryGpu = [...gpuList].sort((a, b) => scoreGpu(b) - scoreGpu(a))[0];

  const rawName = amdLive?.gpuName || primaryGpu?.Name || 'Unbekannte GPU';
  const rawPnp = primaryGpu?.PNPDeviceID || '';
  const vendor = amdLive ? 'amd' : detectGpuVendorFromStrings(rawName, rawPnp);
  const vramMB =
    amdLive?.vramMB && amdLive.vramMB > 0
      ? amdLive.vramMB
      : primaryGpu?.AdapterRAM
        ? Math.round(primaryGpu.AdapterRAM / (1024 * 1024))
        : 0;

  const maxHz = gpuList.reduce((acc, g) => Math.max(acc, Number(g.CurrentRefreshRate) || 0), 0) || 60;
  const activeSchemeMatch = (parsed.activeScheme ?? '').match(/\(([^)]+)\)/);
  const activePowerPlanName = activeSchemeMatch?.[1]?.trim() || 'Ausbalanciert';
  const allSchemesLower = (parsed.allSchemes ?? '').toLowerCase();
  const hasHighPerfPowerPlan =
    allSchemesLower.includes(ULTIMATE_PERF_GUID) || allSchemesLower.includes(HIGH_PERF_GUID);

  const adlxAvailable = Boolean(amdLive?.ok);
  const nvapiAvailable = vendor === 'nvidia' && isNvapiDllPresent();

  const supportedFeatures: SystemGpuFeatureSupport = {
    antiLag: amdLive?.supported.antiLag ?? false,
    afmf: amdLive?.supported.afmf ?? false,
    imageSharpening: amdLive?.supported.imageSharpening ?? false,
    enhancedSync: amdLive?.supported.enhancedSync ?? false,
    boost: amdLive?.supported.boost ?? false,
    chill: amdLive?.supported.chill ?? false,
    frtc: amdLive?.supported.frtc ?? false,
    rsr: amdLive?.supported.rsr ?? false,
    nvDrs: nvapiAvailable,
  };

  cachedSystemInfo = {
    gpu: {
      vendor,
      name: rawName,
      driverVersion: primaryGpu?.DriverVersion || 'Unbekannt',
      vramMB,
      adlxAvailable,
      nvapiAvailable,
      supportedFeatures,
    },
    cpuName: (parsed.cpuName || 'Unbekannte CPU').trim(),
    cpuCores: parsed.cpuCores || 0,
    ramGB: parsed.ramBytes ? Math.round(parsed.ramBytes / (1024 * 1024 * 1024)) : 0,
    refreshRateHz: maxHz,
    gameModeEnabled: parsed.gameMode ?? true,
    hagsEnabled: parsed.hags ?? false,
    activePowerPlanName,
    hasHighPerfPowerPlan,
    platform: process.platform,
  };

  return cachedSystemInfo;
}

/**
 * Resolves all relevant executable paths for a game (direct exe + discovered main game exes in installDir).
 */
export function resolveGameExecutablePaths(game: GameEntry): string[] {
  const result = new Set<string>();
  if (game.executablePath && fs.existsSync(game.executablePath)) {
    result.add(path.resolve(game.executablePath));
  }
  if (game.installDir && fs.existsSync(game.installDir)) {
    for (const exe of findGameExecutables(game.installDir).slice(0, 5)) {
      if (fs.existsSync(exe)) result.add(path.resolve(exe));
    }
  }
  return Array.from(result);
}

/**
 * Applies or clears persistent per-executable Windows registry rules (DirectX High-Perf GPU, AppCompat Fullscreen/DPI)
 * and, on NVIDIA systems, updates the NVAPI DRS profile for the game's executables.
 */
export async function applyStaticGameRules(
  game: GameEntry,
  profile: GameOptimizationProfile
): Promise<{ appliedCount: number; actions: string[] }> {
  if (process.platform !== 'win32') return { appliedCount: 0, actions: [] };

  const exes = resolveGameExecutablePaths(game);
  const actions: string[] = [];

  if (exes.length > 0) {
    const gpuPrefEnabled = profile.highPerfGpu;
    const compatFlags: string[] = [];
    if (profile.disableFullscreenOpt) {
      compatFlags.push('DISABLEDXMAXIMIZEDWINDOWEDMODE');
    }
    if (profile.highDpiOverride) {
      compatFlags.push('HIGHDPIAWARE');
    }
    const compatValue = compatFlags.length > 0 ? `~ ${compatFlags.join(' ')}` : '';
    const exeArrayLiteral = exes.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');

    const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$exes = @(${exeArrayLiteral})
$gpuKey = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
$compatKey = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers'
if (-not (Test-Path $gpuKey)) { New-Item -Path $gpuKey -Force | Out-Null }
if (-not (Test-Path $compatKey)) { New-Item -Path $compatKey -Force | Out-Null }
foreach ($exe in $exes) {
  if (${gpuPrefEnabled ? '$true' : '$false'}) {
    Set-ItemProperty -Path $gpuKey -Name $exe -Value 'GpuPreference=2;' -Type String
  } else {
    Remove-ItemProperty -Path $gpuKey -Name $exe -ErrorAction SilentlyContinue
  }
  if ('${compatValue}' -ne '') {
    Set-ItemProperty -Path $compatKey -Name $exe -Value '${compatValue}' -Type String
  } else {
    Remove-ItemProperty -Path $compatKey -Name $exe -ErrorAction SilentlyContinue
  }
}
'OK'
`;
    const res = await runPowerShellEncoded(ps, 8000);
    if (res === 'OK') {
      if (gpuPrefEnabled) actions.push('Windows Hochleistungs-GPU');
      if (profile.disableFullscreenOpt) actions.push('Vollbildoptimierungen aus');
      if (profile.highDpiOverride) actions.push('High-DPI Override');
    }
  }

  // NVIDIA per-exe DRS profile (only on NVIDIA systems)
  if (exes.length > 0 && isNvapiDllPresent() &&
      (await getSystemOptimizationInfo().catch(() => null))?.gpu.vendor === 'nvidia') {
    const primaryExeName = path.basename(exes[0]);
    const nvActive = hasNvidiaOverrides(profile.nvidia);
    const ok = await applyNvidiaDrsProfile(primaryExeName, game.name, nvActive, profile.nvidia);
    if (ok && nvActive) {
      actions.push('NVIDIA NVAPI-Profil');
    }
  }

  return { appliedCount: exes.length, actions };
}

async function switchToHighPerfPowerPlan(): Promise<{ previousGuid?: string; switched: boolean }> {
  if (process.platform === 'linux') {
    const prev = await execQuick('powerprofilesctl', ['get'], 3000);
    if (!prev || prev === 'performance') return { switched: false };
    const list = await execQuick('powerprofilesctl', ['list'], 3000);
    if (!/performance:/i.test(list)) return { switched: false };
    return await new Promise((resolve) => {
      execFile('powerprofilesctl', ['set', 'performance'], { timeout: 3000 }, (err) => {
        resolve(err ? { switched: false } : { previousGuid: prev, switched: true });
      });
    });
  }
  const ps = `
$active = (powercfg /getactivescheme) -join ' '
$m = [regex]::Match($active, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
$prev = if ($m.Success) { $m.Groups[1].Value } else { '' }
$list = ((powercfg /list) -join "\`n").ToLower()
$target = ''
if ($list.Contains('${ULTIMATE_PERF_GUID}')) { $target = '${ULTIMATE_PERF_GUID}' }
elseif ($list.Contains('${HIGH_PERF_GUID}')) { $target = '${HIGH_PERF_GUID}' }
$switched = $false
if ($target -ne '' -and $target -ne $prev.ToLower()) {
  powercfg /setactive $target | Out-Null
  $switched = ($LASTEXITCODE -eq 0)
}
[PSCustomObject]@{ prev = $prev; switched = $switched } | ConvertTo-Json -Compress
`;
  const out = await runPowerShellEncoded(ps, 6000);
  try {
    const j = JSON.parse(out) as { prev?: string; switched?: boolean };
    return { previousGuid: j.prev || undefined, switched: Boolean(j.switched) };
  } catch {
    return { switched: false };
  }
}

async function restorePowerPlan(guid: string): Promise<void> {
  if (!guid) return;
  if (process.platform === 'linux') {
    await execQuick('powerprofilesctl', ['set', guid], 3000);
    return;
  }
  await runPowerShellEncoded(`powercfg /setactive ${guid} | Out-Null`, 5000);
}

function restorePowerPlanSync(guid: string): void {
  if (!guid) return;
  if (process.platform === 'linux') {
    try {
      execFileSync('powerprofilesctl', ['set', guid], { timeout: 2500 });
    } catch {
      // ignore
    }
    return;
  }
  runPowerShellEncodedSync(`powercfg /setactive ${guid} | Out-Null`, 4000);
}

/**
 * Activates only the explicitly configured runtime optimizations for a game
 * (whether launched via AuroraPlay OR detected externally!).
 */
export async function activateGameOptimization(
  game: GameEntry,
  rawProfile: GameOptimizationProfile | null | undefined
): Promise<ActiveOptimizationSessionInfo | null> {
  const profile = normalizeOptimizationProfile(rawProfile);
  if (!hasActiveOptimizations(profile)) return null;

  const existing = activeSessions.get(game.id);
  if (existing) return existing.info;

  const appliedActions: string[] = [];

  // 1. Ensure static Windows/NVIDIA rules are applied if any are configured
  if (
    profile.highPerfGpu ||
    profile.disableFullscreenOpt ||
    profile.highDpiOverride ||
    hasNvidiaOverrides(profile.nvidia)
  ) {
    const staticRes = await applyStaticGameRules(game, profile);
    appliedActions.push(...staticRes.actions);
  }

  // 2. Auto Power Plan switch (saved for automatic restore on game exit)
  let previousPowerPlanGuid: string | undefined;
  if (profile.autoPowerPlan) {
    const pp = await switchToHighPerfPowerPlan();
    if (pp.switched && pp.previousGuid) {
      previousPowerPlanGuid = pp.previousGuid;
      appliedActions.push('Hochleistungs-Energieplan');
    }
  }

  // 3. AMD ADLX direct driver features (ONLY if user explicitly changed >= 1 AMD setting!)
  let amdSnapshot: AmdLiveSnapshot['state'] | undefined;
  if (isAdlxDllPresent() && hasAmdOverrides(profile.amd) &&
      (await getSystemOptimizationInfo().catch(() => null))?.gpu.adlxAvailable) {
    const live = await readLiveAmdSnapshot();
    if (live?.ok) {
      // Profiles can move between GPUs. Never submit overrides absent on this adapter.
      const supportedAmd = { ...profile.amd };
      for (const feature of ['antiLag', 'afmf', 'imageSharpening', 'enhancedSync', 'boost', 'chill', 'rsr'] as const) {
        if (!live.supported[feature]) supportedAmd[feature] = 'default';
      }
      if (!live.supported.frtc) supportedAmd.frtcEnabled = 'default';
      // Merge ONLY explicitly overridden tri-state settings onto current live driver state!
      const merged: AmdLiveSnapshot['state'] = {
        antiLag:
          supportedAmd.antiLag === 'default'
            ? live.state.antiLag
            : supportedAmd.antiLag === 'on',
        afmf:
          supportedAmd.afmf === 'default' ? live.state.afmf : supportedAmd.afmf === 'on',
        imageSharpening:
          supportedAmd.imageSharpening === 'default'
            ? live.state.imageSharpening
            : supportedAmd.imageSharpening === 'on',
        sharpness:
          supportedAmd.imageSharpening === 'on' ? supportedAmd.sharpness : live.state.sharpness,
        enhancedSync:
          supportedAmd.enhancedSync === 'default'
            ? live.state.enhancedSync
            : supportedAmd.enhancedSync === 'on',
        boost:
          supportedAmd.boost === 'default' ? live.state.boost : supportedAmd.boost === 'on',
        boostMinRes:
          supportedAmd.boost === 'on' ? supportedAmd.boostMinRes : live.state.boostMinRes,
        chill:
          supportedAmd.chill === 'default' ? live.state.chill : supportedAmd.chill === 'on',
        chillMinFps:
          supportedAmd.chill === 'on' ? supportedAmd.chillMinFps : live.state.chillMinFps,
        chillMaxFps:
          supportedAmd.chill === 'on' ? supportedAmd.chillMaxFps : live.state.chillMaxFps,
        frtcEnabled:
          supportedAmd.frtcEnabled === 'default'
            ? live.state.frtcEnabled
            : supportedAmd.frtcEnabled === 'on',
        frtcMaxFps:
          supportedAmd.frtcEnabled === 'on' ? supportedAmd.frtcMaxFps : live.state.frtcMaxFps,
        rsr: supportedAmd.rsr === 'default' ? live.state.rsr : supportedAmd.rsr === 'on',
      };

      if (hasAmdOverrides(supportedAmd)) amdSnapshot = live.state;
      const ok = amdSnapshot && await applyAmdDriverState(merged);
      if (ok) {
        const enabledAmdTags: string[] = [];
        if (supportedAmd.antiLag === 'on') enabledAmdTags.push('Anti-Lag');
        if (supportedAmd.afmf === 'on') enabledAmdTags.push('AFMF');
        if (supportedAmd.imageSharpening === 'on') enabledAmdTags.push(`RIS ${supportedAmd.sharpness}%`);
        if (supportedAmd.enhancedSync === 'on') enabledAmdTags.push('Enhanced Sync');
        if (supportedAmd.boost === 'on') enabledAmdTags.push('Boost');
        if (supportedAmd.chill === 'on') enabledAmdTags.push('Chill');
        if (supportedAmd.frtcEnabled === 'on') enabledAmdTags.push(`Cap ${supportedAmd.frtcMaxFps} FPS`);
        if (supportedAmd.rsr === 'on') enabledAmdTags.push('RSR');
        appliedActions.push(
          enabledAmdTags.length > 0 ? `AMD ADLX (${enabledAmdTags.join(', ')})` : 'AMD ADLX Profil'
        );
      }
    }
  }

  // 4. Performance Overlay (AuroraPlay Live HUD or native AMD Adrenalin Overlay)
  let overlayActivated = false;
  if (profile.overlay && profile.overlay.mode !== 'off') {
    const ovTag = await activateGameOverlay(profile.overlay);
    if (ovTag) {
      overlayActivated = true;
      appliedActions.push(ovTag);
    }
  }

  if (profile.launcherEcoMode) {
    appliedActions.push('AuroraPlay Eco-Modus');
  }

  const info: ActiveOptimizationSessionInfo = {
    gameId: game.id,
    gameName: game.name,
    preset: profile.preset,
    appliedActions,
    ecoMode: profile.launcherEcoMode,
    startedAt: Date.now(),
  };

  activeSessions.set(game.id, {
    info,
    game,
    profile,
    previousPowerPlanGuid,
    amdSnapshot,
    overlayActivated,
    priorityApplied: false,
  });

  emitSessionsChanged();
  return info;
}

/**
 * Safely boosts process priority once playtime.ts confirms the game process is running.
 * Silently skips protected kernel anti-cheat processes.
 */
export async function boostRunningGamePriority(gameId: string): Promise<void> {
  const session = activeSessions.get(gameId);
  if (!session || session.priorityApplied) return;
  if (session.profile.processPriority === 'normal') return;

  session.priorityApplied = true;
  const exes = resolveGameExecutablePaths(session.game).map((p) =>
    path.basename(p, path.extname(p)).toLowerCase()
  );
  if (exes.length === 0) return;

  const prioClass = session.profile.processPriority === 'high' ? 'High' : 'AboveNormal';
  const namesLiteral = exes.map((n) => `'${n.replace(/'/g, "''")}'`).join(',');

  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$targets = @(${namesLiteral})
foreach ($name in $targets) {
  Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object {
    try { $_.PriorityClass = '${prioClass}' } catch {}
  }
}
`;
  await runPowerShellEncoded(ps, 5000);
}

/**
 * Restores AMD ADLX settings, Overlay, and Windows Power Plan when the optimized game closes.
 */
export async function deactivateGameOptimization(gameId: string): Promise<void> {
  const session = activeSessions.get(gameId);
  if (!session) return;
  activeSessions.delete(gameId);

  if (session.overlayActivated && !Array.from(activeSessions.values()).some((s) => s.overlayActivated)) {
    await deactivateGameOverlay().catch(() => {});
  }

  // Only restore global driver / power plan if no other optimized session is still running
  if (activeSessions.size === 0) {
    if (session.amdSnapshot) {
      await applyAmdDriverState(session.amdSnapshot).catch(() => {
        // ignore restore error
      });
    }
    if (session.previousPowerPlanGuid) {
      await restorePowerPlan(session.previousPowerPlanGuid).catch(() => {
        // ignore restore error
      });
    }
  }

  emitSessionsChanged();
}

/**
 * Synchronous safety-net restore called on AuroraPlay app quit.
 */
export function deactivateAllOptimizationsSync(): void {
  deactivateGameOverlaySync();
  if (activeSessions.size === 0) return;
  const sessions = Array.from(activeSessions.values());
  activeSessions.clear();

  const amdSnap = sessions.find((s) => s.amdSnapshot)?.amdSnapshot;
  const prevGuid = sessions.find((s) => s.previousPowerPlanGuid)?.previousPowerPlanGuid;

  if (amdSnap) {
    applyAmdDriverStateSync(amdSnap);
  }
  if (prevGuid) {
    restorePowerPlanSync(prevGuid);
  }
}
