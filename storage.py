from __future__ import annotations

import csv
import json
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DB_PATH = DATA / "boss_data.db"
DATABASE_URL = os.environ.get("BOSS_DATABASE_URL", "").strip()
ID_TABLES = {
    "users",
    "resumes",
    "profiles",
    "boss_accounts",
    "delivery_tasks",
    "browser_sessions",
    "job_snapshots",
    "job_match_results",
    "delivery_records",
    "conversation_threads",
    "conversation_messages",
    "reply_suggestions",
    "risk_events",
    "operation_logs",
    "applications",
    "ai_calls",
    "interviews",
}


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS resumes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  file_url TEXT,
  file_type TEXT,
  raw_text TEXT,
  parse_status TEXT NOT NULL DEFAULT 'pending',
  parsed_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  resume_id INTEGER,
  name TEXT,
  target_titles TEXT,
  target_cities TEXT,
  expected_salary_min_k INTEGER,
  expected_salary_max_k INTEGER,
  years_experience REAL,
  current_status TEXT,
  arrival_time TEXT,
  skills TEXT,
  projects TEXT,
  industry_preferences TEXT,
  company_preferences TEXT,
  filter_outsource INTEGER NOT NULL DEFAULT 0,
  filter_onsite INTEGER NOT NULL DEFAULT 0,
  filter_big_small_week INTEGER NOT NULL DEFAULT 0,
  filter_sales INTEGER NOT NULL DEFAULT 0,
  blacklist_companies TEXT,
  blacklist_keywords TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(resume_id) REFERENCES resumes(id)
);

CREATE TABLE IF NOT EXISTS boss_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  display_name TEXT,
  login_status TEXT NOT NULL DEFAULT 'not_logged_in',
  encrypted_storage_state TEXT,
  last_login_at TEXT,
  last_check_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS delivery_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  boss_account_id INTEGER NOT NULL,
  profile_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  keywords TEXT NOT NULL,
  city TEXT,
  target_apply_count INTEGER NOT NULL DEFAULT 0,
  run_until_no_match INTEGER NOT NULL DEFAULT 0,
  progress_json TEXT,
  last_progress_at TEXT,
  last_error TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id),
  FOREIGN KEY(profile_id) REFERENCES profiles(id)
);

CREATE TABLE IF NOT EXISTS browser_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  boss_account_id INTEGER NOT NULL,
  worker_id TEXT,
  session_status TEXT NOT NULL DEFAULT 'prepared',
  last_url TEXT,
  last_screenshot_url TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id)
);

CREATE TABLE IF NOT EXISTS job_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  boss_account_id INTEGER NOT NULL,
  source_url TEXT,
  title TEXT,
  company TEXT,
  city TEXT,
  salary_text TEXT,
  salary_min_k INTEGER,
  salary_max_k INTEGER,
  tags TEXT,
  jd_text TEXT,
  raw_snapshot TEXT,
  first_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES delivery_tasks(id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id)
);

CREATE TABLE IF NOT EXISTS job_match_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_snapshot_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  profile_id INTEGER NOT NULL,
  score INTEGER NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  hard_skip INTEGER NOT NULL DEFAULT 0,
  ai_review_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(job_snapshot_id) REFERENCES job_snapshots(id),
  FOREIGN KEY(task_id) REFERENCES delivery_tasks(id),
  FOREIGN KEY(profile_id) REFERENCES profiles(id)
);

CREATE TABLE IF NOT EXISTS delivery_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  job_snapshot_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  boss_account_id INTEGER NOT NULL,
  profile_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  greeting_text TEXT,
  error_message TEXT,
  applied_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES delivery_tasks(id),
  FOREIGN KEY(job_snapshot_id) REFERENCES job_snapshots(id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id),
  FOREIGN KEY(profile_id) REFERENCES profiles(id)
);

