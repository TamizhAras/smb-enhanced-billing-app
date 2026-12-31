param(
  [string]$Executable = (Join-Path $PSScriptRoot '..\..\pos-windows\dist\automation\SMB POS.exe')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NativePosWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
}
'@

function Wait-Window([string]$title, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $windowCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    # WinForms receipt/history dialogs are owned windows and may not be direct
    # desktop children; search the desktop subtree so owned modal windows are
    # discovered consistently with the other native POS smoke tests.
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
      [System.Windows.Automation.TreeScope]::Subtree, $windowCondition)
    foreach ($window in $windows) {
      if ($window.Current.Name -eq $title) { return $window }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  $observed = $windows | ForEach-Object { $_.Current.Name } | Where-Object { $_ }
  throw "Timed out waiting for window '$title'. Observed: $($observed -join ', ')"
}

function Wait-WindowPrefix([string]$prefix, [int]$timeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $windowCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window)
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
      [System.Windows.Automation.TreeScope]::Subtree, $windowCondition)
    foreach ($window in $windows) {
      if ($window.Current.Name.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { return $window }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Timed out waiting for a window beginning with '$prefix'."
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

function Invoke-Element([System.Windows.Automation.AutomationElement]$element) {
  try {
    $pattern = $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pattern.Invoke()
  } catch {
    # WinForms can briefly expose a stale InvokePattern after an owned modal
    # closes.  Fall back to the element's real clickable point in that case.
    $point = [System.Windows.Point]::new(0, 0)
    if (-not $element.TryGetClickablePoint([ref]$point)) { throw }
    [NativePosWindow]::Click([int]$point.X, [int]$point.Y)
  }
}

function Toggle-Element([System.Windows.Automation.AutomationElement]$element) {
  $pattern = $element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
  $pattern.Toggle()
}

function Set-Value([System.Windows.Automation.AutomationElement]$element, [string]$value) {
  $pattern = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $pattern.SetValue($value)
}

function Set-QuantityValue([System.Windows.Automation.AutomationElement]$element, [string]$value) {
  try {
    $range = $element.GetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern)
    $range.SetValue([double]$value)
  } catch {
    try {
      Set-Value $element $value
    } catch {
      $element.SetFocus()
      [System.Windows.Forms.SendKeys]::SendWait('^a')
      [System.Windows.Forms.SendKeys]::SendWait($value)
    }
  }
}

function Click-Element([System.Windows.Automation.AutomationElement]$element) {
  if ($element.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
      $element.Current.NativeWindowHandle -ne 0) {
    # BM_CLICK executes the WinForms button's Click event without relying on
    # screen DPI, foreground focus, or a transient InvokePattern state.
    [NativePosWindow]::SendMessage([IntPtr]$element.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    return
  }
  $point = [System.Windows.Point]::new(0, 0)
  if (-not $element.TryGetClickablePoint([ref]$point)) { throw "Could not locate a clickable point for '$($element.Current.Name)'." }
  [NativePosWindow]::Click([int]$point.X, [int]$point.Y)
}

function Physical-ClickElement([System.Windows.Automation.AutomationElement]$element) {
  $point = [System.Windows.Point]::new(0, 0)
  if (-not $element.TryGetClickablePoint([ref]$point)) { throw "Could not locate a clickable point for '$($element.Current.Name)'." }
  [NativePosWindow]::Click([int]$point.X, [int]$point.Y)
}

function Select-PaymentMethod([System.Windows.Automation.AutomationElement]$payment, [string]$method) {
  $combo = Find-Element $payment 'Payment method' ([System.Windows.Automation.ControlType]::ComboBox)
  $expand = $combo.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $expand.Expand()
  Click-Element (Find-Element $payment $method ([System.Windows.Automation.ControlType]::ListItem))
  Start-Sleep -Milliseconds 250
}

function Read-ReceiptPreview([System.Windows.Automation.AutomationElement]$history) {
  $preview = $history.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Document))
  if ($null -eq $preview) { throw 'Training receipt preview was not rendered.' }
  return $preview.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)
}

