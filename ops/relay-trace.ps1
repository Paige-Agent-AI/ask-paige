#requires -Version 7.5
$store = 'C:\Users\tonig\AppData\Local\PaigeFounderConnection'
$relay = "$store\FounderRelay-v2.ps1"
$app   = 'C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe'
$helper = (Get-FileHash -LiteralPath $relay).Hash
$appHash = (Get-FileHash -LiteralPath $app).Hash
$arn = (aws sts get-caller-identity --profile paige-cloud --region us-east-2 --output json --query Arn --no-cli-pager | ConvertFrom-Json)
$caller = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($arn))).ToUpperInvariant()

Write-Host "digests: helper=$($helper.Substring(0,16)) app=$($appHash.Substring(0,16)) caller=$($caller.Substring(0,16))"
Write-Host ""

# Dot-sourcing defines the functions and returns before the main body (line 154).
. $relay -ApprovedHelper $helper -CallerArnSha256 $caller -ApprovedApp $appHash

$steps = [ordered]@{
    'OwnerFiles' = { OwnerFiles }
    'Tools'      = { Tools }
    'ReadAnchor' = { ReadAnchor }
    'Caller'     = { Caller }
    "Cli ssm ENABLED" = { (Cli @('ssm','get-parameter','--name','/paige/founder/v2/ENABLED')).Parameter.Value }
    "Cli ec2 describe" = { (Cli @('ec2','describe-instances','--instance-ids','i-0921992da2771dae0','--query','Reservations[0].Instances[0].State.Name')).Trim('"') }
    'IsOpen'     = { IsOpen }
    'Occupied'   = { Occupied }
}
foreach ($k in $steps.Keys) {
    try {
        $v = & $steps[$k]
        Write-Host ("  {0,-22} OK   {1}" -f $k, ($v | Out-String).Trim().Substring(0, [Math]::Min(40, ($v | Out-String).Trim().Length)))
    } catch {
        Write-Host ("  {0,-22} FAIL {1}" -f $k, $_.Exception.Message)
        Write-Host ("       at: {0}" -f ($_.ScriptStackTrace -split "`n")[0..2] -join ' | ')
    }
}
