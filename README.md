# Hull Web Journey Mystery Shopper v2

**Live Dashboard:** [https://lkberry137-code.github.io/hull-web-journey-mystery-shopper/](https://lkberry137-code.github.io/hull-web-journey-mystery-shopper/)

Interactive React UI powered by a dual-mode **Playwright Chromium + SQLite + Gemini (`gemini-3.5-flash-lite`)** engine for auditing **hull.ac.uk** student journeys and generating Contensis CMS remediation findings.

## Local Interactive App
```powershell
npm install
npm run dev
# Open http://127.0.0.1:3000
```

## CLI Batch Audits
```powershell
# Run the 4-journey pilot in both modes (Happy Path + Autonomous Discovery)
.\run.ps1 --mode both --journey pilot

# Run all 19 journeys in both modes
.\run.ps1 --mode both --journey all
```

## Publish Latest Results to GitHub Pages
```powershell
.\publish.ps1
```
