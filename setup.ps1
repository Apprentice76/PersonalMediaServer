# Setup for a fresh clone on Windows.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File .\setup.ps1
$ErrorActionPreference = "Stop"

$RepoRoot = $PSScriptRoot
Set-Location $RepoRoot

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Ensure-WingetPackage {
    param(
        [string]$Id,
        [string]$CommandName
    )
    if (Get-Command $CommandName -ErrorAction SilentlyContinue) {
        Write-Host "$CommandName is already installed."
        return
    }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "winget is not available. Install App Installer from the Microsoft Store, then run this script again."
    }
    Write-Host "Installing $Id..."
    winget install --id $Id -e --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
        throw "$CommandName is still not on PATH. Close this window, open a new PowerShell, and run the script again."
    }
}

Write-Host "Media server setup"
Write-Host "Repo: $RepoRoot"

Ensure-WingetPackage -Id "Git.Git" -CommandName "git"
Ensure-WingetPackage -Id "OpenJS.NodeJS.LTS" -CommandName "node"

$nodeVersion = (& node -p "process.versions.node")
Write-Host "Node $nodeVersion"
Write-Host "Installing npm packages (uses published Windows binaries; no Visual Studio build tools)..."
npm install

if (Test-Path (Join-Path $RepoRoot ".git")) {
    git config --local user.name "Apprentice76"
    git config --local user.email "51828849+Apprentice76@users.noreply.github.com"
    Write-Host "Commit identity for this repo: $(git config user.name) <$(git config user.email)>"
}

Write-Host ""
Write-Host "Ready. Start the server with:  npm start"
Write-Host "Then open http://127.0.0.1:4731 and add your video folders."
Write-Host "The library database is created on this PC. It is not part of the git clone."
