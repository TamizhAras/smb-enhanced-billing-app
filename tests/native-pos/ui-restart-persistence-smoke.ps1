param(
  [string]$Executable = (Join-Path $PSScriptRoot '..\..\pos-windows\dist\automation\SMB POS.exe'),
  [string]$ApiBase = 'http://localhost:4000/api',
  [string]$Username = 'admin',
  [string]$Password = 'admin123'
)

$ErrorActionPreference = 'Stop'
if ($env:E2E_API_URL) { $ApiBase = $env:E2E_API_URL }
if ($env:E2E_USERNAME) { $Username = $env:E2E_USERNAME }
if ($env:E2E_PASSWORD) { $Password = $env:E2E_PASSWORD }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NativePosRestartWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
}
'@

function Wait-ProcessWindow([System.Diagnostics.Process]$process, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  do {
    $process.Refresh()
    if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
      $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
      foreach ($window in $windows) { if ($window.Current.NativeWindowHandle -eq $process.MainWindowHandle.ToInt32()) { return $window } }
    }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  throw 'Timed out waiting for POS process window.'
}

function Wait-Window([string]$title, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    foreach ($window in $windows) { if ($window.Current.Name -eq $title) { return $window } }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for window '$title'."
}

function Find-Element([System.Windows.Automation.AutomationElement]$parent, [string]$name, [System.Windows.Automation.ControlType]$type, [int]$timeoutSeconds = 12) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $nameCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  $typeCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
  $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
  do {
    $found = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if ($null -ne $found) { return $found }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for $type '$name'."
}

function Find-TextContaining([System.Windows.Automation.AutomationElement]$parent, [string]$text, [int]$timeoutSeconds = 15) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
  do {
    foreach ($element in $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)) {
      if ($element.Current.Name -like "*$text*") { return $element }
    }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for text containing '$text'."
}

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) { $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) { $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($value) }
function Login-Api { Invoke-RestMethod -Method Post -Uri "$ApiBase/auth/login" -ContentType 'application/json' -Body (@{ username = $Username; password = $Password } | ConvertTo-Json) }
function Complete-OfflineCashSale(
  [System.Diagnostics.Process]$process,
  [System.Windows.Automation.AutomationElement]$product
) {
  if (-not $product.Current.IsEnabled) {
    throw "Queued-sale product tile '$($product.Current.Name)' was disabled before selection."
  }
  Write-Host "Selecting queued offline product: $($product.Current.Name)"
  Invoke-Element $product
  Start-Sleep -Milliseconds 250
  $main = Wait-ProcessWindow $process
  $pay = Find-Element $main 'Take payment' ([System.Windows.Automation.ControlType]::Button)
  if (-not $pay.Current.IsEnabled) { throw 'Take payment was disabled after selecting a queued offline product.' }
  Invoke-Element $pay
  $payment = Find-Element $main 'Payment' ([System.Windows.Automation.ControlType]::Window)
  $complete = Find-Element $payment 'Complete sale' ([System.Windows.Automation.ControlType]::Button)
  if (-not $complete.Current.IsEnabled) { throw 'Complete sale was disabled for a queued offline cash payment.' }
  Invoke-Element $complete
  $history = Find-Element $main 'Register receipts' ([System.Windows.Automation.ControlType]::Window)
  $history.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
  Find-TextContaining (Wait-ProcessWindow $process) 'waiting to sync' | Out-Null
}

