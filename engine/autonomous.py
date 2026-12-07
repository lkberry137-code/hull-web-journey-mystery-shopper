"""Mode B: Autonomous First-Time Student Playwright Navigator (Gemini 4 Hydrogen, temp=0)."""

from __future__ import annotations

import os
import time
from typing import Any
from urllib.parse import urlparse

from engine.browser import BrowserSession, PageSnapshot, VisibleLink, encode_image_b64
from engine.gemini_client import call_gemini_json
from engine.verifiers import (
    audit_pdf_links,
    build_deterministic_findings,
    check_audience_drift,
    check_stop_condition,
)

NAV_ACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "action": {
            "type": "string",
            "enum": ["CLICK", "STOP", "BACKTRACK"],
            "description": "CLICK a numbered link, STOP if the goal is clearly satisfied on this page, or BACKTRACK if this page is a dead end or wrong audience.",
        },
        "link_index": {
            "type": "integer",
            "description": "The exact integer index from the candidate links list when action is CLICK (otherwise -1).",
        },
        "reasoning": {
            "type": "string",
            "description": "Concise 1-2 sentence explanation from the student's perspective of why this choice was made.",
        },
    },
    "required": ["action", "link_index", "reasoning"],
}


def _candidate_links(snap: PageSnapshot, visited: set[str], limit: int = 55) -> list[VisibleLink]:
    """Filter to unvisited internal/Hull-relevant links, prioritising main/header/nav over footer."""
    cands: list[VisibleLink] = []
    for lnk in snap.links:
        norm = lnk.href.rstrip("/").lower()
        if norm in visited:
            continue
        host = (urlparse(lnk.href).hostname or "").lower()
        if host and not (host.endswith("hull.ac.uk") or "geckoform" in host or "uni-hull" in host):
            continue
        cands.append(lnk)

    zone_rank = {"main": 0, "header": 1, "nav": 2, "footer": 3}
    cands.sort(key=lambda l: (zone_rank.get(l.zone, 4), 0 if l.above_fold else 1, l.y))
    return cands[:limit]


def _ask_gemini_next_step(
    model: str | None,
    journey: dict[str, Any],
    snap: PageSnapshot,
    candidates: list[VisibleLink],
    history_summary: list[str],
    clicks_so_far: int,
    max_clicks: int,
) -> dict[str, Any]:
    link_lines = []
    for i, lnk in enumerate(candidates):
        fold = "above-fold" if lnk.above_fold else "below-fold"
        ctx = f" | section: {lnk.parent_heading}" if lnk.parent_heading else ""
        link_lines.append(f"[{i}] ({lnk.zone}, {fold}) \"{lnk.text}\" -> {lnk.href}{ctx}")

    prompt = f"""You are a real prospective student visiting hull.ac.uk for the first time.
PERSONA: {journey['persona']}
COHORT: {journey['cohort']}
GOAL: {journey['goal']}
CLICKS USED: {clicks_so_far} / {max_clicks}

CURRENT PAGE:
- URL: {snap.url}
- Title: {snap.title}
- Headings: {snap.headings[:10]}
- History so far: {history_summary[-5:]}

RULES:
1. Follow visible links only (no site search). Choose the single most obvious link a first-time student in this cohort would click.
2. Stay strictly within your cohort (e.g. Undergraduate Home students must avoid Postgraduate or Inbound International Student Visa pages; Outbound Study Abroad is NOT Inbound International Recruitment).
3. Choose STOP only if the current page genuinely satisfies the goal with concrete information or booking/application actions.
4. Choose BACKTRACK if the current page is a dead end, error, or wrong audience.

CANDIDATE LINKS ON THIS PAGE:
{chr(10).join(link_lines)}

Return strict JSON matching the schema."""

    inputs: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    if snap.screenshot_abs:
        inputs.append({
            "type": "image",
            "data": encode_image_b64(snap.screenshot_abs),
            "mime_type": "image/jpeg",
        })

    data, _used_model = call_gemini_json(inputs=inputs, schema=NAV_ACTION_SCHEMA, model=model, timeout=25)
    return data