CREATE TABLE IF NOT EXISTS conversation_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  boss_account_id INTEGER NOT NULL,
  job_snapshot_id INTEGER,
  company TEXT,
  hr_name TEXT,
  job_title TEXT,
  stage TEXT,
  last_intent TEXT,
  last_message_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id),
  FOREIGN KEY(job_snapshot_id) REFERENCES job_snapshots(id)
);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  sender_type TEXT NOT NULL,
  message_text TEXT NOT NULL,
  message_time TEXT NOT NULL,
  raw_message TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(thread_id) REFERENCES conversation_threads(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS reply_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  task_id INTEGER,
  user_id INTEGER NOT NULL,
  intent TEXT,
  risk_level TEXT NOT NULL,
  suggested_text TEXT,
  send_policy TEXT NOT NULL,
  status TEXT NOT NULL,
  safety_notes TEXT,
  confirmed_by_user_at TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(thread_id) REFERENCES conversation_threads(id),
  FOREIGN KEY(message_id) REFERENCES conversation_messages(id),
  FOREIGN KEY(task_id) REFERENCES delivery_tasks(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS risk_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER,
  boss_account_id INTEGER,
  event_type TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  message TEXT,
  action_taken TEXT,
  screenshot_url TEXT,
  raw_context TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(task_id) REFERENCES delivery_tasks(id),
  FOREIGN KEY(boss_account_id) REFERENCES boss_accounts(id)
);

CREATE TABLE IF NOT EXISTS operation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  task_id INTEGER,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  message TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT,
  company TEXT,
  title TEXT,
  salary TEXT,
  url TEXT,
  status TEXT,
  note TEXT,
  UNIQUE(url, status, ts)
);

CREATE TABLE IF NOT EXISTS conversations (
  chat_key TEXT PRIMARY KEY,
  company TEXT,
  hr_name TEXT,
  job_title TEXT,
  intent TEXT,
  last_hr_text TEXT,
  my_last_reply TEXT,
  resume_status TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT,
  provider TEXT,
  model TEXT,
  purpose TEXT,
  status TEXT,
  elapsed_ms INTEGER,
  reply_preview TEXT,
  reply_text TEXT
);

CREATE TABLE IF NOT EXISTS interviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT,
  job TEXT,
  hr_name TEXT,
  interview_type TEXT,
  time_str TEXT,
  location TEXT,
  raw_msg TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS chat_replied_state (
  chat_id TEXT PRIMARY KEY,
  last_msg TEXT,
  handled_at TEXT,
  raw_key TEXT
);

CREATE TABLE IF NOT EXISTS jd_cache_entries (
  cache_key TEXT PRIMARY KEY,
  company TEXT,
  title TEXT,
  salary_text TEXT,
  salary_min_k INTEGER,
  salary_max_k INTEGER,
  city TEXT,
  tags TEXT,
  jd_text TEXT,
  source_url TEXT,
  raw_cache TEXT,
  cached_at TEXT,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applied_url_state (
  source_url TEXT PRIMARY KEY,
  matched_job_snapshot_id INTEGER,
  matched_delivery_record_id INTEGER,
  first_seen_at TEXT,
  synced_at TEXT NOT NULL,
  FOREIGN KEY(matched_job_snapshot_id) REFERENCES job_snapshots(id),
  FOREIGN KEY(matched_delivery_record_id) REFERENCES delivery_records(id)
);
"""


def postgres_schema() -> str:
    schema = SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
    schema = schema.replace("INSERT OR IGNORE", "INSERT")
    return schema


class DbRow(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


class DbCursor:
    def __init__(self, cursor):
        self._cursor = cursor
        self.lastrowid = None

    def execute(self, sql: str, params: tuple | list | None = None):
        sql = self._prepare_sql(sql)
        self._cursor.execute(sql, params or ())
        self.lastrowid = self._extract_lastrowid()
        return self

    def fetchone(self):
        row = self._cursor.fetchone()
        return self._row(row)

    def fetchall(self):
        return [self._row(row) for row in self._cursor.fetchall()]

    def __iter__(self):
        for row in self._cursor:
            yield self._row(row)

    def _row(self, row):
        if row is None:
            return None
        columns = [col.name for col in self._cursor.description or []]
        return DbRow(zip(columns, row))

    def _prepare_sql(self, sql: str) -> str:
        statement = sql.strip()
        insert_ignore = statement.upper().startswith("INSERT OR IGNORE INTO")
        if insert_ignore:
            statement = re.sub(r"^INSERT\s+OR\s+IGNORE\s+INTO", "INSERT INTO", statement, flags=re.I)
            if "ON CONFLICT" not in statement.upper():
                statement = f"{statement.rstrip().rstrip(';')} ON CONFLICT DO NOTHING"
        returning_id = False
        insert_match = re.match(r"INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)", statement, flags=re.I)
        table = insert_match.group(1) if insert_match else ""
        if insert_match and not insert_ignore and "RETURNING" not in statement.upper() and table in ID_TABLES:
            statement = f"{statement.rstrip().rstrip(';')} RETURNING id"
            returning_id = True
        self._returning_id = returning_id
        return statement.replace("?", "%s")

    def _extract_lastrowid(self):
        if not getattr(self, "_returning_id", False):
            return None
        row = self._cursor.fetchone()
        return row[0] if row else None


class DbConnection:
    def __init__(self, connection):
        self._connection = connection
        self.row_factory = None

    def execute(self, sql: str, params: tuple | list | None = None) -> DbCursor:
        cursor = DbCursor(self._connection.cursor())
        return cursor.execute(sql, params)

    def executescript(self, script: str) -> None:
        with self._connection.cursor() as cursor:
            cursor.execute(script)

    def commit(self) -> None:
        self._connection.commit()

    def rollback(self) -> None:
        self._connection.rollback()

    def close(self) -> None:
        self._connection.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type:
            self.rollback()
        else:
            self.commit()
        self.close()
        return False


def connect(path: Path = DB_PATH):
    if DATABASE_URL and path == DB_PATH:
        try:
            import psycopg
        except ImportError as exc:
            raise RuntimeError("Postgres mode requires psycopg. Run pip install -r requirements.txt or rebuild Docker image.") from exc
        conn = DbConnection(psycopg.connect(DATABASE_URL))
        conn.executescript(postgres_schema())
        return conn
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    return conn


def sync_applications(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    path = data_dir / "jobs_log.csv"
    if not path.exists():
        return 0
    count = 0
    with path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            conn.execute(
                """
                INSERT OR IGNORE INTO applications(ts, company, title, salary, url, status, note)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row.get("时间", ""),
                    row.get("公司", ""),
                    row.get("职位", ""),
                    row.get("薪资", ""),
                    row.get("URL", ""),
                    row.get("状态", ""),
                    row.get("备注", ""),
                ),
            )
            count += 1
    return count


