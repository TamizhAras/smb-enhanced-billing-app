param(
  [string]$K6Path = $env:K6_BIN
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($K6Path)) {
  $resolved = Get-Command k6 -ErrorAction SilentlyContinue
  if ($null -ne $resolved) { $K6Path = $resolved.Source }
}

if ([string]::IsNullOrWhiteSpace($K6Path) -or -not (Test-Path -LiteralPath $K6Path)) {
  throw 'k6 was not found. Install k6 in the performance environment or set K6_BIN to the executable path.'
}

$scriptPath = Join-Path $PSScriptRoot 'read-only-load.k6.js'
& $K6Path run $scriptPath
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