function Select-TrainingShop([System.Windows.Automation.AutomationElement]$main, [string]$shop) {
  $combo = Find-Element $main 'Training business type' ([System.Windows.Automation.ControlType]::ComboBox)
  $expand = $combo.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $expand.Expand()
  $item = Find-Element $main $shop ([System.Windows.Automation.ControlType]::ListItem)
  Click-Element $item
  $expand.Collapse()
  Start-Sleep -Milliseconds 250
}

function Complete-TrainingSale(
  [System.Diagnostics.Process]$process,
  [string]$method,
  [string]$cash,
  [string]$upi,
  [string]$shop = 'Textile',
  [string]$productPattern = 'Cotton shirt*',
  [string]$measuredQuantity = $null
) {
  $main = Wait-ProcessWindow $process
  if ($shop -ne 'Textile') {
    Select-TrainingShop $main $shop
    $main = Wait-ProcessWindow $process
    [NativePosWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
    $main.SetFocus()
  }
  $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button)
  $buttons = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
  $product = $null
  foreach ($button in $buttons) {
    if ($button.Current.Name -like $productPattern) { $product = $button; break }
  }
  if ($null -eq $product) { throw 'Could not find a demo product tile.' }
  # Use a physical automation click for dynamic FlowLayoutPanel buttons; this
  # avoids WinForms exposing a stale InvokePattern while the tile is reflowing.
  if ($shop -eq 'Textile') { Click-Element $product } else { Physical-ClickElement $product }
  Start-Sleep -Milliseconds 250
  $main = Wait-ProcessWindow $process
  if (-not [string]::IsNullOrWhiteSpace($measuredQuantity)) {
    $quantity = Wait-WindowPrefix 'Quantity'
    $quantityEdit = $quantity.FindFirst(
      [System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Spinner))
    if ($null -eq $quantityEdit) {
      $quantityEdit = $quantity.FindFirst(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.PropertyCondition]::new(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Edit))
    }
    if ($null -eq $quantityEdit) { throw 'Could not find the measured quantity input.' }
    Set-QuantityValue $quantityEdit $measuredQuantity
    Click-Element (Find-Element $quantity 'Confirm' ([System.Windows.Automation.ControlType]::Button))
    Start-Sleep -Milliseconds 250
    $main = Wait-ProcessWindow $process
  }
  $payButton = Find-Element $main 'Take payment' ([System.Windows.Automation.ControlType]::Button)
  if (-not $payButton.Current.IsEnabled) {
    throw 'Take payment remained disabled after selecting the training product.'
  }
  # The payment button is stable after the cart update; InvokePattern is more
  # reliable for opening its modal than a cross-thread BM_CLICK.
  Invoke-Element $payButton
  # Payment is a separate modal owned window, not a descendant of the main
  # window in UI Automation's tree.
  $payment = Wait-Window 'Payment'

  if ($method -ne 'Cash') { Select-PaymentMethod $payment $method }
  if ($method -eq 'Split (cash and UPI)') {
    $cashField = Find-Element $payment 'Cash applied' ([System.Windows.Automation.ControlType]::Edit)
    Set-Value $cashField $cash
  }
  if ($method -eq 'UPI' -or $method -eq 'Split (cash and UPI)') {
    $upiField = Find-Element $payment 'UPI applied' ([System.Windows.Automation.ControlType]::Edit)
    Set-Value $upiField $upi
    Toggle-Element (Find-Element $payment 'Simulate confirmed UPI' ([System.Windows.Automation.ControlType]::CheckBox))
  }
  Click-Element (Find-Element $payment 'Complete training sale' ([System.Windows.Automation.ControlType]::Button))
  # The receipt history dialog is a separate owned top-level window, so it is
  # not guaranteed to appear in the main window's descendant tree.
  $history = Wait-Window 'Training receipts'
  $preview = Read-ReceiptPreview $history
  $history.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
  Start-Sleep -Milliseconds 250
  return $preview
}

