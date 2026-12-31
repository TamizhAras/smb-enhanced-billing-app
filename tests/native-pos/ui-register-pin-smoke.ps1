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
public static class NativePosRegisterWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
}
'@

function Wait-Window([string]$title, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $windowCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Subtree, $windowCondition)
    foreach ($window in $windows) {
      if ($window.Current.Name -eq $title) { return $window }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for window '$title'."
}

function Wait-ProcessWindow([System.Diagnostics.Process]$process, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $windowCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $process.Refresh()
    if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
      $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
        [System.Windows.Automation.TreeScope]::Children, $windowCondition)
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
  $nameCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::NameProperty, $name)
  $typeCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $controlType)
  $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
  do {
    $found = $parent.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if ($null -ne $found) { return $found }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for $controlType '$name'."
}

function Wait-Enabled([System.Windows.Automation.AutomationElement]$parent, [string]$name, [System.Windows.Automation.ControlType]$controlType) {
  $deadline = (Get-Date).AddSeconds(15)
  do {
    $element = Find-Element $parent $name $controlType 2
    if ($element.Current.IsEnabled) { return $element }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for enabled $controlType '$name'."
}

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) {
  $pattern = $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $pattern.Invoke()
}

function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) {
  $pattern = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $pattern.SetValue($value)
}

function Find-TextContaining([System.Windows.Automation.AutomationElement]$parent, [string]$text, [int]$timeoutSeconds = 10) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Text)
  do {
    $elements = $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($element in $elements) {
      if ($element.Current.Name -like "*$text*") { return $element }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for text containing '$text'."
}

function Login-Api {
  $body = @{ username = $Username; password = $Password } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "$ApiBase/auth/login" -ContentType 'application/json' -Body $body
}

if (-not (Test-Path -LiteralPath $Executable)) {
  throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first."
}

$root = Join-Path ([IO.Path]::GetTempPath()) ('SMB POS Register UI Test\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$registerName = 'UI Register ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
$pin = '246810'
$process = $null
$session = $null
$branchId = $null
$registerId = $null

try {
  $session = Login-Api
  $headers = @{ Authorization = "Bearer $($session.token)" }
  $branches = Invoke-RestMethod -Method Get -Uri "$ApiBase/branches/$($session.user.tenantId)" -Headers $headers
  if ($branches.Count -eq 0) { throw 'No branch is available for register pairing.' }
  $branchId = $branches[0].id

  $env:SMB_POS_UI_ROOT = $root
  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $main = Wait-ProcessWindow $process
  [NativePosRegisterWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  Invoke-Element (Find-Element $main 'Connect register' ([System.Windows.Automation.ControlType]::Button))

  $setup = Find-Element $main 'Authorize Windows register' ([System.Windows.Automation.ControlType]::Window)
  Set-Value (Find-Element $setup 'SMB backend API address' ([System.Windows.Automation.ControlType]::Edit)) $ApiBase
  Set-Value (Find-Element $setup 'Owner or branch manager username' ([System.Windows.Automation.ControlType]::Edit)) $Username
  Set-Value (Find-Element $setup 'Password' ([System.Windows.Automation.ControlType]::Edit)) $Password
  Invoke-Element (Find-Element $setup 'Sign in and load branches' ([System.Windows.Automation.ControlType]::Button))
  $branch = Find-Element $setup 'Branch' ([System.Windows.Automation.ControlType]::ComboBox)
  $operator = Find-Element $setup 'Cashier or manager assigned to this register' ([System.Windows.Automation.ControlType]::ComboBox)
  $pair = Wait-Enabled $setup 'Authorize this register' ([System.Windows.Automation.ControlType]::Button)
  Set-Value (Find-Element $setup 'Register name' ([System.Windows.Automation.ControlType]::Edit)) $registerName
  Set-Value (Find-Element $setup "Operator's six-digit offline PIN" ([System.Windows.Automation.ControlType]::Edit)) $pin
  Invoke-Element $pair

  Start-Sleep -Seconds 2
  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $created = @($admin.registers | Where-Object { $_.name -eq $registerName })
  if ($created.Count -ne 1) { throw "Paired register '$registerName' was not visible in the branch POS admin data." }
  $registerId = $created[0].id
  Stop-Process -Id $process.Id -Force
  $process.WaitForExit()
  $process = $null

  $process = Start-Process -FilePath $Executable -ArgumentList '--ui-register-test' -PassThru
  $unlock = Wait-Window ("Unlock " + $registerName)
  $pinInput = Find-Element $unlock ("Offline PIN for " + $registerName) ([System.Windows.Automation.ControlType]::Edit)
  Set-Value $pinInput '000000'
  Invoke-Element (Find-Element $unlock 'Verify PIN' ([System.Windows.Automation.ControlType]::Button))
  Find-TextContaining $unlock 'Wrong PIN' | Out-Null
  $retryButton = Find-Element $unlock 'Verify PIN' ([System.Windows.Automation.ControlType]::Button)
  if ($retryButton.Current.IsEnabled) { throw 'Wrong PIN retry control was not throttled.' }
  Start-Sleep -Seconds 3
  $pinInput = Find-Element $unlock ("Offline PIN for " + $registerName) ([System.Windows.Automation.ControlType]::Edit)
  Set-Value $pinInput $pin
  Invoke-Element (Find-Element $unlock 'Verify PIN' ([System.Windows.Automation.ControlType]::Button))
  $main = Wait-ProcessWindow $process
  Find-TextContaining $main 'SHIFT CLOSED' | Out-Null

  # Verify the cashier-facing stock report workflow while the register is offline.
  $reportReason = 'Native UI stock report ' + (Get-Date -Format 'yyyyMMddHHmmssfff')
  Invoke-Element (Find-Element $main 'Work offline' ([System.Windows.Automation.ControlType]::Button))
  $main = Wait-ProcessWindow $process
  Invoke-Element (Find-Element $main 'Stock issue' ([System.Windows.Automation.ControlType]::Button))
  $report = Wait-Window 'Report stock issue'
  $reportEdits = $report.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit))
  if ($reportEdits.Count -lt 2) { throw 'Stock report dialog did not expose quantity and reason inputs.' }
  Set-Value $reportEdits[0] '1'
  Set-Value $reportEdits[1] $reportReason
  Invoke-Element (Find-Element $report 'Save stock report' ([System.Windows.Automation.ControlType]::Button))
  $main = Wait-ProcessWindow $process
  Find-TextContaining $main 'stock report(s) waiting to sync' | Out-Null
  Invoke-Element (Find-Element $main 'Resume sync' ([System.Windows.Automation.ControlType]::Button))
  Start-Sleep -Seconds 2
  $admin = Invoke-RestMethod -Method Get -Uri "$ApiBase/pos/branches/$branchId/admin" -Headers $headers
  $reportMatch = @($admin.stockReports | Where-Object { $_.reason -eq $reportReason })
  if ($reportMatch.Count -ne 1) { throw "Native stock report '$reportReason' was not synchronized to POS administration." }

  Write-Output 'Native POS register UI smoke passed: register pairing, saved PIN unlock, shift-closed startup, and offline stock-report synchronization.'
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
