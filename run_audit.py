"""CLI entry point for Hull Web Journey Mystery Shopper v2."""

from __future__ import annotations

import argparse
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from build_dashboard import build_all
from engine.autonomous import run_autonomous
from engine.browser import BrowserSession, PageSnapshot
from engine.evaluator import evaluate_journey_multimodal
from engine.happy_path import run_happy_path
from storage.db import MysteryShopperDB, utc_now

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config" / "journeys.json"
PILOT_JOURNEY_IDS = [
    "ug_open_day",
    "ug_global_opportunities",
    "pg_visa_requirements",
    "pg_tuition_fees",
]


def load_config() -> dict[str, Any]:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def select_journeys(all_journeys: list[dict[str, Any]], journey_arg: str, cohort_arg: str) -> list[dict[str, Any]]:
    selected = list(all_journeys)
    if cohort_arg == "ug":
        selected = [j for j in selected if j["cohort"] == "undergraduate_home"]
    elif cohort_arg == "pg":
        selected = [j for j in selected if j["cohort"] == "postgraduate_international"]

    if journey_arg == "all":
        return selected
    if journey_arg == "pilot":
        return [j for j in selected if j["id"] in PILOT_JOURNEY_IDS]

    tokens = {t.strip().lower() for t in journey_arg.split(",") if t.strip()}
    return [
        j for j in selected
        if j["id"].lower() in tokens or str(j["number"]) in tokens
    ]


def compute_final_status(exec_result: dict[str, Any], overall_score: float) -> str:
    snap: PageSnapshot = exec_result["final_snapshot"]
    if snap.status_code >= 400 or not exec_result["stop_met"] or exec_result["drift_detected"]:
        return "FAILED"
    has_critical = any(f["severity"] == "CRITICAL" for f in exec_result["deterministic_findings"])
    if has_critical or overall_score < 6.0:
        return "FAILED"
    if overall_score < 8.0 or any(f["severity"] == "WARNING" for f in exec_result["deterministic_findings"]):
        return "WARNING"
    return "PASSED"


def execute_single(
    browser: BrowserSession,
    db: MysteryShopperDB,
    batch_id: str,
    journey: dict[str, Any],
    mode: str,
    skip_ai_eval: bool = False,
) -> dict[str, Any]:
    run_id = f"{journey['id']}_{mode}_{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}_{uuid.uuid4().hex[:5]}"
    started_at = utc_now()
    print(f"  -> [#{journey['number']:02d} {journey['id']}] mode={mode} ...", flush=True)

    try:
        if mode == "happy_path":
            exec_result = run_happy_path(browser, journey, run_id)
        else:
            exec_result = run_autonomous(browser, journey, run_id)

        if skip_ai_eval:
            eval_out = {
                "summary": f"{journey['title']} ({mode}) finished at {exec_result['final_snapshot'].url} ({exec_result['stop_detail']}).",
                "ai_ease_score": exec_result["objective_score"],
                "evaluation": {},
                "ai_findings": [],
            }
        else:
            eval_out = evaluate_journey_multimodal(journey, exec_result)

        obj_score = exec_result["objective_score"]
        ai_score = eval_out["ai_ease_score"]
        # Weighted blend: 65% deterministic objective checks + 35% calibrated multimodal AI rubric
        overall_score = round(obj_score * 0.65 + ai_score * 0.35, 2)
        if not exec_result["stop_met"]:
            overall_score = min(overall_score, 4.5)

        status = compute_final_status(exec_result, overall_score)
        snap: PageSnapshot = exec_result["final_snapshot"]
        all_findings = exec_result["deterministic_findings"] + eval_out["ai_findings"]

        record = {
            "run_id": run_id,
            "batch_id": batch_id,
            "journey_id": journey["id"],
            "journey_number": journey["number"],
            "title": journey["title"],
            "cohort": journey["cohort"],
            "category": journey["category"],
            "persona": journey["persona"],
            "mode": mode,
            "status": status,
            "started_at": started_at,
            "finished_at": utc_now(),
            "duration_seconds": exec_result["duration_seconds"],
            "start_url": journey["start_url"],
            "final_url": snap.url,
            "clicks": exec_result["clicks"],
            "target_clicks": journey.get("target_clicks", 3),
            "scroll_depth_px": snap.scroll_height,
            "viewport_height_px": snap.viewport_height,
            "scroll_screens": snap.scroll_screens,
            "above_fold_cta": snap.above_fold_cta,
            "breadcrumbs_present": bool(snap.breadcrumbs),
            "stop_condition_met": exec_result["stop_met"],
            "drift_detected": exec_result["drift_detected"],
            "drift_reason": exec_result["drift_reason"],
            "objective_score": obj_score,
            "ai_ease_score": ai_score,
            "overall_score": overall_score,
            "summary": eval_out["summary"],
            "evaluation": eval_out["evaluation"],
            "extracted": {
                "title": snap.title,
                "headings": snap.headings[:12],
                "breadcrumbs": snap.breadcrumbs,
                "forms": snap.forms,
                "console_errors": snap.console_errors,
                "stop_detail": exec_result["stop_detail"],
            },
            "steps": exec_result["steps"],
            "findings": all_findings,
            "pdf_audits": exec_result["pdf_audits"],
            "error": None,
        }
        db.save_run(record)
        print(
            f"     [{status:7s}] score={overall_score:4.1f} (obj={obj_score:.1f} ai={ai_score:.1f}) "
            f"clicks={exec_result['clicks']} findings={len(all_findings)} -> {snap.url}",
            flush=True,
        )
        return record
    except Exception as exc:
        record = {
            "run_id": run_id,
            "batch_id": batch_id,
            "journey_id": journey["id"],
            "journey_number": journey["number"],
            "title": journey["title"],
            "cohort": journey["cohort"],
            "category": journey["category"],
            "persona": journey["persona"],
            "mode": mode,
            "status": "FAILED",
            "started_at": started_at,
            "finished_at": utc_now(),
            "duration_seconds": 0.0,
            "start_url": journey["start_url"],
            "final_url": journey["start_url"],
            "clicks": 0,
            "target_clicks": journey.get("target_clicks", 3),
            "summary": f"Execution error: {exc}",
            "steps": [],
            "findings": [],
            "pdf_audits": [],
            "error": str(exc),
        }
        db.save_run(record)
        print(f"     [ERROR  ] {exc}", flush=True)
        return record


