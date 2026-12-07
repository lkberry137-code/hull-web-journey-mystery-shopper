"""Fast, timeout-safe Gemini Interactions API client with automatic 429/503 model fallback."""

from __future__ import annotations

import json
import os
import time
from typing import Any

import requests

INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
FALLBACK_CHAIN = [
    "gemini-3.5-flash-lite",
    "gemini-4-argon",
    "gemini-3.1-flash-lite",
]


def _extract_output_text(payload: dict[str, Any]) -> str:
    if payload.get("output_text"):
        return str(payload["output_text"])
    for step in reversed(payload.get("steps", [])):
        if step.get("type") == "model_output":
            parts = [c.get("text", "") for c in step.get("content", []) if c.get("type") == "text"]
            joined = "".join(parts).strip()
            if joined:
                return joined
    raise ValueError(f"No model_output text found in response: {str(payload)[:250]}")


def call_gemini_json(
    inputs: list[dict[str, Any]],
    schema: dict[str, Any],
    model: str | None = None,
    timeout: int = 25,
) -> tuple[dict[str, Any], str]:
    """Call Gemini Interactions API (v1beta) with strict JSON schema and instant 429/503 failover."""
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not configured")

    preferred = model or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    models = [preferred] + [m for m in FALLBACK_CHAIN if m != preferred]

    last_error = "Unknown Gemini error"
    for m in models:
        for attempt in range(3):
            try:
                resp = requests.post(
                    INTERACTIONS_URL,
                    headers={
                        "x-goog-api-key": api_key,
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": m,
                        "input": inputs,
                        "generation_config": {"temperature": 0.0},
                        "response_format": {
                            "type": "text",
                            "mime_type": "application/json",
                            "schema": schema,
                        },
                        "store": False,
                    },
                    timeout=timeout,
                )
                if resp.status_code == 200:
                    text = _extract_output_text(resp.json())
                    return json.loads(text), m

                last_error = f"HTTP {resp.status_code} ({m}): {resp.text[:180]}"
                if resp.status_code in (429, 500, 502, 503, 504):
                    if attempt < 2:
                        time.sleep(4 * (attempt + 1))
                        continue
                    break
                raise RuntimeError(last_error)
            except requests.Timeout:
                last_error = f"Timeout after {timeout}s ({m})"
                if attempt < 2:
                    time.sleep(2)
                    continue
                break
            except requests.RequestException as exc:
                last_error = f"Network error ({m}): {exc}"
                break

    raise RuntimeError(last_error)
