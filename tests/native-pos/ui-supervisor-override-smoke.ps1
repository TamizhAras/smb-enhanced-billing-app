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
public static class NativePosSupervisorWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
}
'@

function Wait-Window([string]$title, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Subtree, $condition)
    foreach ($window in $windows) { if ($window.Current.Name -eq $title) { return $window } }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  try {
    $allWindows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    Write-Warning ("Native POS windows at timeout: " + (($allWindows | ForEach-Object { $_.Current.Name }) -join ' | '))
  } catch { }
  throw "Timed out waiting for window '$title'."
}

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
  do {
    $found = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition))
    if ($null -ne $found) { return $found }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for $controlType '$name'."
}

function Find-ElementContaining([System.Windows.Automation.AutomationElement]$parent, [string]$text, [System.Windows.Automation.ControlType]$controlType, [int]$timeoutSeconds = 10) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $typeCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $controlType)
  do {
    $elements = $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, $typeCondition)
    foreach ($element in $elements) { if ($element.Current.Name -like "*$text*") { return $element } }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for $controlType containing '$text'."
}

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) {
  $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) {
  $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($value)
}

function Select-ComboValue([System.Windows.Automation.AutomationElement]$combo, [string]$match) {
  try { $combo.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() } catch { }
  $itemType = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
  $deadline = (Get-Date).AddSeconds(10)
  do {
    foreach ($root in @($combo, [System.Windows.Automation.AutomationElement]::RootElement)) {
      $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $itemType)
      foreach ($item in $items) {
        if ($item.Current.Name -like "*$match*") {
          $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
          return
        }
      }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  try {
    $allItems = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $itemType)
    Write-Warning ("Combo item names: " + (($allItems | ForEach-Object { $_.Current.Name }) -join ' | '))
  } catch { }
  throw "Could not select combo value '$match'."
}

function Login-Api {
  Invoke-RestMethod -Method Post -Uri "$ApiBase/auth/login" -ContentType 'application/json' -Body (@{ username = $Username; password = $Password } | ConvertTo-Json)
}

