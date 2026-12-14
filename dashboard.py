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


def _start_runner(email: str = "", profile_id: Optional[int] = None, task_id: Optional[int] = None) -> tuple[int, str]:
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
            "BOSS_QWEN_BASE_URL": env.get(
                "BOSS_QWEN_BASE_URL",
                "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
            ),
            "BOSS_QWEN_MODEL": env.get("BOSS_QWEN_MODEL", "qwen3.6-plus"),
        })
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


HTML = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BOSS 自动回复工作台</title>
  <style>
    :root {
      color-scheme: light;
      --canvas: #f5f8fb;
      --surface: #ffffff;
      --surface-soft: #eef3f7;
      --ink: #152033;
      --muted: #5d6b82;
      --soft: #8a99ab;
      --line: #d9e2ec;
      --primary: #0d5dd3;
      --primary-hover: #0a4fb5;
      --primary-soft: #e3efff;
      --warning: #b7791f;
      --warning-soft: #fff8e9;
      --success: #14804a;
      --success-soft: #e2f6eb;
      --error: #c0392b;
      --error-soft: #fff1ef;
      --info: #0d6b8f;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0;
      background:
        radial-gradient(circle at top left, rgba(13, 93, 211, 0.08), transparent 34%),
        radial-gradient(circle at right center, rgba(0, 104, 74, 0.08), transparent 28%),
        var(--canvas);
      color: var(--ink);
      font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.55;
    }
    button, input, select, textarea { font: inherit; }
    button {
      border: 1px solid var(--primary);
      border-radius: 8px;
      background: var(--primary);
      color: #fff;
      min-height: 38px;
      padding: 8px 12px;
      font-weight: 700;
      cursor: pointer;
    }
    button:hover { background: var(--primary-hover); }
    button.secondary { border-color: #c7d7e8; background: #edf5ff; color: var(--primary); }
    button.secondary:hover { background: #dcecff; }
    button.danger { border-color: var(--error); background: var(--error); color: #fff; }
    .text-button { border: 0; background: transparent; color: var(--primary); padding: 4px 8px; min-height: 28px; box-shadow: none; }
    .text-button:hover { background: var(--primary-soft); }
    input[type="search"] {
      width: min(340px, 100%);
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #fff;
      color: var(--ink);
      padding: 8px 10px;
      min-height: 38px;
      outline: none;
    }
    input[type="search"]:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-soft); }
    .shell { width: min(1520px, calc(100% - 32px)); margin: 0 auto; padding: 20px 0 32px; }
    .topbar { display: flex; align-items: end; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
    .eyebrow { margin: 0 0 3px; color: var(--muted); font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: uppercase; }
    h1, h2, h3, p { margin: 0; }
    h1 { font-size: 28px; line-height: 1.2; }
    h2 { font-size: 17px; line-height: 1.3; }
    h3 { font-size: 15px; line-height: 1.35; }
    .status-strip, .actions, .section-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .layout { display: grid; grid-template-columns: 1fr; gap: 16px; align-items: start; }
    .workspace, .side, .stack { display: grid; gap: 12px; }
    .panel {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 16px;
      box-shadow: 0 8px 24px rgba(21, 32, 51, 0.04);
    }
    .panel-head { display: flex; justify-content: space-between; gap: 16px; align-items: start; margin-bottom: 14px; }
    .panel-head p { color: var(--muted); margin-top: 3px; }
    .panel-head.tight { align-items: center; margin-bottom: 10px; }
    .badge {
      display: inline-flex;
      align-items: center;
      min-height: 26px;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid transparent;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .badge.info { color: var(--info); background: #e2f4fa; border-color: #b8dfeb; }
    .badge.success { color: var(--success); background: var(--success-soft); border-color: #bce3cc; }
    .badge.warning { color: var(--warning); background: #fff4d8; border-color: #f3d38b; }
    .badge.error { color: var(--error); background: #fae5e2; border-color: #efc3bd; }
    .metric-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
    .metric {
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #fff;
      padding: 11px 12px;
      min-height: 78px;
    }
    .metric strong { display: block; font-size: 22px; line-height: 1.1; margin-top: 4px; }
    .metric span { color: var(--muted); font-size: 12px; }
    .risk-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .risk-column { border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: #fff; min-height: 320px; }
    .risk-column.low { border-color: #bce3cc; }
    .risk-column.silent { border-color: #b8dfeb; }
    .risk-column.medium { border-color: #f0d28b; }
    .risk-column.high { border-color: #efc3bd; }
    .risk-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 11px 12px; border-bottom: 1px solid var(--line); background: var(--surface-soft); }
    .risk-column.low .risk-head { background: var(--success-soft); }
    .risk-column.silent .risk-head { background: #e2f4fa; }
    .risk-column.medium .risk-head { background: var(--warning-soft); }
    .risk-column.high .risk-head { background: var(--error-soft); }
    .message-list { display: grid; gap: 10px; padding: 12px; align-content: start; max-height: 560px; overflow: auto; }
    .message-item { border: 1px solid var(--line); border-radius: 8px; padding: 11px; display: grid; gap: 8px; background: #fff; }
    .message-item.low { border-left: 4px solid var(--success); }
    .message-item.silent { border-left: 4px solid var(--info); }
    .message-item.medium { border-left: 4px solid var(--warning); }
    .message-item.high { border-left: 4px solid var(--error); }
    .message-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; color: var(--muted); font-size: 12px; }
    .message-title { font-weight: 800; }
    .message-text { color: var(--ink); word-break: break-word; }
    .suggestion { border-radius: 8px; background: var(--surface-soft); padding: 9px 10px; color: var(--ink); word-break: break-word; }
    .empty { color: var(--soft); padding: 14px; }
    .toast { display: none; margin-bottom: 12px; border: 1px solid #b8dfeb; border-radius: 8px; background: #e2f4fa; color: var(--info); padding: 10px 12px; font-weight: 700; }
    .runtime-banner { margin-bottom: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-soft); color: var(--muted); padding: 10px 12px; font-weight: 700; }
    .runtime-banner.running { border-color: #bce3cc; background: var(--success-soft); color: var(--success); }
    .runtime-banner.initial { border-color: #b8dfeb; background: #e2f4fa; color: var(--info); }
    .runtime-banner.ended { border-color: #f3d38b; background: #fff4d8; color: var(--warning); }
    .runtime-banner.error { border-color: #efc3bd; background: var(--error-soft); color: var(--error); }
    .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; min-width: 820px; }
    th, td { padding: 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
    th { background: var(--surface-soft); color: var(--muted); font-size: 12px; }
    td { color: var(--ink); }
    tr:last-child td { border-bottom: 0; }
    td.wrap { white-space: normal; word-break: break-word; min-width: 220px; }
    .log-pre, .status-pre {
      margin: 0;
      border-radius: 8px;
      background: #0d2133;
      color: #dce9f5;
      padding: 12px;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 320px;
      overflow: auto;
      font: 12px/1.55 "Cascadia Code", Consolas, ui-monospace, monospace;
    }
    .runner { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; font-size: 12px; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: 20px; background: rgba(8, 18, 28, 0.34); }
    .modal { width: min(720px, 100%); border: 1px solid var(--line); border-radius: 12px; background: var(--surface); box-shadow: 0 24px 60px rgba(21, 32, 51, 0.18); padding: 16px; }
    .modal-head { display: flex; justify-content: space-between; gap: 16px; align-items: start; margin-bottom: 14px; }
    .icon-button { width: 34px; min-height: 34px; padding: 0; border-radius: 8px; border-color: var(--line); background: #fff; color: var(--muted); font-size: 20px; line-height: 1; }
    .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
    label { display: grid; gap: 6px; color: var(--muted); font-weight: 700; }
    .form-grid input { width: 100%; border: 1px solid var(--line); border-radius: 6px; background: #fff; color: var(--ink); padding: 9px 10px; min-height: 40px; outline: none; }
    .muted { color: var(--muted); }
    @media (max-width: 1180px) { .risk-grid { grid-template-columns: 1fr; } .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 720px) { .shell { width: min(100% - 20px, 1520px); } .topbar, .panel-head { align-items: stretch; flex-direction: column; } .metric-grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div>
        <p class="eyebrow">BOSS Host Runtime</p>
        <h1>自动回复工作台</h1>
      </div>
      <div class="status-strip">
        <button id="agentConfigBtn" class="text-button" type="button" onclick="openAgentConfigDialog()">Agent 配置</button>
        <span id="userStatus" class="badge info">未登录</span>
      </div>
    </header>

    <main class="layout">
      <section class="workspace">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>1. 未读消息处理</h2>
              <p>拉取 BOSS 未读消息后，低风险自动回复或静默处理；中风险只给建议；高风险提醒人工接管。</p>
            </div>
            <div class="actions">
              <button id="startWatchBtn" type="button">启动自动回复</button>
              <button id="stopBtn" class="danger" type="button" disabled>结束</button>
            </div>
          </div>
          <div id="toast" class="toast"></div>
          <div id="runtimeStatus" class="runtime-banner initial">自动回复当前未运行</div>
          <div id="metrics" class="metric-grid"></div>
        </section>

        <section class="panel">
          <div class="panel-head tight">
            <div>
              <h2>2. 风险队列</h2>
              <p>绿色表示已自动回复，蓝色表示低风险静默处理，黄色表示建议回复待确认，红色表示必须人工回复。</p>
            </div>
            <input id="messageFilter" type="search" placeholder="过滤公司 / HR / 岗位 / 消息">
          </div>
          <div class="risk-grid">
            <section class="risk-column low">
              <div class="risk-head"><h3>低风险自动回复</h3><span id="lowCount" class="badge success">0</span></div>
              <div id="lowList" class="message-list"></div>
            </section>
            <section class="risk-column silent">
              <div class="risk-head"><h3>低风险静默处理</h3><span id="silentCount" class="badge info">0</span></div>
              <div id="silentList" class="message-list"></div>
            </section>
            <section class="risk-column medium">
              <div class="risk-head"><h3>中风险建议回复</h3><span id="mediumCount" class="badge warning">0</span></div>
              <div id="mediumList" class="message-list"></div>
            </section>
            <section class="risk-column high">
              <div class="risk-head"><h3>高风险人工提醒</h3><span id="highCount" class="badge error">0</span></div>
              <div id="highList" class="message-list"></div>
            </section>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head tight">
            <div>
              <h2>3. 全部 HR 消息</h2>
              <p>用于复盘最近拉取和自动回复结果。</p>
            </div>
            <input id="tableFilter" type="search" placeholder="过滤公司 / HR / 消息 / 回复">
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>风险</th><th>公司</th><th>HR</th><th>岗位</th><th>岗位薪资范畴</th><th>HR消息</th><th>建议/已回复</th><th>更新时间</th></tr>
              </thead>
              <tbody id="messageBody"></tbody>
            </table>
          </div>
        </section>
      </section>


    </main>
  </div>

  <div id="agentConfigDialog" class="modal-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="agentConfigTitle">
      <div class="modal-head">
        <div>
          <p class="eyebrow">Local Agent</p>
          <h2 id="agentConfigTitle">Agent 配置</h2>
        </div>
        <button id="agentConfigClose" class="icon-button" type="button" aria-label="关闭" onclick="closeAgentConfigDialog()">×</button>
      </div>
      <div class="panel-head">
        <div><p>默认预填千问兼容模式。自动回复会使用本机 Agent/模型配置生成低风险回复和中风险建议。</p></div>
      </div>
      <div class="form-grid">
        <label>API 地址<input id="agentBaseUrl" value="https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" /></label>
        <label>模型名称<input id="agentModel" value="qwen3.6-plus" /></label>
        <label>API Key<input id="agentApiKey" type="password" /></label>
      </div>
      <div class="actions">
        <button id="saveAgentConfigBtn" type="button">保存 Agent 配置</button>
        <button id="checkAgentBtn" class="secondary" type="button">检测 Agent</button>
      </div>
    </div>
  </div>

<script>
const AGENT_CONFIG_KEY = 'boss_saas_local_agent_config';
const EMPTY_SNAPSHOT = {
  need_reply_count: 0,
  low_auto_count: 0,
  medium_suggestion_count: 0,
  high_alert_count: 0,
  low_silent_count: 0,
  low_auto_rows: [],
  low_silent_rows: [],
  medium_suggestions: [],
  high_alerts: [],
  message_rows: [],
};
const state = {
  snapshot: null,
  filters: { message: '', table: '', log: '' },
  identity: null,
  launchedFromDelivery: false,
  showSnapshotData: true,
  runStartedAt: '',
  runtimeMode: 'initial',
};


function openAgentConfigDialog() {
  document.getElementById('agentConfigDialog').hidden = false;
  loadAgentConfig();
}
function closeAgentConfigDialog() {
  document.getElementById('agentConfigDialog').hidden = true;
}
function loadAgentConfigFromBrowser() {
  try {
    const raw = window.localStorage.getItem(AGENT_CONFIG_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
async function loadAgentConfig() {
  let serverConfig = {};
  try { serverConfig = await fetch('/api/agent-config').then((r) => r.json()); } catch {}
  const browserConfig = loadAgentConfigFromBrowser();
  document.getElementById('agentBaseUrl').value = browserConfig.base_url || serverConfig.base_url || 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
  document.getElementById('agentModel').value = browserConfig.model || serverConfig.model || 'qwen3.6-plus';
  document.getElementById('agentApiKey').value = browserConfig.api_key || '';
}
function saveAgentConfig() {
  const payload = {
    provider: 'openai_compatible',
    base_url: document.getElementById('agentBaseUrl').value.trim(),
    model: document.getElementById('agentModel').value.trim(),
    api_key: document.getElementById('agentApiKey').value.trim(),
  };
  if (!payload.base_url || !payload.model || !payload.api_key) {
    showToast('请先填写 API 地址、模型名称和 API Key', false);
    return;
  }
  window.localStorage.setItem(AGENT_CONFIG_KEY, JSON.stringify(payload));
  showToast('Agent 配置已保存到当前浏览器');
}
function checkAgentConfig() {
  const cfg = loadAgentConfigFromBrowser();
  if (cfg.base_url && cfg.model && cfg.api_key) showToast(`Agent 配置已就绪：${cfg.model}`);
  else showToast('当前浏览器还没有保存完整 Agent 配置', false);
}
function emailFromLaunchContext() {
  const queryMatch = window.location.search.match(/[?&]email=([^&]+)/);
  const hashMatch = window.location.hash.match(/[#&?]email=([^&]+)/);
  const encoded = queryMatch?.[1] || hashMatch?.[1] || '';
  if (encoded) {
    try {
      const email = decodeURIComponent(encoded);
      window.localStorage.setItem('boss_saas_current_email', email);
      return email;
    } catch {
      return encoded;
    }
  }
  try {
    return window.localStorage.getItem('boss_saas_current_email') || '';
  } catch {
    return '';
  }
}
function isDeliveryLaunch() {
  return Boolean(window.location.search.match(/[?&]email=([^&]+)/) || window.location.hash.match(/[#&?]email=([^&]+)/));
}
async function loadIdentity() {
  const launchEmail = emailFromLaunchContext();
  const badge = document.getElementById('userStatus');
  if (launchEmail) {
    badge.textContent = launchEmail;
    badge.className = 'badge success';
    return;
  }
  try {
    const data = await fetch('/api/identity').then((r) => r.json());
    state.identity = data;
    badge.textContent = data.email || '未登录';
    badge.className = data.email && data.email !== '未登录' ? 'badge success' : 'badge info';
  } catch {
    badge.textContent = '未登录';
    badge.className = 'badge info';
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function short(value, max = 140) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}
function includesAny(row, query, fields) {
  if (!query) return true;
  const needle = query.toLowerCase();
  return fields.some((field) => String(row[field] ?? '').toLowerCase().includes(needle));
}
function riskBadge(risk) {
  if (risk === 'high') return '<span class="badge error">高风险</span>';
  if (risk === 'medium') return '<span class="badge warning">中风险</span>';
  return '<span class="badge success">低风险</span>';
}
function showToast(message, ok = true) {
  const el = document.getElementById('toast');
  if (!message) {
    window.clearTimeout(state.toastTimer);
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.style.display = 'block';
  el.style.borderColor = ok ? '#bce3cc' : '#efc3bd';
  el.style.background = ok ? '#e2f6eb' : '#fff1ef';
  el.style.color = ok ? '#14804a' : '#c0392b';
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    el.style.display = 'none';
    el.textContent = '';
  }, 2600);
}
function hideToast() {
  showToast('');
}
function isAutoReplyRunning(data = state.snapshot) {
  return Boolean((data?.runner_processes || []).length);
}
function activeRunStartedAt(data = state.snapshot) {
  const runners = data?.runner_processes || [];
  const started = runners.map((runner) => runner.started_at).filter(Boolean).sort();
  return started[0] || state.runStartedAt || '';
}
function updateActionButtons(data = state.snapshot) {
  const running = isAutoReplyRunning(data);
  const startBtn = document.getElementById('startWatchBtn');
  const stopBtn = document.getElementById('stopBtn');
  const status = document.getElementById('runtimeStatus');
  if (startBtn) startBtn.disabled = running;
  if (stopBtn) stopBtn.disabled = !running;
  if (status) {
    const startedAt = activeRunStartedAt(data);
    if (running) state.runtimeMode = 'running';
    const mode = running ? 'running' : state.runtimeMode;
    status.className = `runtime-banner ${mode === 'ended' ? 'ended' : (mode === 'running' ? 'running' : 'initial')}`;
    if (mode === 'running') {
      status.textContent = `自动回复运行中${startedAt ? `，启动时间 ${startedAt}` : ''}`;
    } else if (mode === 'ended') {
      status.textContent = '自动回复已结束';
    } else {
      status.textContent = '自动回复当前未运行';
    }
  }
}
function launchContextParams() {
  const params = new URLSearchParams(window.location.search);
  const out = new URLSearchParams();
  ['email', 'profile_id', 'boss_account_id', 'task_id'].forEach((key) => {
    const value = params.get(key);
    if (value) out.set(key, value);
  });
  return out;
}
function withLaunchContext(path) {
  const params = launchContextParams();
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
async function action(path, label) {
  try {
    const runtimeAction = path === '/api/start' || path === '/api/stop';
    if (runtimeAction) hideToast();
    const url = runtimeAction ? withLaunchContext(path) : path;
    const res = await fetch(url, { method: 'POST' });
    const text = await res.text();
    let toastMessage = `${label}: ${text}`;
    if (path === '/api/start' && res.ok) {
      state.runStartedAt = new Date().toLocaleString('sv-SE', { hour12: false });
      state.runtimeMode = 'running';
      state.showSnapshotData = true;
      renderAll(EMPTY_SNAPSHOT);
      toastMessage = '';
    }
    if (path === '/api/stop' && res.ok) {
      state.runStartedAt = '';
      state.runtimeMode = 'ended';
      toastMessage = '';
      updateActionButtons({ runner_processes: [] });
    }
    if (!runtimeAction || !res.ok) showToast(toastMessage, res.ok);
    await refresh();
  } catch (err) {
    showToast(`${label}失败: ${err}`, false);
  }
}
function filteredRows(rows, query) {
  return (rows || []).filter((row) => includesAny(row, query, ['company', 'hr_name', 'job_title', 'last_hr_text', 'suggested_reply', 'my_last_reply', 'risk_label']));
}
function renderMetrics(data) {
  const items = [
    ['未读/待处理', data.need_reply_count || 0, 'HR 消息待处理'],
    ['自动回复', data.low_auto_count || 0, '低风险已生成回复'],
    ['静默处理', data.low_silent_count || 0, '低风险无需发送'],
    ['中风险', data.medium_suggestion_count || 0, '黄色建议回复'],
    ['高风险', data.high_alert_count || 0, '红色人工提醒'],
  ];
  document.getElementById('metrics').innerHTML = items.map(([label, value, hint]) => `
    <div class="metric"><span>${label}</span><strong>${value}</strong><span>${hint}</span></div>
  `).join('');
}
function renderMessageCard(row) {
  const reply = row.suggested_reply || row.my_last_reply || '';
  return `
    <article class="message-item ${row.silent_handled ? 'silent' : escapeHtml(row.risk_level || 'low')}">
      <div class="message-title">${escapeHtml(row.company || '未知公司')} · ${escapeHtml(row.hr_name || 'HR')}</div>
      <div class="message-meta"><span>${escapeHtml(row.job_title || '-')}</span><span>${escapeHtml(row.job_salary || '薪资未标注')}</span><span>${escapeHtml(row.risk_action || row.risk_label || row.last_intent || '')}</span><span>${escapeHtml(row.updated_at || '')}</span></div>
      <div class="message-text">${escapeHtml(short(row.last_hr_text || '', 180))}</div>
      ${reply ? `<div class="suggestion">${escapeHtml(short(reply, 220))}</div>` : ''}
      ${row.risk_note ? `<div class="message-meta">${escapeHtml(row.risk_note)}</div>` : ''}
    </article>`;
}
function renderRiskQueues(data) {
  const query = state.filters.message.trim();
  const low = filteredRows(data.low_auto_rows, query);
  const silent = filteredRows(data.low_silent_rows, query);
  const medium = filteredRows(data.medium_suggestions, query);
  const high = filteredRows(data.high_alerts, query);
  document.getElementById('lowCount').textContent = String(low.length);
  document.getElementById('silentCount').textContent = String(silent.length);
  document.getElementById('mediumCount').textContent = String(medium.length);
  document.getElementById('highCount').textContent = String(high.length);
  document.getElementById('lowList').innerHTML = low.map(renderMessageCard).join('') || '<div class="empty">暂无低风险自动回复记录。</div>';
  document.getElementById('silentList').innerHTML = silent.map(renderMessageCard).join('') || '<div class="empty">暂无低风险静默处理记录。</div>';
  document.getElementById('mediumList').innerHTML = medium.map(renderMessageCard).join('') || '<div class="empty">暂无中风险建议。</div>';
  document.getElementById('highList').innerHTML = high.map(renderMessageCard).join('') || '<div class="empty">暂无高风险提醒。</div>';
}
function renderMessageTable(data) {
  const rows = filteredRows(data.message_rows, state.filters.table.trim());
  document.getElementById('messageBody').innerHTML = rows.map((r) => `
    <tr>
      <td>${riskBadge(r.risk_level)}</td>
      <td>${escapeHtml(r.company || '')}</td>
      <td>${escapeHtml(r.hr_name || '')}</td>
      <td class="wrap">${escapeHtml(r.job_title || '')}</td>
      <td>${escapeHtml(r.job_salary || '-')}</td>
      <td class="wrap">${escapeHtml(short(r.last_hr_text || '', 180))}</td>
      <td class="wrap">${escapeHtml(short(r.silent_handled ? '静默处理（无需发送）' : (r.suggested_reply || r.my_last_reply || ''), 180))}</td>
      <td>${escapeHtml(r.updated_at || '')}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="empty">暂无消息记录。</td></tr>';
}
function snapshotSinceRun(data) {
  const startAt = activeRunStartedAt(data);
  if (!startAt) return data;
  const rows = (data.message_rows || []).filter((row) => String(row.updated_at || '') >= startAt);
  const low = rows.filter((row) => row.risk_level === 'low' && !row.silent_handled);
  const silent = rows.filter((row) => row.risk_level === 'low' && row.silent_handled);
  const medium = rows.filter((row) => row.risk_level === 'medium');
  const high = rows.filter((row) => row.risk_level === 'high');
  return {
    ...data,
    message_rows: rows,
    low_auto_rows: low,
    low_silent_rows: silent,
    medium_suggestions: medium,
    high_alerts: high,
    need_reply_count: rows.filter((row) => row.needs_reply).length,
    low_auto_count: low.length,
    low_silent_count: silent.length,
    medium_suggestion_count: medium.length,
    high_alert_count: high.length,
  };
}
function renderAll(data) {
  renderMetrics(data);
  renderRiskQueues(data);
  renderMessageTable(data);
  updateActionButtons(data);
}
function visibleSnapshot() {
  if (!state.showSnapshotData) return EMPTY_SNAPSHOT;
  return snapshotSinceRun(state.snapshot || EMPTY_SNAPSHOT);
}
async function refresh(options = {}) {
  try {
    const snapshotUrl = withLaunchContext('/api/snapshot');
    const data = await fetch(snapshotUrl).then((r) => r.json());
    state.snapshot = data;
    if (isAutoReplyRunning(data)) {
      state.runStartedAt = activeRunStartedAt(data);
      state.runtimeMode = 'running';
      state.showSnapshotData = true;
    }
    if (options.forceRender) state.showSnapshotData = true;
    renderAll(visibleSnapshot());
    updateActionButtons(data);
  } catch (err) {
    showToast(`刷新失败: ${err}`, false);
  }
}
document.getElementById('agentConfigBtn').addEventListener('click', openAgentConfigDialog);
document.getElementById('agentConfigClose').addEventListener('click', closeAgentConfigDialog);
document.getElementById('saveAgentConfigBtn').addEventListener('click', saveAgentConfig);
document.getElementById('checkAgentBtn').addEventListener('click', checkAgentConfig);
document.getElementById('startWatchBtn').addEventListener('click', () => action('/api/start', '启动自动回复'));
document.getElementById('stopBtn').addEventListener('click', () => action('/api/stop', '结束'));
document.getElementById('messageFilter').addEventListener('input', (e) => { state.filters.message = e.target.value; renderRiskQueues(visibleSnapshot()); });
document.getElementById('tableFilter').addEventListener('input', (e) => { state.filters.table = e.target.value; renderMessageTable(visibleSnapshot()); });
state.launchedFromDelivery = isDeliveryLaunch();
state.showSnapshotData = !state.launchedFromDelivery;
loadIdentity();
loadAgentConfig();
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>"""


class Handler(BaseHTTPRequestHandler):
    def _query(self) -> dict:
        return parse_qs(urlparse(self.path).query)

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
            code, msg = _start_runner(self._email_param(), self._profile_id_param(), self._task_id_param())
        elif path == "/api/stop":
            sync_result = sync_dashboard_chat_states(
                email=self._email_param(),
                task_id=self._task_id_param(),
                boss_account_id=self._boss_account_id_param(),
            )
            code, msg = _stop_runner()
            if code == 200:
                msg = f"{msg}; db_sync={json.dumps(sync_result, ensure_ascii=False)}"
        else:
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
        body = HTML.encode("utf-8")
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