function Complete-TrainingSearchSale([System.Diagnostics.Process]$process, [string]$sku) {
  $main = Wait-ProcessWindow $process
  # The preceding measured-item case runs under Grocery. Switch back to the
  # textile catalog before exercising SKU search so the assertion is against
  # the intended training item rather than a stale business-type view.
  Select-TrainingShop $main 'Textile'
  $main = Wait-ProcessWindow $process
  [NativePosWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  $search = Find-Element $main 'Search products or scan a barcode' ([System.Windows.Automation.ControlType]::Edit)
  Set-Value $search $sku
  # Re-render the catalog through its real category action so the WinForms
  # search text is applied even when cross-process keyboard injection is unavailable.
  Click-Element (Find-Element $main 'All items' ([System.Windows.Automation.ControlType]::Button))
  Start-Sleep -Milliseconds 300
  $main = Wait-ProcessWindow $process
  $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button)
  $product = $main.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition) |
    Where-Object { $_.Current.Name -like 'Cotton shirt*' } | Select-Object -First 1
  if ($null -eq $product) { throw "Search '$sku' did not expose the expected filtered product tile." }
  Physical-ClickElement $product
  Start-Sleep -Milliseconds 250
  $main = Wait-ProcessWindow $process
  $payButton = Find-Element $main 'Take payment' ([System.Windows.Automation.ControlType]::Button)
  if (-not $payButton.Current.IsEnabled) { throw "Search '$sku' did not add an item to the cart." }
  Invoke-Element $payButton
  $payment = Wait-Window 'Payment'
  Click-Element (Find-Element $payment 'Complete training sale' ([System.Windows.Automation.ControlType]::Button))
  $history = Wait-Window 'Training receipts'
  $preview = Read-ReceiptPreview $history
  $history.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
  Start-Sleep -Milliseconds 250
  return $preview
}

if (-not (Test-Path -LiteralPath $Executable)) {
  throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first."
}

$process = Start-Process -FilePath $Executable -ArgumentList '--ui-test' -PassThru
try {
  $main = Wait-ProcessWindow $process
  [NativePosWindow]::SetForegroundWindow([IntPtr]$main.Current.NativeWindowHandle) | Out-Null
  $main.SetFocus()
  $cashReceipt = Complete-TrainingSale $process 'Cash' $null $null
  if ($cashReceipt -notmatch 'TRAINING RECEIPT' -or $cashReceipt -notmatch 'Cash' -or $cashReceipt -notmatch '799.00') {
    throw 'Cash training receipt did not contain the expected payment totals.'
  }

  $upiReceipt = Complete-TrainingSale $process 'UPI' $null '799.00'
  if ($upiReceipt -notmatch 'UPI' -or $upiReceipt -notmatch '799.00' -or $upiReceipt -notmatch 'Cash') {
    throw 'UPI training receipt did not contain the expected payment totals.'
  }

  $splitReceipt = Complete-TrainingSale $process 'Split (cash and UPI)' '400.00' '399.00'
  if ($splitReceipt -notmatch 'Cash' -or $splitReceipt -notmatch '400.00' -or $splitReceipt -notmatch 'UPI' -or $splitReceipt -notmatch '399.00') {
    throw 'Split-payment training receipt did not contain the expected payment totals.'
  }

  $measuredReceipt = Complete-TrainingSale -process $process -method 'Cash' -cash $null -upi $null -shop 'Grocery' -productPattern 'Basmati rice*' -measuredQuantity '1.5'
  if ($measuredReceipt -notmatch 'Basmati rice' -or $measuredReceipt -notmatch '1.5' -or $measuredReceipt -notmatch '180.00') {
    throw 'Measured grocery training receipt did not preserve the decimal quantity and total.'
  }

  $barcodeReceipt = Complete-TrainingSearchSale $process 'TX101'
  if ($barcodeReceipt -notmatch 'Cotton shirt' -or $barcodeReceipt -notmatch '799.00') {
    throw 'Search training receipt did not contain the expected product and total.'
  }

  $serviceReceipt = Complete-TrainingSale $process 'Cash' $null $null 'Services' 'Haircut*'
  if ($serviceReceipt -notmatch 'Haircut' -or $serviceReceipt -notmatch '350.00') {
    throw 'Service training receipt did not contain the expected service total.'
  }

  Write-Output 'Native POS UI smoke passed: cash, UPI, split payment, SKU search selection, measured quantity, service item, sale completion, and receipt preview.'
}
finally {
  if ($null -ne $process -and -not $process.HasExited) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    $process.WaitForExit()
  }
}
