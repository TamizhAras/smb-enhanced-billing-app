param(
  [string]$Executable = (Join-Path $PSScriptRoot '..\..\pos-windows\dist\automation\SMB POS.exe')
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Executable)) {
  throw "POS executable was not found at '$Executable'. Run npm run test:pos:self-test first."
}

$parent = Join-Path ([IO.Path]::GetTempPath()) 'SMB POS ACL Test'
$root = Join-Path $parent ([Guid]::NewGuid().ToString('N'))
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$acl = $null
$denyRule = $null
$probe = $null
try {
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  $acl = Get-Acl -LiteralPath $root
  $inheritance = [System.Security.AccessControl.InheritanceFlags]([int][System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [int][System.Security.AccessControl.InheritanceFlags]::ObjectInherit)
  $denyRule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    $identity,
    [System.Security.AccessControl.FileSystemRights]::Write,
    $inheritance,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Deny
  )
  $acl.AddAccessRule($denyRule)
  Set-Acl -LiteralPath $root -AclObject $acl

  $env:SMB_POS_STORAGE_ROOT = $root
  $probe = Start-Process -FilePath $Executable -ArgumentList '--storage-permission-probe' -Wait -PassThru -WindowStyle Hidden
  if ($probe.ExitCode -ne 0) { throw "Storage permission probe returned exit code $($probe.ExitCode)." }
  Write-Output 'Native POS storage permission smoke passed: ACL-denied local storage was rejected without a false save.'
}
finally {
  Remove-Item Env:SMB_POS_STORAGE_ROOT -ErrorAction SilentlyContinue
  if ($acl -and (Test-Path -LiteralPath $root)) {
    try {
      $restored = Get-Acl -LiteralPath $root
      if ($denyRule) { $restored.RemoveAccessRule($denyRule) | Out-Null }
      Set-Acl -LiteralPath $root -AclObject $restored
    } catch { Write-Warning "Could not remove the temporary ACL rule: $($_.Exception.Message)" }
  }
  if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
  if ((Test-Path -LiteralPath $parent) -and -not (Get-ChildItem -LiteralPath $parent -Force -ErrorAction SilentlyContinue | Select-Object -First 1)) {
    Remove-Item -LiteralPath $parent -Force -ErrorAction SilentlyContinue
  }
}
