# Zaira AI - One-Step Unified Launcher (Backend + Frontend)
param(
    [switch]$NoBrowser,
    [switch]$KeepAlive, [switch]$Stop
)

$ErrorActionPreference = "SilentlyContinue"
$Host.UI.RawUI.WindowTitle = "Zaira AI Launcher"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ScriptDir) { $ScriptDir = Get-Location }
Set-Location $ScriptDir

$LogDir = Join-Path $ScriptDir "logs"
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

Write-Host "=======================================================" -ForegroundColor Cyan
Write-Host "            Zaira AI - One-Step Server Launcher        " -ForegroundColor Cyan
Write-Host "=======================================================" -ForegroundColor Cyan

# Ensure Node.js is discoverable even when launched from Explorer
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    foreach ($nodeDir in @("C:\Program Files\nodejs", "C:\Program Files (x86)\nodejs")) {
        if (Test-Path "$nodeDir\node.exe") {
            $env:Path = "$nodeDir;$env:Path"
            break
        }
    }
}

$processFile = Join-Path $LogDir "launcher.json"
if ($Stop) {
    foreach ($record in (Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json)) {
        $proc = Get-Process -Id $record.Id -ErrorAction SilentlyContinue
        if ($proc -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.Started -and
            $proc.ProcessName -in @('node','python')) {
            taskkill.exe /PID $proc.Id /T /F
        }
    }
    exit
}
if (Get-NetTCPConnection -LocalPort 8000,3000 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "Port 8000 or 3000 is occupied. Stop the existing service before starting Zaira." -ForegroundColor Yellow
    exit 1
}

# 2. Verify Python venv (create if missing)
$venvPython = Join-Path $ScriptDir "venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    $sysPython = Get-Command python -ErrorAction SilentlyContinue
    if (-not $sysPython) {
        Write-Host "[ERROR] Python 3.10+ not found and venv missing." -ForegroundColor Red
        exit 1
    }
    Write-Host "[SETUP] Creating Python venv & installing dependencies..." -ForegroundColor Yellow
    python -m venv (Join-Path $ScriptDir "venv")
    & $venvPython -m pip install --upgrade pip
    & (Join-Path $ScriptDir "venv\Scripts\pip.exe") install -r (Join-Path $ScriptDir "requirements.txt")
}

# 3. Verify Node & frontend node_modules
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
    Write-Host "[ERROR] Node.js not found. Please install Node.js 22 or newer." -ForegroundColor Red
    exit 1
}
$frontendDir = Join-Path $ScriptDir "frontend"
if (-not (Test-Path (Join-Path $frontendDir "node_modules"))) {
    Write-Host "[SETUP] Installing frontend dependencies..." -ForegroundColor Yellow
    Push-Location $frontendDir
    npm ci
    Pop-Location
}

# 4. Launch Backend & Frontend as detached processes outside IDE child trees
$beOutLog = Join-Path $LogDir "backend.out.log"
$beErrLog = Join-Path $LogDir "backend.err.log"
$feOutLog = Join-Path $LogDir "frontend.out.log"
$feErrLog = Join-Path $LogDir "frontend.err.log"

Write-Host "[1/2] Starting FastAPI Backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
$beProc = Start-Process -FilePath $venvPython `
    -ArgumentList ('"{0}"' -f (Join-Path $ScriptDir "run_backend.py")) `
    -WorkingDirectory $ScriptDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $beOutLog `
    -RedirectStandardError $beErrLog `
    -PassThru

Write-Host "[2/2] Starting Next.js Frontend on http://127.0.0.1:3000 ..." -ForegroundColor Green
$nextBin = Join-Path $frontendDir "node_modules\next\dist\bin\next"
$feProc = Start-Process -FilePath $nodeExe `
    -ArgumentList ('"{0}"' -f $nextBin), "dev", "--webpack", "-H", "127.0.0.1", "-p", "3000" `
    -WorkingDirectory $frontendDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $feOutLog `
    -RedirectStandardError $feErrLog `
    -PassThru

@($beProc, $feProc) | ForEach-Object {
    [pscustomobject]@{ Id = $_.Id; Started = $_.StartTime.ToUniversalTime().Ticks.ToString() }
} | ConvertTo-Json | Set-Content -LiteralPath $processFile

# 5. Wait until BOTH endpoints actually return HTTP 200 before completing
Write-Host "Waiting for servers to pass health checks..." -ForegroundColor DarkGray
$beReady = $false
$feReady = $false
for ($i = 0; $i -lt 45; $i++) {
    if (-not $beReady) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:8000/docs" -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -eq 200) { $beReady = $true }
        } catch {}
    }
    if (-not $feReady) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:3000/" -UseBasicParsing -TimeoutSec 15
            if ($r.StatusCode -eq 200) { $feReady = $true }
        } catch {}
    }
    if ($beReady -and $feReady) { break }
    Start-Sleep -Seconds 2
}

if ($beReady -and $feReady) {
    Write-Host "[OK] Zaira Backend  -> http://127.0.0.1:8000/docs (HTTP 200)" -ForegroundColor Green
    Write-Host "[OK] Zaira Frontend -> http://127.0.0.1:3000 (HTTP 200)" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process "http://127.0.0.1:3000"
    }
    if ($KeepAlive) {
        Wait-Process -Id $beProc.Id, $feProc.Id -ErrorAction SilentlyContinue
    }
} else {
    Write-Host "[WARN] Startup timed out (BE=$beReady, FE=$feReady). Check logs\backend.err.log and logs\frontend.err.log." -ForegroundColor Yellow
}
