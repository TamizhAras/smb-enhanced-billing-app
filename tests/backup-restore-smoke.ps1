param(
  [string]$DatabaseUrl = $(if ($env:BACKUP_TEST_DATABASE_URL) { $env:BACKUP_TEST_DATABASE_URL } else { 'postgresql://postgres:postgres@localhost:5432/smb_app' }),
  [string]$PostgresBin = $(if ($env:POSTGRES_BIN) { $env:POSTGRES_BIN } else { 'C:\\Program Files\\PostgreSQL\\17\\bin' })
)

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$backendRoot = Join-Path $repoRoot 'backend'
$backupDirectory = Join-Path $repoRoot 'test-results\backup-restore'
$runId = 'backup-restore-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + ([guid]::NewGuid().ToString('N').Substring(0, 8))
$runDirectory = Join-Path $backupDirectory $runId
$dump = Join-Path $runDirectory 'database.dump'
$events = Join-Path $runDirectory 'events.json'
$createdDatabase = $null
$oldPath = $env:Path
$oldDatabaseUrl = $env:DATABASE_URL
$oldBackupDir = $env:BACKUP_DIR
$oldPgHost = $env:PGHOST
$oldPgPort = $env:PGPORT
$oldPgUser = $env:PGUSER
$oldPgPassword = $env:PGPASSWORD

function Require-Tool([string]$name) {
  $candidate = Join-Path $PostgresBin $name
  if (-not (Test-Path -LiteralPath $candidate)) { throw "PostgreSQL client tool not found: $candidate" }
  return $candidate
}

function Invoke-Checked([string]$file, [string[]]$arguments) {
  & $file @arguments
  if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($file)) failed with exit code $LASTEXITCODE." }
}

try {
  $pgDump = Require-Tool 'pg_dump.exe'
  $pgRestore = Require-Tool 'pg_restore.exe'
  $createdb = Require-Tool 'createdb.exe'
  $dropdb = Require-Tool 'dropdb.exe'
  $psql = Require-Tool 'psql.exe'
  $source = [Uri]$DatabaseUrl
  if ($source.Scheme -ne 'postgresql' -and $source.Scheme -ne 'postgres') { throw 'BACKUP_TEST_DATABASE_URL must use the PostgreSQL URI scheme.' }
  $sourceName = $source.AbsolutePath.Trim('/')
  if ([string]::IsNullOrWhiteSpace($sourceName)) { throw 'BACKUP_TEST_DATABASE_URL must include a database name.' }
  $authority = $source.GetLeftPart([UriPartial]::Authority)
  $targetName = 'smb_backup_restore_' + ([guid]::NewGuid().ToString('N').Substring(0, 12))
  $targetUrl = "$authority/$targetName"

  New-Item -ItemType Directory -Force -Path $runDirectory | Out-Null
  $env:Path = "$PostgresBin;$oldPath"
  $env:PGHOST = if ($source.Host) { $source.Host } else { 'localhost' }
  $env:PGPORT = if ($source.Port -gt 0) { [string]$source.Port } else { '5432' }
  $env:PGUSER = if ($source.UserInfo) { $source.UserInfo.Split(':')[0] } else { 'postgres' }
  if ($source.UserInfo -and $source.UserInfo.Contains(':')) { $env:PGPASSWORD = $source.UserInfo.Split(':', 2)[1] }

  $env:BACKUP_DIR = $backupDirectory
  $env:DATABASE_URL = $DatabaseUrl
  Invoke-Checked 'npm.cmd' @('--prefix', $backendRoot, 'run', 'backup', '--', "--file=$dump")
  if (-not (Test-Path -LiteralPath $dump)) { throw 'Backup command did not produce a dump file.' }
  $dumpSize = (Get-Item -LiteralPath $dump).Length
  if ($dumpSize -le 0) { throw 'Backup dump is empty.' }

  Invoke-Checked $createdb @('--host', $env:PGHOST, '--port', $env:PGPORT, '--username', $env:PGUSER, $targetName)
  $createdDatabase = $targetName
  $env:DATABASE_URL = $targetUrl
  Invoke-Checked 'npm.cmd' @('--prefix', $backendRoot, 'run', 'restore', '--', "--file=$dump", '--confirm-restore')

  $sourceTables = (& $psql $DatabaseUrl '--no-align' '--tuples-only' '--command' "select count(*) from information_schema.tables where table_schema = 'public';").Trim()
  $targetTables = (& $psql $targetUrl '--no-align' '--tuples-only' '--command' "select count(*) from information_schema.tables where table_schema = 'public';").Trim()
  if ([int]$targetTables -lt 13) { throw "Restored schema has only $targetTables public tables; expected at least 13." }
  if ([int]$targetTables -ne [int]$sourceTables) { throw "Restored schema table count $targetTables differs from source count $sourceTables." }

  [pscustomobject]@{
    runId = $runId
    sourceDatabase = $sourceName
    targetDatabase = $targetName
    dumpBytes = $dumpSize
    sourcePublicTables = [int]$sourceTables
    targetPublicTables = [int]$targetTables
    restored = $true
    cleanedUp = $false
  } | ConvertTo-Json | Set-Content -LiteralPath $events -Encoding UTF8
  Write-Output "Backup/restore smoke passed: $dumpSize bytes restored into isolated database $targetName with $targetTables public tables."
}
finally {
  if ($createdDatabase) {
    try {
      $env:PGHOST = if ($source.Host) { $source.Host } else { 'localhost' }
      $env:PGPORT = if ($source.Port -gt 0) { [string]$source.Port } else { '5432' }
      $env:PGUSER = if ($source.UserInfo) { $source.UserInfo.Split(':')[0] } else { 'postgres' }
      Invoke-Checked $dropdb @('--host', $env:PGHOST, '--port', $env:PGPORT, '--username', $env:PGUSER, '--if-exists', $createdDatabase)
      if (Test-Path -LiteralPath $events) {
        $evidence = Get-Content -LiteralPath $events -Raw | ConvertFrom-Json
        $evidence.cleanedUp = $true
        $evidence | ConvertTo-Json | Set-Content -LiteralPath $events -Encoding UTF8
      }
    } catch { Write-Warning "Could not drop temporary restore database '$createdDatabase': $($_.Exception.Message)" }
  }
  if (Test-Path -LiteralPath $dump) { Remove-Item -LiteralPath $dump -Force -ErrorAction SilentlyContinue }
  if ($oldDatabaseUrl) { $env:DATABASE_URL = $oldDatabaseUrl } else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
  if ($oldBackupDir) { $env:BACKUP_DIR = $oldBackupDir } else { Remove-Item Env:BACKUP_DIR -ErrorAction SilentlyContinue }
  if ($oldPath) { $env:Path = $oldPath }
  foreach ($name in @('PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD')) {
    $old = Get-Variable -Name ("old" + $name) -ValueOnly -ErrorAction SilentlyContinue
    if ($old) { Set-Item "Env:$name" $old } else { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  }
}
