import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { BrowserWindow, screen } from 'electron';
import type { OverlayPosition, OverlaySettings } from './types';

interface LiveTelemetryPacket {
  fps: number;
  frameTimeMs: number;
  avgFrameTimeMs: number;
  p99Fps: number;
  gpuUtil: number;
  gpuClk: number;
  gpuBrdPwr: number;
  gpuTemp: number;
  gpuHotspot: number;
  gpuVoltage: number;
  gpuMemUtilMB: number;
  gpuMemClk: number;
  cpuUtil: number;
  sysRamGB: number;
  source: 'adlx' | 'nvidia' | 'amd_linux' | 'linux' | 'generic';
}

let hudWindow: BrowserWindow | null = null;
let telemetryProc: ChildProcess | null = null;
let linuxTelemetryTimer: NodeJS.Timeout | null = null;
let prevLinuxCpuSample: { idle: number; total: number } | null = null;
let linuxHasNvidiaSmi: boolean | null = null;
let telemetryScriptFile: string | null = null;
let previewTimer: NodeJS.Timeout | null = null;
let amdNativeToggledByUs = false;
let currentHudSettings: OverlaySettings | null = null;
const fpsHistory: number[] = [];

const ADLX_TELEMETRY_STREAM_PS = `
$code = @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

public static class AuroraAdlxStreamer {
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int FnQueryFullVersion(out ulong v);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int FnInitialize(ulong v, out IntPtr sys);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int FnTerminate();
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnRelease(IntPtr p);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnSysGetGPUs(IntPtr p, out IntPtr list);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnSysGetPerf(IntPtr p, out IntPtr perf);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint FnListSize(IntPtr p);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnListAt(IntPtr p, uint loc, out IntPtr item);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnGetGpuMetrics(IntPtr perf, IntPtr gpu, out IntPtr m);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnGetSysMetrics(IntPtr perf, out IntPtr m);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnGetFps(IntPtr perf, out IntPtr m);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnGetDouble(IntPtr m, out double v);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int FnGetInt(IntPtr m, out int v);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibrary(string s);
    [DllImport("kernel32.dll", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr m, string s);
    [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr m);

    static T V<T>(IntPtr obj, int slot) where T : class {
        IntPtr vtbl = Marshal.ReadIntPtr(obj);
        return Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, slot * IntPtr.Size), typeof(T)) as T;
    }

    static void SafeRel(IntPtr p) {
        if (p != IntPtr.Zero) { try { V<FnRelease>(p, 1)(p); } catch {} }
    }

    public static void StreamLoop() {
        IntPtr mod = LoadLibrary("amdadlx64.dll");
        if (mod == IntPtr.Zero) return;
        try {
            var qv = (FnQueryFullVersion)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXQueryFullVersion"), typeof(FnQueryFullVersion));
            var init = (FnInitialize)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXInitialize"), typeof(FnInitialize));
            var term = (FnTerminate)Marshal.GetDelegateForFunctionPointer(GetProcAddress(mod, "ADLXTerminate"), typeof(FnTerminate));
            ulong ver;
            if (qv(out ver) != 0) return;
            IntPtr sys;
            if (init(ver, out sys) != 0 || sys == IntPtr.Zero) return;
            try {
                IntPtr gpus = IntPtr.Zero, gpu = IntPtr.Zero, perf = IntPtr.Zero;
                if (V<FnSysGetGPUs>(sys, 1)(sys, out gpus) != 0 || gpus == IntPtr.Zero) return;
                if (V<FnListSize>(gpus, 3)(gpus) == 0) { SafeRel(gpus); return; }
                V<FnListAt>(gpus, 11)(gpus, 0, out gpu);
                if (V<FnSysGetPerf>(sys, 9)(sys, out perf) != 0 || perf == IntPtr.Zero) {
                    SafeRel(gpu); SafeRel(gpus); return;
                }
                try {
                    while (true) {
                        IntPtr gm = IntPtr.Zero, sm = IntPtr.Zero, fm = IntPtr.Zero;
                        V<FnGetGpuMetrics>(perf, 18)(perf, gpu, out gm);
                        V<FnGetSysMetrics>(perf, 19)(perf, out sm);
                        V<FnGetFps>(perf, 20)(perf, out fm);

                        double gpuUtil = 0, gpuTemp = 0, gpuHot = 0, gpuPwr = 0, gpuBrdPwr = 0, cpuUtil = 0;
                        int gpuClk = 0, vramClk = 0, vramMB = 0, volt = 0, sysRamMB = 0, fps = 0;

                        if (gm != IntPtr.Zero) {
                            V<FnGetDouble>(gm, 4)(gm, out gpuUtil);
                            V<FnGetInt>(gm, 5)(gm, out gpuClk);
                            V<FnGetInt>(gm, 6)(gm, out vramClk);
                            V<FnGetDouble>(gm, 7)(gm, out gpuTemp);
                            V<FnGetDouble>(gm, 8)(gm, out gpuHot);
                            V<FnGetDouble>(gm, 9)(gm, out gpuPwr);
                            V<FnGetDouble>(gm, 10)(gm, out gpuBrdPwr);
                            V<FnGetInt>(gm, 12)(gm, out vramMB);
                            V<FnGetInt>(gm, 13)(gm, out volt);
                            SafeRel(gm);
                        }
                        if (sm != IntPtr.Zero) {
                            V<FnGetDouble>(sm, 4)(sm, out cpuUtil);
                            V<FnGetInt>(sm, 5)(sm, out sysRamMB);
                            SafeRel(sm);
                        }
                        if (fm != IntPtr.Zero) {
                            V<FnGetInt>(fm, 4)(fm, out fps);
                            SafeRel(fm);
                        }

                        double pwrOut = gpuBrdPwr > 0.5 ? gpuBrdPwr : gpuPwr;
                        Console.WriteLine(string.Format(
                            CultureInfo.InvariantCulture,
                            "{{\\"fps\\":{0},\\"gpuUtil\\":{1:F0},\\"gpuClk\\":{2},\\"gpuBrdPwr\\":{3:F0},\\"gpuTemp\\":{4:F0},\\"gpuHotspot\\":{5:F0},\\"gpuVoltage\\":{6},\\"gpuMemUtilMB\\":{7},\\"gpuMemClk\\":{8},\\"cpuUtil\\":{9:F0},\\"sysRamGB\\":{10:F1},\\"source\\":\\"adlx\\"}}",
                            fps, gpuUtil, gpuClk, pwrOut, gpuTemp, gpuHot, volt, vramMB, vramClk, cpuUtil, sysRamMB / 1024.0
                        ));
                        Console.Out.Flush();
                        Thread.Sleep(900);
                    }
                } finally {
                    SafeRel(perf);
                    SafeRel(gpu);
                    SafeRel(gpus);
                }
            } finally { term(); }
        } finally { FreeLibrary(mod); }
    }
}
'@
Add-Type -TypeDefinition $code -ErrorAction Stop
[AuroraAdlxStreamer]::StreamLoop()
`;

