"""Deterministic stop-condition, audience-drift, PDF health, and objective scoring verifiers."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

import requests

from engine.browser import PageSnapshot


def check_audience_drift(journey: dict[str, Any], snap: PageSnapshot) -> tuple[bool, str]:
    drift_cfg = journey.get("audience_drift") or {}
    url_l = snap.url.lower()
    title_l = snap.title.lower()

    for pat in drift_cfg.get("forbidden_url_any", []):
        if pat.lower() in url_l:
            return True, f"{drift_cfg.get('reason') or 'Audience drift'} (matched URL '{pat}')"

    for pat in drift_cfg.get("forbidden_title_any", []):
        if pat.lower() in title_l:
            return True, f"{drift_cfg.get('reason') or 'Audience drift'} (matched title '{pat}')"

    return False, ""


def check_stop_condition(journey: dict[str, Any], snap: PageSnapshot) -> tuple[bool, str]:
    """Strictly verify whether the current page satisfies the journey's terminal stop condition."""
    stop_cfg = journey.get("stop_condition") or {}
    url_l = snap.url.lower()
    parsed = urlparse(url_l)

    # Never pass on the bare homepage
    if parsed.path in ("", "/"):
        return False, "Still on homepage"

    # Must not be an error page
    if snap.status_code >= 400:
        return False, f"HTTP {snap.status_code} error page"

    # Check audience drift first
    is_drift, drift_reason = check_audience_drift(journey, snap)
    if is_drift:
        return False, f"Blocked by audience drift: {drift_reason}"

    for bad in stop_cfg.get("url_none", []):
        if bad.lower() in url_l:
            return False, f"URL matched excluded pattern '{bad}'"

    url_any = stop_cfg.get("url_any", [])
    url_matched = any(p.lower() in url_l for p in url_any) if url_any else True

    combined_text = " ".join([snap.title, " ".join(snap.headings), snap.body_text[:4000]]).lower()
    text_any = stop_cfg.get("text_any", [])
    min_matches = int(stop_cfg.get("min_text_matches", 1))
    matched_terms = [t for t in text_any if t.lower() in combined_text]

    if url_matched and len(matched_terms) >= min_matches:
        return True, f"Verified terminal page (matched signals: {', '.join(matched_terms[:4])})"

    if not url_matched:
        return False, f"URL '{parsed.path}' did not match expected terminal patterns"
    return False, f"Only {len(matched_terms)}/{min_matches} required page signals found"


def audit_pdf_links(page_url: str, pdf_links: list[dict[str, str]], max_pdfs: int = 8) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    headers = {"User-Agent": "HullMysteryShopper/2.0 (PDF Health Audit)"}

    for item in pdf_links:
        url = item["url"]
        if url in seen:
            continue
        seen.add(url)
        if len(results) >= max_pdfs:
            break

        status_str = "UNKNOWN"
        is_healthy = False
        reason = ""
        try:
            r = requests.head(url, headers=headers, allow_redirects=True, timeout=8)
            if r.status_code in (403, 405):
                r = requests.get(url, headers=headers, allow_redirects=True, stream=True, timeout=10)
                r.close()
            status_str = str(r.status_code)
            is_healthy = 200 <= r.status_code < 400
            if not is_healthy:
                reason = f"Returned HTTP {r.status_code}"
        except requests.Timeout:
            status_str = "TIMEOUT"
            reason = "Request timed out after 8s"
        except Exception as exc:
            status_str = "NETWORK_ERROR"
            reason = str(exc)[:120]

        results.append({
            "page_url": page_url,
            "pdf_url": url,
            "link_text": item.get("text", ""),
            "http_status": status_str,
            "is_healthy": is_healthy,
            "reason": reason,
        })

    return results


