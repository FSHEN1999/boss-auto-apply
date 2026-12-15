from __future__ import annotations

import csv
import json
import os
import subprocess
import sys
import sqlite3
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, urlparse
from datetime import datetime

from manual_review import assess_manual_review
from storage import sync_dashboard_chat_states


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DB_PATH = DATA / "boss_data.db"
DATABASE_URL = os.environ.get("BOSS_DATABASE_URL", "").strip()
PYTHON = ROOT / ".venv" / "Scripts" / "python.exe"
if not PYTHON.exists():
    PYTHON = Path(sys.executable)
START_ARGS = [
    "-u",
    "-B",
    "main.py",
    "--chat-watch",
    "--interval",
    os.environ.get("BOSS_WATCH_INTERVAL", "120"),
    "--rounds",
    os.environ.get("BOSS_WATCH_ROUNDS", "0"),
]




def _row_to_dict(row) -> dict:
    return dict(row) if row is not None else {}


def _fetchone(sql: str, params: tuple = ()) -> dict:
    if DATABASE_URL:
        try:
            import psycopg
            with psycopg.connect(DATABASE_URL) as conn:
                with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
                    cur.execute(sql.replace("?", "%s"), params)
                    row = cur.fetchone()
                    return _row_to_dict(row)
        except Exception:
            return {}
    try:
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        try:
            row = conn.execute(sql, params).fetchone()
        finally:
            conn.close()
        return _row_to_dict(row)
    except Exception:
        return {}


def identity() -> dict:
    try:
        row = _fetchone(
            """
            SELECT users.id, users.email, users.phone, users.status, users.created_at, users.updated_at
            FROM auth_sessions
            JOIN users ON users.id = auth_sessions.user_id
            WHERE auth_sessions.revoked_at IS NULL
            ORDER BY auth_sessions.created_at DESC
            LIMIT 1
            """
        )
        if not row:
            row = _fetchone("SELECT id, email, phone, status, created_at, updated_at FROM users ORDER BY id DESC LIMIT 1")
        user = _row_to_dict(row)
        return {"user": user, "email": user.get("email") or "未登录"}
    except Exception as exc:
        return {"user": {}, "email": "未登录", "error": str(exc)}


def user_salary_expect(email: str = "") -> dict:
    current = _normalize_email(email)
    if not current:
        return {}
    return _fetchone(
        """
        SELECT profiles.expected_salary_min_k, profiles.expected_salary_max_k
        FROM profiles
        JOIN users ON users.id = profiles.user_id
        WHERE lower(users.email) = ?
        ORDER BY profiles.updated_at DESC, profiles.id DESC
        LIMIT 1
        """,
        (current,),
    )


def profile_salary_expect(profile_id: Optional[int] = None) -> dict:
    if not profile_id:
        return {}
    return _fetchone(
        """
        SELECT expected_salary_min_k, expected_salary_max_k
        FROM profiles
        WHERE id = ?
        ORDER BY updated_at DESC, id DESC
        LIMIT 1
        """,
        (int(profile_id),),
    )


def task_salary_expect(task_id: Optional[int] = None) -> dict:
    if not task_id:
        return {}
    return _fetchone(
        """
        SELECT profiles.expected_salary_min_k, profiles.expected_salary_max_k, delivery_tasks.profile_id
        FROM delivery_tasks
        JOIN profiles ON profiles.id = delivery_tasks.profile_id
        WHERE delivery_tasks.id = ?
        LIMIT 1
        """,
        (int(task_id),),
    )


