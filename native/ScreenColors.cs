using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// One process owns the desktop effect for the lifetime of the launcher's pipe.
// No game injection, monitor calibration changes or persistent Windows settings.
internal static class ScreenColors
{
    [DllImport("Magnification.dll")] static extern bool MagInitialize();
    [DllImport("Magnification.dll")] static extern bool MagUninitialize();
    [DllImport("Magnification.dll")] static extern bool MagGetFullscreenColorEffect([Out] float[] matrix);
    [DllImport("Magnification.dll")] static extern bool MagSetFullscreenColorEffect([In] float[] matrix);

    static float[] original, applied;

    // MAGCOLOREFFECT uses row vectors [R G B A 1]. Blend towards Rec. 709
    // luminance, apply contrast around mid-grey, then adjust the white point.
    static float[] Filter(float saturation, float contrast, float lift, float green, float blue)
    {
        float[] luma = { .2126f, .7152f, .0722f };
        float[] gain = { 1f, green, blue };
        var matrix = new float[25];
        for (int j = 0; j < 3; j++)
        {
            for (int i = 0; i < 3; i++)
                matrix[i * 5 + j] = ((i == j ? saturation : 0f) + (1f - saturation) * luma[i]) * contrast * gain[j];
            matrix[20 + j] = ((1f - contrast) / 2f + lift) * gain[j];
        }
        matrix[18] = matrix[24] = 1f;
        return matrix;
    }

    static float[] Compose(float[] first, float[] second)
    {
        var result = new float[25];
        for (int i = 0; i < 5; i++)
            for (int j = 0; j < 5; j++)
                for (int k = 0; k < 5; k++)
                    result[5 * i + j] += first[5 * i + k] * second[5 * k + j];
        return result;
    }

    static bool Apply(string profile)
    {
        var current = new float[25];
        if (!MagGetFullscreenColorEffect(current)) return false;
        // Another program may have changed the effect since our last write.
        if (applied != null && !Array.TrueForAll(current, n => !float.IsNaN(n))) return false;
        if (applied != null)
            for (int i = 0; i < 25; i++)
                if (Math.Abs(current[i] - applied[i]) > .0001f) { applied = null; break; }

        if (profile == "original")
        {
            if (applied != null && !MagSetFullscreenColorEffect(original)) return false;
            applied = null;
            return true;
        }

        float[] filter;
        switch (profile)
        {
            case "gaming":  filter = Filter(1.14f, 1.04f, .045f, 1f, 1f); break;
            case "vivid":   filter = Filter(1.28f, 1.08f, 0f, 1f, 1f); break;
            case "cinema":  filter = Filter(1.06f, 1.12f, 0f, .97f, .91f); break;
            case "reading": filter = Filter(.85f, .96f, 0f, .90f, .72f); break;
            default: return false;
        }
        if (applied == null) original = current;
        var next = Compose(original, filter);
        if (!MagSetFullscreenColorEffect(next)) return false;
        applied = next;
        return true;
    }

    static int Main()
    {
        try
        {
            if (!MagInitialize()) return 1;
            try
            {
                var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
                var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
                string profile;
                while ((profile = input.ReadLine()) != null)
                    output.WriteLine((Apply(profile) ? "ok " : "error ") + profile);
            }
            finally
            {
                if (applied != null) Apply("original");
                MagUninitialize();
            }
            return 0;
        }
        catch (Exception) { return 1; }
    }
}