def run_autonomous(
    browser: BrowserSession,
    journey: dict[str, Any],
    run_id: str,
    model: str | None = None,
) -> dict[str, Any]:
    """Execute Mode B (Gemini-guided First-Time Student discovery) in Playwright."""
    if not os.getenv("GEMINI_API_KEY"):
        raise RuntimeError("GEMINI_API_KEY is required for autonomous mode.")

    model_name = model or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    max_clicks = int(journey.get("max_clicks", 5))

    browser.reset_page()
    t0 = time.perf_counter()
    steps: list[dict[str, Any]] = []
    visited: set[str] = set()
    nav_stack: list[str] = []
    history_summary: list[str] = []
    drift_detected = False
    drift_reason = ""

    # Step 0: Land on start_url
    step_t = time.perf_counter()
    status_code = browser.goto(journey["start_url"])
    snap = browser.snapshot(status_code=status_code, screenshot_name=f"{run_id}_step0.jpg")
    visited.add(snap.url.rstrip("/").lower())
    nav_stack.append(snap.url)
    history_summary.append(f"LAND {snap.url} ({snap.title})")

    steps.append({
        "step_index": 0,
        "action": "LAND",
        "url": snap.url,
        "page_title": snap.title,
        "status_code": snap.status_code,
        "clicked_text": None,
        "clicked_href": None,
        "thought_process": f"Arrived at {snap.url} as {journey['persona']}.",
        "screenshot_path": snap.screenshot_rel,
        "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
        "is_drift": False,
    })

    clicks = 0
    stop_met, stop_detail = check_stop_condition(journey, snap)

    for step_idx in range(1, max_clicks + 1):
        if stop_met:
            break

        step_t = time.perf_counter()
        candidates = _candidate_links(snap, visited)
        if not candidates:
            steps.append({
                "step_index": step_idx,
                "action": "DEAD_END",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": None,
                "clicked_href": None,
                "thought_process": "No unvisited candidate links left on page.",
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            break

        try:
            decision = _ask_gemini_next_step(
                model=model_name,
                journey=journey,
                snap=snap,
                candidates=candidates,
                history_summary=history_summary,
                clicks_so_far=clicks,
                max_clicks=max_clicks,
            )
        except Exception as exc:
            steps.append({
                "step_index": step_idx,
                "action": "ERROR",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": None,
                "clicked_href": None,
                "thought_process": f"Gemini navigation call failed: {exc}",
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            break

        action = decision.get("action", "STOP")
        reasoning = decision.get("reasoning", "")
        link_idx = int(decision.get("link_index", -1))

        if action == "STOP":
            stop_met, stop_detail = check_stop_condition(journey, snap)
            steps.append({
                "step_index": step_idx,
                "action": "STOP",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": None,
                "clicked_href": None,
                "thought_process": f"{reasoning} [Verifier: {stop_detail}]",
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            break

        if action == "BACKTRACK" and len(nav_stack) > 1:
            nav_stack.pop()
            prev_url = nav_stack[-1]
            status_code = browser.goto(prev_url)
            clicks += 1
            snap = browser.snapshot(status_code=status_code, screenshot_name=f"{run_id}_step{step_idx}.jpg")
            history_summary.append(f"BACKTRACK -> {snap.url}")
            steps.append({
                "step_index": step_idx,
                "action": "BACKTRACK",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": "Back",
                "clicked_href": prev_url,
                "thought_process": reasoning,
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            continue

        if not (0 <= link_idx < len(candidates)):
            steps.append({
                "step_index": step_idx,
                "action": "DEAD_END",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": None,
                "clicked_href": None,
                "thought_process": f"Model returned invalid link index {link_idx}. {reasoning}",
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            break

        chosen = candidates[link_idx]
        browser.capture_screenshot(f"{run_id}_step{step_idx - 1}.jpg", highlight_href=chosen.href)
        status_code = browser.navigate_link(chosen.href)
        clicks += 1
        snap = browser.snapshot(status_code=status_code, screenshot_name=f"{run_id}_step{step_idx}.jpg")
        visited.add(snap.url.rstrip("/").lower())
        nav_stack.append(snap.url)
        history_summary.append(f"CLICK '{chosen.text}' -> {snap.url}")

        is_drift, d_reason = check_audience_drift(journey, snap)
        if is_drift:
            drift_detected = True
            drift_reason = d_reason

        stop_met, stop_detail = check_stop_condition(journey, snap)
        steps.append({
            "step_index": step_idx,
            "action": "CLICK",
            "url": snap.url,
            "page_title": snap.title,
            "status_code": snap.status_code,
            "clicked_text": chosen.text,
            "clicked_href": chosen.href,
            "thought_process": f"{reasoning} [Verifier: {stop_detail}]",
            "screenshot_path": snap.screenshot_rel,
            "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
            "is_drift": is_drift,
        })

    pdf_audits = audit_pdf_links(snap.url, snap.pdf_links)
    obj_score, det_findings = build_deterministic_findings(
        journey=journey,
        snap=snap,
        clicks=clicks,
        stop_met=stop_met,
        stop_detail=stop_detail,
        drift_detected=drift_detected,
        drift_reason=drift_reason,
        pdf_audits=pdf_audits,
    )

    return {
        "mode": "autonomous",
        "duration_seconds": round(time.perf_counter() - t0, 2),
        "final_snapshot": snap,
        "clicks": clicks,
        "stop_met": stop_met,
        "stop_detail": stop_detail,
        "drift_detected": drift_detected,
        "drift_reason": drift_reason,
        "steps": steps,
        "pdf_audits": pdf_audits,
        "objective_score": obj_score,
        "deterministic_findings": det_findings,
    }