def main() -> int:
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(description="Hull Web Journey Mystery Shopper v2")
    parser.add_argument("--mode", choices=["happy", "auto", "both"], default="both")
    parser.add_argument("--journey", default="pilot", help="'all', 'pilot', or comma-separated IDs/numbers")
    parser.add_argument("--cohort", choices=["all", "ug", "pg"], default="all")
    parser.add_argument("--headed", action="store_true", help="Show Chromium window while running")
    parser.add_argument("--skip-ai-eval", action="store_true", help="Skip Gemini evaluation (deterministic only)")
    parser.add_argument("--notes", default="", help="Optional batch note")
    args = parser.parse_args()

    cfg = load_config()
    journeys = select_journeys(cfg["journeys"], args.journey, args.cohort)
    if not journeys:
        print("No matching journeys found.", file=sys.stderr)
        return 1

    modes = ["happy_path", "autonomous"] if args.mode == "both" else (["happy_path"] if args.mode == "happy" else ["autonomous"])
    vp = cfg.get("viewport", {"width": 1440, "height": 900})
    batch_id = f"batch_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"

    db = MysteryShopperDB()
    db.create_batch(batch_id, mode=args.mode, viewport=f"{vp['width']}x{vp['height']}", notes=args.notes)

    print(f"\n=== Hull Web Journey Mystery Shopper v2 | {batch_id} ===")
    print(f"Journeys: {len(journeys)} | Modes: {', '.join(modes)} | Viewport: {vp['width']}x{vp['height']}\n", flush=True)

    try:
        with BrowserSession(width=vp["width"], height=vp["height"], headless=not args.headed) as browser:
            for j in journeys:
                for m in modes:
                    execute_single(browser, db, batch_id, j, m, skip_ai_eval=args.skip_ai_eval)
    finally:
        db.finish_batch(batch_id)
        db.close()

    build_all()
    print(f"\nDone! Dashboard updated at {ROOT / 'dashboard' / 'index.html'}")
    print(f"Contensis CSV exported to {ROOT / 'exports' / 'contensis_issues.csv'}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
