"""Mode A: Deterministic Scripted Happy-Path Playwright Runner."""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import urlparse

from engine.browser import BrowserSession, PageSnapshot, VisibleLink
from engine.verifiers import (
    audit_pdf_links,
    build_deterministic_findings,
    check_audience_drift,
    check_stop_condition,
)


def _score_link_for_step(link: VisibleLink, step_spec: dict[str, Any], visited: set[str]) -> int:
    norm_href = link.href.rstrip("/").lower()
    if norm_href in visited:
        return -1000

    # Keep navigation within hull.ac.uk or known Hull booking/portal subdomains
    host = (urlparse(link.href).hostname or "").lower()
    if host and not (host.endswith("hull.ac.uk") or "geckoform" in host or "uni-hull" in host):
        return -500

    text_l = f"{link.text} {link.aria_label} {link.parent_heading}".lower()
    href_l = link.href.lower()

    score = 0
    for idx, pat in enumerate(step_spec.get("text_any", [])):
        if pat.lower() in text_l:
            # Earlier patterns have higher priority
            score += max(20, 60 - idx * 8)
            if link.text.strip().lower() == pat.lower():
                score += 25

    for idx, pat in enumerate(step_spec.get("href_any", [])):
        if pat.lower() in href_l:
            score += max(15, 45 - idx * 6)

    if score <= 0:
        return 0

    # Prefer main/header/nav over footer links
    zone_bonus = {"main": 18, "header": 15, "nav": 14, "footer": 2}.get(link.zone, 5)
    score += zone_bonus
    if link.above_fold:
        score += 10
    if link.is_cta:
        score += 8
    return score


def run_happy_path(
    browser: BrowserSession,
    journey: dict[str, Any],
    run_id: str,
) -> dict[str, Any]:
    """Execute Mode A (deterministic Happy Path) and return raw execution telemetry."""
    browser.reset_page()
    t0 = time.perf_counter()
    steps: list[dict[str, Any]] = []
    visited: set[str] = set()
    drift_detected = False
    drift_reason = ""

    # Step 0: Land on start_url
    step_t = time.perf_counter()
    status_code = browser.goto(journey["start_url"])
    snap = browser.snapshot(status_code=status_code, screenshot_name=f"{run_id}_step0.jpg")
    visited.add(snap.url.rstrip("/").lower())

    steps.append({
        "step_index": 0,
        "action": "LAND",
        "url": snap.url,
        "page_title": snap.title,
        "status_code": snap.status_code,
        "clicked_text": None,
        "clicked_href": None,
        "thought_process": f"Loaded starting page ({journey['start_url']}).",
        "screenshot_path": snap.screenshot_rel,
        "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
        "is_drift": False,
    })

    clicks = 0
    stop_met, stop_detail = check_stop_condition(journey, snap)

    for idx, step_spec in enumerate(journey.get("happy_path", []), start=1):
        if stop_met:
            break

        step_t = time.perf_counter()
        best_link: VisibleLink | None = None
        best_score = 0
        for lnk in snap.links:
            sc = _score_link_for_step(lnk, step_spec, visited)
            if sc > best_score:
                best_score = sc
                best_link = lnk

        if best_link is None:
            steps.append({
                "step_index": idx,
                "action": "DEAD_END",
                "url": snap.url,
                "page_title": snap.title,
                "status_code": snap.status_code,
                "clicked_text": None,
                "clicked_href": None,
                "thought_process": f"Happy-path selector failed: could not find '{step_spec['label']}' on {snap.url}.",
                "screenshot_path": snap.screenshot_rel,
                "elapsed_ms": int((time.perf_counter() - step_t) * 1000),
                "is_drift": False,
            })
            break

        # Re-capture pre-click highlight on previous step if helpful, then click
        browser.capture_screenshot(f"{run_id}_step{idx - 1}.jpg", highlight_href=best_link.href)
        status_code = browser.navigate_link(best_link.href)
        clicks += 1
        snap = browser.snapshot(status_code=status_code, screenshot_name=f"{run_id}_step{idx}.jpg")
        visited.add(snap.url.rstrip("/").lower())

        is_drift, d_reason = check_audience_drift(journey, snap)
        if is_drift:
            drift_detected = True
            drift_reason = d_reason

        stop_met, stop_detail = check_stop_condition(journey, snap)
        steps.append({
            "step_index": idx,
            "action": "CLICK",
            "url": snap.url,
            "page_title": snap.title,
            "status_code": snap.status_code,
            "clicked_text": best_link.text,
            "clicked_href": best_link.href,
            "thought_process": f"Followed happy-path step '{step_spec['label']}' via '{best_link.text}' ({best_link.zone}). {stop_detail}.",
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
        "mode": "happy_path",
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
