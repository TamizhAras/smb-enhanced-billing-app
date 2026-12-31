param(
  [string]$Executable = (Join-Path $PSScriptRoot '..\..\pos-windows\dist\automation\SMB POS.exe'),
  [string]$ApiBase = 'http://localhost:4000/api',
  [string]$Username = 'admin',
  [string]$Password = 'admin123'
)

$ErrorActionPreference = 'Stop'
if (-not [string]::IsNullOrWhiteSpace($env:E2E_API_URL)) { $ApiBase = $env:E2E_API_URL }
if (-not [string]::IsNullOrWhiteSpace($env:E2E_USERNAME)) { $Username = $env:E2E_USERNAME }
if (-not [string]::IsNullOrWhiteSpace($env:E2E_PASSWORD)) { $Password = $env:E2E_PASSWORD }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NativePosOfflineWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
  [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
}
'@

function Wait-ProcessWindow([System.Diagnostics.Process]$process, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $process.Refresh()
    if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
      $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
      foreach ($window in $windows) {
        if ($window.Current.NativeWindowHandle -eq $process.MainWindowHandle.ToInt32()) { return $window }
      }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw 'Timed out waiting for the native POS process window.'
}

function Find-Element([System.Windows.Automation.AutomationElement]$parent, [string]$name, [System.Windows.Automation.ControlType]$controlType, [int]$timeoutSeconds = 10) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $nameCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  $typeCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $controlType)
  $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
  do {
    $found = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if ($null -ne $found) { return $found }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for $controlType '$name'."
}

function Wait-WindowByName([string]$name, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
      [System.Windows.Automation.TreeScope]::Subtree, $condition)
    foreach ($window in $windows) {
      if ($window.Current.Name -eq $name) { return $window }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for window '$name'."
}

function Find-TextContaining([System.Windows.Automation.AutomationElement]$parent, [string]$text, [int]$timeoutSeconds = 10) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
  do {
    $elements = $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($element in $elements) { if ($element.Current.Name -like "*$text*") { return $element } }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for text containing '$text'."
}

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) {
  $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Click-Element([System.Windows.Automation.AutomationElement]$element) {
  $point = [System.Windows.Point]::new(0, 0)
  if (-not $element.TryGetClickablePoint([ref]$point)) { throw "Could not locate a clickable point for '$($element.Current.Name)'." }
  [NativePosOfflineWindow]::Click([int]$point.X, [int]$point.Y)
}

function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) {
  $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($value)
}

function Record-CashMovement(
  [System.Windows.Automation.AutomationElement]$main,
  [string]$direction,
  [string]$amount,
  [string]$reason
) {
  Invoke-Element (Find-Element $main 'Shift' ([System.Windows.Automation.ControlType]::Button))
  $current = Wait-WindowByName 'Current shift'
  Invoke-Element (Find-Element $current 'Record cash in / out' ([System.Windows.Automation.ControlType]::Button))
  $movement = Wait-WindowByName 'Cash movement'
  Invoke-Element (Find-Element $movement $direction ([System.Windows.Automation.ControlType]::Button))
  $record = Wait-WindowByName 'Record movement'
  $edits = @($record.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit)))
  if ($edits.Count -lt 2) { throw "The $direction dialog did not expose amount and reason inputs." }
  Set-Value $edits[0] $amount
  Set-Value $edits[1] $reason
  Invoke-Element (Find-Element $record 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Start-Sleep -Milliseconds 250
}

function Login-Api {
  Invoke-RestMethod -Method Post -Uri "$ApiBase/auth/login" -ContentType 'application/json' -Body (@{ username = $Username; password = $Password } | ConvertTo-Json)
}

function Get-Summary($session, [string]$branchId) {
  Invoke-RestMethod -Method Get -Uri "$ApiBase/analytics/pos-summary/$($session.user.tenantId)?branchId=$branchId" -Headers @{ Authorization = "Bearer $($session.token)" }
}

