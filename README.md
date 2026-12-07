# Hull Web Journey Mystery Shopper v2

Dual-mode Playwright + Gemini 4 Hydrogen mystery shopper for **hull.ac.uk**, built for the **Web & Contensis CMS team**.

## Modes
- **Mode A (`happy`):** Deterministic scripted Playwright Happy Path baseline — catches broken links, redirects, missing breadcrumbs, broken PDFs, and layout regressions.
- **Mode B (`auto`):** Autonomous First-Time Student navigation using real browser screenshots + visible links (`gemini-4-hydrogen`, `temperature=0.0`) with deterministic stop-condition & audience-drift verifiers — catches IA & labelling discoverability bugs.

## Quick Start (Windows)
```powershell
# Run the 4-journey pilot in both modes (Happy Path + Autonomous)
.\run.ps1 --mode both --journey pilot

# Run all 19 journeys in both modes
.\run.ps1 --mode both --journey all

# Run specific journeys by ID or number
.\run.ps1 --mode both --journey ug_open_day,ug_global_opportunities
```

## Outputs
- **SQLite History:** `mystery_shopper.db` (tracks `NEW` vs `PERSISTING` Contensis findings across runs)
- **Dashboard:** `dashboard/index.html` (mirrored to `docs/` for GitHub Pages)
- **Contensis Backlog CSV:** `exports/contensis_issues.csv`