def sync_conversations(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    path = data_dir / "chat_states.json"
    if not path.exists():
        return 0
    try:
        states = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 0
    count = 0
    for key, state in (states or {}).items():
        extra = state.get("extra") or {}
        conn.execute(
            """
            INSERT INTO conversations(chat_key, company, hr_name, job_title, intent, last_hr_text, my_last_reply, resume_status, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(chat_key) DO UPDATE SET
              company=excluded.company,
              hr_name=excluded.hr_name,
              job_title=excluded.job_title,
              intent=excluded.intent,
              last_hr_text=excluded.last_hr_text,
              my_last_reply=excluded.my_last_reply,
              resume_status=excluded.resume_status,
              updated_at=excluded.updated_at
            """,
            (
                key,
                state.get("company", ""),
                state.get("hr_name", ""),
                state.get("job_title", ""),
                state.get("intent", ""),
                state.get("last_hr_text", ""),
                state.get("my_last_reply", ""),
                extra.get("resume_status", ""),
                state.get("updated_at", extra.get("resume_status_at", "")),
            ),
        )
        count += 1
    return count


def sync_ai_calls(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    path = data_dir / "ai_calls.jsonl"
    if not path.exists():
        return 0
    count = 0
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            row = json.loads(line)
        except Exception:
            continue
        conn.execute(
            """
            INSERT OR IGNORE INTO ai_calls(ts, provider, model, purpose, status, elapsed_ms, reply_preview, reply_text)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row.get("ts", ""),
                row.get("provider", ""),
                row.get("model", ""),
                row.get("purpose", ""),
                row.get("status", ""),
                row.get("elapsed_ms"),
                row.get("reply_preview", ""),
                row.get("reply_text", ""),
            ),
        )
        count += 1
    return count


def sync_interviews(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    path = data_dir / "interviews.json"
    if not path.exists():
        return 0
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 0
    count = 0
    for row in rows if isinstance(rows, list) else []:
        conn.execute(
            """
            INSERT INTO interviews(company, job, hr_name, interview_type, time_str, location, raw_msg, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row.get("company", ""),
                row.get("job", ""),
                row.get("hr_name", ""),
                row.get("type", row.get("interview_type", "")),
                row.get("time", row.get("time_str", "")),
                row.get("location", ""),
                row.get("raw_msg", ""),
                row.get("created_at", ""),
            ),
        )
        count += 1
    return count


def sync_chat_replied_state(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    path = data_dir / "chat_state.json"
    if not path.exists():
        return 0
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 0
    replied = payload.get("replied") if isinstance(payload, dict) else {}
    if not isinstance(replied, dict):
        return 0
    count = 0
    for raw_key, row in replied.items():
        if not isinstance(row, dict):
            continue
        conn.execute(
            """
            INSERT INTO chat_replied_state(chat_id, last_msg, handled_at, raw_key)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(chat_id) DO UPDATE SET
              last_msg=excluded.last_msg,
              handled_at=excluded.handled_at,
              raw_key=excluded.raw_key
            """,
            (
                str(raw_key),
                row.get("last_msg", ""),
                row.get("time", ""),
                str(raw_key),
            ),
        )
        count += 1
    return count


def sync_jd_cache(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    """Mirror jd_cache.json into an auxiliary table without polluting job_snapshots.

    A job_snapshot must belong to a real delivery_task. Historical JD cache rows
    often lack task/user/account ownership, so they stay in jd_cache_entries and
    are only absorbed into job_snapshots when a real task result is persisted.
    """
    path = data_dir / "jd_cache.json"
    if not path.exists():
        return 0
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 0
    if not isinstance(payload, dict):
        return 0
    count = 0
    synced_at = _now()
    for key, row in payload.items():
        if not isinstance(row, dict):
            continue
        company = row.get("company", "")
        title = row.get("title", "")
        if not company or not title:
            continue
        salary_text = row.get("salary", "")
        salary_min = salary_max = None
        match = re.search(r"(\d+)\s*[-~]\s*(\d+)\s*[Kk]", salary_text or "")
        if match:
            salary_min, salary_max = int(match.group(1)), int(match.group(2))
        conn.execute(
            """
            INSERT INTO jd_cache_entries(
              cache_key, company, title, salary_text, salary_min_k, salary_max_k,
              city, tags, jd_text, source_url, raw_cache, cached_at, synced_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
              company=excluded.company,
              title=excluded.title,
              salary_text=excluded.salary_text,
              salary_min_k=excluded.salary_min_k,
              salary_max_k=excluded.salary_max_k,
              city=excluded.city,
              tags=excluded.tags,
              jd_text=excluded.jd_text,
              source_url=excluded.source_url,
              raw_cache=excluded.raw_cache,
              cached_at=excluded.cached_at,
              synced_at=excluded.synced_at
            """,
            (
                str(key),
                company,
                title,
                salary_text,
                salary_min,
                salary_max,
                row.get("location", ""),
                json.dumps(row.get("tags") or [], ensure_ascii=False),
                row.get("jd", ""),
                row.get("url", ""),
                json.dumps(row, ensure_ascii=False),
                row.get("ts", ""),
                synced_at,
            ),
        )
        count += 1
    return count


def sync_applied_urls(conn: sqlite3.Connection, data_dir: Path = DATA) -> int:
    """Mirror applied.json into an auxiliary URL state table.

    The file only contains URLs, so it cannot safely create delivery_records.
    We keep the URL and any best-effort match to existing main-chain rows.
    """
    path = data_dir / "applied.json"
    if not path.exists():
        return 0
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 0
    if not isinstance(rows, list):
        return 0
    count = 0
    synced_at = _now()
    for url in rows:
        if not isinstance(url, str) or not url.strip():
            continue
        url = url.strip()
        existing_snapshot = conn.execute(
            "SELECT id FROM job_snapshots WHERE source_url = ? ORDER BY id DESC LIMIT 1",
            (url,),
        ).fetchone()
        snapshot_id = existing_snapshot[0] if existing_snapshot is not None else None
        record_id = None
        if snapshot_id is not None:
            existing_record = conn.execute(
                "SELECT id FROM delivery_records WHERE job_snapshot_id = ? ORDER BY id DESC LIMIT 1",
                (snapshot_id,),
            ).fetchone()
            record_id = existing_record[0] if existing_record is not None else None
        conn.execute(
            """
            INSERT INTO applied_url_state(
              source_url, matched_job_snapshot_id, matched_delivery_record_id, first_seen_at, synced_at
            )
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(source_url) DO UPDATE SET
              matched_job_snapshot_id=excluded.matched_job_snapshot_id,
              matched_delivery_record_id=excluded.matched_delivery_record_id,
              synced_at=excluded.synced_at
            """,
            (url, snapshot_id, record_id, synced_at, synced_at),
        )
        count += 1
    return count


def count_applied_url_matches(conn: sqlite3.Connection) -> int:
    row = conn.execute(
        "SELECT COUNT(*) FROM applied_url_state WHERE matched_job_snapshot_id IS NOT NULL"
    ).fetchone()
    return int(row[0] or 0) if row else 0


def _normalize_email(email: str = "") -> str:
    return (email or "").strip().lower()


def _chat_state_belongs_to_email(row: dict, email: str) -> bool:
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


def _row_get(row, key: str, default=None):
    if row is None:
        return default
    try:
        return row[key]
    except Exception:
        return default


def _resolve_chat_sync_context(
    conn: sqlite3.Connection,
    *,
    email: str = "",
    task_id: int | None = None,
    boss_account_id: int | None = None,
) -> dict:
    if task_id:
        row = conn.execute(
            """
            SELECT id, user_id, boss_account_id, profile_id
            FROM delivery_tasks
            WHERE id = ?
            """,
            (int(task_id),),
        ).fetchone()
        if row:
            user_id = int(_row_get(row, "user_id", row[1]))
            account_id = int(_row_get(row, "boss_account_id", row[2]))
            if boss_account_id:
                account = conn.execute(
                    "SELECT id FROM boss_accounts WHERE id = ? AND user_id = ?",
                    (int(boss_account_id), user_id),
                ).fetchone()
                if account:
                    account_id = int(_row_get(account, "id", account[0]))
            return {
                "user_id": user_id,
                "task_id": int(_row_get(row, "id", row[0])),
                "boss_account_id": account_id,
                "profile_id": int(_row_get(row, "profile_id", row[3])),
            }
    if boss_account_id:
        row = conn.execute(
            "SELECT id, user_id FROM boss_accounts WHERE id = ?",
            (int(boss_account_id),),
        ).fetchone()
        if row:
            return {
                "user_id": int(_row_get(row, "user_id", row[1])),
                "task_id": None,
                "boss_account_id": int(_row_get(row, "id", row[0])),
                "profile_id": None,
            }
    user_id = None
    current_email = _normalize_email(email)
    if current_email:
        row = conn.execute(
            "SELECT id FROM users WHERE lower(email) = ? ORDER BY id DESC LIMIT 1",
            (current_email,),
        ).fetchone()
        if row:
            user_id = int(_row_get(row, "id", row[0]))
    if user_id is None:
        row = conn.execute("SELECT id FROM users ORDER BY id DESC LIMIT 1").fetchone()
        if row:
            user_id = int(_row_get(row, "id", row[0]))
    if user_id is None:
        return {}
    row = conn.execute(
        "SELECT id FROM boss_accounts WHERE user_id = ? ORDER BY id DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    if not row:
        return {}
    return {
        "user_id": user_id,
        "task_id": None,
        "boss_account_id": int(_row_get(row, "id", row[0])),
        "profile_id": None,
    }


def _message_id_for(
    conn: sqlite3.Connection,
    *,
    thread_id: int,
    user_id: int,
    sender_type: str,
    text: str,
    message_time: str,
    raw_message: dict,
    ts: str,
) -> int | None:
    if not text:
        return None
    existing = conn.execute(
        """
        SELECT id FROM conversation_messages
        WHERE thread_id = ? AND user_id = ? AND sender_type = ? AND message_text = ? AND message_time = ?
        ORDER BY id DESC LIMIT 1
        """,
        (thread_id, user_id, sender_type, text, message_time),
    ).fetchone()
    if existing:
        return int(_row_get(existing, "id", existing[0]))
    cur = conn.execute(
        """
        INSERT INTO conversation_messages(thread_id, user_id, sender_type, message_text, message_time, raw_message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (thread_id, user_id, sender_type, text, message_time, json.dumps(raw_message, ensure_ascii=False), ts),
    )
    return int(cur.lastrowid)


def sync_chat_states_to_main_chain(
    conn: sqlite3.Connection,
    data_dir: Path = DATA,
    *,
    email: str = "",
    task_id: int | None = None,
    boss_account_id: int | None = None,
) -> dict:
    """Promote chat_states.json rows into the SaaS conversation/reply main chain."""
    path = data_dir / "chat_states.json"
    if not path.exists():
        return {"threads": 0, "messages": 0, "reply_suggestions": 0, "risk_events": 0, "skipped": 0}
    try:
        states = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"threads": 0, "messages": 0, "reply_suggestions": 0, "risk_events": 0, "skipped": 0}
    if not isinstance(states, dict):
        return {"threads": 0, "messages": 0, "reply_suggestions": 0, "risk_events": 0, "skipped": 0}
    context = _resolve_chat_sync_context(conn, email=email, task_id=task_id, boss_account_id=boss_account_id)
    if not context:
        return {"threads": 0, "messages": 0, "reply_suggestions": 0, "risk_events": 0, "skipped": len(states)}

    user_id = int(context["user_id"])
    account_id = int(context["boss_account_id"])
    task_id_value = context.get("task_id")
    counts = {"threads": 0, "messages": 0, "reply_suggestions": 0, "risk_events": 0, "skipped": 0}
    ts = _now()
    for key, row in states.items():
        if not isinstance(row, dict):
            counts["skipped"] += 1
            continue
        if email and not _chat_state_belongs_to_email(row, email):
            counts["skipped"] += 1
            continue
        company = (row.get("company") or "").strip()
        hr_name = (row.get("hr_name") or "").strip()
        job_title = (row.get("job_title") or "").strip()
        if not company and not hr_name and not job_title:
            counts["skipped"] += 1
            continue
        extra = row.get("extra") if isinstance(row.get("extra"), dict) else {}
        last_hr_text = row.get("last_hr_text") or ""
        my_last_reply = row.get("my_last_reply") or ""
        updated_at = row.get("updated_at") or ts
        last_hr_ts = row.get("last_hr_ts") or updated_at
        my_last_ts = row.get("my_last_ts") or updated_at
        intent = row.get("last_intent") or ""
        stage = row.get("stage") or "open"

        existing_thread = conn.execute(
            """
            SELECT id FROM conversation_threads
            WHERE user_id = ?
              AND COALESCE(company, '') = COALESCE(?, '')
              AND COALESCE(hr_name, '') = COALESCE(?, '')
              AND COALESCE(job_title, '') = COALESCE(?, '')
            ORDER BY CASE WHEN boss_account_id = ? THEN 0 ELSE 1 END, id DESC
            LIMIT 1
            """,
            (user_id, company, hr_name, job_title, account_id),
        ).fetchone()
        if existing_thread:
            thread_id = int(_row_get(existing_thread, "id", existing_thread[0]))
            conn.execute(
                """
                UPDATE conversation_threads
                SET boss_account_id = ?, stage = ?, last_intent = ?, last_message_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (account_id, stage, intent, updated_at, updated_at, thread_id),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO conversation_threads(
                  user_id, boss_account_id, job_snapshot_id, company, hr_name, job_title,
                  stage, last_intent, last_message_at, created_at, updated_at
                )
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (user_id, account_id, company, hr_name, job_title, stage, intent, updated_at, row.get("created_at") or ts, updated_at),
            )
            thread_id = int(cur.lastrowid)
            counts["threads"] += 1

        before_messages = conn.execute(
            "SELECT COUNT(*) FROM conversation_messages WHERE thread_id = ?",
            (thread_id,),
        ).fetchone()[0]
        hr_message_id = _message_id_for(
            conn,
            thread_id=thread_id,
            user_id=user_id,
            sender_type="hr",
            text=last_hr_text,
            message_time=last_hr_ts,
            raw_message={"chat_state_key": key, "source": "chat_states.json", "extra": extra},
            ts=ts,
        )
        _message_id_for(
            conn,
            thread_id=thread_id,
            user_id=user_id,
            sender_type="me",
            text=my_last_reply,
            message_time=my_last_ts,
            raw_message={"chat_state_key": key, "source": "chat_states.json", "extra": extra},
            ts=ts,
        )
        after_messages = conn.execute(
            "SELECT COUNT(*) FROM conversation_messages WHERE thread_id = ?",
            (thread_id,),
        ).fetchone()[0]
        counts["messages"] += max(0, int(after_messages) - int(before_messages))

        suggested_reply = extra.get("suggested_reply") or my_last_reply
        risk_level = extra.get("manual_review_risk") or "low"
        if risk_level not in {"low", "medium", "high"}:
            risk_level = "low"
        silent_handled = bool(risk_level == "low" and not (suggested_reply or "").strip())
        if risk_level == "low":
            send_policy = "silent" if silent_handled else "auto_send"
            suggestion_status = "silent" if silent_handled else ("sent" if my_last_reply else "pending_confirm")
        else:
            send_policy = "require_confirm"
            suggestion_status = "pending_confirm"
        message_id = hr_message_id
        if message_id and (suggested_reply or risk_level in {"medium", "high"} or silent_handled):
            existing_suggestion = conn.execute(
                """
                SELECT id FROM reply_suggestions
                WHERE thread_id = ? AND message_id = ? AND user_id = ?
                ORDER BY id DESC LIMIT 1
                """,
                (thread_id, message_id, user_id),
            ).fetchone()
            safety_notes = {
                "chat_state_key": key,
                "risk_action": extra.get("manual_review_action", ""),
                "risk_note": extra.get("manual_review_note", ""),
                "risk_label": extra.get("manual_review_label", ""),
                "source": "chat_states.json",
            }
            if existing_suggestion:
                conn.execute(
                    """
                    UPDATE reply_suggestions
                    SET task_id = ?, intent = ?, risk_level = ?, suggested_text = ?,
                        send_policy = ?, status = ?, safety_notes = ?, sent_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        task_id_value,
                        intent,
                        risk_level,
                        suggested_reply,
                        send_policy,
                        suggestion_status,
                        json.dumps(safety_notes, ensure_ascii=False),
                        my_last_ts if suggestion_status == "sent" else None,
                        updated_at,
                        int(_row_get(existing_suggestion, "id", existing_suggestion[0])),
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO reply_suggestions(
                      thread_id, message_id, task_id, user_id, intent, risk_level, suggested_text,
                      send_policy, status, safety_notes, confirmed_by_user_at, sent_at, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
                    """,
                    (
                        thread_id,
                        message_id,
                        task_id_value,
                        user_id,
                        intent,
                        risk_level,
                        suggested_reply,
                        send_policy,
                        suggestion_status,
                        json.dumps(safety_notes, ensure_ascii=False),
                        my_last_ts if suggestion_status == "sent" else None,
                        updated_at,
                        updated_at,
                    ),
                )
                counts["reply_suggestions"] += 1

        if risk_level in {"medium", "high"} and last_hr_text:
            existing_risk = conn.execute(
                """
                SELECT id FROM risk_events
                WHERE user_id = ? AND boss_account_id = ? AND event_type = 'chat_manual_review'
                  AND risk_level = ? AND message = ?
                ORDER BY id DESC LIMIT 1
                """,
                (user_id, account_id, risk_level, last_hr_text),
            ).fetchone()
            if not existing_risk:
                conn.execute(
                    """
                    INSERT INTO risk_events(
                      user_id, task_id, boss_account_id, event_type, risk_level,
                      message, action_taken, screenshot_url, raw_context, created_at
                    )
                    VALUES (?, ?, ?, 'chat_manual_review', ?, ?, ?, NULL, ?, ?)
                    """,
                    (
                        user_id,
                        task_id_value,
                        account_id,
                        risk_level,
                        last_hr_text,
                        extra.get("manual_review_action") or "人工确认",
                        json.dumps({"chat_state_key": key, "company": company, "hr_name": hr_name, "job_title": job_title, "extra": extra}, ensure_ascii=False),
                        updated_at,
                    ),
                )
                counts["risk_events"] += 1
    return counts


def sync_dashboard_chat_states(
    *,
    email: str = "",
    task_id: int | None = None,
    boss_account_id: int | None = None,
    data_dir: Path = DATA,
    db_path: Path = DB_PATH,
) -> dict:
    with connect(db_path) as conn:
        result = sync_chat_states_to_main_chain(
            conn,
            data_dir,
            email=email,
            task_id=task_id,
            boss_account_id=boss_account_id,
        )
        conn.commit()
        return result


def sync_all(data_dir: Path = DATA, db_path: Path = DB_PATH) -> dict:
    with connect(db_path) as conn:
        result = {
            "applications": sync_applications(conn, data_dir),
            "conversations": sync_conversations(conn, data_dir),
            "ai_calls": sync_ai_calls(conn, data_dir),
            "interviews": sync_interviews(conn, data_dir),
            "chat_replied_state": sync_chat_replied_state(conn, data_dir),
            "jd_cache_entries": sync_jd_cache(conn, data_dir),
            "jd_cache_snapshots": 0,
            "applied_url_state": sync_applied_urls(conn, data_dir),
            "chat_main_chain": sync_chat_states_to_main_chain(conn, data_dir),
            "db_path": str(db_path),
        }
        result["applied_url_matches"] = count_applied_url_matches(conn)
        conn.commit()
        return result


def main() -> int:
    result = sync_all()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