if (-not (Test-Path -LiteralPath $Executable)) { throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first." }

$root = Join-Path ([IO.Path]::GetTempPath()) ('SMB POS Offline UI Test\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$registerName = 'Offline UI Register ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$pin = '135790'
$process = $null
$session = $null
$branchId = $null
$registerId = $null

try {
  $session = Login-Api
  $headers = @{ Authorization = "Bearer $($session.token)" }
  $branches = Invoke-RestMethod -Method Get -Uri "$ApiBase/branches/$($session.user.tenantId)" -Headers $headers
  if ($branches.Count -eq 0) { throw 'No branch is available for offline POS testing.' }
  $branchId = $branches[0].id
  $baseline = Get-Summary $session $branchId
  $baselineSales = [int]$baseline.totals.posSaleCount
  $baselineShifts = [int]$baseline.totals.shiftCount

  $env:SMB_POS_UI_ROOT = $root
  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $main = Wait-ProcessWindow $process
  [NativePosOfflineWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  Invoke-Element (Find-Element $main 'Connect register' ([System.Windows.Automation.ControlType]::Button))
  $setup = Find-Element $main 'Authorize Windows register' ([System.Windows.Automation.ControlType]::Window)
  Set-Value (Find-Element $setup 'SMB backend API address' ([System.Windows.Automation.ControlType]::Edit)) $ApiBase
  Set-Value (Find-Element $setup 'Owner or branch manager username' ([System.Windows.Automation.ControlType]::Edit)) $Username
  Set-Value (Find-Element $setup 'Password' ([System.Windows.Automation.ControlType]::Edit)) $Password
  Invoke-Element (Find-Element $setup 'Sign in and load branches' ([System.Windows.Automation.ControlType]::Button))
  $pair = Find-Element $setup 'Authorize this register' ([System.Windows.Automation.ControlType]::Button)
  $pairDeadline = (Get-Date).AddSeconds(15)
  do { if ($pair.Current.IsEnabled) { break }; Start-Sleep -Milliseconds 250 } while ((Get-Date) -lt $pairDeadline)
  Set-Value (Find-Element $setup 'Register name' ([System.Windows.Automation.ControlType]::Edit)) $registerName
  Set-Value (Find-Element $setup "Operator's six-digit offline PIN" ([System.Windows.Automation.ControlType]::Edit)) $pin
  Invoke-Element $pair
  Find-TextContaining (Wait-ProcessWindow $process) 'SHIFT CLOSED' | Out-Null

  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Button))
  $open = Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Window)
  $openInput = $open.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))
  Set-Value $openInput '100.00'
  Invoke-Element (Find-Element $open 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'SHIFT OPEN' | Out-Null

  $main = Wait-ProcessWindow $process
  Record-CashMovement $main 'Cash in' '20.00' 'Drawer top-up for native shift test'
  Record-CashMovement $main 'Cash out' '5.00' 'Petty cash for native shift test'
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Work offline' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining $main 'Working offline' | Out-Null

  $buttons = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))
  $product = $buttons | Where-Object { $_.Current.Name -match ',\s*\D*[0-9][0-9,]*(?:\.[0-9]{2})?$' } | Select-Object -First 1
  if ($null -eq $product) { throw 'Could not find an available catalog product tile while offline.' }
  $priceMatch = [regex]::Match($product.Current.Name, ',\s*\D*([0-9][0-9,]*(?:\.[0-9]{2})?)$')
  if (-not $priceMatch.Success) { throw "Could not read the selected product price from '$($product.Current.Name)'." }
  $salePrice = [decimal]::Parse(($priceMatch.Groups[1].Value -replace ',', ''), [Globalization.CultureInfo]::InvariantCulture)
  Invoke-Element $product
  Start-Sleep -Milliseconds 250
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Take payment' ([System.Windows.Automation.ControlType]::Button))
  $payment = Find-Element $main 'Payment' ([System.Windows.Automation.ControlType]::Window)
  Click-Element (Find-Element $payment 'Complete sale' ([System.Windows.Automation.ControlType]::Button))
  $history = Find-Element $main 'Register receipts' ([System.Windows.Automation.ControlType]::Window)
  $history.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
  Find-TextContaining (Wait-ProcessWindow $process) 'waiting to sync' | Out-Null

  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Resume sync' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Synced' 20 | Out-Null

  $deadline = (Get-Date).AddSeconds(20)
  do {
    $afterSale = Get-Summary $session $branchId
    if ([int]$afterSale.totals.posSaleCount -gt $baselineSales) { break }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  if ([int]$afterSale.totals.posSaleCount -le $baselineSales) { throw 'Offline sale did not reach the shared POS reporting summary after sync.' }

  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Shift' ([System.Windows.Automation.ControlType]::Button))
  $current = Find-Element $main 'Current shift' ([System.Windows.Automation.ControlType]::Window)
  Invoke-Element (Find-Element $current 'Close shift' ([System.Windows.Automation.ControlType]::Button))
  $close = Find-Element $main 'Close shift' ([System.Windows.Automation.ControlType]::Window)
  $closeInput = $close.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))
  Set-Value $closeInput (100 + 20 - 5 + $salePrice).ToString('0.00', [Globalization.CultureInfo]::InvariantCulture)
  Invoke-Element (Find-Element $close 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Shift closed' | Out-Null
  Start-Sleep -Seconds 2

  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $created = @($admin.registers | Where-Object { $_.name -eq $registerName })
  if ($created.Count -ne 1) { throw "Offline test register '$registerName' was not visible in POS admin data." }
  $registerId = $created[0].id
  if (@($admin.shifts).Count -le $baselineShifts) { throw 'Closed shift did not reach the branch POS admin data.' }
  $shiftPayload = @($admin.shifts)[0].payload
  if ([int]$shiftPayload.cashAdjustmentsMinor -ne 1500) { throw 'Cash-in/cash-out adjustment total was not synchronized correctly.' }
  $movementReasons = @($shiftPayload.movements | ForEach-Object { $_.reason })
  if (-not ($movementReasons -contains 'Drawer top-up for native shift test') -or
      -not ($movementReasons -contains 'Petty cash for native shift test')) {
    throw 'Cash movement reasons were not preserved in the synchronized shift payload.'
  }

  Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$registerId/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
  $registerId = $null

  Write-Output 'Native POS offline UI smoke passed: shift open, cash in/out, offline sale, sync recovery, and shift close.'
}
finally {
  if ($null -ne $process -and -not $process.HasExited) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    $process.WaitForExit()
  }
  if ($null -ne $session -and $null -ne $branchId) {
    try {
      $cleanup = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
      foreach ($leftover in @($cleanup.registers | Where-Object { $_.name -eq $registerName -and -not $_.revokedAt })) {
        Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$($leftover.id)/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
      }
    } catch { Write-Warning "Could not revoke test register '$registerName': $($_.Exception.Message)" }
  }
  Remove-Item Env:SMB_POS_UI_ROOT -ErrorAction SilentlyContinue
}