if (-not (Test-Path -LiteralPath $Executable)) { throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first." }

$root = Join-Path ([IO.Path]::GetTempPath()) ('SMB POS Supervisor UI Test\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$registerName = 'Supervisor UI Register ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$operatorPin = '246810'
$approvalPin = '135790'
$staffUsername = 'native_cashier_' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$staffPassword = 'Temp12345!'
$staffName = 'Native cashier ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$movementReason = 'Supervisor-approved physical stock override'
$process = $null; $session = $null; $branchId = $null; $registerId = $null; $staffId = $null; $stockItemId = $null; $baselineStock = $null

try {
  $session = Login-Api
  $headers = @{ Authorization = "Bearer $($session.token)" }
  $branches = Invoke-RestMethod -Method Get -Uri "$ApiBase/branches/$($session.user.tenantId)" -Headers $headers
  if ($branches.Count -eq 0) { throw 'No branch is available for supervisor coverage.' }
  $branchId = ($branches | Select-Object -First 1).id
  $staff = Invoke-RestMethod -Method Post -Uri "$ApiBase/users" -Headers $headers -ContentType 'application/json' -Body (@{
    branchId = $branchId; username = $staffUsername; name = $staffName;
    email = "$staffUsername@example.invalid"; password = $staffPassword; role = 'staff'
  } | ConvertTo-Json)
  $staffId = $staff.id
  if (-not $staffId) { throw 'Could not create the isolated cashier fixture.' }
  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $item = @($admin.items | Where-Object { $_.kind -eq 'counted' -and [double]$_.stock -gt 0 -and [int]$_.priceMinor -gt 0 })[0]
  if ($null -eq $item) { throw 'A stocked counted POS item is required for supervisor override coverage.' }
  $stockItemId = $item.id; $baselineStock = [double]$item.stock
  Invoke-RestMethod -Method Post -Uri "$ApiBase/pos/branches/$branchId/stock/$stockItemId" -Headers $headers -ContentType 'application/json' -Body (@{ quantityMilli = 0; kind = 'count'; reason = 'Supervisor UI override fixture' } | ConvertTo-Json) | Out-Null

  $env:SMB_POS_UI_ROOT = $root
  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $main = Wait-ProcessWindow $process
  [NativePosSupervisorWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  Invoke-Element (Find-Element $main 'Connect register' ([System.Windows.Automation.ControlType]::Button))
  $setup = Find-Element $main 'Authorize Windows register' ([System.Windows.Automation.ControlType]::Window)
  Set-Value (Find-Element $setup 'SMB backend API address' ([System.Windows.Automation.ControlType]::Edit)) $ApiBase
  Set-Value (Find-Element $setup 'Owner or branch manager username' ([System.Windows.Automation.ControlType]::Edit)) $Username
  Set-Value (Find-Element $setup 'Password' ([System.Windows.Automation.ControlType]::Edit)) $Password
  Invoke-Element (Find-Element $setup 'Sign in and load branches' ([System.Windows.Automation.ControlType]::Button))
  $operators = Find-Element $setup 'Cashier or manager assigned to this register' ([System.Windows.Automation.ControlType]::ComboBox)
  Select-ComboValue $operators $staffName
  Set-Value (Find-Element $setup 'Register name' ([System.Windows.Automation.ControlType]::Edit)) $registerName
  Set-Value (Find-Element $setup "Operator's six-digit offline PIN" ([System.Windows.Automation.ControlType]::Edit)) $operatorPin
  Set-Value (Find-Element $setup "Manager's six-digit override PIN (for a cashier register)" ([System.Windows.Automation.ControlType]::Edit)) $approvalPin
  Invoke-Element (Find-Element $setup 'Authorize this register' ([System.Windows.Automation.ControlType]::Button))
  Start-Sleep -Seconds 2
  $main = Wait-ProcessWindow $process
  [NativePosSupervisorWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $registerId = @($admin.registers | Where-Object { $_.name -eq $registerName })[0].id
  if (-not $registerId) { throw 'Supervisor test register was not created.' }

  $stockButton = Find-ElementContaining $main $item.name ([System.Windows.Automation.ControlType]::Button)
  Invoke-Element $stockButton
  Start-Sleep -Seconds 1
  $override = Wait-Window 'Stock override'
  Invoke-Element (Find-Element $override 'Yes' ([System.Windows.Automation.ControlType]::Button))
  $unlock = Wait-Window ("Unlock " + $registerName)
  Set-Value (Find-ElementContaining $unlock 'Manager PIN for' ([System.Windows.Automation.ControlType]::Edit)) $approvalPin
  Invoke-Element (Find-Element $unlock 'Verify PIN' ([System.Windows.Automation.ControlType]::Button))
  $reason = Wait-Window 'Approve stock override'
  $reasonEdit = $reason.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit))
  Set-Value $reasonEdit $movementReason
  Invoke-Element (Find-Element $reason 'Confirm' ([System.Windows.Automation.ControlType]::Button))
  Find-ElementContaining $main 'Current sale' ([System.Windows.Automation.ControlType]::Text) | Out-Null
  Write-Output 'Native POS supervisor UI smoke passed: cashier register pairing, supervisor PIN, and stock override reason.'
}
finally {
  if ($null -ne $process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue; $process.WaitForExit() }
  if ($null -ne $session -and $null -ne $branchId -and $null -ne $stockItemId -and $null -ne $baselineStock) {
    try { Invoke-RestMethod -Method Post -Uri "$ApiBase/pos/branches/$branchId/stock/$stockItemId" -Headers $headers -ContentType 'application/json' -Body (@{ quantityMilli = [int]($baselineStock * 1000); kind = 'count'; reason = 'Restore supervisor UI fixture stock' } | ConvertTo-Json) | Out-Null } catch { Write-Warning "Could not restore supervisor fixture stock: $($_.Exception.Message)" }
  }
  if ($null -ne $session -and $null -ne $branchId) {
    try {
      $cleanup = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
      foreach ($leftover in @($cleanup.registers | Where-Object { $_.name -eq $registerName -and -not $_.revokedAt })) { Invoke-RestMethod -Method Patch -Uri "$ApiBase/pos/branches/$branchId/registers/$($leftover.id)/revoke" -Headers $headers -ContentType 'application/json' -Body '{}' | Out-Null }
    } catch { Write-Warning "Could not revoke supervisor test register: $($_.Exception.Message)" }
  }
  if ($null -ne $staffId -and $null -ne $registerId -and $null -ne $session) {
    try {
      & node (Join-Path $PSScriptRoot 'cleanup-supervisor-fixture.mjs') $session.user.tenantId $staffId $registerId $movementReason
      if ($LASTEXITCODE -ne 0) { throw "Cleanup helper exited with $LASTEXITCODE." }
    } catch { Write-Warning "Could not remove cashier supervisor fixture '$staffUsername': $($_.Exception.Message)" }
  }
  elseif ($null -ne $staffId -and $null -ne $session) {
    try { Invoke-RestMethod -Method Delete -Uri "$ApiBase/users/$staffId" -Headers $headers | Out-Null }
    catch { Write-Warning "Could not remove pre-pair cashier fixture '$staffUsername': $($_.Exception.Message)" }
  }
  Remove-Item Env:SMB_POS_UI_ROOT -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
