"""Calibrated multimodal Gemini UX & Contensis CMS auditor (temperature=0)."""

from __future__ import annotations

import os
from typing import Any

from engine.browser import PageSnapshot, encode_image_b64
from engine.gemini_client import call_gemini_json

EVAL_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {
            "type": "string",
            "description": "Executive 2-sentence summary of the student journey and main Contensis CMS takeaway.",
        },
        "ai_ease_score": {
            "type": "number",
            "description": "Calibrated student ease score from 1.0 to 10.0 anchored to the rubric.",
        },
        "cta_clarity": {
            "type": "object",
            "properties": {
                "rating": {"type": "string", "enum": ["EXCELLENT", "GOOD", "FAIR", "POOR"]},
                "assessment": {"type": "string"},
            },
            "required": ["rating", "assessment"],
        },
        "terminology": {
            "type": "object",
            "properties": {
                "rating": {"type": "string", "enum": ["CLEAR", "MODERATE_JARGON", "HIGH_JARGON"]},
                "jargon_terms": {"type": "array", "items": {"type": "string"}},
                "assessment": {"type": "string"},
            },
            "required": ["rating", "jargon_terms", "assessment"],
        },
        "missing_information": {
            "type": "array",
            "items": {"type": "string"},
        },
        "contensis_findings": {
            "type": "array",
            "description": "Up to 4 concrete, actionable issues for the University of Hull Web & Contensis CMS team.",
            "items": {
                "type": "object",
                "properties": {
                    "severity": {"type": "string", "enum": ["CRITICAL", "WARNING", "OPPORTUNITY"]},
                    "category": {
                        "type": "string",
                        "enum": [
                            "CTA Clarity",
                            "Jargon & Copy",
                            "Missing Information",
                            "Navigation & IA",
                            "Page Layout",
                            "Accessibility",
                        ],
                    },
                    "title": {"type": "string"},
                    "impact_on_student": {"type": "string"},
                    "suggested_fix": {"type": "string"},
                    "cms_hint": {"type": "string"},
                },
                "required": ["severity", "category", "title", "impact_on_student", "suggested_fix", "cms_hint"],
            },
        },
    },
    "required": [
        "summary",
        "ai_ease_score",
        "cta_clarity",
        "terminology",
        "missing_information",
        "contensis_findings",
    ],
}


