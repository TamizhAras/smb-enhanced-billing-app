$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Push-Location $repo
try {
  $suites = @(
    'test:pos:self-test',
    'test:pos:ui-smoke',
    'test:pos:register-ui-smoke',
    'test:pos:offline-ui-smoke',
    'test:pos:returns-ui-smoke',
    'test:pos:supervisor-ui-smoke',
    'test:pos:restart-smoke',
    'test:pos:lost-response-smoke',
    'test:pos:storage-permission-smoke'
  )

  foreach ($suite in $suites) {
    Write-Host "Running $suite"
    & npm.cmd run $suite
    if ($LASTEXITCODE -ne 0) {
      throw "$suite failed with exit code $LASTEXITCODE."
    }
  }

  Write-Output 'Native POS regression gate passed: self-test, training, register, offline shift, returns, supervisor override, restart persistence, lost-response retry, and ACL-denied storage handling.'
}
finally {
  Pop-Location
}
