param(
  [string]$ApiBase = $(if ($env:PLAYWRIGHT_API_URL) { $env:PLAYWRIGHT_API_URL } else { 'http://127.0.0.1:4000' })
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$posRoot = Join-Path $root 'pos-windows'
$runId = 'lost-response-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + ([guid]::NewGuid().ToString('N').Substring(0, 8))
$runDir = Join-Path $root ('test-results\' + $runId)
$null = New-Item -ItemType Directory -Force -Path $runDir
$events = Join-Path $runDir 'events.json'
$proxyPort = 45441
$proxy = $null
$registerName = 'Windows reconnect QA ' + $runId

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework C# compiler was not found.' }

$oldApi = $env:POS_QA_API; $oldUpstream = $env:POS_QA_UPSTREAM; $oldEvents = $env:POS_QA_EVENTS
$oldPort = $env:POS_QA_PROXY_PORT; $oldRun = $env:QE_RUN_DIR; $oldUser = $env:POS_QA_USERNAME; $oldPassword = $env:QE_TEST_PASSWORD; $oldName = $env:POS_QA_REGISTER_NAME; $oldBranch = $env:POS_QA_BRANCH_ID
try {
  $env:POS_QA_UPSTREAM = $ApiBase
  $env:POS_QA_PROXY_PORT = [string]$proxyPort
  $env:POS_QA_EVENTS = $events
  $env:POS_QA_API = "http://127.0.0.1:$proxyPort/api"
  $env:QE_RUN_DIR = $runDir
  $env:POS_QA_USERNAME = if ($env:E2E_USERNAME) { $env:E2E_USERNAME } else { 'admin' }
  $env:QE_TEST_PASSWORD = if ($env:E2E_PASSWORD) { $env:E2E_PASSWORD } else { 'admin123' }
  $env:POS_QA_REGISTER_NAME = $registerName

  $loginBody = @{ username = $env:POS_QA_USERNAME; password = $env:QE_TEST_PASSWORD } | ConvertTo-Json
  $fixtureLogin = Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + '/api/auth/login') -Method Post -ContentType 'application/json' -Body $loginBody
  $fixtureHeaders = @{ Authorization = "Bearer $($fixtureLogin.token)" }
  $fixtureBranches = Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + "/api/branches/$($fixtureLogin.user.tenantId)") -Headers $fixtureHeaders
  $selectedBranch = $null
  foreach ($branch in @($fixtureBranches)) {
    try {
      $branchAdmin = Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + "/api/pos/branches/$($branch.id)/admin") -Headers $fixtureHeaders
      if (@($branchAdmin.items | Where-Object { $_.kind -ne 'service' -and [decimal]$_.stock -gt 0 }).Count -gt 0) { $selectedBranch = $branch; break }
    } catch { }
  }
  if (-not $selectedBranch) { throw 'No branch with a stocked POS item was found for lost-response coverage.' }
  $env:POS_QA_BRANCH_ID = $selectedBranch.id

  $proxy = Start-Process -FilePath 'node' -ArgumentList (Join-Path $PSScriptRoot 'lost-response-proxy.mjs') -PassThru -WindowStyle Hidden
  $ready = $false
  for ($i = 0; $i -lt 50 -and -not $ready; $i++) {
    try { $ready = (Test-NetConnection -ComputerName 127.0.0.1 -Port $proxyPort -WarningAction SilentlyContinue).TcpTestSucceeded } catch { $ready = $false }
    if (-not $ready) { Start-Sleep -Milliseconds 100 }
  }
  if (-not $ready) { throw 'Lost-response proxy did not start.' }

  $sources = @('Program.cs','Models.cs','TillForm.cs','ReceiptPrinting.cs','RegisterConnection.cs','RegisterSetupForm.cs','SelfTest.cs') | ForEach-Object { Join-Path $posRoot $_ }
  $sources += Join-Path $PSScriptRoot 'NativeReconnectChecks.cs'
  $exe = Join-Path $runDir 'Native reconnect QA.exe'
  & $compiler /nologo /target:exe /main:SyncQa /optimize+ /codepage:65001 "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll /reference:System.Security.dll $sources
  if ($LASTEXITCODE -ne 0) { throw 'Native lost-response QA harness compilation failed.' }
  & $exe
  if ($LASTEXITCODE -ne 0) { throw "Native lost-response QA harness failed with exit code $LASTEXITCODE." }
  if (-not (Test-Path -LiteralPath $events)) { throw 'Lost-response event evidence was not written.' }
  $eventData = Get-Content -Raw -LiteralPath $events | ConvertFrom-Json
  if (-not ($eventData | Where-Object { $_.droppedAfterUpstreamAcknowledgement -eq $true })) { throw 'Evidence did not record a dropped acknowledgement after upstream commit.' }
  if (-not ($eventData | Where-Object { $_.outcome.duplicate -eq $true })) { throw 'Evidence did not record an idempotent duplicate retry.' }
  Write-Output "Lost-response native smoke passed. Evidence: $events"
}
finally {
  if ($proxy) { Stop-Process -Id $proxy.Id -Force -ErrorAction SilentlyContinue }
  try {
    $loginBody = @{ username = $env:POS_QA_USERNAME; password = $env:QE_TEST_PASSWORD } | ConvertTo-Json
    $login = Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + '/api/auth/login') -Method Post -ContentType 'application/json' -Body $loginBody
    $headers = @{ Authorization = "Bearer $($login.token)" }
    $cleanupBranch = if ($env:POS_QA_BRANCH_ID) { $env:POS_QA_BRANCH_ID } else { $login.user.branchId }
    $admin = Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + "/api/pos/branches/$cleanupBranch/admin") -Headers $headers
    foreach ($register in @($admin.registers | Where-Object { $_.name -eq $registerName -and -not $_.revokedAt })) {
      Invoke-RestMethod -Uri ($ApiBase.TrimEnd('/') + "/api/pos/branches/$cleanupBranch/registers/$($register.id)/revoke") -Method Patch -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
    }
  } catch { Write-Warning "Register cleanup could not be confirmed: $($_.Exception.Message)" }
  foreach ($name in @('POS_QA_API','POS_QA_UPSTREAM','POS_QA_EVENTS','POS_QA_PROXY_PORT','QE_RUN_DIR','POS_QA_USERNAME','QE_TEST_PASSWORD','POS_QA_REGISTER_NAME','POS_QA_BRANCH_ID')) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  if ($oldApi) { $env:POS_QA_API = $oldApi }; if ($oldUpstream) { $env:POS_QA_UPSTREAM = $oldUpstream }; if ($oldEvents) { $env:POS_QA_EVENTS = $oldEvents }; if ($oldPort) { $env:POS_QA_PROXY_PORT = $oldPort }; if ($oldRun) { $env:QE_RUN_DIR = $oldRun }; if ($oldUser) { $env:POS_QA_USERNAME = $oldUser }; if ($oldPassword) { $env:QE_TEST_PASSWORD = $oldPassword }; if ($oldName) { $env:POS_QA_REGISTER_NAME = $oldName }
  if ($oldBranch) { $env:POS_QA_BRANCH_ID = $oldBranch }
}