const GENERIC_TELEMETRY_STREAM_PS = `
$hasNv = (Get-Command nvidia-smi -ErrorAction SilentlyContinue) -ne $null
while ($true) {
  $cpu = [math]::Round((Get-Counter '\\Processor(_Total)\\% Processor Time' -ErrorAction SilentlyContinue).CounterSamples[0].CookedValue)
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  $usedRamGB = if ($os) { [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1048576.0, 1) } else { 0 }
  $gpuUtil = 0; $gpuClk = 0; $gpuPwr = 0; $gpuTemp = 0; $vramMB = 0; $vramClk = 0; $src = 'generic'
  if ($hasNv) {
    $line = (nvidia-smi --query-gpu=utilization.gpu,clocks.current.graphics,power.draw,temperature.gpu,memory.used,clocks.current.memory --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
    if ($line) {
      $parts = $line -split ','
      if ($parts.Count -ge 6) {
        $gpuUtil = [int][double]$parts[0].Trim()
        $gpuClk = [int][double]$parts[1].Trim()
        $gpuPwr = [int][double]$parts[2].Trim()
        $gpuTemp = [int][double]$parts[3].Trim()
        $vramMB = [int][double]$parts[4].Trim()
        $vramClk = [int][double]$parts[5].Trim()
        $src = 'nvidia'
      }
    }
  }
  Write-Output ("{\`"fps\`":0,\`"gpuUtil\`":$gpuUtil,\`"gpuClk\`":$gpuClk,\`"gpuBrdPwr\`":$gpuPwr,\`"gpuTemp\`":$gpuTemp,\`"gpuHotspot\`":0,\`"gpuVoltage\`":0,\`"gpuMemUtilMB\`":$vramMB,\`"gpuMemClk\`":$vramClk,\`"cpuUtil\`":$cpu,\`"sysRamGB\`":$usedRamGB,\`"source\`":\`"$src\`"}")
  Start-Sleep -Milliseconds 1000
}
`;

