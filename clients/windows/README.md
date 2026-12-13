# Ask PAIGE for Windows

This x64 desktop candidate opens the approved hosted Ask PAIGE application in a native Windows window. The hosted application owns sign-in, model access, conversation and Work. The client reuses the PAIGE app mark and the hosted UI. The Windows View menu provides Back and Reload for the current page.

The executable permits top-level navigation to `https://ask.paigeagent.ai` on the default HTTPS port. The launch path is fixed at build time. The sign-in recovery action and a user-opened `/sign-in` popup open one owned sign-in window using the main window's WebView2 environment and profile. Close it with **Return to Ask PAIGE**, then check the same Work in the original window. Certificate failures stop navigation. Both windows disable native host objects, web messages, developer tools and password saving. The isolated per-user profile starts with OS account SSO disabled. [WebView2 profile sharing](https://learn.microsoft.com/microsoft-edge/webview2/concepts/multi-profile-support)

## Build

Run from `clients/windows` on Windows x64 with PowerShell 7, the .NET 10 SDK and Windows SDK MakeAppx. Restore the locked Microsoft WebView2 SDK package from NuGet or its independently verified local copy. `/app` is the candidate route. Verify the released route on the PAIGE Cloud host.

```powershell
./build-windows.ps1 -ApplicationPath /app
```

For the retained local NuGet feed:

```powershell
./build-windows.ps1 -ApplicationPath /app -DependencyDirectory .feed
```

The command runs the navigation checks, compiles the x64 executable, archives the portable files, and packs and reopens an unsigned MSIX. Add `-VerifyRuntime` to run the built executable's offline WebView2 discovery check on the runner. `build-evidence.json` records the package identity, route, exact bundle digests, packaged payload hashes and optional runtime check.

The **Ask Windows installer checks** GitHub workflow runs this build for relevant pull requests. It verifies the unsigned package in the runner's temporary directory.

## Windows distribution

The installer requires Windows build 19045 or later on a Windows release supported by .NET 10, the x64 .NET 10 Desktop Runtime and Evergreen WebView2. Extract the portable ZIP before launch. [Supported Windows versions](https://learn.microsoft.com/dotnet/core/install/windows#supported-versions) · [WebView2 runtime distribution](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)

For the official installer, verify the product app and sign-in routes, match the package publisher to the existing approved signer, and sign and timestamp the MSIX. Publish the signed artifact digest with the release. A clean signed install and a same-publisher higher-version upgrade must be exercised before offering the download. Keep the app identity, publisher and profile directory stable across qualified updates. [Windows package signing](https://learn.microsoft.com/windows/msix/package/signing-package-overview)

Use the ordinary customer account in the released product. Open an authorized hosted conversation and saved Work in the browser, then open the same items in this app. Verify the original identities and result across reload, a different account's denial, and recovery from a disconnected network. After session expiry, open sign-in twice, confirm one owned sign-in window, sign in, close it, and check that the original URL and Work ID stay in place. This qualifies DOC-05 AP-TA-03 and AP-TQ-0301 for the scoped hosted operation. The local build and package readback establish packaging and client navigation behavior.
