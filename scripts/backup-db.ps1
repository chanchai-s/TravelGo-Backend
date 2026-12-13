#requires -Version 5.1
<#
.SYNOPSIS
  สำรองฐานข้อมูล WanderGo (mysqldump) พร้อมไฟล์ uploads (ถ้าต้องการ)

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1
  powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1 -IncludeUploads -KeepDays 30
#>
param(
  [string]$OutDir = "",
  [int]$KeepDays = 14,
  [switch]$IncludeUploads,
  [string]$MySqlDumpPath = ""
)

$ErrorActionPreference = "Stop"
$backRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $backRoot ".env"

if (-not (Test-Path -LiteralPath $envPath)) {
  throw "ไม่พบไฟล์ .env ที่ $envPath"
}

if ($OutDir -eq "") {
  $OutDir = Join-Path (Split-Path -Parent $backRoot) "backups"
}
if (-not (Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir | Out-Null
}

# ---------- อ่าน .env ----------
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
$dbName = $cfg["DATABASE_NAME"]
if ([string]::IsNullOrWhiteSpace($dbName)) {
  throw "DATABASE_NAME ว่างใน .env"
}

# ---------- หา mysqldump ----------
$candidates = @(
  $MySqlDumpPath,
  "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe",
  "C:\xampp\mysql\bin\mysqldump.exe"
)
$command = Get-Command mysqldump -ErrorAction SilentlyContinue
if ($command) { $candidates += $command.Source }

$dump = $null
foreach ($candidate in $candidates) {
  if ($candidate -and (Test-Path -LiteralPath $candidate)) {
    $dump = $candidate
    break
  }
}
if (-not $dump) {
  throw "ไม่พบ mysqldump.exe — ระบุด้วย -MySqlDumpPath 'C:\path\to\mysqldump.exe'"
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$sqlFile = Join-Path $OutDir ("wandergo-{0}-{1}.sql" -f $dbName, $stamp)

Write-Host "สำรองฐานข้อมูล $dbName จาก $dbHost`:$dbPort"
Write-Host "mysqldump: $dump"
Write-Host "ปลายทาง: $sqlFile"

$previousPassword = $env:MYSQL_PWD
$env:MYSQL_PWD = $dbPass
try {
  & $dump `
    "--host=$dbHost" `
    "--port=$dbPort" `
    "--user=$dbUser" `
    "--single-transaction" `
    "--quick" `
    "--routines" `
    "--triggers" `
    "--default-character-set=utf8mb4" `
    "$dbName" `
    "--result-file=$sqlFile"

  if ($LASTEXITCODE -ne 0) {
    throw "mysqldump ล้มเหลว (exit $LASTEXITCODE)"
  }
} finally {
  $env:MYSQL_PWD = $previousPassword
}

if (-not (Test-Path -LiteralPath $sqlFile)) {
  throw "ไม่พบไฟล์สำรองที่สร้างขึ้น"
}
$sqlInfo = Get-Item -LiteralPath $sqlFile
if ($sqlInfo.Length -lt 1024) {
  throw "ไฟล์สำรองเล็กผิดปกติ ($($sqlInfo.Length) bytes) — ตรวจสิทธิ์ฐานข้อมูล"
}
Write-Host ("สำเร็จ: {0} ({1:N1} KB)" -f $sqlInfo.Name, ($sqlInfo.Length / 1KB))

# ---------- uploads ----------
if ($IncludeUploads) {
  $uploads = Join-Path $backRoot "uploads"
  $files = @()
  if (Test-Path -LiteralPath $uploads) {
    $files = Get-ChildItem -LiteralPath $uploads -File -Recurse -ErrorAction SilentlyContinue
  }
  if ($files.Count -eq 0) {
    Write-Host "uploads ว่าง — ข้ามการบีบอัด"
  } else {
    $zipFile = Join-Path $OutDir ("uploads-{0}.zip" -f $stamp)
    Compress-Archive -Path (Join-Path $uploads "*") -DestinationPath $zipFile -CompressionLevel Optimal
    $zipInfo = Get-Item -LiteralPath $zipFile
    Write-Host ("สำรอง uploads: {0} ({1:N1} MB, {2} ไฟล์)" -f $zipInfo.Name, ($zipInfo.Length / 1MB), $files.Count)
  }
}

# ---------- ลบไฟล์เก่าตามอายุ ----------
if ($KeepDays -gt 0) {
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  $old = Get-ChildItem -LiteralPath $OutDir -File |
    Where-Object { ($_.Name -like "wandergo-*.sql" -or $_.Name -like "uploads-*.zip") -and $_.LastWriteTime -lt $cutoff }
  foreach ($file in $old) {
    Remove-Item -LiteralPath $file.FullName -Force
    Write-Host "ลบไฟล์เก่า: $($file.Name)"
  }
}

Write-Host "`nเสร็จสิ้น — สำรองไว้ที่ $OutDir"
