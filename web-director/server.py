"""Phase 1 Web GUI backend for 导演大师 — data-compatible with studio.sqlite.

Zero external dependencies (Python 3.13 stdlib). Serves REST API + static SPA.
Run: python D:\Projects\dsh\Director\web-director\server.py
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import sqlite3
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WORKSPACE = Path(os.environ.get("DIRECTOR_WORKSPACE", r"D:\Projects\Director\director"))
DB_PATH = WORKSPACE / "studio.sqlite"
WEB_DIR = ROOT / "web"
PORT = int(os.environ.get("DIRECTOR_WEB_PORT", "3000"))
LOCK = threading.RLock()

# ---------------------------------------------------------------------------
# SQLite helpers — mirrors the desktop app's dm_* schema without altering it
# ---------------------------------------------------------------------------

def connect() -> sqlite3.Connection:
    con = sqlite3.connect(str(DB_PATH), timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    return con


def rows(con: sqlite3.Connection, sql: str, params=()) -> list[dict]:
    return [dict(r) for r in con.execute(sql, params).fetchall()]


def one(con: sqlite3.Connection, sql: str, params=()) -> dict | None:
    r = con.execute(sql, params).fetchone()
    return dict(r) if r else None


def parse_json(s: str | None, default):
    if not s:
        return default
    try:
        return json.loads(s)
    except Exception:
        return default


def stage_state(con: sqlite3.Connection, project_id: str) -> dict:
    meta = one(con, "select data from dm_project_meta where project_id=?", (project_id,))
    data = parse_json(meta["data"] if meta else None, {})
    return data.get("pipeline", {})


def load_studio(con: sqlite3.Connection, project_id: str) -> dict | None:
    p = one(con, "select * from dm_projects where id=?", (project_id,))
    if not p:
        return None
    topic = one(con, "select data from dm_project_topic where project_id=?", (project_id,))
    outline = one(con, "select data from dm_project_outline where project_id=?", (project_id,))
    outline_eps = rows(con,
        "select * from dm_project_outline_episodes where project_id=? order by episode_number",
        (project_id,))
    episodes = rows(con,
        "select * from dm_episodes where project_id=? order by number", (project_id,))
    assets = rows(con,
        "select * from dm_assets where project_id=? order by type, name", (project_id,))
    attrs = rows(con, "select * from dm_asset_attrs")
    attr_map = {a["asset_id"]: parse_json(a["data"], {}) for a in attrs}
    for a in assets:
        a["attrs"] = attr_map.get(a["id"], {})
        a["image_url"] = media_url(a.get("image_path", ""))
    scenes = rows(con, """
        select s.* from dm_scenes s join dm_episodes e on e.id=s.episode_id
        where e.project_id=? order by s.number
    """, (project_id,))
    shots = rows(con, """
        select sh.* from dm_shots sh join dm_episodes e on e.id=sh.episode_id
        where e.project_id=? order by sh.number
    """, (project_id,))
    setups = {r["shot_id"]: parse_json(r["data"], {})
              for r in rows(con, "select shot_id,data from dm_shot_setup")}
    prompts = {r["shot_id"]: r for r in rows(con, "select * from dm_shot_prompt")}
    for sh in shots:
        sh["setup"] = setups.get(sh["id"], {})
        sp = prompts.get(sh["id"], {})
        sh["prompt_data"] = {k: sp.get(k, "") for k in
                             ("prompt", "negative_prompt", "h3", "frame_prompt")}
        sh["start_image_url"] = media_url(sh.get("start_image", ""))
        sh["end_image_url"] = media_url(sh.get("end_image", ""))
    sessions = rows(con,
        "select * from dm_agent_sessions where project_id=? order by updated_at desc",
        (project_id,))
    proposals = rows(con,
        "select * from dm_agent_proposals where project_id=? order by created_at desc",
        (project_id,))
    tasks = rows(con,
        "select * from dm_tasks where project_id=? order by created_at desc limit 100",
        (project_id,))
    video_calls = rows(con,
        "select * from dm_video_calls where project_id=? order by created_at desc limit 50",
        (project_id,))
    meta = one(con, "select data from dm_project_meta where project_id=?", (project_id,))
    return {
        "project": p,
        "pipeline": stage_state(con, project_id),
        "topic": parse_json(topic["data"] if topic else None, {}),
        "outline": parse_json(outline["data"] if outline else None, {}),
        "outline_episodes": outline_eps,
        "episodes": episodes,
        "assets": assets,
        "scenes": scenes,
        "shots": shots,
        "meta": parse_json(meta["data"] if meta else None, {}),
        "agent_sessions": sessions,
        "proposals": proposals,
        "tasks": tasks,
        "video_calls": video_calls,
        "workspace": str(WORKSPACE),
        "db_path": str(DB_PATH),
    }


def media_url(rel: str) -> str:
    if not rel:
        return ""
    clean = rel.replace("\\", "/").lstrip("/")
    return "/api/media/" + urllib.parse.quote(clean, safe="/:")


def resolve_media(rel: str) -> Path | None:
    """Resolve a workspace-relative media path safely inside WORKSPACE."""
    if not rel:
        return None
    p = (WORKSPACE / rel).resolve()
    try:
        p.relative_to(WORKSPACE.resolve())
    except ValueError:
        return None
    return p if p.is_file() else None


def allowed_columns(table: str, keys: list[str]) -> list[str]:
    with connect() as con:
        cols = {r["name"] for r in con.execute(f"PRAGMA table_info({table})")}
    return [k for k in keys if k in cols]


def update_row(con: sqlite3.Connection, table: str, id_col: str, row_id: str, body: dict) -> dict | None:
    keys = allowed_columns(table, list(body.keys()))
    if not keys:
        return None
    now = int(time.time() * 1000)
    if "updated_at" in [r["name"] for r in con.execute(f"PRAGMA table_info({table})")]:
        keys = [k for k in keys if k != "updated_at"]
        sets = ", ".join(f"{k}=?" for k in keys) + ", updated_at=?"
        vals = [body[k] for k in keys] + [now, row_id]
    else:
        sets = ", ".join(f"{k}=?" for k in keys)
        vals = [body[k] for k in keys] + [row_id]
    con.execute(f"update {table} set {sets} where {id_col}=?", vals)
    con.commit()
    return one(con, f"select * from {table} where {id_col}=?", (row_id,))


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print("[%s] " % self.log_date_time_string() + fmt % args)

    def _send(self, code: int, data, ctype="application/json; charset=utf-8"):
        if isinstance(data, (dict, list)):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        elif isinstance(data, str):
            data = data.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(u.path)
        try:
            if path == "/api/health":
                return self._send(200, {"ok": True, "workspace": str(WORKSPACE),
                                        "db": str(DB_PATH), "db_exists": DB_PATH.exists()})
            if path == "/api/projects":
                with LOCK, connect() as con:
                    items = rows(con, "select * from dm_projects order by updated_at desc")
                return self._send(200, {"items": items})
            if path.startswith("/api/projects/"):
                pid = path.split("/")[3]
                with LOCK, connect() as con:
                    studio = load_studio(con, pid)
                return self._send(200, studio) if studio else self._send(404, {"error": "project not found"})
            if path == "/api/tasks":
                with LOCK, connect() as con:
                    items = rows(con, "select * from dm_tasks order by created_at desc limit 100")
                return self._send(200, {"items": items})
            if path == "/api/actions":
                actions = (ROOT.parent / "tools" / "ipc_actions.txt")
                names = actions.read_text(encoding="utf-8").splitlines() if actions.exists() else []
                return self._send(200, {"actions": names, "implemented": []})
            if path.startswith("/api/media/"):
                rel = path[len("/api/media/"):]
                f = resolve_media(rel)
                if not f:
                    return self._send(404, {"error": "media not found"})
                ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
                return self._send(200, f.read_bytes(), ctype)
            # Static SPA
            rel = "index.html" if path == "/" else path.lstrip("/")
            f = (WEB_DIR / rel).resolve()
            try:
                f.relative_to(WEB_DIR.resolve())
            except ValueError:
                return self._send(403, {"error": "forbidden"})
            if not f.is_file():
                return self._send(404, {"error": "not found"})
            ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
            if ctype.startswith("text/") or "javascript" in ctype:
                ctype += "; charset=utf-8"
            return self._send(200, f.read_bytes(), ctype)
        except Exception as e:
            return self._send(500, {"error": str(e)})

    def do_PATCH(self):
        u = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(u.path)
        body = self._body()
        try:
            if path.startswith("/api/projects/"):
                pid = path.split("/")[3]
                with LOCK, connect() as con:
                    row = update_row(con, "dm_projects", "id", pid, body)
                return self._send(200, row or {"error": "not updated"})
            if path.startswith("/api/assets/"):
                aid = path.split("/")[3]
                with LOCK, connect() as con:
                    row = update_row(con, "dm_assets", "id", aid, body)
                return self._send(200, row or {"error": "not updated"})
            if path.startswith("/api/shots/"):
                sid = path.split("/")[3]
                with LOCK, connect() as con:
                    row = update_row(con, "dm_shots", "id", sid, body)
                    if "setup" in body:
                        con.execute(
                            "insert or replace into dm_shot_setup(shot_id,data,updated_at) values(?,?,?)",
                            (sid, json.dumps(body["setup"], ensure_ascii=False), int(time.time() * 1000)))
                        con.commit()
                return self._send(200, row or {"error": "not updated"})
            return self._send(404, {"error": "not found"})
        except Exception as e:
            return self._send(500, {"error": str(e)})

    def do_POST(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        body = self._body()
        if path.startswith("/api/actions/"):
            name = path.split("/")[3]
            return self._send(501, {"error": "action_not_implemented_yet", "action": name,
                                    "phase": "Phase 3"})
        return self._send(404, {"error": "not found"})


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--bind", default=os.environ.get("DIRECTOR_BIND", "127.0.0.1"))
    args = ap.parse_args()
    print(f"Director Web GUI (Phase 1) → http://{args.bind}:{PORT}")
    print(f"Workspace: {WORKSPACE}")
    print(f"SQLite:    {DB_PATH} (exists={DB_PATH.exists()})")
    ThreadingHTTPServer((args.bind, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
