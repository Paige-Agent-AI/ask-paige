namespace AskPaige.CloudDesktop;

internal enum PopupAction { Block, NavigateHere, OpenSignIn }

internal sealed class CloudDestination
{
    private const string Host = "ask.paigeagent.ai";
    private static readonly Uri Origin = new($"https://{Host}/");

    public CloudDestination(string path)
    {
        if (path.Length is 0 or > 160 || path[0] != '/' || path.Contains("//", StringComparison.Ordinal)
            || path.Any(ch => !char.IsAsciiLetterOrDigit(ch) && ch is not ('/' or '-' or '_')))
            throw new ArgumentException("The Ask PAIGE application route must be a path on its commercial host.");

        Start = new Uri(Origin, path);
    }

    public Uri Start { get; }
    public Uri SignIn { get; } = new(Origin, "/sign-in");

    public bool CanNavigate(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var target)
        && target.Scheme == Uri.UriSchemeHttps
        && target.IsDefaultPort
        && target.UserInfo.Length == 0
        && string.Equals(target.Host, Host, StringComparison.OrdinalIgnoreCase)
        && string.Equals(target.IdnHost, Host, StringComparison.OrdinalIgnoreCase);

    public PopupAction ClassifyPopup(string address, bool userInitiated)
    {
        if (!userInitiated || !CanNavigate(address)) return PopupAction.Block;

        var target = new Uri(address);
        return target.PathAndQuery == SignIn.AbsolutePath && target.Fragment.Length == 0
            ? PopupAction.OpenSignIn
            : PopupAction.NavigateHere;
    }
}
