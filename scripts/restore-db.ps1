#requires -Version 5.1
<#
.SYNOPSIS
  กู้คืนฐานข้อมูล WanderGo จากไฟล์ .sql ที่สร้างโดย backup-db.ps1

.EXAMPLE
  # ดูคำสั่งเฉย ๆ (dry-run)
  powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -BackupFile ..\backups\wandergo-Travel-20261210-120000.sql

  # กู้คืนจริงทับฐานข้อมูลใน .env
  powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -BackupFile ..\backups\wandergo-Travel-....sql -Confirm

  # ทดสอบกู้คืนลงฐานข้อมูลชั่วคราว
  powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -BackupFile ....sql -TargetDatabase Travel_restore_test -CreateIfMissing -Confirm
#>
param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [string]$TargetDatabase = "",
  [switch]$Confirm,
  [switch]$CreateIfMissing,
  [string]$MySqlClientPath = ""
)

$ErrorActionPreference = "Stop"
$backRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $backRoot ".env"

if (-not (Test-Path -LiteralPath $BackupFile)) {
  throw "ไม่พบไฟล์สำรอง: $BackupFile"
}
$fileInfo = Get-Item -LiteralPath $BackupFile
if ($fileInfo.Length -lt 1024) {
  throw "ไฟล์สำรองเล็กผิดปกติ ($($fileInfo.Length) bytes)"
}

if (-not (Test-Path -LiteralPath $envPath)) {
  throw "ไม่พบไฟล์ .env ที่ $envPath"
}

$cfg = @{}
Get-Content -LiteralPath $envPath | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$') {
    $key = $matches[1]
    $value = $matches[2].Trim()
    if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $cfg[$key] = $value
  }
}

$dbHost = if ($cfg.ContainsKey("DATABASE_HOST")) { $cfg["DATABASE_HOST"] } else { "localhost" }
$dbPort = if ($cfg.ContainsKey("DATABASE_PORT")) { $cfg["DATABASE_PORT"] } else { "3306" }
$dbUser = if ($cfg.ContainsKey("DATABASE_USER")) { $cfg["DATABASE_USER"] } else { "root" }
$dbPass = if ($cfg.ContainsKey("DATABASE_PASSWORD")) { $cfg["DATABASE_PASSWORD"] } else { "" }
$envDb = $cfg["DATABASE_NAME"]
if ([string]::IsNullOrWhiteSpace($TargetDatabase)) {
  $TargetDatabase = $envDb
}
if ([string]::IsNullOrWhiteSpace($TargetDatabase)) {
  throw "ระบุ -TargetDatabase หรือตั้ง DATABASE_NAME ใน .env"
}

$candidates = @(
  $MySqlClientPath,
  "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe",
  "C:\xampp\mysql\bin\mysql.exe"
)
$command = Get-Command mysql -ErrorAction SilentlyContinue
if ($command) { $candidates += $command.Source }

$mysql = $null
foreach ($candidate in $candidates) {
  if ($candidate -and (Test-Path -LiteralPath $candidate)) {
    $mysql = $candidate
    break
  }
}
if (-not $mysql) {
  throw "ไม่พบ mysql.exe — ระบุด้วย -MySqlClientPath 'C:\path\to\mysql.exe'"
}

Write-Host "ไฟล์สำรอง: $($fileInfo.FullName) ($([math]::Round($fileInfo.Length / 1KB, 1)) KB)"
Write-Host "ปลายทาง: $TargetDatabase @ $dbHost`:$dbPort (user: $dbUser)"

if ($TargetDatabase -eq $envDb) {
  Write-Warning "ปลายทางคือฐานข้อมูลจริง ($envDb) — ข้อมูลปัจจุบันจะถูกเขียนทับ"
}

if (-not $Confirm) {
  Write-Host "`nยังไม่กู้คืน — นี่เป็น dry-run ให้เพิ่ม -Confirm เพื่อดำเนินการจริง"
  exit 0
}

$previousPassword = $env:MYSQL_PWD
$env:MYSQL_PWD = $dbPass
try {
  if ($CreateIfMissing) {
    $createSql = ('CREATE DATABASE IF NOT EXISTS `{0}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;' -f $TargetDatabase)
    & $mysql "--host=$dbHost" "--port=$dbPort" "--user=$dbUser" "--default-character-set=utf8mb4" "--execute=$createSql"
    if ($LASTEXITCODE -ne 0) { throw "สร้างฐานข้อมูล $TargetDatabase ไม่สำเร็จ" }
    Write-Host "ตรวจ/สร้างฐานข้อมูล $TargetDatabase แล้ว"
  }

  $sourcePath = $fileInfo.FullName.Replace("\", "/")
  # SOURCE อ่านไฟล์แบบ raw จึงไม่ทำให้ข้อความไทยเพี้ยน
  & $mysql "--host=$dbHost" "--port=$dbPort" "--user=$dbUser" "--database=$TargetDatabase" "--default-character-set=utf8mb4" "--execute=SOURCE $sourcePath"
  if ($LASTEXITCODE -ne 0) {
    throw "กู้คืนล้มเหลว (exit $LASTEXITCODE)"
  }

  $countSql = ("SELECT COUNT(*) AS tables_count FROM information_schema.tables WHERE table_schema = '{0}';" -f $TargetDatabase)
  $tableCount = & $mysql "--host=$dbHost" "--port=$dbPort" "--user=$dbUser" "--skip-column-names" "--execute=$countSql"
  Write-Host "กู้คืนสำเร็จ — ฐานข้อมูล $TargetDatabase มี $tableCount ตาราง"
} finally {
  $env:MYSQL_PWD = $previousPassword
}

Write-Host "`nตรวจต่อ: npm run smoke และเปิดเว็บทดสอบการจอง"
