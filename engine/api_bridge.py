"""Bridge between Express server.ts and the v2 Playwright + SQLite + Gemini engine."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.autonomous import run_autonomous
from engine.browser import BrowserSession, PageSnapshot
from engine.evaluator import evaluate_journey_multimodal
from engine.happy_path import run_happy_path
from storage.db import MysteryShopperDB, utc_now

CONFIG_PATH = ROOT / "config" / "journeys.json"


def _scroll_label(screens: float, above_fold_cta: bool) -> str:
    if above_fold_cta and screens <= 2.0:
        return "Above the fold"
    if screens <= 3.0:
        return f"1-3 screens ({screens:.1f}x viewport)"
    return f"Deep scroll required ({screens:.1f}x viewport)"


def _map_action_type(action: str, is_drift: bool) -> str:
    if is_drift:
        return "FLAG_ISSUE"
    return {
        "LAND": "NAVIGATE",
        "CLICK": "NAVIGATE",
        "STOP": "VERIFY_PASS",
        "BACKTRACK": "AI_REASONING",
        "DEAD_END": "FLAG_ISSUE",
        "ERROR": "FLAG_ISSUE",
    }.get(action, "INSPECT_DOM")


def _to_ui_record(row: dict[str, Any]) -> dict[str, Any]:
    """Map a SQLite journey_run row (with steps, findings, pdf_audits) to src/types.ts JourneyRunRecord."""
    evaluation_raw = row.get("evaluation") or {}
    extracted_raw = row.get("extracted") or {}

    steps_ui = []
    path_ui = []
    raw_steps = row.get("steps") or []
    for idx, s in enumerate(raw_steps):
        is_last = idx == len(raw_steps) - 1
        is_drift = bool(s.get("is_drift"))
        status_code = int(s.get("status_code") or 200)
        node_type = "origin" if idx == 0 else (
            "error" if (status_code >= 400 or s.get("action") in ("DEAD_END", "ERROR") or is_drift)
            else ("destination" if is_last else "navigation")
        )
        screenshot_url = f"/{s['screenshot_path']}" if s.get("screenshot_path") else None

        steps_ui.append({
            "id": f"{row['run_id']}_s{s['step_index']}",
            "timestamp": row["started_at"],
            "type": _map_action_type(s.get("action", "NAVIGATE"), is_drift),
            "title": (
                f"Clicked '{s['clicked_text']}'" if s.get("clicked_text")
                else f"{s.get('action', 'STEP')}: {s.get('page_title') or s.get('url')}"
            ),
            "detail": s.get("thought_process") or s.get("url") or "",
            "url": s.get("url"),
            "elementFound": s.get("clicked_text"),
            "status": (
                "error" if (status_code >= 400 or is_drift or s.get("action") in ("DEAD_END", "ERROR"))
                else ("success" if is_last and row["status"] == "PASSED" else "info")
            ),
            "thoughtProcess": s.get("thought_process") or "",
            "metadata": {
                "statusCode": status_code,
                "elapsedMs": s.get("elapsed_ms", 0),
                "screenshotUrl": screenshot_url,
                "mode": row["mode"],
            },
        })

        path_ui.append({
            "stepIndex": s["step_index"],
            "url": s["url"],
            "pageTitle": s.get("page_title") or s["url"],
            "action": s.get("action", "NAVIGATE"),
            "statusCode": status_code,
            "type": node_type,
            "elementText": s.get("clicked_text"),
            "notes": s.get("thought_process"),
        })

    findings_ui = [
        {
            "severity": f.get("severity", "WARNING"),
            "title": f.get("title", ""),
            "location": f.get("page_url", row.get("final_url") or row["start_url"]),
            "impactOnStudent": f.get("impact_on_student", ""),
            "suggestedFix": f.get("suggested_fix", ""),
            "cmsLocationHint": f.get("cms_hint") or f.get("category") or "Contensis CMS",
        }
        for f in (row.get("findings") or [])
    ]

    pdf_ui = [
        {
            "url": p["pdf_url"],
            "text": p.get("link_text") or "PDF Document",
            "status": int(p["http_status"]) if str(p["http_status"]).isdigit() else p["http_status"],
            "isHealthy": bool(p["is_healthy"]),
            "reason": p.get("reason") or "",
        }
        for p in (row.get("pdf_audits") or [])
    ]

    forms_raw = extracted_raw.get("forms") or []
    first_form = forms_raw[0] if forms_raw else None
    form_audit = {
        "formDetected": bool(first_form),
        "actionUrl": first_form.get("action", "") if first_form else "",
        "method": first_form.get("method", "GET") if first_form else "GET",
        "fields": [
            {
                "name": inp.get("name", ""),
                "type": inp.get("type", "text"),
                "required": bool(inp.get("required", False)),
            }
            for inp in (first_form.get("inputs", []) if first_form else [])
        ],
        "hasSubmitButton": bool(first_form.get("has_submit", False)) if first_form else False,
        "submitProhibitionGuarded": True,
    }

    cta = evaluation_raw.get("cta_clarity") or {
        "rating": "GOOD" if row.get("above_fold_cta") else "FAIR",
        "assessment": "Above-the-fold CTA detected." if row.get("above_fold_cta") else "No primary CTA detected above the fold.",
    }
    term = evaluation_raw.get("terminology") or {
        "rating": "CLEAR",
        "jargon_terms": [],
        "assessment": "Terminology reviewed.",
    }
    bc_list = extracted_raw.get("breadcrumbs") or []

    return {
        "id": row["run_id"],
        "name": row["title"],
        "persona": row["persona"],
        "targetUrl": row.get("final_url") or row["start_url"],
        "goal": extracted_raw.get("goal") or row.get("summary") or "",
        "cohort": row["cohort"],
        "journeyNumber": row["journey_number"],
        "status": row["status"],
        "startTime": row["started_at"],
        "endTime": row.get("finished_at"),
        "durationSeconds": round(float(row.get("duration_seconds") or 0), 1),
        "steps": steps_ui,
        "pathTaken": path_ui,
        "error": row.get("error"),
        "extractedDetails": {
            "title": extracted_raw.get("title") or row["title"],
            "headingText": (extracted_raw.get("headings") or [""])[0],
            "formAudit": form_audit,
            "pdfAudit": pdf_ui,
        },
        "findings": findings_ui,
        "evaluation": {
            "clicks": int(row.get("clicks") or 0),
            "timeSeconds": round(float(row.get("duration_seconds") or 0), 1),
            "easeScore": round(float(row.get("overall_score") or 0), 1),
            "scrollDepth": _scroll_label(float(row.get("scroll_screens") or 0), bool(row.get("above_fold_cta"))),
            "ctaClarity": {
                "rating": cta.get("rating", "FAIR"),
                "assessment": cta.get("assessment", ""),
            },
            "terminology": {
                "rating": term.get("rating", "CLEAR"),
                "jargonIssues": term.get("jargon_terms") or term.get("jargonIssues") or [],
                "assessment": term.get("assessment", ""),
            },
            "breadcrumbs": {
                "present": bool(row.get("breadcrumbs_present")),
                "effective": bool(bc_list),
                "notes": f"Detected breadcrumbs: {' > '.join(bc_list)}" if bc_list else "No visible or JSON-LD breadcrumbs detected.",
            },
            "relatedLinks": {
                "effective": bool(row.get("stop_condition_met")),
                "notes": extracted_raw.get("stop_detail") or "",
                "sampleFound": (extracted_raw.get("headings") or [])[:4],
            },
            "missingInformation": evaluation_raw.get("missing_information") or [],
            "frictionPoints": [f["title"] for f in findings_ui if f["severity"] in ("CRITICAL", "WARNING")],
            "recommendations": [f["suggestedFix"] for f in findings_ui if f.get("suggestedFix")],
        },
        "summaryNote": f"[{row['mode'].replace('_', ' ').title()}] {row.get('summary') or ''}",
    }


def cmd_list() -> int:
    db = MysteryShopperDB()
    try:
        rows = db.conn.execute(
            "SELECT * FROM journey_runs ORDER BY started_at DESC LIMIT 60"
        ).fetchall()
        out = []
        for r in rows:
            item = dict(r)
            item["above_fold_cta"] = bool(item["above_fold_cta"])
            item["breadcrumbs_present"] = bool(item["breadcrumbs_present"])
            item["stop_condition_met"] = bool(item["stop_condition_met"])
            item["drift_detected"] = bool(item["drift_detected"])
            item["evaluation"] = json.loads(item.pop("evaluation_json") or "{}")
            item["extracted"] = json.loads(item.pop("extracted_json") or "{}")
            item["steps"] = [
                dict(s)
                for s in db.conn.execute(
                    "SELECT * FROM journey_steps WHERE run_id = ? ORDER BY step_index ASC",
                    (item["run_id"],),
                ).fetchall()
            ]
            item["findings"] = [
                dict(f)
                for f in db.conn.execute(
                    "SELECT * FROM contensis_findings WHERE run_id = ? ORDER BY CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END",
                    (item["run_id"],),
                ).fetchall()
            ]
            item["pdf_audits"] = [
                dict(p)
                for p in db.conn.execute(
                    "SELECT * FROM pdf_audits WHERE run_id = ?",
                    (item["run_id"],),
                ).fetchall()
            ]
            out.append(_to_ui_record(item))
    finally:
        db.close()

    print(json.dumps(out))
    return 0


def cmd_run(payload_file: str) -> int:
    load_dotenv(ROOT / ".env")
    req = json.loads(Path(payload_file).read_text(encoding="utf-8"))
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    vp = cfg.get("viewport", {"width": 1440, "height": 900})

    run_id = req["runId"]
    journey_id = req.get("journeyId") or "custom"
    mode = req.get("mode") or "auto"

    catalog_match = next((j for j in cfg["journeys"] if j["id"] == journey_id), None)
    if catalog_match:
        journey = dict(catalog_match)
    else:
        journey = {
            "id": journey_id,
            "number": int(req.get("journeyNumber") or 0),
            "cohort": req.get("cohort") or "undergraduate_home",
            "category": "Custom Audit",
            "title": req.get("journeyName") or "Custom Journey Audit",
            "persona": req.get("persona") or "Prospective Student",
            "goal": req.get("goal") or "Navigate from homepage and verify primary call to action",
            "start_url": req.get("startUrl") or "https://www.hull.ac.uk",
            "target_clicks": 3,
            "max_clicks": 5,
            "happy_path": [],
            "stop_condition": {"url_any": [], "url_none": [], "text_any": [], "min_text_matches": 0},
            "audience_drift": {"forbidden_url_any": [], "forbidden_title_any": [], "reason": ""},
        }

    batch_id = f"ui_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
    started_at = utc_now()
    db = MysteryShopperDB()
    db.create_batch(batch_id, mode=mode, viewport=f"{vp['width']}x{vp['height']}", notes="Triggered from React UI")

    try:
        with BrowserSession(width=vp["width"], height=vp["height"], headless=True) as browser:
            if mode == "happy_path" and journey.get("happy_path"):
                exec_result = run_happy_path(browser, journey, run_id)
            else:
                exec_result = run_autonomous(browser, journey, run_id)
                # If autonomous missed on a prebuilt journey with a happy_path, keep the honest result!

        eval_out = evaluate_journey_multimodal(journey, exec_result)
        obj_score = exec_result["objective_score"]
        ai_score = eval_out["ai_ease_score"]
        overall_score = round(obj_score * 0.65 + ai_score * 0.35, 2)
        if not exec_result["stop_met"]:
            overall_score = min(overall_score, 4.5)

        snap: PageSnapshot = exec_result["final_snapshot"]
        has_critical = any(f["severity"] == "CRITICAL" for f in exec_result["deterministic_findings"])
        if snap.status_code >= 400 or not exec_result["stop_met"] or exec_result["drift_detected"] or has_critical or overall_score < 6.0:
            status = "FAILED"
        elif overall_score < 8.0 or any(f["severity"] == "WARNING" for f in exec_result["deterministic_findings"]):
            status = "WARNING"
        else:
            status = "PASSED"

        record = {
            "run_id": run_id,
            "batch_id": batch_id,
            "journey_id": journey["id"],
            "journey_number": journey["number"],
            "title": journey["title"],
            "cohort": journey["cohort"],
            "category": journey["category"],
            "persona": journey["persona"],
            "mode": exec_result["mode"],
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
                "goal": journey["goal"],
                "title": snap.title,
                "headings": snap.headings[:12],
                "breadcrumbs": snap.breadcrumbs,
                "forms": snap.forms,
                "console_errors": snap.console_errors,
                "stop_detail": exec_result["stop_detail"],
            },
            "steps": exec_result["steps"],
            "findings": exec_result["deterministic_findings"] + eval_out["ai_findings"],
            "pdf_audits": exec_result["pdf_audits"],
            "error": None,
        }
        db.save_run(record)
        print(json.dumps(_to_ui_record(record)))
    finally:
        db.finish_batch(batch_id)
        db.close()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    p_run = sub.add_parser("run")
    p_run.add_argument("--payload-file", required=True)
    args = parser.parse_args()

    if args.cmd == "list":
        return cmd_list()
    return cmd_run(args.payload_file)


if __name__ == "__main__":
    raise SystemExit(main())
