"""Short-lived browser capabilities for the local, account-free deployment."""
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import time
from collections import Counter, defaultdict, deque
from contextlib import closing
from pathlib import Path

from fastapi import HTTPException
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

logger = logging.getLogger("uvicorn.error.zaira")

ORIGINS = [v.strip().rstrip("/") for v in os.getenv(
    "ZAIRA_ORIGINS", "http://127.0.0.1:3000,http://localhost:3000"
).split(",") if v.strip()]
if not ORIGINS or "*" in ORIGINS:
    raise RuntimeError("Configure explicit ZAIRA_ORIGINS")

STORE = Path(os.getenv("ZAIRA_DATA_DIR", Path(__file__).resolve().parents[1] / ".sessions"))
STORE.mkdir(parents=True, exist_ok=True)
TTL = 24 * 3600
with closing(sqlite3.connect(STORE / "access.db")) as db, db:
    db.execute("CREATE TABLE IF NOT EXISTS grants (sid TEXT PRIMARY KEY, digest BLOB, expires INTEGER)")


def grant(response, sid, request):
    token = secrets.token_urlsafe(32)
    with closing(sqlite3.connect(STORE / "access.db")) as db, db:
        db.execute("INSERT INTO grants VALUES (?,?,?)",
                   (sid, hashlib.sha256(token.encode()).digest(), int(time.time()) + TTL))
    response.set_cookie("zaira_" + sid, token, httponly=True, samesite="strict",
                        max_age=TTL, secure=request.url.scheme == "https" or os.getenv("ZAIRA_SECURE_COOKIES") == "1")


def authorized(connection, sid):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", sid):
        return False
    token = connection.cookies.get("zaira_" + sid)
    if not token:
        return False
    with closing(sqlite3.connect(STORE / "access.db")) as db:
        row = db.execute("SELECT digest FROM grants WHERE sid=? AND expires>?",
                         (sid, time.time())).fetchone()
    return bool(row and secrets.compare_digest(row[0], hashlib.sha256(token.encode()).digest()))


def require_access(request, sid):
    if not authorized(request, sid):
        raise HTTPException(404, "Session not found")


def revoke(sid):
    with closing(sqlite3.connect(STORE / "access.db")) as db, db:
        db.execute("DELETE FROM grants WHERE sid=?", (sid,))


def expired_sessions():
    with closing(sqlite3.connect(STORE / "access.db")) as db:
        return [sid for sid, in db.execute("SELECT sid FROM grants WHERE expires<=?", (time.time(),))]


class RequestLimits:
    """Enforce local admission limits before FastAPI parses request bodies."""
    def __init__(self, app):
        self.app = app
        self.counts = Counter()
        self.route_hits = defaultdict(deque)
        self.minute = 0

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        ws = scope["type"] == "websocket"
        origin = headers.get("origin")
        path = scope["path"]

        async def deny(status, detail):
            if ws:
                return await send({"type": "websocket.close", "code": 1008})
            await JSONResponse({"detail": detail}, status_code=status)(scope, receive, send)

        if origin is not None and origin not in ORIGINS:
            return await deny(403, "Origin not allowed")
        if path == "/api/health" or scope.get("method") == "OPTIONS":
            return await self.app(scope, receive, send)
        minute = int(time.monotonic() // 60)
        if minute != self.minute:
            self.counts.clear()
            self.minute = minute
        client = (scope.get("client") or ("unknown",))[0]
        expensive = scope.get("method") == "POST"
        key = (client, expensive)
        self.counts[key] += 1
        if self.counts[key] > (40 if expensive else 180):
            return await deny(429, "Request limit reached. Retry in one minute.")
        route_limits = {
            "/api/analyze": 8,
            "/api/interview/parse-resume": 12,
            "/api/interview/tts": 12,
            "/api/interview/avatar/token": 6,
        }
        if expensive and path in route_limits:
            route_key = (client, path)
            hits = self.route_hits[route_key]
            now = time.monotonic()
            while hits and now - hits[0] >= 60:
                hits.popleft()
            if len(hits) >= route_limits[path]:
                return await deny(429, "This operation is temporarily rate limited.")
            hits.append(now)
        if ws:
            return await self.app(scope, receive, send)

        mib = 1024 * 1024
        limit = 65 * mib if path == "/api/analyze" or path.endswith("/answer/media") else (
            6 * mib if path.endswith("/parse-resume") else mib)
        length = headers.get("content-length")
        if expensive and length is None:
            return await deny(411, "Content-Length required")
        if length is not None and (not re.fullmatch("[0-9]{1,12}", length) or int(length) > limit):
            return await deny(413, "Request too large")

        request_id = secrets.token_hex(16)
        started = time.perf_counter()
        status = 500

        async def secure_send(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message["headers"].extend([(b"x-request-id", request_id.encode("ascii")),
                                           (b"cache-control", b"no-store"),
                                           (b"x-content-type-options", b"nosniff"),
                                           (b"referrer-policy", b"no-referrer")])
            await send(message)

        try:
            await self.app(scope, receive, secure_send)
        finally:
            # Log only server-defined route templates. URLs contain session IDs.
            logger.info(json.dumps({
                "request_id": request_id, "method": scope.get("method"),
                "route": getattr(scope.get("route"), "path", "unmatched"),
                "status": status, "elapsed_ms": round((time.perf_counter() - started) * 1000, 1),
            }))