function buildHudHtml(compact: boolean): string {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
  html, body {
    background: transparent;
    overflow: hidden;
    font-family: 'Segoe UI', 'Consolas', 'Inter', system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .hud-box {
    width: 214px;
    background: rgba(8, 10, 14, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-left: 2px solid #ffd13b;
    border-radius: 4px;
    padding: 8px 11px;
    color: rgba(242, 245, 250, 0.94);
    font-variant-numeric: tabular-nums;
    backdrop-filter: blur(8px);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);
  }
  .hud-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    line-height: 1.56;
    font-size: 11px;
    letter-spacing: 0.02em;
  }
  .hud-row.primary {
    font-size: 12px;
    font-weight: 700;
    color: #ffffff;
    padding-bottom: 2px;
    margin-bottom: 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .hud-lbl {
    color: rgba(215, 222, 234, 0.72);
    font-weight: 600;
    font-size: 10px;
  }
  .hud-val {
    font-family: 'Consolas', 'Cascadia Mono', ui-monospace, monospace;
    font-weight: 700;
    color: #f8fafc;
    text-align: right;
  }
  .hud-val.gold { color: #ffd13b; }
  .hud-sep {
    height: 1px;
    background: rgba(255, 255, 255, 0.07);
    margin: 4px 0;
  }
  .hud-foot {
    margin-top: 4px;
    padding-top: 3px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    font-size: 9px;
    letter-spacing: 0.08em;
    color: rgba(255, 209, 59, 0.65);
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
  <div class="hud-box" id="box">
    <div class="hud-row primary"><span class="hud-lbl">FPS</span><span class="hud-val gold" id="v-fps">--</span></div>
    <div class="hud-row"><span class="hud-lbl">AVG FRAME TIME</span><span class="hud-val" id="v-avgft">-- ms</span></div>
    <div class="hud-row"><span class="hud-lbl">FRAME TIME</span><span class="hud-val" id="v-ft">-- ms</span></div>
    ${compact ? '' : `<div class="hud-row"><span class="hud-lbl">99th% FPS</span><span class="hud-val" id="v-p99">--</span></div>`}
    <div class="hud-sep"></div>
    <div class="hud-row"><span class="hud-lbl">GPU UTIL</span><span class="hud-val" id="v-gpuutil">-- %</span></div>
    ${
      compact
        ? ''
        : `
    <div class="hud-row"><span class="hud-lbl">GPU CLK</span><span class="hud-val" id="v-gpuclk">-- MHz</span></div>
    <div class="hud-row"><span class="hud-lbl">GPU BRD PWR</span><span class="hud-val" id="v-gpupwr">-- W</span></div>
    `
    }
    <div class="hud-row"><span class="hud-lbl">GPU TEMP</span><span class="hud-val" id="v-gputemp">-- °C</span></div>
    ${
      compact
        ? ''
        : `
    <div class="hud-row"><span class="hud-lbl">GPU HOTSPOT</span><span class="hud-val" id="v-gpuhot">-- °C</span></div>
    <div class="hud-row"><span class="hud-lbl">GPU VOLTAGE</span><span class="hud-val" id="v-gpuvolt">-- mV</span></div>
    <div class="hud-row"><span class="hud-lbl">GPU MEM UTIL</span><span class="hud-val" id="v-vram">-- MB</span></div>
    <div class="hud-row"><span class="hud-lbl">GPU MEM CLK</span><span class="hud-val" id="v-vramclk">-- MHz</span></div>
    `
    }
    <div class="hud-sep"></div>
    <div class="hud-row"><span class="hud-lbl">CPU UTIL</span><span class="hud-val" id="v-cpu">-- %</span></div>
    <div class="hud-row"><span class="hud-lbl">SYSTEM MEM UTIL</span><span class="hud-val" id="v-ram">-- GB</span></div>
    <div class="hud-foot"><span>AURORAPLAY HUD</span><span id="v-src">LIVE</span></div>
  </div>
  <script>
    window.__updateTelemetry = (d) => {
      const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
      set('v-fps', d.fps > 0 ? String(d.fps) : 'N/A');
      set('v-avgft', d.avgFrameTimeMs > 0 ? d.avgFrameTimeMs.toFixed(2) + ' ms' : '-- ms');
      set('v-ft', d.frameTimeMs > 0 ? d.frameTimeMs.toFixed(2) + ' ms' : '-- ms');
      set('v-p99', d.p99Fps > 0 ? String(d.p99Fps) : '--');
      set('v-gpuutil', d.gpuUtil + ' %');
      set('v-gpuclk', d.gpuClk + ' MHz');
      set('v-gpupwr', d.gpuBrdPwr + ' W');
      set('v-gputemp', d.gpuTemp + ' °C');
      set('v-gpuhot', d.gpuHotspot > 0 ? d.gpuHotspot + ' °C' : '--');
      set('v-gpuvolt', d.gpuVoltage > 0 ? d.gpuVoltage + ' mV' : '--');
      set('v-vram', d.gpuMemUtilMB + ' MB');
      set('v-vramclk', d.gpuMemClk + ' MHz');
      set('v-cpu', d.cpuUtil + ' %');
      set('v-ram', d.sysRamGB.toFixed(1) + ' GB');
      set('v-src', d.source === 'adlx' ? 'AMD ADLX' : d.source === 'amd_linux' ? 'AMDGPU' : d.source === 'nvidia' ? 'NVIDIA' : d.source === 'linux' ? 'LINUX' : 'WIN');
    };
  </script>
</body>
</html>`;
}

function getHudBounds(position: OverlayPosition, compact: boolean): { x: number; y: number; width: number; height: number } {
  const width = 224;
  const height = compact ? 196 : 318;
  const margin = 18;
  const display = screen.getPrimaryDisplay();
  const area = display.bounds;

  let x = area.x + margin;
  let y = area.y + margin + 40;
  if (position === 'top-right') {
    x = area.x + area.width - width - margin;
    y = area.y + margin + 40;
  } else if (position === 'bottom-left') {
    x = area.x + margin;
    y = area.y + area.height - height - margin - 40;
  } else if (position === 'bottom-right') {
    x = area.x + area.width - width - margin;
    y = area.y + area.height - height - margin - 40;
  }
  return { x, y, width, height };
}

function stopTelemetryStream(): void {
  if (linuxTelemetryTimer) {
    clearInterval(linuxTelemetryTimer);
    linuxTelemetryTimer = null;
  }
  prevLinuxCpuSample = null;
  if (telemetryProc) {
    try {
      telemetryProc.kill();
    } catch {
      // ignore
    }
    telemetryProc = null;
  }
  if (telemetryScriptFile) {
    try {
      fs.unlinkSync(telemetryScriptFile);
    } catch {
      // ignore
    }
    telemetryScriptFile = null;
  }
  fpsHistory.length = 0;
}

function readLinuxCpuAndRam(): { cpuUtil: number; sysRamGB: number } {
  let cpuUtil = 0;
  try {
    const firstLine = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0] ?? '';
    const nums = firstLine
      .trim()
      .split(/\s+/)
      .slice(1)
      .map((n) => parseInt(n, 10) || 0);
    const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
    const total = nums.reduce((a, b) => a + b, 0);
    if (prevLinuxCpuSample && total > prevLinuxCpuSample.total) {
      const dTotal = total - prevLinuxCpuSample.total;
      const dIdle = idle - prevLinuxCpuSample.idle;
      cpuUtil = Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
    }
    prevLinuxCpuSample = { idle, total };
  } catch {
    // ignore
  }

  let sysRamGB = 0;
  try {
    const mem = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalKb = parseInt(mem.match(/^MemTotal:\s+(\d+)/m)?.[1] ?? '0', 10);
    const availKb = parseInt(mem.match(/^MemAvailable:\s+(\d+)/m)?.[1] ?? '0', 10);
    if (totalKb > 0) {
      sysRamGB = Math.round(((totalKb - availKb) / 1048576) * 10) / 10;
    }
  } catch {
    // ignore
  }

  return { cpuUtil, sysRamGB };
}

function readActiveDpmMhz(filePath: string): number {
  try {
    if (!fs.existsSync(filePath)) return 0;
    const content = fs.readFileSync(filePath, 'utf8');
    const active = content.split('\n').find((l) => l.includes('*'));
    const m = active?.match(/(\d+)\s*Mhz/i);
    return m ? parseInt(m[1], 10) : 0;
  } catch {
    return 0;
  }
}

function readLinuxAmdGpuTelemetry(): Partial<LiveTelemetryPacket> | null {
  try {
    const cards = fs.readdirSync('/sys/class/drm').filter((c) => /^card\d+$/.test(c));
    for (const card of cards) {
      const devDir = path.join('/sys/class/drm', card, 'device');
      const vendorFile = path.join(devDir, 'vendor');
      if (!fs.existsSync(vendorFile)) continue;
      if (fs.readFileSync(vendorFile, 'utf8').trim().toLowerCase() !== '0x1002') continue;

      const readNum = (p: string) =>
        fs.existsSync(p) ? Number(fs.readFileSync(p, 'utf8').trim()) || 0 : 0;

      const gpuUtil = Math.round(readNum(path.join(devDir, 'gpu_busy_percent')));
      const gpuMemUtilMB = Math.round(readNum(path.join(devDir, 'mem_info_vram_used')) / 1048576);
      const gpuClk = readActiveDpmMhz(path.join(devDir, 'pp_dpm_sclk'));
      const gpuMemClk = readActiveDpmMhz(path.join(devDir, 'pp_dpm_mclk'));

      let gpuTemp = 0;
      let gpuHotspot = 0;
      let gpuBrdPwr = 0;
      let gpuVoltage = 0;
      const hwmonRoot = path.join(devDir, 'hwmon');
      if (fs.existsSync(hwmonRoot)) {
        const hwmonDir = fs.readdirSync(hwmonRoot).find((d) => d.startsWith('hwmon'));
        if (hwmonDir) {
          const hm = path.join(hwmonRoot, hwmonDir);
          gpuTemp = Math.round(readNum(path.join(hm, 'temp1_input')) / 1000);
          gpuHotspot = Math.round(readNum(path.join(hm, 'temp2_input')) / 1000);
          const pwrUw =
            readNum(path.join(hm, 'power1_average')) || readNum(path.join(hm, 'power1_input'));
          gpuBrdPwr = Math.round(pwrUw / 1_000_000);
          gpuVoltage = Math.round(readNum(path.join(hm, 'in0_input')));
        }
      }

      return {
        gpuUtil,
        gpuClk,
        gpuBrdPwr,
        gpuTemp,
        gpuHotspot,
        gpuVoltage,
        gpuMemUtilMB,
        gpuMemClk,
        source: 'amd_linux',
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function readLinuxNvidiaTelemetry(): Promise<Partial<LiveTelemetryPacket> | null> {
  return new Promise((resolve) => {
    if (linuxHasNvidiaSmi === false) {
      resolve(null);
      return;
    }
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=utilization.gpu,clocks.current.graphics,power.draw,temperature.gpu,memory.used,clocks.current.memory',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 1500 },
      (err, stdout) => {
        if (err || !stdout) {
          if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
            linuxHasNvidiaSmi = false;
          }
          resolve(null);
          return;
        }
        linuxHasNvidiaSmi = true;
        const parts = stdout.trim().split(/\r?\n/)[0]?.split(',') ?? [];
        if (parts.length < 6) {
          resolve(null);
          return;
        }
        resolve({
          gpuUtil: Math.round(Number(parts[0]) || 0),
          gpuClk: Math.round(Number(parts[1]) || 0),
          gpuBrdPwr: Math.round(Number(parts[2]) || 0),
          gpuTemp: Math.round(Number(parts[3]) || 0),
          gpuMemUtilMB: Math.round(Number(parts[4]) || 0),
          gpuMemClk: Math.round(Number(parts[5]) || 0),
          source: 'nvidia',
        });
      }
    );
  });
}

function startLinuxTelemetryStream(): void {
  const pushSample = async () => {
    if (!hudWindow || hudWindow.isDestroyed()) {
      stopTelemetryStream();
      return;
    }
    const { cpuUtil, sysRamGB } = readLinuxCpuAndRam();
    const gpuData = readLinuxAmdGpuTelemetry() ?? (await readLinuxNvidiaTelemetry());
    const packet: LiveTelemetryPacket = {
      fps: 0,
      frameTimeMs: 0,
      avgFrameTimeMs: 0,
      p99Fps: 0,
      gpuUtil: gpuData?.gpuUtil ?? 0,
      gpuClk: gpuData?.gpuClk ?? 0,
      gpuBrdPwr: gpuData?.gpuBrdPwr ?? 0,
      gpuTemp: gpuData?.gpuTemp ?? 0,
      gpuHotspot: gpuData?.gpuHotspot ?? 0,
      gpuVoltage: gpuData?.gpuVoltage ?? 0,
      gpuMemUtilMB: gpuData?.gpuMemUtilMB ?? 0,
      gpuMemClk: gpuData?.gpuMemClk ?? 0,
      cpuUtil,
      sysRamGB,
      source: gpuData?.source ?? 'linux',
    };
    if (hudWindow && !hudWindow.isDestroyed()) {
      void hudWindow.webContents
        .executeJavaScript(`window.__updateTelemetry(${JSON.stringify(packet)})`)
        .catch(() => {});
    }
  };

  void pushSample();
  linuxTelemetryTimer = setInterval(() => {
    void pushSample();
  }, 1000);
}

function startTelemetryStream(): void {
  stopTelemetryStream();
  if (process.platform === 'linux') {
    startLinuxTelemetryStream();
    return;
  }
  if (process.platform !== 'win32') return;

  const hasAdlx = fs.existsSync('C:\\Windows\\System32\\amdadlx64.dll');
  const script = hasAdlx ? ADLX_TELEMETRY_STREAM_PS : GENERIC_TELEMETRY_STREAM_PS;

  const tmpPath = path.join(
    os.tmpdir(),
    `auroraplay-hud-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.ps1`
  );
  try {
    fs.writeFileSync(tmpPath, '\uFEFF' + script, 'utf8');
    telemetryScriptFile = tmpPath;
  } catch {
    return;
  }

  const proc = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpPath],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
  );
  telemetryProc = proc;

  let buf = '';
  proc.stdout?.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const raw = JSON.parse(trimmed) as Omit<
          LiveTelemetryPacket,
          'frameTimeMs' | 'avgFrameTimeMs' | 'p99Fps'
        >;
        if (raw.fps > 0) {
          fpsHistory.push(raw.fps);
          if (fpsHistory.length > 30) fpsHistory.shift();
        }
        const frameTimeMs = raw.fps > 0 ? 1000 / raw.fps : 0;
        const avgFps =
          fpsHistory.length > 0
            ? fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length
            : raw.fps;
        const avgFrameTimeMs = avgFps > 0 ? 1000 / avgFps : 0;
        let p99Fps = 0;
        if (fpsHistory.length >= 3) {
          const sorted = [...fpsHistory].sort((a, b) => a - b);
          p99Fps = sorted[Math.max(0, Math.floor(sorted.length * 0.05))];
        } else {
          p99Fps = raw.fps;
        }

        const packet: LiveTelemetryPacket = {
          ...raw,
          frameTimeMs,
          avgFrameTimeMs,
          p99Fps,
        };
        if (hudWindow && !hudWindow.isDestroyed()) {
          void hudWindow.webContents
            .executeJavaScript(`window.__updateTelemetry(${JSON.stringify(packet)})`)
            .catch(() => {});
        }
      } catch {
        // ignore malformed line
      }
    }
  });
}

export function showAuroraHud(settings: OverlaySettings): void {
  if (previewTimer) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }

  const bounds = getHudBounds(settings.position, settings.compact);
  const needsRecreate =
    !hudWindow ||
    hudWindow.isDestroyed() ||
    currentHudSettings?.compact !== settings.compact;

  currentHudSettings = { ...settings };

  if (needsRecreate) {
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudWindow.close();
    }
    hudWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    hudWindow.setAlwaysOnTop(true, 'screen-saver');
    hudWindow.setIgnoreMouseEvents(true, { forward: true });
    hudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    const html = buildHudHtml(settings.compact);
    void hudWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    hudWindow.once('ready-to-show', () => {
      if (hudWindow && !hudWindow.isDestroyed()) {
        hudWindow.showInactive();
      }
    });
  } else if (hudWindow) {
    hudWindow.setBounds(bounds);
    hudWindow.showInactive();
  }

  if (!telemetryProc && !linuxTelemetryTimer) {
    startTelemetryStream();
  }
}

export function hideAuroraHud(): void {
  if (previewTimer) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  stopTelemetryStream();
  if (hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.destroy();
  }
  hudWindow = null;
  currentHudSettings = null;
}

export function previewAuroraHud(settings: OverlaySettings, durationMs = 6000): void {
  showAuroraHud(settings);
  previewTimer = setTimeout(() => {
    previewTimer = null;
    hideAuroraHud();
  }, durationMs);
}

function sendAmdOverlayToggleHotkey(): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve();
      return;
    }
    const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KeyHelper {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void SendCtrlShiftO() {
    const byte VK_CONTROL = 0x11;
    const byte VK_SHIFT = 0x10;
    const byte VK_O = 0x4F;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
    keybd_event(VK_O, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(45);
    keybd_event(VK_O, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@
[KeyHelper]::SendCtrlShiftO()
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 5000 },
      () => resolve()
    );
  });
}

function readAmdOverlayState(): Promise<number> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(0);
      return;
    }
    const script = `(Get-ItemProperty -Path 'HKCU:\\Software\\AMD\\CN\\Performance' -Name 'MetricsOverlayState' -ErrorAction SilentlyContinue).MetricsOverlayState`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 4000 },
      (_err, stdout) => {
        const n = parseInt((stdout ?? '').trim(), 10);
        resolve(Number.isFinite(n) ? n : 0);
      }
    );
  });
}

export async function activateGameOverlay(settings: OverlaySettings): Promise<string | null> {
  if (!settings || settings.mode === 'off') return null;

  if (settings.mode === 'aurora_hud') {
    showAuroraHud(settings);
    return 'AuroraPlay Live HUD';
  }

  if (settings.mode === 'amd_native') {
    const state = await readAmdOverlayState();
    if (state === 0) {
      await sendAmdOverlayToggleHotkey();
      amdNativeToggledByUs = true;
    }
    return 'AMD Adrenalin Overlay';
  }

  return null;
}

export async function deactivateGameOverlay(): Promise<void> {
  hideAuroraHud();
  if (amdNativeToggledByUs) {
    amdNativeToggledByUs = false;
    const state = await readAmdOverlayState();
    if (state === 1) {
      await sendAmdOverlayToggleHotkey();
    }
  }
}

export function deactivateGameOverlaySync(): void {
  hideAuroraHud();
  amdNativeToggledByUs = false;
}
