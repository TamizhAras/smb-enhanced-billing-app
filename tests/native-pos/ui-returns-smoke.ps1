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
public static class NativePosReturnsWindow {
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
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  do {
    $process.Refresh()
    if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
      $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
      foreach ($window in $windows) { if ($window.Current.NativeWindowHandle -eq $process.MainWindowHandle.ToInt32()) { return $window } }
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

function Find-WindowContaining([System.Windows.Automation.AutomationElement]$parent, [string]$text, [int]$timeoutSeconds = 10) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  do {
    $elements = $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($element in $elements) { if ($element.Current.Name -like "*$text*") { return $element } }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for a window containing '$text'."
}

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) { $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) { $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($value) }
function Click-Element([System.Windows.Automation.AutomationElement]$element) {
  $point = [System.Windows.Point]::new(0, 0)
  if (-not $element.TryGetClickablePoint([ref]$point)) { throw "Could not locate a clickable point for '$($element.Current.Name)'." }
  [NativePosReturnsWindow]::Click([int]$point.X, [int]$point.Y)
}
function Login-Api { Invoke-RestMethod -Method Post -Uri "$ApiBase/auth/login" -ContentType 'application/json' -Body (@{ username = $Username; password = $Password } | ConvertTo-Json) }

if (-not (Test-Path -LiteralPath $Executable)) { throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first." }
$root = Join-Path ([IO.Path]::GetTempPath()) ('SMB POS Returns UI Test\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$registerName = 'Returns UI Register ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$pin = '864202'
$process = $null
$session = $null
$branchId = $null
$registerId = $null

try {
  $session = Login-Api
  $headers = @{ Authorization = "Bearer $($session.token)" }
  $branches = Invoke-RestMethod -Method Get -Uri "$ApiBase/branches/$($session.user.tenantId)" -Headers $headers
  if ($branches.Count -eq 0) { throw 'No branch is available for returns testing.' }
  $branchId = $branches[0].id
  $before = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $targetItem = @($before.items | Where-Object { $_.kind -ne 'service' -and [double]$_.stock -gt 0 } | Select-Object -First 1)
  if ($targetItem.Count -ne 1) { throw 'No stocked catalog item is available for return testing.' }
  $baselineStock = [double]$targetItem[0].stock

  $env:SMB_POS_UI_ROOT = $root
  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $main = Wait-ProcessWindow $process
  [NativePosReturnsWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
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
  $main = Wait-ProcessWindow $process
  Find-TextContaining $main 'SHIFT CLOSED' | Out-Null

  Invoke-Element (Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Button))
  $open = Find-Element $main 'Open shift' ([System.Windows.Automation.ControlType]::Window)
  Set-Value ($open.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))) '100.00'
  Invoke-Element (Find-Element $open 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'SHIFT OPEN' | Out-Null

  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Work offline' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining $main 'Working offline' | Out-Null
  $buttons = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))
  $product = $buttons | Where-Object { $_.Current.Name -like ($targetItem[0].name + '*') } | Select-Object -First 1
  if ($null -eq $product) { throw "Could not find the stocked item '$($targetItem[0].name)' in the POS catalog." }
  Invoke-Element $product
  Start-Sleep -Milliseconds 250
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Take payment' ([System.Windows.Automation.ControlType]::Button))
  $payment = Find-Element $main 'Payment' ([System.Windows.Automation.ControlType]::Window)
  Click-Element (Find-Element $payment 'Complete sale' ([System.Windows.Automation.ControlType]::Button))
  $history = Find-Element $main 'Register receipts' ([System.Windows.Automation.ControlType]::Window)
  $returnButton = Find-Element $history 'Return item' ([System.Windows.Automation.ControlType]::Button)
  Click-Element $returnButton
  $returnDialog = Find-WindowContaining $main 'Cash return'
  $returnEdit = $returnDialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))
  Set-Value $returnEdit 'Customer return - unopened'
  Click-Element (Find-Element $returnDialog 'Record cash refund' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Cash refund saved' | Out-Null
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Resume sync' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Synced' 20 | Out-Null
  Start-Sleep -Seconds 2

  $afterRefund = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $cashRefunds = @($afterRefund.returns | Where-Object { $_.state -eq 'cash_refunded' })
  $refundedStock = [double](@($afterRefund.items | Where-Object { $_.id -eq $targetItem[0].id })[0].stock)
  if ($cashRefunds.Count -lt 1) { throw 'Receipt-backed cash refund did not reach branch POS data.' }
  if ($refundedStock -ne $baselineStock) { throw "Stock was not restored after the cash refund. Expected $baselineStock, got $refundedStock." }

  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Work offline' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining $main 'Working offline' | Out-Null
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Receipts' ([System.Windows.Automation.ControlType]::Button))
  $history = Find-Element $main 'Register receipts' ([System.Windows.Automation.ControlType]::Window)
  Click-Element (Find-Element $history 'Save return request' ([System.Windows.Automation.ControlType]::Button))
  $requestDialog = Find-Element $main 'Save return request' ([System.Windows.Automation.ControlType]::Window)
  $edits = $requestDialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))
  if ($edits.Count -lt 2) { throw 'Return request form did not expose its receipt and reason fields.' }
  Set-Value $edits[1] 'Customer returned without receipt; manager review required'
  Click-Element (Find-Element $requestDialog 'Save for review' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Return request saved' | Out-Null
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Resume sync' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining (Wait-ProcessWindow $process) 'Synced' 20 | Out-Null
  Start-Sleep -Seconds 2

  $afterRequest = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  if (@($afterRequest.returns | Where-Object { $_.state -eq 'review' }).Count -lt 1) { throw 'Offline return request did not reach branch POS data for review.' }
  $registerId = @($afterRequest.registers | Where-Object { $_.name -eq $registerName })[0].id
  if ([string]::IsNullOrWhiteSpace([string]$registerId)) { throw 'Returns test register was not visible for cleanup.' }
  Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$registerId/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
  $registerId = $null

  Write-Output 'Native POS returns UI smoke passed: cash refund, stock restoration, and offline return request review.'
}
finally {
  if ($null -ne $process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue; $process.WaitForExit() }
  if ($null -ne $session -and $null -ne $branchId) {
    try {
      $cleanup = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
      foreach ($leftover in @($cleanup.registers | Where-Object { $_.name -eq $registerName -and -not $_.revokedAt })) {
        Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$($leftover.id)/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null
      }
    } catch { Write-Warning "Could not revoke returns test register '$registerName': $($_.Exception.Message)" }
  }
  Remove-Item Env:SMB_POS_UI_ROOT -ErrorAction SilentlyContinue
}
