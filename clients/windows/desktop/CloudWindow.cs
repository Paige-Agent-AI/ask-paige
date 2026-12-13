using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AskPaige.CloudDesktop;

internal sealed class CloudWindow : Form
{
    private readonly CloudDestination destination;
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label notice = new() { AutoSize = true, Padding = new Padding(0, 0, 0, 6) };
    private readonly Button retry = new() { Text = "&Retry", AutoSize = true, Visible = false };
    private readonly Button signIn = new() { Text = "&Sign in", AutoSize = true, Visible = false };
    private readonly Button browser = new() { Text = "Open in &browser", AutoSize = true, Visible = false };
    private readonly FlowLayoutPanel recovery = new()
    {
        Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false,
        Padding = new Padding(18), AutoScroll = true,
    };
    private Uri retryTarget;
    private CloudSignInWindow? signInWindow;
    private ulong? navigationId;
    private bool initializing;

    public CloudWindow(CloudDestination destination)
    {
        this.destination = destination;
        retryTarget = destination.Start;
        Text = "Ask PAIGE";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        Width = 1150;
        Height = 800;
        MinimumSize = new Size(400, 380);
        StartPosition = FormStartPosition.CenterScreen;

        var menu = new MenuStrip();
        var viewMenu = new ToolStripMenuItem("&View");
        viewMenu.DropDownItems.Add(new ToolStripMenuItem("&Back", null, (_, _) => GoBack())
        {
            ShortcutKeys = Keys.Alt | Keys.Left,
        });
        viewMenu.DropDownItems.Add(new ToolStripMenuItem("&Reload", null, (_, _) => Retry())
        {
            ShortcutKeys = Keys.Control | Keys.R,
        });
        menu.Items.Add(viewMenu);
        MainMenuStrip = menu;

        recovery.Controls.Add(notice);
        recovery.Controls.Add(retry);
        recovery.Controls.Add(signIn);
        recovery.Controls.Add(browser);
        Controls.Add(view);
        Controls.Add(recovery);
        Controls.Add(menu);
        recovery.SizeChanged += (_, _) => notice.MaximumSize = new Size(Math.Max(220, recovery.ClientSize.Width - 52), 0);

        retry.Click += (_, _) => Retry();
        signIn.Click += (_, _) => OpenSignIn();
        browser.Click += (_, _) => OpenBrowser();
        Shown += async (_, _) => await InitializeAsync();
        ShowRecovery("Connecting to Ask PAIGE…", canRetry: false);
    }

    private async Task InitializeAsync()
    {
        if (initializing) return;
        initializing = true;
        ShowRecovery("Connecting to Ask PAIGE…", canRetry: false);
        try
        {
            var profilePath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PAIGE Agent AI", "Ask PAIGE Cloud Desktop", "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: profilePath,
                options: new CoreWebView2EnvironmentOptions { AllowSingleSignOnUsingOSPrimaryAccount = false });
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;

            var web = view.CoreWebView2!;
            CloudWebViewSecurity.Configure(web);
            web.NavigationStarting += OnNavigationStarting;
            web.NavigationCompleted += OnNavigationCompleted;
            web.NewWindowRequested += OnNewWindowRequested;

            Navigate(destination.Start);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (!IsDisposed) ShowRecovery("Microsoft Edge WebView2 Runtime is required to open the Windows app. You can use Ask PAIGE in your browser.");
        }
        catch (Exception error) when (error is COMException or InvalidOperationException or UnauthorizedAccessException)
        {
            if (!IsDisposed) ShowRecovery("The desktop browser could not start. Retry or open Ask PAIGE in your browser.");
        }
        finally
        {
            initializing = false;
        }
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs args)
    {
        if (!destination.CanNavigate(args.Uri))
        {
            args.Cancel = true;
            if (args.IsRedirected)
            {
                navigationId = null;
                ShowRecovery("Ask PAIGE redirected outside its desktop app address. You can try the hosted app in your browser.");
            }
            return;
        }

        retryTarget = new Uri(args.Uri);
        navigationId = args.NavigationId;
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (args.NavigationId != navigationId) return;
        if (args.HttpStatusCode == 401)
        {
            ShowRecovery("Sign in to Ask PAIGE to continue.", canSignIn: true);
            return;
        }

        if (!args.IsSuccess || args.HttpStatusCode >= 400)
        {
            ShowRecovery("Ask PAIGE could not open this page. Retry or check your connection in the browser.");
            return;
        }

        recovery.Visible = false;
        view.Visible = true;
        view.Focus();
    }

    private void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        var address = args.Uri;
        switch (destination.ClassifyPopup(address, args.IsUserInitiated))
        {
            case PopupAction.OpenSignIn:
                BeginInvoke(OpenSignIn);
                break;
            case PopupAction.NavigateHere:
                BeginInvoke(() => Navigate(new Uri(address)));
                break;
        }
    }

    private void OpenSignIn()
    {
        if (IsDisposed || Disposing) return;
        if (signInWindow is { IsDisposed: false } current)
        {
            if (current.WindowState == FormWindowState.Minimized) current.WindowState = FormWindowState.Normal;
            current.Activate();
            return;
        }

        if (view.CoreWebView2 is not { } web) return;
        var window = new CloudSignInWindow(destination, web.Environment, web.Profile);
        signInWindow = window;
        window.FormClosed += (_, _) =>
        {
            signInWindow = null;
            if (IsDisposed || Disposing || !Visible) return;
            Activate();
            if (view.Visible) view.Focus();
            else retry.Focus();
        };
        window.Show(this);
    }

    private void ShowRecovery(string message, bool canRetry = true, bool canSignIn = false)
    {
        notice.Text = message;
        retry.Visible = canRetry;
        signIn.Visible = canSignIn;
        browser.Visible = canRetry;
        view.Visible = false;
        recovery.Visible = true;
        if (canSignIn) signIn.Focus();
        else if (canRetry) retry.Focus();
    }

    private void Navigate(Uri target) => view.CoreWebView2?.Navigate(target.AbsoluteUri);

    private void GoBack()
    {
        if (view.CoreWebView2 is { CanGoBack: true } web) web.GoBack();
    }

    private async void Retry()
    {
        if (view.CoreWebView2 is { } web)
        {
            if (view.Visible) web.Reload();
            else Navigate(retryTarget);
        }
        else await InitializeAsync();
    }

    private void OpenBrowser()
    {
        try
        {
            Process.Start(new ProcessStartInfo(destination.Start.AbsoluteUri) { UseShellExecute = true });
        }
        catch (System.ComponentModel.Win32Exception)
        {
            ShowRecovery("Windows could not open your default browser. Open ask.paigeagent.ai in a browser to continue.");
        }
    }
}
