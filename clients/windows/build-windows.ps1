[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateLength(1, 160)]
    [ValidatePattern('^/(?:[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*/?)?$')]
    [string] $ApplicationPath,

    [string] $DependencyDirectory,
    [string] $OutputDirectory,
    [switch] $VerifyRuntime
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false'
$env:DOTNET_CLI_HOME = Join-Path $PSScriptRoot '.dotnet-cli'
$env:NUGET_PACKAGES = Join-Path $PSScriptRoot '.packages'

$destination = if ($OutputDirectory) {
    $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
} else {
    Join-Path $PSScriptRoot "artifacts\windows-0.1.0-$([DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssZ'))"
}
if (Test-Path -LiteralPath $destination) {
    throw 'Choose a fresh output directory for this immutable build.'
}
New-Item -ItemType Directory -Path $destination | Out-Null

$makeAppx = Get-Command MakeAppx.exe -ErrorAction SilentlyContinue
$packager = if ($makeAppx) {
    $makeAppx.Source
} else {
    $sdkRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    Get-ChildItem -LiteralPath $sdkRoot -Directory |
        Where-Object { $_.Name -match '^\d+(?:\.\d+){3}$' } |
        Sort-Object { [version] $_.Name } -Descending |
        ForEach-Object { Join-Path $_.FullName 'x64\makeappx.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
}
if (-not $packager) {
    throw 'The Windows SDK MakeAppx tool is required to build the installer candidate.'
}

$appProject = Join-Path $PSScriptRoot 'desktop\AskPaige.CloudDesktop.csproj'
$testProject = Join-Path $PSScriptRoot 'tests\AskPaige.CloudDesktop.Tests.csproj'
$nugetConfig = Join-Path $PSScriptRoot 'NuGet.config'
$restoreOptions = @('--configfile', $nugetConfig, '--nologo')
if ($DependencyDirectory) {
    $localFeed = (Resolve-Path -LiteralPath $DependencyDirectory).Path
    $restoreOptions += @('--source', $localFeed)
}

dotnet restore $appProject @restoreOptions --locked-mode
if ($LASTEXITCODE -ne 0) { throw 'The application restore failed.' }
dotnet restore $testProject @restoreOptions
if ($LASTEXITCODE -ne 0) { throw 'The test restore failed.' }
dotnet run --project $testProject --no-restore --configuration Release
if ($LASTEXITCODE -ne 0) { throw 'The first-party navigation tests failed.' }

$app = Join-Path $destination 'app'
dotnet publish $appProject --no-restore -c Release -o $app "-p:AskApplicationPath=$ApplicationPath" --nologo
if ($LASTEXITCODE -ne 0) { throw 'The application publish failed.' }

$browserSdk = Join-Path $env:NUGET_PACKAGES 'microsoft.web.webview2\1.0.4370.26'
Copy-Item -LiteralPath (Join-Path $browserSdk 'LICENSE.txt') -Destination (Join-Path $app 'WebView2-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $browserSdk 'NOTICE.txt') -Destination (Join-Path $app 'WebView2-NOTICE.txt')

$runtimeExitCode = $null
if ($VerifyRuntime) {
    $runtimeProbe = Start-Process -FilePath (Join-Path $app 'AskPaige.exe') -ArgumentList '--check-runtime' -WindowStyle Hidden -PassThru
    if (-not $runtimeProbe.WaitForExit(15000)) {
        $runtimeProbe.Kill()
        throw 'The executable runtime check did not finish.'
    }
    $runtimeExitCode = $runtimeProbe.ExitCode
    if ($runtimeExitCode -ne 0) { throw 'The executable could not load installed WebView2.' }
}

$manifestPath = Join-Path $PSScriptRoot 'packaging\AppxManifest.xml'
$manifest = [xml](Get-Content -LiteralPath $manifestPath -Raw)
$version = $manifest.Package.Identity.Version
$portableZip = Join-Path $destination "AskPAIGE-Windows-x64-$version-portable.zip"
Compress-Archive -Path (Join-Path $app '*') -DestinationPath $portableZip

$packageInput = Join-Path $destination 'msix-input'
Copy-Item -LiteralPath $app -Destination $packageInput -Recurse
Copy-Item -LiteralPath $manifestPath -Destination $packageInput
$assets = Join-Path $packageInput 'Assets'
New-Item -ItemType Directory -Path $assets | Out-Null
foreach ($name in @('Square44x44Logo.png', 'Square150x150Logo.png', 'StoreLogo.png')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "packaging\$name") -Destination $assets
}

$installer = Join-Path $destination "AskPAIGE-Windows-x64-$version-unsigned.msix"
& $packager pack /d $packageInput /p $installer /h SHA256
if ($LASTEXITCODE -ne 0) { throw 'Windows SDK package validation failed.' }
$readback = Join-Path $destination 'msix-readback'
& $packager unpack /p $installer /d $readback
if ($LASTEXITCODE -ne 0) { throw 'Windows SDK could not unpack the generated installer.' }

$manifestReadback = [xml](Get-Content -LiteralPath (Join-Path $readback 'AppxManifest.xml') -Raw)
foreach ($property in @('Name', 'Version', 'Publisher', 'ProcessorArchitecture')) {
    if ($manifestReadback.Package.Identity.$property -cne $manifest.Package.Identity.$property) {
        throw "The package identity changed during packaging: $property."
    }
}

$fileEvidence = Get-ChildItem -LiteralPath $app -File -Recurse |
    Sort-Object FullName | ForEach-Object {
        $relativePath = [IO.Path]::GetRelativePath($app, $_.FullName)
        $readbackFile = Join-Path $readback $relativePath
        $sha = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $readbackSha = (Get-FileHash -LiteralPath $readbackFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($sha -cne $readbackSha) { throw "Package content mismatch: $relativePath." }
        [ordered]@{ path = $relativePath.Replace('\', '/'); bytes = $_.Length; sha256 = $sha }
    }

$artifacts = foreach ($artifact in @($portableZip, $installer, (Join-Path $app 'AskPaige.exe'))) {
    [ordered]@{
        path = [IO.Path]::GetRelativePath($destination, $artifact).Replace('\', '/')
        bytes = (Get-Item -LiteralPath $artifact).Length
        sha256 = (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}
$evidence = [ordered]@{
    packageName = $manifest.Package.Identity.Name
    publisher = $manifest.Package.Identity.Publisher
    packageVersion = $version
    architecture = $manifest.Package.Identity.ProcessorArchitecture
    origin = 'https://ask.paigeagent.ai'
    applicationPath = $ApplicationPath
    sdk = (dotnet --version)
    packageReadback = $true
    signed = $false
    runtimeCheckExitCode = $runtimeExitCode
    artifacts = $artifacts
    payload = @($fileEvidence)
}
$evidence | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $destination 'build-evidence.json') -Encoding utf8
$artifacts | ForEach-Object { Write-Output "$($_.sha256)  $($_.path)" }