def agent_config() -> dict:
    return {
        "base_url": os.environ.get("BOSS_QWEN_BASE_URL", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"),
        "model": os.environ.get("BOSS_QWEN_MODEL", "qwen3.6-plus"),
        "api_key_set": bool(os.environ.get("BOSS_QWEN_API_KEY") or os.environ.get("DASHSCOPE_API_KEY")),
    }


def _save_local_agent_config(payload: dict) -> tuple[int, str]:
    """Validate a run-scoped agent config from the console.

    The console never persists API keys server-side: the values are only used
    as environment overrides for the runner process it starts. Returning them
    separately keeps that contract explicit.
    """
    base_url = str(payload.get("base_url") or "").strip().rstrip("/")
    api_key = str(payload.get("api_key") or "").strip()
    model = str(payload.get("model") or "").strip()
    if not (base_url and api_key and model):
        return 400, "base_url、api_key、model 都需要填写"
    return 200, "ok"


def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default
    except Exception as exc:
        return {"error": str(exc)}


def _normalize_email(email: str = "") -> str:
    return (email or "").strip().lower()


def _conversation_belongs_to_email(row: dict, email: str) -> bool:
    current = _normalize_email(email)
    if not current:
        return True
    extra = row.get("extra") if isinstance(row, dict) else {}
    extra = extra if isinstance(extra, dict) else {}
    candidates = [
        row.get("user_email", ""),
        row.get("email", ""),
        extra.get("user_email", ""),
        extra.get("email", ""),
        extra.get("boss_saas_email", ""),
    ]
    return any(_normalize_email(value) == current for value in candidates)


def _filter_conversations_by_email(conversations: dict, email: str) -> dict:
    current = _normalize_email(email)
    if not current or not isinstance(conversations, dict):
        return conversations if isinstance(conversations, dict) else {}
    return {
        key: row
        for key, row in conversations.items()
        if isinstance(row, dict) and _conversation_belongs_to_email(row, current)
    }


def _tail_jsonl(path: Path, limit: int = 30) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    try:
        lines = path.read_text(encoding="utf-8").splitlines()[-limit:]
        for line in lines:
            try:
                rows.append(json.loads(line))
            except Exception:
                rows.append({"raw": line[:300]})
    except Exception as exc:
        rows.append({"error": str(exc)})
    return rows


def _tail_text(path: Path, limit: int = 120) -> list[str]:
    if not path.exists():
        return []
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as handle:
            return [line.rstrip("\n") for line in deque(handle, maxlen=limit)]
    except Exception as exc:
        return [f"[tail error] {exc}"]


def _job_stats() -> dict:
    path = DATA / "jobs_log.csv"
    stats = {"total": 0, "success": 0, "skipped": 0, "failed": 0, "recent": []}
    if not path.exists():
        return stats
    try:
        with path.open("r", encoding="utf-8", newline="") as handle:
            rows = list(csv.DictReader(handle))
        for row in rows:
            stats["total"] += 1
            status = row.get("状态", "")
            if status in stats:
                stats[status] += 1
        stats["recent"] = rows[-20:][::-1]
    except Exception as exc:
        stats["error"] = str(exc)
    return stats


def snapshot(email: str = "", task_id: Optional[int] = None, boss_account_id: Optional[int] = None) -> dict:
    requested_email = _normalize_email(email)
    sync_result = sync_dashboard_chat_states(
        email=requested_email,
        task_id=task_id,
        boss_account_id=boss_account_id,
    )
    all_conversations = _read_json(DATA / "chat_states.json", {})
    conversations = _filter_conversations_by_email(all_conversations, requested_email)
    jobs = _job_stats()
    todos = _conversation_todos(conversations)
    replied_companies = _replied_companies(conversations)
    message_rows = _message_rows(conversations)
    low_auto_rows = [
        row for row in message_rows
        if row.get("risk_level") == "low" and not row.get("silent_handled")
    ]
    low_silent_rows = [
        row for row in message_rows
        if row.get("risk_level") == "low" and row.get("silent_handled")
    ]
    medium_suggestions = [row for row in message_rows if row.get("risk_level") == "medium"]
    high_alerts = [row for row in message_rows if row.get("risk_level") == "high"]
    manual_todos = [row for row in todos if row.get("manual_review")]
    strategy_todos = [row for row in replied_companies if row.get("ai_strategy_candidate")]
    return {
        "status": _read_json(DATA / "apply_status.json", {}),
        "jobs": jobs,
        "chat_state": _read_json(DATA / "chat_state.json", {}),
        "conversations": conversations,
        "filtered_email": requested_email,
        "todos": todos,
        "replied_companies": replied_companies,
        "manual_todos": manual_todos,
        "strategy_todos": strategy_todos,
        "message_rows": message_rows,
        "low_auto_rows": low_auto_rows,
        "low_silent_rows": low_silent_rows,
        "medium_suggestions": medium_suggestions,
        "high_alerts": high_alerts,
        "db_sync": sync_result,
        "ai_calls": _tail_jsonl(DATA / "ai_calls.jsonl"),
        "run_log_tail": _tail_text(DATA / "run.log"),
        "interviews": _read_json(DATA / "interviews.json", []),
        "lock": _lock_status(),
        "runner_processes": _runner_processes(),
        "todo_count": len(todos),
        "need_reply_count": sum(1 for row in todos if row.get("needs_reply")),
        "manual_review_count": len(manual_todos),
        "strategy_candidate_count": len(strategy_todos),
        "low_auto_count": len(low_auto_rows),
        "low_silent_count": len(low_silent_rows),
        "medium_suggestion_count": len(medium_suggestions),
        "high_alert_count": len(high_alerts),
        "hr_reply_count": len(replied_companies),
    }


def _lock_status() -> dict:
    try:
        import run_lock
        return run_lock.status()
    except Exception as exc:
        return {"error": str(exc)}


def _runner_processes() -> list[dict]:
    runners = []
    try:
        import psutil

        for proc in psutil.process_iter(["pid", "name", "cmdline"]):
            try:
                cmd = " ".join(proc.info.get("cmdline") or [])
                proc_cwd = proc.cwd()
                if _is_auto_reply_process(cmd, proc_cwd):
                    runners.append(
                        {
                            "pid": proc.info.get("pid"),
                            "name": proc.info.get("name", ""),
                            "cmd": cmd[:260],
                            "cwd": proc_cwd,
                            "started_at": datetime.fromtimestamp(proc.create_time()).strftime("%Y-%m-%d %H:%M:%S"),
                        }
                    )
            except Exception:
                continue
    except Exception:
        if os.name == "nt":
            try:
                result = subprocess.run(
                    [
                        "wmic",
                        "process",
                        "where",
                        "name='python.exe'",
                        "get",
                        "ProcessId,CommandLine",
                        "/format:csv",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=10,
                    encoding="utf-8",
                    errors="ignore",
                    creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0,
                )
                for line in (result.stdout or "").splitlines():
                    if not _is_auto_reply_process(line):
                        continue
                    parts = line.rsplit(",", 1)
                    if len(parts) != 2:
                        continue
                    runners.append({"pid": parts[1].strip(), "name": "python.exe", "cmd": parts[0][-260:]})
            except Exception:
                pass
    return runners


def _conversation_todos(conversations) -> list[dict]:
    todos = []
    if not isinstance(conversations, dict):
        return todos
    for key, row in conversations.items():
        extra = row.get("extra") or {}
        last_hr = row.get("last_hr_text") or ""
        my_last = row.get("my_last_reply") or ""
        stage = row.get("stage") or ""
        if stage == "dead":
            continue
        manual = bool(extra.get("manual_review_required"))
        needs_reply = bool(last_hr and row.get("last_hr_ts", "") >= row.get("my_last_ts", ""))
        resume_status = extra.get("resume_status", "")
        if needs_reply or not resume_status or manual:
            inferred = _review_fields(row, extra)
            tag = inferred["manual_tag"]
            label = inferred["manual_label"]
            todos.append({
                "key": key,
                "company": row.get("company", ""),
                "hr_name": row.get("hr_name", ""),
                "job_title": row.get("job_title", ""),
                "stage": stage,
                "last_intent": row.get("last_intent", ""),
                "last_hr_text": last_hr,
                "my_last_reply": my_last,
                "resume_status": resume_status,
                "updated_at": row.get("updated_at", ""),
                "needs_reply": needs_reply,
                "manual_review": manual,
                **inferred,
            })
    return sorted(todos, key=lambda x: x.get("updated_at", ""), reverse=True)[:30]


def _replied_companies(conversations) -> list[dict]:
    rows = []
    if not isinstance(conversations, dict):
        return rows
    for key, row in conversations.items():
        last_hr = row.get("last_hr_text") or ""
        if not last_hr:
            continue
        extra = row.get("extra") or {}
        inferred = _review_fields(row, extra)
        rows.append({
            "key": key,
            "company": row.get("company", ""),
            "hr_name": row.get("hr_name", ""),
            "job_title": row.get("job_title", ""),
            "job_salary": extra.get("job_salary", ""),
            "stage": row.get("stage", ""),
            "last_intent": row.get("last_intent", ""),
            "last_hr_text": last_hr,
            "my_last_reply": row.get("my_last_reply", ""),
            "resume_status": extra.get("resume_status", ""),
            "updated_at": row.get("updated_at", ""),
            "manual_review": bool(extra.get("manual_review_required")),
            **inferred,
        })
    return sorted(rows, key=lambda x: x.get("updated_at", ""), reverse=True)[:50]


def _message_rows(conversations) -> list[dict]:
    rows = []
    if not isinstance(conversations, dict):
        return rows
    for key, row in conversations.items():
        last_hr = row.get("last_hr_text") or ""
        if not last_hr:
            continue
        extra = row.get("extra") or {}
        inferred = _review_fields(row, extra)
        risk = inferred.get("manual_risk") or "low"
        risk = risk if risk in {"low", "medium", "high"} else "low"
        suggested_reply = extra.get("suggested_reply") or row.get("my_last_reply", "")
        silent_handled = bool(risk == "low" and not suggested_reply.strip())
        risk_action = "静默处理" if silent_handled else (
            inferred.get("manual_action") or ("自动回复" if risk == "low" else "人工确认")
        )
        risk_note = inferred.get("manual_note", "") or (
            "已识别为无需回复的低风险消息，自动标记处理。" if silent_handled else ""
        )
        rows.append({
            "key": key,
            "company": row.get("company", ""),
            "hr_name": row.get("hr_name", ""),
            "job_title": row.get("job_title", ""),
            "job_salary": extra.get("job_salary", ""),
            "stage": row.get("stage", ""),
            "last_intent": row.get("last_intent", ""),
            "last_hr_text": last_hr,
            "my_last_reply": row.get("my_last_reply", ""),
            "suggested_reply": suggested_reply,
            "updated_at": row.get("updated_at", ""),
            "needs_reply": bool(last_hr and row.get("last_hr_ts", "") >= row.get("my_last_ts", "")),
            "risk_level": risk,
            "risk_label": inferred.get("manual_label") or row.get("last_intent", "") or "低风险",
            "risk_action": risk_action,
            "risk_note": risk_note,
            "silent_handled": silent_handled,
            "manual_review": bool(extra.get("manual_review_required")),
            **inferred,
            "risk_action": risk_action,
            "risk_note": risk_note,
        })
    return sorted(rows, key=lambda x: x.get("updated_at", ""), reverse=True)[:80]


def _review_fields(row: dict, extra: dict) -> dict:
    tag = extra.get("manual_review_tag", "")
    if not tag:
        decision = assess_manual_review(
            row.get("last_intent", ""),
            row.get("last_hr_text", ""),
            extra.get("intent_confidence", ""),
        )
        if decision.tag:
            return {
                "manual_tag": decision.tag,
                "manual_label": decision.label,
                "manual_risk": decision.risk,
                "manual_action": decision.action,
                "manual_reason": extra.get("manual_review_reason", ""),
                "manual_note": decision.note,
                "ai_strategy_candidate": decision.ai_strategy_candidate,
            }
    label = extra.get("manual_review_label", "") or tag or extra.get("manual_review_reason", "")
    return {
        "manual_tag": tag,
        "manual_label": label,
        "manual_risk": extra.get("manual_review_risk", ""),
        "manual_action": extra.get("manual_review_action", ""),
        "manual_reason": extra.get("manual_review_reason", ""),
        "manual_note": extra.get("manual_review_note", ""),
        "suggested_reply": extra.get("suggested_reply", ""),
        "ai_strategy_candidate": bool(extra.get("ai_strategy_candidate")),
    }


def _read_chrome_json(port: int, path: str) -> object:
    with urllib.request.urlopen(f"http://127.0.0.1:{int(port)}{path}", timeout=1.5) as response:
        return json.loads(response.read().decode("utf-8"))


def _detect_logged_in_boss_port() -> int | None:
    for port in (9333, 9334, 9335, 9336, 9222, 9223, 9224):
        try:
            pages = _read_chrome_json(port, "/json/list")
        except Exception:
            continue
        if not isinstance(pages, list):
            continue
        for page in pages:
            if page.get("type") != "page":
                continue
            page_url = str(page.get("url") or "").lower()
            if "zhipin.com" not in page_url:
                continue
            if "web/user" in page_url or "login" in page_url:
                continue
            return int(port)
    return None


def _start_runner(
    email: str = "",
    profile_id: Optional[int] = None,
    task_id: Optional[int] = None,
    agent: Optional[dict] = None,
) -> tuple[int, str]:
    existing = _runner_processes()
    if existing:
        return 409, f"already running: {', '.join(str(p.get('pid')) for p in existing)}"
    try:
        logged_in_port = _detect_logged_in_boss_port()
        env = dict(os.environ)
        current_email = _normalize_email(email)
        salary_expect = task_salary_expect(task_id) or profile_salary_expect(profile_id) or user_salary_expect(current_email)
        salary_min = salary_expect.get("expected_salary_min_k")
        salary_max = salary_expect.get("expected_salary_max_k")
        salary_text = ""
        if salary_min and salary_max:
            salary_text = f"{salary_min}-{salary_max}K" if int(salary_min) != int(salary_max) else f"{salary_min}K"

        # The console sends the model config with the start request; it is used
        # as a process-scoped override and never written to disk.
        agent = agent or {}
        agent_base = str(agent.get("base_url") or "").strip().rstrip("/")
        agent_key = str(agent.get("api_key") or "").strip()
        agent_model = str(agent.get("model") or "").strip()
        env.update({
            "PYTHONIOENCODING": "utf-8",
            "PYTHONUTF8": "1",
            "BOSS_FAST_MODE": "1",
            "BOSS_PROFILE_NAME": env.get("BOSS_PROFILE_NAME", "chrome_profile_fengshen"),
            "BOSS_CHROME_PORT": str(logged_in_port or env.get("BOSS_CHROME_PORT", "9333")),
            "BOSS_COOKIE_FALLBACK": env.get("BOSS_COOKIE_FALLBACK", "0"),
            "BOSS_AI_REPLY": env.get("BOSS_AI_REPLY", "1"),
            "BOSS_RAG_ENABLE": env.get("BOSS_RAG_ENABLE", "1"),
            "BOSS_AI_PROVIDER": env.get("BOSS_AI_PROVIDER", "qwen"),
            "BOSS_SAAS_EMAIL": current_email,
            "BOSS_CANDIDATE_SALARY_EXPECT": salary_text or env.get("BOSS_CANDIDATE_SALARY_EXPECT", ""),
            "BOSS_QWEN_BASE_URL": agent_base
            or env.get(
                "BOSS_QWEN_BASE_URL",
                "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
            ),
            "BOSS_QWEN_MODEL": agent_model or env.get("BOSS_QWEN_MODEL", "qwen3.6-plus"),
        })
        if agent_key:
            env["BOSS_QWEN_API_KEY"] = agent_key
        subprocess.Popen(
            [str(PYTHON), *START_ARGS],
            cwd=str(ROOT),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
            creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0,
        )
        return 200, "auto reply started"
    except Exception as exc:
        return 500, str(exc)


def _is_auto_reply_process(cmd: str, cwd: str = "") -> bool:
    if "main.py" not in cmd:
        return False
    if "--chat-watch" not in cmd and "--apply-watch" not in cmd:
        return False
    return "boss-auto-apply" in cmd or Path(cwd or "").resolve() == ROOT


def _stop_runner() -> tuple[int, str]:
    stopped = []
    try:
        import psutil

        targets = []
        for proc in psutil.process_iter(["pid", "name", "cmdline"]):
            try:
                cmd = " ".join(proc.info.get("cmdline") or [])
                if _is_auto_reply_process(cmd, proc.cwd()):
                    targets.append(proc)
            except Exception:
                continue

        for proc in targets:
            try:
                stopped.append(str(proc.pid))
                children = proc.children(recursive=True)
                for child in children:
                    child.terminate()
                proc.terminate()
                gone, alive = psutil.wait_procs([proc, *children], timeout=3)
                for alive_proc in alive:
                    try:
                        alive_proc.kill()
                    except Exception:
                        pass
            except Exception:
                continue
    except Exception as exc:
        if os.name != "nt":
            return 500, str(exc)
        try:
            result = subprocess.run(
                [
                    "wmic",
                    "process",
                    "where",
                    "name='python.exe'",
                    "get",
                    "ProcessId,CommandLine",
                    "/format:csv",
                ],
                capture_output=True,
                text=True,
                timeout=10,
                encoding="utf-8",
                errors="ignore",
                creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0,
            )
            for line in (result.stdout or "").splitlines():
                if not _is_auto_reply_process(line):
                    continue
                pid = line.rsplit(",", 1)[-1].strip()
                if not pid.isdigit():
                    continue
                stopped.append(pid)
                subprocess.run(
                    ["taskkill", "/PID", pid, "/F", "/T"],
                    capture_output=True,
                    text=True,
                    timeout=10,
                    creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0,
                )
        except Exception as fallback_exc:
            return 500, f"{exc}; fallback failed: {fallback_exc}"
    try:
        import run_lock
        run_lock.release()
    except Exception:
        pass
    return 200, "auto reply stopped" + (f": {', '.join(stopped)}" if stopped else "")


CONSOLE_DIST = ROOT / "web" / "dist"
CONSOLE_FALLBACK = """<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>BOSS 自动回复控制台</title></head>
<body style="font-family:system-ui;padding:40px;background:#08090b;color:#e9edf2">
  <h1 style="font-size:20px">前端资源未构建</h1>
  <p style="color:#a3adbb">请在 <code>web/</code> 目录运行 <code>npm install &amp;&amp; npm run build</code>，然后重启本服务。</p>
</body>
</html>"""


def _console_entry() -> Optional[Path]:
    """Pick the built console page, or None when the bundle has not been built."""
    for name in ("console.html", "index.html"):
        candidate = CONSOLE_DIST / name
        if candidate.is_file():
            return candidate
    return None


def _asset_path(raw_path: str) -> Path | None:
    """Resolve /assets/<file> to a file inside web/dist, or None if unsafe/missing."""
    rel = raw_path.lstrip("/")
    if not rel.startswith("assets/"):
        return None
    candidate = (CONSOLE_DIST / rel).resolve()
    try:
        candidate.relative_to(CONSOLE_DIST.resolve())
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


ASSET_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".map": "application/json; charset=utf-8",
}



class Handler(BaseHTTPRequestHandler):
    def _query(self) -> dict:
        return parse_qs(urlparse(self.path).query)

    def _consume_body(self) -> None:
        """Drain any request body so keep-alive connections stay in sync."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > 0:
            self.rfile.read(length)

    def _read_json_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return {}

    def _email_param(self) -> str:
        values = self._query().get("email", [""])
        return _normalize_email(values[0] if values else "")

    def _profile_id_param(self) -> Optional[int]:
        values = self._query().get("profile_id", [""])
        raw = values[0] if values else ""
        return int(raw) if str(raw).isdigit() else None

    def _task_id_param(self) -> Optional[int]:
        values = self._query().get("task_id", [""])
        raw = values[0] if values else ""
        return int(raw) if str(raw).isdigit() else None

    def _boss_account_id_param(self) -> Optional[int]:
        values = self._query().get("boss_account_id", [""])
        raw = values[0] if values else ""
        return int(raw) if str(raw).isdigit() else None

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/start":
            code, msg = _start_runner(
                self._email_param(),
                self._profile_id_param(),
                self._task_id_param(),
                agent=self._read_json_body(),
            )
        elif path == "/api/stop":
            self._consume_body()
            sync_result = sync_dashboard_chat_states(
                email=self._email_param(),
                task_id=self._task_id_param(),
                boss_account_id=self._boss_account_id_param(),
            )
            code, msg = _stop_runner()
            if code == 200:
                msg = f"{msg}; db_sync={json.dumps(sync_result, ensure_ascii=False)}"
        elif path == "/api/agent-config":
            code, msg = _save_local_agent_config(self._read_json_body())
        else:
            self._consume_body()
            code, msg = 404, "not found"
        body = msg.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/identity":
            body = json.dumps(identity(), ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/agent-config":
            body = json.dumps(agent_config(), ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/snapshot":
            body = json.dumps(
                snapshot(
                    self._email_param(),
                    task_id=self._task_id_param(),
                    boss_account_id=self._boss_account_id_param(),
                ),
                ensure_ascii=False,
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        asset = _asset_path(path)
        if asset is not None:
            body = asset.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ASSET_TYPES.get(asset.suffix.lower(), "application/octet-stream"))
            # Vite fingerprints every asset, so immutable caching is safe.
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        entry = _console_entry()
        body = entry.read_bytes() if entry is not None else CONSOLE_FALLBACK.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        return


def main():
    host = "127.0.0.1"
    port = int(__import__("os").environ.get("BOSS_DASHBOARD_PORT", "8765") or "8765")
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"Dashboard: http://{host}:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