def evaluate_journey_multimodal(
    journey: dict[str, Any],
    exec_result: dict[str, Any],
    model: str | None = None,
) -> dict[str, Any]:
    """Run calibrated Gemini multimodal evaluation on the terminal screenshot + objective telemetry."""
    snap: PageSnapshot = exec_result["final_snapshot"]
    api_key = os.getenv("GEMINI_API_KEY")

    if not os.getenv("GEMINI_API_KEY"):
        return _deterministic_fallback(journey, exec_result)

    model_name = model or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    step_lines = [
        f"Step {s['step_index']} [{s['action']}] {s['url']} (HTTP {s['status_code']}) "
        f"{'clicked: ' + s['clicked_text'] if s.get('clicked_text') else ''}"
        for s in exec_result["steps"]
    ]

    prompt = f"""You are a Senior Higher Education UX & Contensis CMS Auditor reviewing a live browser test of hull.ac.uk.
Evaluate the attached screenshot of the destination page and the objective telemetry below.

JOURNEY: #{journey['number']} — {journey['title']} ({journey['cohort']})
MODE: {exec_result['mode']}
PERSONA: {journey['persona']}
GOAL: {journey['goal']}

OBJECTIVE TELEMETRY (MEASURED IN REAL PLAYWRIGHT BROWSER):
- Final URL: {snap.url} (HTTP {snap.status_code})
- Page Title: {snap.title}
- Stop Condition Met: {exec_result['stop_met']} ({exec_result['stop_detail']})
- Audience Drift Detected: {exec_result['drift_detected']} ({exec_result['drift_reason'] or 'None'})
- Clicks: {exec_result['clicks']} (Target <= {journey.get('target_clicks', 3)})
- Real Page Height: {snap.scroll_height}px ({snap.scroll_screens} desktop screens)
- Above-the-Fold Primary CTA Detected: {snap.above_fold_cta}
- Breadcrumbs Detected: {bool(snap.breadcrumbs)} ({snap.breadcrumbs})
- PDFs Audited: {len(exec_result['pdf_audits'])} ({sum(1 for p in exec_result['pdf_audits'] if not p['is_healthy'])} broken)
- Journey Path:
{chr(10).join(step_lines)}

PAGE HEADINGS: {snap.headings[:15]}
PAGE BODY EXCERPT:
{snap.body_text[:3500]}

CALIBRATED SCORING RUBRIC (STRICTLY FOLLOW):
- 9.0 - 10.0: Goal reached within target clicks, clear above-the-fold CTA, plain English, all expected info visible.
- 7.0 - 8.9: Goal reached cleanly, minor friction (extra click, minor jargon, or secondary info buried).
- 5.0 - 6.9: Goal reached but noticeable friction (unclear CTA, dense copy/jargon, missing key details, or long scroll).
- 1.0 - 4.9: Failed stop condition, audience drift, broken page, or severe UX blocker.
  (IMPORTANT: If Stop Condition Met is False, ai_ease_score MUST be <= 4.5.)

Focus your contensis_findings strictly on concrete, page-specific improvements the Web & Contensis CMS team can action (cite exact labels, headings, or jargon phrases visible on the page; do NOT repeat generic advice). Return strict JSON."""

    inputs: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    if snap.screenshot_abs:
        inputs.append({
            "type": "image",
            "data": encode_image_b64(snap.screenshot_abs),
            "mime_type": "image/jpeg",
        })

    try:
        data, _used_model = call_gemini_json(inputs=inputs, schema=EVAL_SCHEMA, model=model_name, timeout=40)
        ai_score = float(data.get("ai_ease_score", exec_result["objective_score"]))
        if not exec_result["stop_met"]:
            ai_score = min(ai_score, 4.5)
        ai_score = round(max(1.0, min(10.0, ai_score)), 2)

        ai_findings = []
        for f in data.get("contensis_findings", [])[:4]:
            ai_findings.append({
                "severity": f.get("severity", "OPPORTUNITY"),
                "category": f.get("category", "Navigation & IA"),
                "title": f.get("title", ""),
                "page_url": snap.url,
                "impact_on_student": f.get("impact_on_student", ""),
                "suggested_fix": f.get("suggested_fix", ""),
                "cms_hint": f.get("cms_hint", "Contensis Page Content"),
                "screenshot_path": snap.screenshot_rel,
            })

        return {
            "summary": data.get("summary", ""),
            "ai_ease_score": ai_score,
            "evaluation": {
                "cta_clarity": data.get("cta_clarity", {}),
                "terminology": data.get("terminology", {}),
                "missing_information": data.get("missing_information", []),
            },
            "ai_findings": ai_findings,
        }
    except Exception as exc:
        fb = _deterministic_fallback(journey, exec_result)
        fb["summary"] += f" (AI audit fallback: {str(exc)[:100]})"
        return fb


def _deterministic_fallback(journey: dict[str, Any], exec_result: dict[str, Any]) -> dict[str, Any]:
    snap: PageSnapshot = exec_result["final_snapshot"]
    score = exec_result["objective_score"]
    status_word = "reached the verified destination" if exec_result["stop_met"] else "did not reach a verified destination"
    return {
        "summary": f"{journey['title']} ({exec_result['mode']}) {status_word} at {snap.url} in {exec_result['clicks']} clicks.",
        "ai_ease_score": score,
        "evaluation": {
            "cta_clarity": {
                "rating": "GOOD" if snap.above_fold_cta else "FAIR",
                "assessment": "Above-the-fold CTA detected." if snap.above_fold_cta else "No primary CTA detected above the fold.",
            },
            "terminology": {
                "rating": "CLEAR",
                "jargon_terms": [],
                "assessment": "Deterministic mode (configure GEMINI_API_KEY for jargon analysis).",
            },
            "missing_information": [],
        },
        "ai_findings": [],
    }
