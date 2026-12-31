param([string]$OutputDirectory = (Join-Path $PSScriptRoot 'dist'))

$ErrorActionPreference = 'Stop'
$posCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $posCompiler)) {
    $posCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $posCompiler)) {
    throw 'The Windows .NET Framework C# compiler was not found.'
}

$posOutput = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $posOutput | Out-Null
$posApp = Join-Path $posOutput 'SMB POS.exe'
$posSetup = Join-Path $posOutput 'SMB POS Setup.exe'
$posSource = 'Program.cs', 'Models.cs', 'TillForm.cs', 'ReceiptPrinting.cs', 'RegisterConnection.cs', 'RegisterSetupForm.cs', 'SelfTest.cs' |
    ForEach-Object { Join-Path $PSScriptRoot $_ }

& $posCompiler /nologo /target:winexe /optimize+ /codepage:65001 "/out:$posApp" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll $posSource
if ($LASTEXITCODE -ne 0) { throw 'The POS build failed.' }

$posTest = Start-Process -FilePath $posApp -ArgumentList '--self-test' -PassThru -Wait -WindowStyle Hidden
if ($posTest.ExitCode -ne 0) { throw "POS self-test failed with exit code $($posTest.ExitCode)." }

& $posCompiler /nologo /target:winexe /optimize+ /codepage:65001 "/out:$posSetup" "/resource:$posApp,SmbPos.exe" /reference:System.Windows.Forms.dll /reference:Microsoft.CSharp.dll (Join-Path $PSScriptRoot 'Setup.cs')
if ($LASTEXITCODE -ne 0) { throw 'The installer build failed.' }

$installerTest = Start-Process -FilePath $posSetup -ArgumentList '--self-test' -PassThru -Wait -WindowStyle Hidden
if ($installerTest.ExitCode -ne 0) { throw "Installer package self-test failed with exit code $($installerTest.ExitCode)." }

$appHash = (Get-FileHash -LiteralPath $posApp -Algorithm SHA256).Hash
$setupHash = (Get-FileHash -LiteralPath $posSetup -Algorithm SHA256).Hash
if ((Get-Item -LiteralPath $posApp).Length -lt 1024 -or (Get-Item -LiteralPath $posSetup).Length -lt 1024) {
    throw 'The POS or installer artifact is unexpectedly small.'
}
$appInfo = Get-Item -LiteralPath $posApp
$setupInfo = Get-Item -LiteralPath $posSetup
$manifestPath = Join-Path $posOutput 'build-manifest.json'
$manifest = [ordered]@{
    generatedAt = [DateTime]::UtcNow.ToString('o')
    platform = [Environment]::OSVersion.VersionString
    pos = [ordered]@{
        path = $posApp
        sizeBytes = $appInfo.Length
        sha256 = $appHash
        signature = (Get-AuthenticodeSignature -LiteralPath $posApp).Status.ToString()
    }
    installer = [ordered]@{
        path = $posSetup
        sizeBytes = $setupInfo.Length
        sha256 = $setupHash
        signature = (Get-AuthenticodeSignature -LiteralPath $posSetup).Status.ToString()
    }
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'The POS build manifest was not written.' }

Write-Output "Checkout and receipt self-test passed."
Write-Output "Installer package self-test passed. POS SHA256: $appHash; Setup SHA256: $setupHash"
Write-Output $posApp
Write-Output $posSetup
Write-Output $manifestPath
