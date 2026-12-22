"""Offline API regression tests. Always use synthetic answers and temporary storage."""
import os
import sqlite3
import subprocess
import time
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from backend.api import app
from backend import access
from backend.routes import interview, interview_ws
from backend.uploads import inspect_media
from services.media_utils import get_ffmpeg_binary
from core.interview_session import InterviewSessionService


class LocalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.service = InterviewSessionService(temp.name)
        with closing(sqlite3.connect(access.STORE / "access.db")) as src, closing(sqlite3.connect(self.root / "access.db")) as db:
            schema = src.execute("SELECT sql FROM sqlite_master WHERE name='grants'").fetchone()[0]
            db.execute(schema)
        for p in (patch.object(access, "STORE", self.root),
                  patch("backend.api.STORE", self.root),
                  patch("backend.api.CHECKPOINT_DIR", str(self.root)),
                  patch("backend.api.AUDIO_DIR", str(self.root)),
                  patch.object(interview, "session_service", self.service),
                  patch.object(interview_ws, "session_service", self.service),
                  patch("backend.api.session_service", self.service),
                  patch.dict(os.environ, {"TEST_MOCK_LLM": "1"})):
            p.start()
            self.addCleanup(p.stop)
        self.client = TestClient(app)
        # The production limiter is intentionally process-local. Reset its
        # counters between isolated test cases so one case cannot affect the
        # next case's admission result.
        self.client.get("/api/health")
        layer = app.middleware_stack
        while layer is not None:
            if isinstance(layer, access.RequestLimits):
                layer.counts.clear()
                layer.route_hits.clear()
                break
            layer = getattr(layer, "app", None)

    def start(self):
        r = self.client.post("/api/interview/start", json={
            "interview_type": "job", "interview_level": "intermediate", "assessment_goals": ["COMMUNICATION"]
        })
        self.assertEqual(r.status_code, 200)
        self.assertIn("HttpOnly", r.headers["set-cookie"])
        self.assertIn("samesite=strict", r.headers["set-cookie"].lower())
        s = r.json()
        self.sid = s["session_id"]
        self.q = s["current_question"]["id"]
        self.payload = {"question_id": self.q, "session_id": self.sid,
                        "transcript": "I documented the migration plan, tested the backup and reduced downtime by half."}

    def test_ffmpeg_prefers_system_executable(self):
        with patch("services.media_utils.shutil.which", return_value="/usr/bin/ffmpeg"):
            self.assertEqual(get_ffmpeg_binary(), "/usr/bin/ffmpeg")

    def test_explicit_provider_stays_selected(self):
        from services import llm_provider
        with patch.dict(os.environ, {"TEST_MOCK_LLM": "0", "LLM_PROVIDER": "groq",
                                     "GROQ_API_KEY": "fake", "GEMINI_API_KEY": "fake"}), patch.object(
            llm_provider, "_call_gemini"
        ) as unselected, patch.object(llm_provider, "_call_groq", side_effect=TimeoutError()):
            with self.assertRaises(TimeoutError):
                llm_provider.call_llm("synthetic input")
            unselected.assert_not_called()

    def test_expensive_routes_have_specific_limits(self):
        self.start()
        for _ in range(12):
            response = self.client.post("/api/interview/tts", json={"text": "short"})
            self.assertIn(response.status_code, {200, 503})
        self.assertEqual(self.client.post("/api/interview/tts", json={"text": "short"}).status_code, 429)

    def test_concurrent_submission(self):
        self.start()
        def submit(_):
            return self.client.post("/api/interview/answer", json=self.payload).status_code
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(submit, range(4))), [200, 409, 409, 409])
        self.assertEqual(len(self.service.get_session(self.sid).answer_history), 1)

    def test_tts_no_disk_cache(self):
        async def chunks():
            yield {"type": "audio", "data": b"mock audio"}
            yield {"type": "WordBoundary", "text": "test", "offset": 10000, "duration": 500000}

        with patch.object(interview, "TTS_CACHE_DIR", str(self.root)), patch.object(
            interview, "TTS_CACHE_ENABLED", False
        ), patch("edge_tts.Communicate") as provider:
            provider.return_value.stream.side_effect = chunks
            for fmt in ("mp3", "mp3_timings"):
                r = self.client.post("/api/interview/tts", json={"text": "test", "audio_format": fmt})
                self.assertEqual(r.status_code, 200)
                if fmt == "mp3":
                    self.assertEqual(r.content, b"mock audio")
                else:
                    self.assertEqual(r.json()["word_timings"][0]["duration_ms"], 50)
            self.assertFalse(list(self.root.glob("*.mp3")))
            self.assertFalse(list(self.root.glob("*.json")))

    def test_grant_failure_rolls_back(self):
        with patch.object(interview, "grant", side_effect=sqlite3.OperationalError()):
            response = self.client.post("/api/interview/start", json={
                "interview_type": "job", "interview_level": "intermediate", "assessment_goals": ["COMMUNICATION"]
            })
        self.assertEqual(response.status_code, 500)
        with closing(sqlite3.connect(self.service.database)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM interviews").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM questions").fetchone()[0], 0)

    def test_ownership_and_origin(self):
        self.start()
        with self.assertLogs("uvicorn.error.zaira", level="INFO") as logs:
            r = self.client.get("/api/interview/state/" + self.sid)
        self.assertIn(r.headers["x-request-id"], logs.output[0])
        self.assertNotIn(self.sid, logs.output[0])
        self.assertIn("no-store", r.headers["cache-control"])
        other = TestClient(app)
        for route in (f"state/{self.sid}", f"{self.sid}/report"):
            self.assertEqual(other.get("/api/interview/" + route).status_code, 404)
            self.assertEqual(self.client.get("/api/interview/" + route).status_code, 200)
        for route in ("answer", "retry"):
            self.assertEqual(other.post("/api/interview/" + route, json=self.payload).status_code, 404)
        self.assertEqual(self.client.get("/api/interview/state/" + self.sid,
                         headers={"Origin": "https://untrusted.invalid"}).status_code, 403)
        with self.assertRaises(WebSocketDisconnect):
            with other.websocket_connect("/ws/interview/" + self.sid):
                self.fail("unexpected connection")

    def test_socket_submission(self):
        self.start()
        with self.client.websocket_connect("/ws/interview/" + self.sid) as ws:
            self.assertEqual(ws.receive_json()["type"], "connected")
            self.assertEqual(ws.receive_json()["type"], "question_ready")
            ws.send_json({"type": "submit_answer", **self.payload})
            for _ in range(15):
                data = ws.receive_json()
                self.assertNotIn(data["type"], {"eval_stream_chunk", "error"})
                if data["type"] in {"answer_result", "interview_completed"}:
                    return
            self.fail("No submission result")

    def test_export_and_delete(self):
        self.start()
        path = "/api/sessions/" + self.sid
        other = TestClient(app)
        self.assertEqual(other.delete(path).status_code, 404)
        self.assertEqual(other.get(path + "/export").status_code, 404)
        self.assertEqual(self.client.post("/api/interview/answer", json=self.payload).status_code, 200)
        exported = self.client.get(path + "/export").json()
        self.assertEqual(exported["answers"][0]["transcript"], self.payload["transcript"])
        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertEqual(self.client.get(path + "/export").status_code, 404)
        self.assertIsNone(self.service.get_session(self.sid))
        self.assertIsNone(self.service.get_answer_record(exported["answers"][0]["answer_id"]))

    def test_atomic_restart_retry_and_restore(self):
        self.start()
        stale = self.service.get_session(self.sid)
        result = self.client.post("/api/interview/answer", json=self.payload)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.client.post("/api/interview/answer", json=self.payload).status_code, 409)
        with self.assertRaisesRegex(ValueError, "Session changed"):
            self.service._save_checkpoint(stale)
        restored = self.root / "restored"
        restored.mkdir()
        for filename in ("interviews.db", "access.db"):
            with closing(sqlite3.connect(self.root / filename)) as src, closing(sqlite3.connect(restored / filename)) as db:
                src.backup(db)
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        worker = InterviewSessionService(str(restored))
        with patch.object(access, "STORE", restored), patch.object(interview, "session_service", worker):
            route = "/api/interview/state/" + self.sid
            self.assertEqual(self.client.get(route).status_code, 200)
            self.assertEqual(TestClient(app).get(route).status_code, 404)
            self.assertEqual(self.client.get(f"/api/interview/{self.sid}/report").status_code, 200)
        state = worker.get_session(self.sid)
        self.assertEqual(len(state.answer_history), 1)
        self.assertIsNotNone(worker.qb.get_question_by_id(state.current_question_id))
        self.assertNotIn(state.current_question_id, [q.id for q in worker.qb.questions])
        _, _, original = worker.prepare_retry(self.sid, self.q)
        self.assertEqual(original.transcript, self.payload["transcript"])

    def test_failure_preserves_state(self):
        self.start()
        with patch("services.answer_evaluator_llm.call_llm", return_value="invalid secret-marker"):
            r = self.client.post("/api/interview/answer", json=self.payload)
        self.assertNotIn("secret-marker", r.text)
        self.assertEqual(self.service.get_session(self.sid).answer_history, [])
        self.assertEqual(self.service.get_session(self.sid).current_question_id, self.q)

    def test_invalid_scores_do_not_advance(self):
        self.start()
        for raw in ("{}", '{"evaluation_status":"unavailable"}',
                    '{"clarity":1,"structure":1,"relevance":1,"evidence_quality":2}',
                    '{"clarity":1,"structure":1,"relevance":1,"evidence_quality":NaN}'):
            with self.subTest(raw=raw), patch("services.answer_evaluator_llm.call_llm", return_value=raw):
                r = self.client.post("/api/interview/answer", json=self.payload)
                self.assertEqual(r.status_code, 200)
                self.assertEqual(self.service.get_session(self.sid).answer_history, [])

    def test_complete_interview(self):
        self.start()
        for _ in range(20):
            r = self.client.post("/api/interview/answer", json=self.payload)
            self.assertEqual(r.status_code, 200)
            if r.json()["completion_status"] == "completed":
                break
            self.payload["question_id"] = r.json()["next_question"]["id"]
        self.assertEqual(self.service.get_session(self.sid).completion_status, "completed")
        report = self.client.get(f"/api/interview/{self.sid}/report")
        self.assertEqual(report.status_code, 200)
        self.assertIn("overall_score", report.json())

    def test_expired_session_cleanup(self):
        self.start()
        with closing(sqlite3.connect(self.root / "access.db")) as db, db:
            db.execute("UPDATE grants SET expires=0 WHERE sid=?", (self.sid,))
        self.assertEqual(self.client.get("/api/interview/state/" + self.sid).status_code, 404)
        self.assertIn(self.sid, access.expired_sessions())
        with TestClient(app):
            for _ in range(100):
                if not access.expired_sessions():
                    break
                time.sleep(.02)
            self.assertFalse(access.expired_sessions())
            self.assertIsNone(self.service.get_session(self.sid))

    def test_queue_empty_transcript_and_cleanup(self):
        video = self.root / "synthetic.mp4"
        subprocess.run([get_ffmpeg_binary(), "-loglevel", "error", "-f", "lavfi",
                        "-i", "color=black:size=160x120:rate=10", "-f", "lavfi",
                        "-i", "sine=frequency=330", "-t", "2", "-c:v", "mpeg4",
                        "-c:a", "aac", str(video)], check=True, timeout=15)
        with patch("backend.api.load_whisper_model"), patch(
            "backend.api.transcribe_audio", return_value={"text": ""}
        ) as transcribe, TestClient(app) as owner:
            response = owner.post("/api/analyze", files={"file": ("clip.mp4", video.read_bytes())})
            self.assertEqual(response.status_code, 200, response.text)
            sid = response.json()["session_id"]
            path = "/api/analysis/" + sid
            self.assertEqual(TestClient(app).get(path).status_code, 404)
            for _ in range(100):
                result = owner.get(path).json()
                if result["status"] == "failed":
                    break
                time.sleep(.05)
            transcribe.assert_called_once()
            self.assertEqual(result["status"], "failed")
            self.assertNotIn("overall_score", result)
            self.assertIn("No audible speech", result["error"])
            with owner.websocket_connect("/api/ws/status/" + sid) as ws:
                self.assertTrue(ws.receive_json()["status"].startswith("Error:"))
            self.assertEqual(owner.delete("/api/sessions/" + sid).status_code, 204)
        self.assertFalse((self.root / f"analysis_{sid}.json").exists())
        self.assertFalse(list(self.root.glob("*.wav")))

    def test_documents_and_invalid_media(self):
        route = "/api/interview/parse-resume"
        self.assertTrue(self.client.post(route, files={"file": ("cv.txt", b"Python engineer")}).json()["success"])
        self.assertFalse(self.client.post(route, files={"file": ("cv.pdf", b"not a pdf")}).json()["success"])
        self.assertEqual(self.client.post(route, files={"file": ("cv.txt", bytes(5 * 1024**2 + 1))}).status_code, 413)
        self.assertEqual(self.client.post("/api/analyze", files={"file": ("x.mp4", b"invalid")}).status_code, 415)
        self.assertEqual(inspect_media("assets/demo_audio_a.wav"), "audio")