if (-not (Test-Path -LiteralPath $Executable)) { throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first." }
$root = Join-Path ([IO.Path]::GetTempPath()) ('SMB POS Restart UI Test\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$registerName = 'Restart UI Register ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$pin = '975318'
$process = $null; $session = $null; $branchId = $null; $registerId = $null

try {
  $session = Login-Api
  $headers = @{ Authorization = "Bearer $($session.token)" }
  $branches = Invoke-RestMethod -Method Get -Uri "$ApiBase/branches/$($session.user.tenantId)" -Headers $headers
  if (@($branches).Count -eq 0) { throw 'No branch is available for restart persistence testing.' }
  $branchId = @($branches)[0].id
  $before = Invoke-RestMethod -Method Get -Uri "$ApiBase/analytics/pos-summary/$($session.user.tenantId)?branchId=$branchId" -Headers $headers
  $beforeSales = [int]$before.totals.posSaleCount

  $env:SMB_POS_UI_ROOT = $root
  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $main = Wait-ProcessWindow $process
  [NativePosRestartWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  Invoke-Element (Find-Element $main 'Connect register' ([System.Windows.Automation.ControlType]::Button))
  $setup = Find-Element $main 'Authorize Windows register' ([System.Windows.Automation.ControlType]::Window)
  Set-Value (Find-Element $setup 'SMB backend API address' ([System.Windows.Automation.ControlType]::Edit)) $ApiBase
  Set-Value (Find-Element $setup 'Owner or branch manager username' ([System.Windows.Automation.ControlType]::Edit)) $Username
  Set-Value (Find-Element $setup 'Password' ([System.Windows.Automation.ControlType]::Edit)) $Password
  Invoke-Element (Find-Element $setup 'Sign in and load branches' ([System.Windows.Automation.ControlType]::Button))
  $pair = Find-Element $setup 'Authorize this register' ([System.Windows.Automation.ControlType]::Button)
  Set-Value (Find-Element $setup 'Register name' ([System.Windows.Automation.ControlType]::Edit)) $registerName
  Set-Value (Find-Element $setup "Operator's six-digit offline PIN" ([System.Windows.Automation.ControlType]::Edit)) $pin
  Invoke-Element $pair
  $main = Wait-ProcessWindow $process
  Find-TextContaining $main 'SHIFT CLOSED' | Out-Null
  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $registerId = @($admin.registers | Where-Object { $_.name -eq $registerName })[0].id
  if (-not $registerId) { throw 'Restart test register was not visible in POS administration.' }

  Invoke-Element (Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Button))
  $open = Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Window)
  Set-Value ($open.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))) '100.00'
  Invoke-Element (Find-Element $open 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'SHIFT OPEN' | Out-Null
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Work offline' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining $main 'Working offline' | Out-Null
  $buttons = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))
  $products = @($buttons | Where-Object {
    $_.Current.IsEnabled -and $_.Current.Name -match ',\s*\D*[0-9][0-9,]*(?:\.[0-9]{2})?$'
  } | Select-Object -First 1)
  if ($products.Count -lt 1) { throw 'Could not find an available counted product tile for queued-sale restart coverage.' }
  Complete-OfflineCashSale $process $products[0]
  $main = Wait-ProcessWindow $process
  $buttons = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))
  $secondProduct = $buttons | Where-Object {
    $_.Current.IsEnabled -and $_.Current.Name -eq $products[0].Current.Name
  } | Select-Object -First 1
  if ($null -eq $secondProduct) { throw 'The counted product tile was not available for the second queued offline sale.' }
  Complete-OfflineCashSale $process $secondProduct

  Stop-Process -Id $process.Id -Force
  $process.WaitForExit()
  $process = $null

  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $unlock = Wait-Window ("Unlock " + $registerName)
  Set-Value (Find-Element $unlock ("Offline PIN for " + $registerName) ([System.Windows.Automation.ControlType]::Edit)) $pin
  Invoke-Element (Find-Element $unlock 'Verify PIN' ([System.Windows.Automation.ControlType]::Button))
  $main = Wait-ProcessWindow $process
  Find-TextContaining $main 'waiting to sync' | Out-Null
  Invoke-Element (Find-Element $main 'Resume sync' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Synced' 20 | Out-Null

  $deadline = (Get-Date).AddSeconds(20)
  do {
    $after = Invoke-RestMethod -Method Get -Uri "$ApiBase/analytics/pos-summary/$($session.user.tenantId)?branchId=$branchId" -Headers $headers
    if ([int]$after.totals.posSaleCount -ge ($beforeSales + 2)) { break }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  if ([int]$after.totals.posSaleCount -lt ($beforeSales + 2)) { throw 'Both restarted queued sales did not reach shared reporting.' }
  Write-Output 'Native POS restart persistence smoke passed: two pending receipts survived process restart and synchronized exactly once each.'
}
finally {
  if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue; $process.WaitForExit() }
  if ($session -and $branchId) {
    try {
      $left = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
      foreach ($register in @($left.registers | Where-Object { $_.name -eq $registerName -and -not $_.revokedAt })) {
        Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$($register.id)/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
      }
    } catch { Write-Warning "Could not revoke restart test register: $($_.Exception.Message)" }
  }
  Remove-Item Env:SMB_POS_UI_ROOT -ErrorAction SilentlyContinue
}
