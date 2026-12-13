using AskPaige.CloudDesktop;

var service = new CloudDestination("/app");
(string address, bool allowed)[] cases =
[
    ("https://ask.paigeagent.ai/", true),
    ("https://ask.paigeagent.ai/app", true),
    ("https://ASK.PAIGEAGENT.AI/sign-in", true),
    ("https://ask.paigeagent.ai:443/?work=11111111-1111-4111-8111-111111111111", true),
    ("http://ask.paigeagent.ai/", false),
    ("https://ask.paigeagent.ai:444/", false),
    ("https://ask.paigeagent.ai./", false),
    ("https://app.paigeagent.ai/", false),
    ("https://ask.paigeagent.ai.invalid/", false),
    ("https://ask.paigeagent.ai@vendor.invalid/", false),
    ("https://vendor.invalid@ask.paigeagent.ai/", false),
    ("https://ask.paigeagent.ai%2evendor.invalid/", false),
    ("file:///C:/data.html", false),
    ("data:text/plain,example", false),
    ("about:blank", false),
    ("/sign-in", false),
    ("", false),
];

foreach (var (address, allowed) in cases)
    if (service.CanNavigate(address) != allowed)
        throw new InvalidOperationException($"Unexpected navigation decision for {address}.");

string[] invalidPaths = ["", "app", "//vendor.invalid/", "/app?token=abc", "/app#start", "/../app", "/a/./b", "/\u005cvendor.invalid", "/%2f/test", "/app//example"];
foreach (var path in invalidPaths)
{
    try { _ = new CloudDestination(path); }
    catch (ArgumentException) { continue; }
    throw new InvalidOperationException($"Invalid release path was accepted: {path}.");
}

if (service.Start.AbsoluteUri != "https://ask.paigeagent.ai/app" || service.SignIn.AbsolutePath != "/sign-in")
    throw new InvalidOperationException("Unexpected hosted app or sign-in address.");

(string address, bool userInitiated, PopupAction action)[] popups =
[
    ("https://ask.paigeagent.ai/sign-in", true, PopupAction.OpenSignIn),
    ("https://ASK.PAIGEAGENT.AI:443/sign-in", true, PopupAction.OpenSignIn),
    ("https://ask.paigeagent.ai/sign-in", false, PopupAction.Block),
    ("https://ask.paigeagent.ai/app/?work=11111111-1111-4111-8111-111111111111", true, PopupAction.NavigateHere),
    ("https://ask.paigeagent.ai/sign-in?next=/app/", true, PopupAction.NavigateHere),
    ("https://ask.paigeagent.ai/sign-in#other", true, PopupAction.NavigateHere),
    ("https://ask.paigeagent.ai/sign-in/extra", true, PopupAction.NavigateHere),
    ("https://vendor.invalid/sign-in", true, PopupAction.Block),
    ("https://ask.paigeagent.ai:444/sign-in", true, PopupAction.Block),
    ("https://person@ask.paigeagent.ai/sign-in", true, PopupAction.Block),
    ("http://ask.paigeagent.ai/sign-in", true, PopupAction.Block),
];

foreach (var (address, userInitiated, action) in popups)
    if (service.ClassifyPopup(address, userInitiated) != action)
        throw new InvalidOperationException($"Unexpected popup decision for {address}.");

Console.WriteLine($"PASS: {cases.Length} navigation cases, {invalidPaths.Length} build-path controls, first-party sign-in and {popups.Length} popup decisions.");
