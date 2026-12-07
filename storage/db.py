"""SQLite persistence and run-over-run Contensis issue diffing."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent.parent / "mystery_shopper.db"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def make_fingerprint(
    journey_id: str,
    mode: str,
    category: str,
    page_url: str,
    title: str,
) -> str:
    norm = "|".join([
        journey_id.strip().lower(),
        mode.strip().lower(),
        category.strip().lower(),
        page_url.strip().lower().rstrip("/"),
        " ".join(title.strip().lower().split())[:120],
    ])
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:16]


class MysteryShopperDB:
    def __init__(self, db_path: Path | str = DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self._init_schema()

    def close(self) -> None:
        self.conn.close()

    def _init_schema(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS audit_batches (
                batch_id TEXT PRIMARY KEY,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                mode TEXT NOT NULL,
                viewport TEXT NOT NULL DEFAULT '1440x900',
                notes TEXT
            );

            CREATE TABLE IF NOT EXISTS journey_runs (
                run_id TEXT PRIMARY KEY,
                batch_id TEXT NOT NULL REFERENCES audit_batches(batch_id) ON DELETE CASCADE,
                journey_id TEXT NOT NULL,
                journey_number INTEGER NOT NULL,
                title TEXT NOT NULL,
                cohort TEXT NOT NULL,
                category TEXT NOT NULL,
                persona TEXT NOT NULL,
                mode TEXT NOT NULL,
                status TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                duration_seconds REAL DEFAULT 0,
                start_url TEXT NOT NULL,
                final_url TEXT,
                clicks INTEGER DEFAULT 0,
                target_clicks INTEGER DEFAULT 3,
                scroll_depth_px INTEGER DEFAULT 0,
                viewport_height_px INTEGER DEFAULT 900,
                scroll_screens REAL DEFAULT 0,
                above_fold_cta INTEGER DEFAULT 0,
                breadcrumbs_present INTEGER DEFAULT 0,
                stop_condition_met INTEGER DEFAULT 0,
                drift_detected INTEGER DEFAULT 0,
                drift_reason TEXT,
                objective_score REAL DEFAULT 0,
                ai_ease_score REAL DEFAULT 0,
                overall_score REAL DEFAULT 0,
                summary TEXT,
                evaluation_json TEXT,
                extracted_json TEXT,
                error TEXT
            );

            CREATE TABLE IF NOT EXISTS journey_steps (
                step_id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL REFERENCES journey_runs(run_id) ON DELETE CASCADE,
                step_index INTEGER NOT NULL,
                action TEXT NOT NULL,
                url TEXT NOT NULL,
                page_title TEXT,
                status_code INTEGER DEFAULT 200,
                clicked_text TEXT,
                clicked_href TEXT,
                thought_process TEXT,
                screenshot_path TEXT,
                elapsed_ms INTEGER DEFAULT 0,
                is_drift INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS contensis_findings (
                finding_id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL REFERENCES journey_runs(run_id) ON DELETE CASCADE,
                journey_id TEXT NOT NULL,
                mode TEXT NOT NULL,
                severity TEXT NOT NULL,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                page_url TEXT NOT NULL,
                impact_on_student TEXT NOT NULL,
                suggested_fix TEXT NOT NULL,
                cms_hint TEXT,
                screenshot_path TEXT,
                fingerprint TEXT NOT NULL,
                diff_status TEXT NOT NULL DEFAULT 'NEW'
            );

            CREATE TABLE IF NOT EXISTS pdf_audits (
                audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL REFERENCES journey_runs(run_id) ON DELETE CASCADE,
                page_url TEXT NOT NULL,
                pdf_url TEXT NOT NULL,
                link_text TEXT,
                http_status TEXT NOT NULL,
                is_healthy INTEGER NOT NULL,
                reason TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_runs_journey_mode ON journey_runs(journey_id, mode, started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_findings_run ON contensis_findings(run_id);
            CREATE INDEX IF NOT EXISTS idx_findings_fp ON contensis_findings(fingerprint);
            """
        )
        self.conn.commit()

    def create_batch(self, batch_id: str, mode: str, viewport: str = "1440x900", notes: str = "") -> None:
        self.conn.execute(
            "INSERT INTO audit_batches (batch_id, started_at, mode, viewport, notes) VALUES (?, ?, ?, ?, ?)",
            (batch_id, utc_now(), mode, viewport, notes),
        )
        self.conn.commit()

    def finish_batch(self, batch_id: str) -> None:
        self.conn.execute(
            "UPDATE audit_batches SET finished_at = ? WHERE batch_id = ?",
            (utc_now(), batch_id),
        )
        self.conn.commit()

    def _previous_fingerprints(self, journey_id: str, mode: str, current_run_id: str) -> set[str]:
        row = self.conn.execute(
            """
            SELECT run_id FROM journey_runs
            WHERE journey_id = ? AND mode = ? AND run_id != ?
            ORDER BY started_at DESC LIMIT 1
            """,
            (journey_id, mode, current_run_id),
        ).fetchone()
        if not row:
            return set()
        rows = self.conn.execute(
            "SELECT fingerprint FROM contensis_findings WHERE run_id = ?",
            (row["run_id"],),
        ).fetchall()
        return {r["fingerprint"] for r in rows}

    def save_run(self, run: dict[str, Any]) -> None:
        prev_fps = self._previous_fingerprints(run["journey_id"], run["mode"], run["run_id"])

        self.conn.execute(
            """
            INSERT INTO journey_runs (
                run_id, batch_id, journey_id, journey_number, title, cohort, category, persona,
                mode, status, started_at, finished_at, duration_seconds, start_url, final_url,
                clicks, target_clicks, scroll_depth_px, viewport_height_px, scroll_screens,
                above_fold_cta, breadcrumbs_present, stop_condition_met, drift_detected,
                drift_reason, objective_score, ai_ease_score, overall_score, summary,
                evaluation_json, extracted_json, error
            ) VALUES (
                :run_id, :batch_id, :journey_id, :journey_number, :title, :cohort, :category, :persona,
                :mode, :status, :started_at, :finished_at, :duration_seconds, :start_url, :final_url,
                :clicks, :target_clicks, :scroll_depth_px, :viewport_height_px, :scroll_screens,
                :above_fold_cta, :breadcrumbs_present, :stop_condition_met, :drift_detected,
                :drift_reason, :objective_score, :ai_ease_score, :overall_score, :summary,
                :evaluation_json, :extracted_json, :error
            )
            """,
            {
                "run_id": run["run_id"],
                "batch_id": run["batch_id"],
                "journey_id": run["journey_id"],
                "journey_number": run["journey_number"],
                "title": run["title"],
                "cohort": run["cohort"],
                "category": run["category"],
                "persona": run["persona"],
                "mode": run["mode"],
                "status": run["status"],
                "started_at": run["started_at"],
                "finished_at": run.get("finished_at") or utc_now(),
                "duration_seconds": run.get("duration_seconds", 0.0),
                "start_url": run["start_url"],
                "final_url": run.get("final_url"),
                "clicks": run.get("clicks", 0),
                "target_clicks": run.get("target_clicks", 3),
                "scroll_depth_px": run.get("scroll_depth_px", 0),
                "viewport_height_px": run.get("viewport_height_px", 900),
                "scroll_screens": run.get("scroll_screens", 0.0),
                "above_fold_cta": int(bool(run.get("above_fold_cta", False))),
                "breadcrumbs_present": int(bool(run.get("breadcrumbs_present", False))),
                "stop_condition_met": int(bool(run.get("stop_condition_met", False))),
                "drift_detected": int(bool(run.get("drift_detected", False))),
                "drift_reason": run.get("drift_reason"),
                "objective_score": run.get("objective_score", 0.0),
                "ai_ease_score": run.get("ai_ease_score", 0.0),
                "overall_score": run.get("overall_score", 0.0),
                "summary": run.get("summary", ""),
                "evaluation_json": json.dumps(run.get("evaluation") or {}),
                "extracted_json": json.dumps(run.get("extracted") or {}),
                "error": run.get("error"),
            },
        )

        for step in run.get("steps", []):
            self.conn.execute(
                """
                INSERT INTO journey_steps (
                    run_id, step_index, action, url, page_title, status_code,
                    clicked_text, clicked_href, thought_process, screenshot_path,
                    elapsed_ms, is_drift
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run["run_id"],
                    step["step_index"],
                    step["action"],
                    step["url"],
                    step.get("page_title", ""),
                    step.get("status_code", 200),
                    step.get("clicked_text"),
                    step.get("clicked_href"),
                    step.get("thought_process"),
                    step.get("screenshot_path"),
                    step.get("elapsed_ms", 0),
                    int(bool(step.get("is_drift", False))),
                ),
            )

        for finding in run.get("findings", []):
            fp = make_fingerprint(
                run["journey_id"],
                run["mode"],
                finding.get("category", "UX"),
                finding.get("page_url", run.get("final_url") or run["start_url"]),
                finding.get("title", ""),
            )
            diff_status = "PERSISTING" if fp in prev_fps else "NEW"
            self.conn.execute(
                """
                INSERT INTO contensis_findings (
                    run_id, journey_id, mode, severity, category, title, page_url,
                    impact_on_student, suggested_fix, cms_hint, screenshot_path,
                    fingerprint, diff_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run["run_id"],
                    run["journey_id"],
                    run["mode"],
                    finding.get("severity", "WARNING"),
                    finding.get("category", "UX"),
                    finding.get("title", "Untitled finding"),
                    finding.get("page_url", run.get("final_url") or run["start_url"]),
                    finding.get("impact_on_student", ""),
                    finding.get("suggested_fix", ""),
                    finding.get("cms_hint", ""),
                    finding.get("screenshot_path"),
                    fp,
                    diff_status,
                ),
            )

        for pdf in run.get("pdf_audits", []):
            self.conn.execute(
                """
                INSERT INTO pdf_audits (
                    run_id, page_url, pdf_url, link_text, http_status, is_healthy, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run["run_id"],
                    pdf.get("page_url", run.get("final_url") or ""),
                    pdf["pdf_url"],
                    pdf.get("link_text", ""),
                    str(pdf.get("http_status", "UNKNOWN")),
                    int(bool(pdf.get("is_healthy", False))),
                    pdf.get("reason", ""),
                ),
            )

        self.conn.commit()

    def get_latest_runs(self) -> list[dict[str, Any]]:
        """Return the latest run per (journey_id, mode) with steps, findings, and PDFs."""
        rows = self.conn.execute(
            """
            SELECT r.*
            FROM journey_runs r
            INNER JOIN (
                SELECT journey_id, mode, MAX(started_at) AS max_started
                FROM journey_runs
                GROUP BY journey_id, mode
            ) latest
              ON r.journey_id = latest.journey_id
             AND r.mode = latest.mode
             AND r.started_at = latest.max_started
            ORDER BY r.journey_number ASC, r.mode ASC
            """
        ).fetchall()

        results: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            item["above_fold_cta"] = bool(item["above_fold_cta"])
            item["breadcrumbs_present"] = bool(item["breadcrumbs_present"])
            item["stop_condition_met"] = bool(item["stop_condition_met"])
            item["drift_detected"] = bool(item["drift_detected"])
            item["evaluation"] = json.loads(item.pop("evaluation_json") or "{}")
            item["extracted"] = json.loads(item.pop("extracted_json") or "{}")
            item["steps"] = [
                dict(s)
                for s in self.conn.execute(
                    "SELECT * FROM journey_steps WHERE run_id = ? ORDER BY step_index ASC",
                    (item["run_id"],),
                ).fetchall()
            ]
            item["findings"] = [
                dict(f)
                for f in self.conn.execute(
                    "SELECT * FROM contensis_findings WHERE run_id = ? ORDER BY CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END",
                    (item["run_id"],),
                ).fetchall()
            ]
            item["pdf_audits"] = [
                dict(p)
                for p in self.conn.execute(
                    "SELECT * FROM pdf_audits WHERE run_id = ?",
                    (item["run_id"],),
                ).fetchall()
            ]
            results.append(item)
        return results

    def get_recent_batches(self, limit: int = 10) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            """
            SELECT b.*,
                   COUNT(r.run_id) AS run_count,
                   SUM(CASE WHEN r.status = 'PASSED' THEN 1 ELSE 0 END) AS passed_count,
                   SUM(CASE WHEN r.status = 'WARNING' THEN 1 ELSE 0 END) AS warning_count,
                   SUM(CASE WHEN r.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                   ROUND(AVG(r.overall_score), 2) AS avg_score
            FROM audit_batches b
            LEFT JOIN journey_runs r ON b.batch_id = r.batch_id
            GROUP BY b.batch_id
            ORDER BY b.started_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]
