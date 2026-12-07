"""Build dashboard/data.json, Contensis CSV export, and sync docs/ for GitHub Pages."""

from __future__ import annotations

import csv
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from storage.db import MysteryShopperDB

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config" / "journeys.json"
DASHBOARD_DIR = ROOT / "dashboard"
DOCS_DIR = ROOT / "docs"
EXPORTS_DIR = ROOT / "exports"


def build_all() -> dict[str, Any]:
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    catalog = cfg["journeys"]

    db = MysteryShopperDB()
    try:
        latest_runs = db.get_latest_runs()
        batches = db.get_recent_batches(limit=12)
    finally:
        db.close()

    # Index latest runs by (journey_id, mode)
    by_key: dict[tuple[str, str], dict[str, Any]] = {
        (r["journey_id"], r["mode"]): r for r in latest_runs
    }

    matrix: list[dict[str, Any]] = []
    discoverability_gaps = 0
    for j in catalog:
        hp = by_key.get((j["id"], "happy_path"))
        au = by_key.get((j["id"], "autonomous"))
        is_gap = bool(hp and au and hp["status"] in ("PASSED", "WARNING") and au["status"] == "FAILED")
        if is_gap:
            discoverability_gaps += 1
        matrix.append({
            "journey": j,
            "happy_path": hp,
            "autonomous": au,
            "discoverability_gap": is_gap,
        })

    all_findings: list[dict[str, Any]] = []
    all_pdfs: list[dict[str, Any]] = []
    for r in latest_runs:
        for f in r["findings"]:
            all_findings.append({
                **f,
                "journey_number": r["journey_number"],
                "journey_title": r["title"],
                "cohort": r["cohort"],
            })
        for p in r["pdf_audits"]:
            all_pdfs.append({
                **p,
                "journey_id": r["journey_id"],
                "journey_title": r["title"],
                "mode": r["mode"],
            })

    hp_runs = [r for r in latest_runs if r["mode"] == "happy_path"]
    au_runs = [r for r in latest_runs if r["mode"] == "autonomous"]

    def pass_rate(runs: list[dict[str, Any]]) -> float:
        if not runs:
            return 0.0
        ok = sum(1 for r in runs if r["status"] in ("PASSED", "WARNING"))
        return round((ok / len(runs)) * 100, 1)

    avg_score = round(sum(r["overall_score"] for r in latest_runs) / len(latest_runs), 2) if latest_runs else 0.0

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "site_base_url": cfg.get("site_base_url", "https://www.hull.ac.uk"),
        "summary": {
            "total_catalog_journeys": len(catalog),
            "runs_recorded": len(latest_runs),
            "happy_path_pass_rate": pass_rate(hp_runs),
            "autonomous_pass_rate": pass_rate(au_runs),
            "discoverability_gaps": discoverability_gaps,
            "avg_overall_score": avg_score,
            "critical_findings": sum(1 for f in all_findings if f["severity"] == "CRITICAL"),
            "warning_findings": sum(1 for f in all_findings if f["severity"] == "WARNING"),
            "opportunity_findings": sum(1 for f in all_findings if f["severity"] == "OPPORTUNITY"),
            "broken_pdfs": sum(1 for p in all_pdfs if not p["is_healthy"]),
            "total_pdfs": len(all_pdfs),
        },
        "matrix": matrix,
        "findings": all_findings,
        "pdfs": all_pdfs,
        "batches": batches,
    }

    DASHBOARD_DIR.mkdir(parents=True, exist_ok=True)
    (DASHBOARD_DIR / "data.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")

    # Export Contensis CSV backlog
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = EXPORTS_DIR / "contensis_issues.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow([
            "Severity",
            "Diff Status",
            "Category",
            "Journey #",
            "Journey",
            "Cohort",
            "Mode",
            "Title",
            "Page URL",
            "Impact on Student",
            "Suggested Contensis Fix",
            "CMS Location Hint",
        ])
        for f in all_findings:
            writer.writerow([
                f["severity"],
                f["diff_status"],
                f["category"],
                f["journey_number"],
                f["journey_title"],
                f["cohort"],
                f["mode"],
                f["title"],
                f["page_url"],
                f["impact_on_student"],
                f["suggested_fix"],
                f.get("cms_hint", ""),
            ])

    # Mirror dashboard/ into docs/ for GitHub Pages publishing
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    for fname in ("index.html", "data.json"):
        src = DASHBOARD_DIR / fname
        if src.exists():
            shutil.copy2(src, DOCS_DIR / fname)
    src_shots = DASHBOARD_DIR / "screenshots"
    dst_shots = DOCS_DIR / "screenshots"
    if src_shots.exists():
        dst_shots.mkdir(parents=True, exist_ok=True)
        for img in src_shots.glob("*.jpg"):
            shutil.copy2(img, dst_shots / img.name)

    return payload


if __name__ == "__main__":
    build_all()
    print("Dashboard and exports rebuilt.")
