using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AskPaige.CloudDesktop;

internal sealed class CloudSignInWindow : Form
{
    private readonly CloudDestination destination;
    private readonly CoreWebView2Environment environment;
    private readonly CoreWebView2ControllerOptions controllerOptions;
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label message = new() { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(12) };
    private readonly Button retry = new() { Text = "&Retry sign-in", AutoSize = true, Visible = false };
    private ulong? navigationId;

    public CloudSignInWindow(CloudDestination destination, CoreWebView2Environment environment, CoreWebView2Profile profile)
    {
        this.destination = destination;
        this.environment = environment;
        controllerOptions = environment.CreateCoreWebView2ControllerOptions();
        controllerOptions.ProfileName = profile.ProfileName;
        controllerOptions.IsInPrivateModeEnabled = profile.IsInPrivateModeEnabled;

        Text = "Sign in to Ask PAIGE";
        AutoScaleMode = AutoScaleMode.Dpi;
        Width = 660;
        Height = 720;
        MinimumSize = new Size(400, 360);
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        MinimizeBox = false;

        var back = new Button { Text = "Return to &Ask PAIGE", AutoSize = true };
        back.Click += (_, _) => Close();
        retry.Click += async (_, _) => await ShowSignInAsync();
        var actions = new FlowLayoutPanel
        {
            AutoSize = true, Dock = DockStyle.Bottom, Padding = new Padding(8), WrapContents = false,
        };
        actions.Controls.Add(back);
        actions.Controls.Add(retry);
        Controls.Add(view);
        Controls.Add(message);
        Controls.Add(actions);
        Shown += async (_, _) => await ShowSignInAsync();
    }

    private async Task ShowSignInAsync()
    {
        ShowMessage("Opening sign-in…");
        try
        {
            if (view.CoreWebView2 is null)
            {
                await view.EnsureCoreWebView2Async(environment, controllerOptions);
                if (IsDisposed || Disposing) return;

                var web = view.CoreWebView2!;
                CloudWebViewSecurity.Configure(web);
                web.NavigationStarting += OnNavigationStarting;
                web.NavigationCompleted += OnNavigationCompleted;
                web.NewWindowRequested += OnNewWindowRequested;
            }
            view.CoreWebView2!.Navigate(destination.SignIn.AbsoluteUri);
        }
        catch (Exception error) when (error is COMException or InvalidOperationException or UnauthorizedAccessException
            or ArgumentException or WebView2RuntimeNotFoundException)
        {
            if (!IsDisposed && !Disposing) ShowMessage("Could not open sign-in. Retry or return to Ask PAIGE.", canRetry: true);
        }
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs args)
    {
        if (destination.CanNavigate(args.Uri))
        {
            navigationId = args.NavigationId;
            return;
        }

        args.Cancel = true;
        navigationId = null;
        ShowMessage("Sign-in left the Ask PAIGE address. Retry or return to the app.", canRetry: true);
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (args.NavigationId != navigationId) return;

        // Same-origin form errors must stay visible so a customer can correct the sign-in.
        if (args.IsSuccess || args.HttpStatusCode is >= 400 and < 500)
        {
            message.Visible = false;
            view.Visible = true;
            view.Focus();
            return;
        }
        ShowMessage("Could not reach sign-in. Retry or return to Ask PAIGE.", canRetry: true);
    }

    private void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        if (destination.ClassifyPopup(args.Uri, args.IsUserInitiated) != PopupAction.NavigateHere) return;
        var address = args.Uri;
        BeginInvoke(() => view.CoreWebView2?.Navigate(address));
    }

    private void ShowMessage(string text, bool canRetry = false)
    {
        message.Text = text;
        message.Visible = true;
        retry.Visible = canRetry;
        view.Visible = false;
        if (canRetry) retry.Focus();
    }
}
