param(
  [string]$Artifact = (Join-Path $PSScriptRoot '..\..\pos-windows\dist\automation\SMB POS Setup.exe'),
  [switch]$AllowUnsigned
)

$ErrorActionPreference = 'Stop'
$resolvedArtifact = [IO.Path]::GetFullPath($Artifact)
if (-not (Test-Path -LiteralPath $resolvedArtifact -PathType Leaf)) {
  throw "Installer artifact was not found at '$resolvedArtifact'."
}

$signature = Get-AuthenticodeSignature -LiteralPath $resolvedArtifact
$subject = if ($null -ne $signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { 'none' }
Write-Output "Installer signature status: $($signature.Status)"
Write-Output "Installer signer: $subject"

if ($signature.Status -eq 'NotSigned') {
  if ($AllowUnsigned) {
    Write-Warning 'Unsigned development artifact accepted because -AllowUnsigned was supplied.'
    exit 0
  }
  throw 'Installer is unsigned. Supply a publisher-signed artifact for release validation.'
}

if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate) {
  throw "Installer signature is not trusted or valid: $($signature.Status)."
}

Write-Output 'Installer publisher-signature smoke passed.'
