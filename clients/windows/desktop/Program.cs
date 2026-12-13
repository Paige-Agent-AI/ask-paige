using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace AskPaige.CloudDesktop;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args is ["--check-runtime"]) return CheckRuntime();

        try
        {
            var destination = ReadDestination();
            ApplicationConfiguration.Initialize();
            Application.Run(new CloudWindow(destination));
            return 0;
        }
        catch (ArgumentException)
        {
            MessageBox.Show("This Ask PAIGE build has an invalid application route. Use the latest approved installer.",
                "Ask PAIGE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static CloudDestination ReadDestination()
    {
        var path = typeof(Program).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .Single(attribute => attribute.Key == "AskApplicationPath").Value;
        return new CloudDestination(path ?? string.Empty);
    }

    private static int CheckRuntime()
    {
        try
        {
            _ = ReadDestination();
            var version = CoreWebView2Environment.GetAvailableBrowserVersionString();
            return string.IsNullOrWhiteSpace(version) ? 2 : 0;
        }
        catch (Exception error) when (error is ArgumentException or WebView2RuntimeNotFoundException or FormatException
            or DllNotFoundException or BadImageFormatException or COMException)
        {
            return 2;
        }
    }
}
