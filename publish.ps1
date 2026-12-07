# Refresh GitHub Pages static snapshot (docs/) from local SQLite DB and push
$ErrorActionPreference = "Stop"
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
$py = "$env:LOCALAPPDATA\Python\pythoncore-3.15-64\python.exe"
if (-not (Test-Path $py)) { $py = "python" }

Set-Location $PSScriptRoot
npx vite build --outDir docs --emptyOutDir
& $py "$PSScriptRoot\engine\api_bridge.py" list | Set-Content -Path "$PSScriptRoot\docs\runs.json" -Encoding UTF8

$statusObj = @{
    status = "ONLINE"
    app = "Hull Web Journey Mystery Shopper (GitHub Pages Snapshot)"
    hasGeminiKey = $true
    provider = "Playwright Chromium + Google Gemini (Snapshot)"
    totalRuns = ((Get-Content "$PSScriptRoot\docs\runs.json" -Raw | ConvertFrom-Json).Count)
    activeRunsCount = 0
} | ConvertTo-Json
Set-Content -Path "$PSScriptRoot\docs\status.json" -Value $statusObj -Encoding UTF8

git add docs/
git commit -m "Publish updated Playwright mystery shopper snapshot to GitHub Pages"
git push origin main
Write-Host "`nPublished! Live URL: https://lkberry137-code.github.io/hull-web-journey-mystery-shopper/"