def build_deterministic_findings(
    journey: dict[str, Any],
    snap: PageSnapshot,
    clicks: int,
    stop_met: bool,
    stop_detail: str,
    drift_detected: bool,
    drift_reason: str,
    pdf_audits: list[dict[str, Any]],
) -> tuple[float, list[dict[str, Any]]]:
    """Compute a deterministic 0-10 objective score and emit verified Contensis findings."""
    score = 10.0
    findings: list[dict[str, Any]] = []

    if snap.status_code >= 400:
        score -= 5.0
        findings.append({
            "severity": "CRITICAL",
            "category": "Broken Page",
            "title": f"Terminal page returned HTTP {snap.status_code}",
            "page_url": snap.url,
            "impact_on_student": "Prospective student hits a dead end or server error.",
            "suggested_fix": "Restore the page or configure a 301 redirect in Contensis.",
            "cms_hint": "Contensis Redirects / Page Lifecycle",
            "screenshot_path": snap.screenshot_rel,
        })

    if not stop_met:
        score -= 4.5
        findings.append({
            "severity": "CRITICAL",
            "category": "Journey Failure",
            "title": f"Failed to reach verified destination for '{journey['title']}'",
            "page_url": snap.url,
            "impact_on_student": f"Student could not complete task within {clicks} clicks ({stop_detail}).",
            "suggested_fix": "Review navigation labels, landing page signposting, and direct links from the homepage.",
            "cms_hint": "Global Navigation / Section Landing Page",
            "screenshot_path": snap.screenshot_rel,
        })

    if drift_detected:
        score -= 2.5
        findings.append({
            "severity": "CRITICAL",
            "category": "Audience Drift",
            "title": f"Audience drift detected on '{journey['title']}'",
            "page_url": snap.url,
            "impact_on_student": drift_reason,
            "suggested_fix": "Disambiguate link labels and audience pathways (e.g., Study Abroad vs. International Students; UG vs. PG).",
            "cms_hint": "Contensis Navigation & Card Labels",
            "screenshot_path": snap.screenshot_rel,
        })

    target_clicks = int(journey.get("target_clicks", 3))
    if clicks > target_clicks:
        penalty = min(2.0, (clicks - target_clicks) * 0.6)
        score -= penalty
        findings.append({
            "severity": "WARNING",
            "category": "Navigation Depth",
            "title": f"Journey took {clicks} clicks (target <= {target_clicks})",
            "page_url": snap.url,
            "impact_on_student": "Extra intermediate clicks increase drop-off on key recruitment journeys.",
            "suggested_fix": "Surface a direct pathway or clearer signposting higher up the section hierarchy.",
            "cms_hint": "Homepage / Section Hub Components",
            "screenshot_path": snap.screenshot_rel,
        })

    if not snap.breadcrumbs:
        score -= 0.7
        findings.append({
            "severity": "WARNING",
            "category": "Breadcrumbs",
            "title": "No visible or structured breadcrumbs detected on destination page",
            "page_url": snap.url,
            "impact_on_student": "Students landing deep in the site lose orientation and struggle to backtrack.",
            "suggested_fix": "Ensure the Contensis page template renders a semantic breadcrumb trail with aria-label='Breadcrumb'.",
            "cms_hint": "Contensis Page Template / Header Component",
            "screenshot_path": snap.screenshot_rel,
        })

    if snap.scroll_screens > 4.5 and not snap.above_fold_cta:
        score -= 0.8
        findings.append({
            "severity": "WARNING",
            "category": "CTA Visibility",
            "title": f"Long page ({snap.scroll_screens} screens) without an above-the-fold primary CTA",
            "page_url": snap.url,
            "impact_on_student": "Students must scroll deeply before seeing how to take action.",
            "suggested_fix": "Add a clear primary action button or jump-link bar inside the hero band.",
            "cms_hint": "Hero Banner Component",
            "screenshot_path": snap.screenshot_rel,
        })

    broken_pdfs = [p for p in pdf_audits if not p["is_healthy"]]
    for pdf in broken_pdfs:
        score -= 1.0
        findings.append({
            "severity": "CRITICAL",
            "category": "Broken PDF",
            "title": f"Broken PDF link ({pdf['http_status']}): {pdf['link_text'] or pdf['pdf_url']}",
            "page_url": snap.url,
            "impact_on_student": f"Clicking '{pdf['link_text']}' fails ({pdf['reason']}).",
            "suggested_fix": f"Replace or remove broken PDF asset: {pdf['pdf_url']}",
            "cms_hint": "Contensis Media Library / Document Links",
            "screenshot_path": snap.screenshot_rel,
        })

    score = round(max(1.0, min(10.0, score)), 2)
    return score, findings
