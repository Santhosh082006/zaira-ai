import asyncio
from contextlib import asynccontextmanager
import json
import os
import logging
import re
import tempfile
from pathlib import Path
from fastapi import Request, Response
import uuid
from typing import Optional, Dict, Any
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import sys

# Ensure the root project directory is in the path for module imports
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(ROOT_DIR)

from dotenv import load_dotenv
load_dotenv(os.path.join(ROOT_DIR, ".env"), override=False)

# Set writable MPLCONFIGDIR to prevent font-cache hang on Windows
mpl_dir = os.path.join(ROOT_DIR, ".cache", "matplotlib")
os.makedirs(mpl_dir, exist_ok=True)
os.environ["MPLCONFIGDIR"] = mpl_dir

from backend.access import RequestLimits, ORIGINS, STORE, grant, require_access, authorized, expired_sessions, revoke
from backend.uploads import stage_media
from core.constants import AUDIO_DIR
from processors.ingestion.video_demuxer import demux_video_to_audio
from services.speech_to_text import transcribe_audio, load_whisper_model
from services.speech_features import extract_speech_features
from services.visual_features import extract_visual_features
from services.story_analyzer import extract_story_facts
from analytical_engine.evaluator import (
    compute_deterministic_scores,
    calculate_overall_communication_score,
)

from backend.routes.interview import router as interview_router, session_service
from backend.routes.interview_ws import ws_router as interview_ws_router

@asynccontextmanager
async def lifespan(app):
    global ANALYSIS_QUEUE
    ANALYSIS_QUEUE = asyncio.Queue(maxsize=8)
    await start_analysis_workers()
    cleanup = asyncio.create_task(retention_loop())
    try:
        yield
    finally:
        cleanup.cancel()
        await asyncio.gather(cleanup, return_exceptions=True)
        await stop_analysis_workers()


app = FastAPI(title="Zaira and TruthLens API", lifespan=lifespan)

app.include_router(interview_router)
app.include_router(interview_ws_router)

app.add_middleware(RequestLimits)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)

logger = logging.getLogger(__name__)
CHECKPOINT_DIR = str(STORE)
analysis_sessions: Dict[str, Dict[str, Any]] = {}


def _save_session_checkpoint(session_id: str, data: dict):
    path = STORE / f"analysis_{session_id}.json"
    tmp = tempfile.NamedTemporaryFile(dir=STORE, delete=False, mode="w", encoding="utf-8")
    try:
        with tmp:
            json.dump(data, tmp, default=str, allow_nan=False)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def _load_session_checkpoint(session_id: str) -> Optional[dict]:
    path = os.path.join(CHECKPOINT_DIR, f"analysis_{session_id}.json")
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            logger.warning("Checkpoint unavailable (%s)", type(e).__name__)
            return None
    return None

@app.get("/api/health")
async def health_check():
    return {"status": "FastAPI Real Pipeline is running."}

# Bounded worker queue to prevent concurrent CPU exhaustion during heavy Whisper/MediaPipe inference
ANALYSIS_QUEUE: asyncio.Queue = asyncio.Queue(maxsize=8)
MAX_CONCURRENT_ANALYSES = max(1, min(8, int(os.getenv("MAX_CONCURRENT_ANALYSIS_WORKERS", "2"))))
_worker_tasks = []

async def _analysis_worker():
    while True:
        try:
            session_id, video_path = await ANALYSIS_QUEUE.get()
            try:
                await run_real_pipeline(session_id, video_path)
            except Exception as e:
                logger.error("Analysis failed (%s)", type(e).__name__)
            finally:
                ANALYSIS_QUEUE.task_done()
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error("Unexpected worker queue error (%s)", type(e).__name__)

async def start_analysis_workers():
    for _ in range(MAX_CONCURRENT_ANALYSES):
        t = asyncio.create_task(_analysis_worker())
        _worker_tasks.append(t)

async def stop_analysis_workers():
    for t in _worker_tasks:
        t.cancel()
    if _worker_tasks:
        await asyncio.gather(*_worker_tasks, return_exceptions=True)
        _worker_tasks.clear()
    while not ANALYSIS_QUEUE.empty():
        sid, path = ANALYSIS_QUEUE.get_nowait()
        Path(path).unlink(missing_ok=True)
        _save_session_checkpoint(sid, {"status": "failed", "error": "Analysis interrupted. Retry upload."})
        ANALYSIS_QUEUE.task_done()

@app.websocket("/api/ws/status/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str):
    if not authorized(websocket, session_id):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    last = None
    try:
        for _ in range(1800):
            if not await asyncio.to_thread(authorized, websocket, session_id):
                await websocket.close(code=1008)
                return
            state = await asyncio.to_thread(_load_session_checkpoint, session_id)
            if not state:
                await websocket.send_json({"status": "Error: Analysis unavailable", "progress": 0})
                return
            status = state.get("message", "Processing...")
            if state["status"] == "failed":
                status = "Error: " + state["error"]
            update = {"status": status, "progress": state.get("progress", 0)}
            if update != last:
                await websocket.send_json(update)
                last = update
            if state["status"] in {"completed", "partial", "failed"}:
                return
            await asyncio.sleep(1)
        await websocket.send_json({"status": "Error: Status timed out", "progress": 0})
    except (WebSocketDisconnect, OSError):
        return


async def run_real_pipeline(session_id: str, video_path: str):
    audio_path = os.path.join(AUDIO_DIR, f"session_{session_id}_extracted.wav")
    try:
        analysis_sessions[session_id] = {
            "session_id": session_id,
            "status": "processing",
            "progress": 5,
            "message": "Initializing analysis pipeline...",
        }
        _save_session_checkpoint(session_id, analysis_sessions[session_id])

        # Step 1: Demux
        analysis_sessions[session_id]["progress"] = 10
        analysis_sessions[session_id]["message"] = "Extracting audio track..."
        _save_session_checkpoint(session_id, analysis_sessions[session_id])
        success, err = await asyncio.to_thread(demux_video_to_audio, video_path, audio_path)
        
        if not success:
            raise RuntimeError(f"Audio demux failed: {err}")

        # Step 2: Transcribe
        analysis_sessions[session_id]["progress"] = 30
        analysis_sessions[session_id]["message"] = "Transcribing speech..."
        _save_session_checkpoint(session_id, analysis_sessions[session_id])
        try:
            model = await asyncio.to_thread(load_whisper_model)
            transcript = await asyncio.to_thread(transcribe_audio, model, audio_path)
        except Exception as e:
            raise RuntimeError("Transcription unavailable") from e

        curr_trans = (transcript.get("text", "") if isinstance(transcript, dict) else str(transcript or "")).strip()
        if not curr_trans:
            failed_payload = {
                "session_id": session_id,
                "status": "failed",
                "progress": 0,
                "error": "No audible speech was detected. Check the recording and retry.",
            }
            analysis_sessions[session_id] = failed_payload
            _save_session_checkpoint(session_id, failed_payload)
            return

        # Step 3: Speech Features
        analysis_sessions[session_id]["progress"] = 50
        analysis_sessions[session_id]["message"] = "Analyzing vocal delivery..."
        _save_session_checkpoint(session_id, analysis_sessions[session_id])
        try:
            speech_feats = await asyncio.to_thread(extract_speech_features, audio_path, transcript)
        except Exception as e:
            logger.warning("Speech feature extraction failed (%s)", type(e).__name__)
            speech_feats = None
        
        # Step 4: Visual Tracking
        analysis_sessions[session_id]["progress"] = 70
        analysis_sessions[session_id]["message"] = "Analyzing visual posture & engagement..."
        _save_session_checkpoint(session_id, analysis_sessions[session_id])
        try:
            visual_feats = await asyncio.to_thread(extract_visual_features, video_path)
        except Exception as e:
            logger.warning("Visual feature extraction failed (%s)", type(e).__name__)
            visual_feats = None

        # Step 5 & 6: Story & Evaluation
        analysis_sessions[session_id]["progress"] = 90
        analysis_sessions[session_id]["message"] = "Computing performance scores..."
        _save_session_checkpoint(session_id, analysis_sessions[session_id])
        
        story_data = None
        if len(curr_trans.split()) >= 6:
            try:
                story_data = await asyncio.to_thread(extract_story_facts, transcript=curr_trans, person_name="Candidate")
            except Exception as e:
                logger.warning("Story fact extraction failed (%s)", type(e).__name__)
                story_data = None
        
        eval_data = await asyncio.to_thread(
            compute_deterministic_scores,
            person_name="Candidate",
            transcript=curr_trans,
            story_data=story_data,
            speech_feats=speech_feats,
            visual_feats=visual_feats,
            profile=None
        )
        overall_score, assessment_text = calculate_overall_communication_score(eval_data, profile=None)

        # Telemetry compilation
        pause_count = speech_feats.get("pause_count") if speech_feats else None
        total_pause_duration = speech_feats.get("total_pause_duration_sec") if speech_feats else None
        avg_pause_duration = None
        if total_pause_duration is not None and pause_count is not None and pause_count > 0:
            avg_pause_duration = round(total_pause_duration / pause_count, 2)
        elif total_pause_duration is not None:
            avg_pause_duration = round(total_pause_duration, 2)

        telemetry = {
            "pitch_variation_hz": speech_feats.get("pitch_variation_hz") if speech_feats else None,
            "speaking_rate_wpm": speech_feats.get("speaking_rate_wpm") if speech_feats else None,
            "pause_duration_sec": avg_pause_duration,
            "total_pause_sec": total_pause_duration,
            "pause_count": pause_count,
            "filler_word_count": speech_feats.get("filler_word_count") if speech_feats else None,
            "word_count": speech_feats.get("word_count") if speech_feats else None,
            "face_presence_ratio": visual_feats.get("face_presence_ratio") if visual_feats else None,
            "face_detected": visual_feats.get("face_detected", False) if visual_feats else False,
            "head_movement_count": visual_feats.get("head_movement_count") if visual_feats else None,
            "head_movement_rate_per_min": visual_feats.get("head_movement_rate_per_min") if visual_feats else None,
            "blink_count": visual_feats.get("blink_count") if visual_feats else None,
            "duration_seconds": (visual_feats.get("duration_seconds") if visual_feats else None) or (speech_feats.get("duration_seconds") if speech_feats else None),
        }

        modality_status = {
            "audio": "available" if speech_feats and speech_feats.get("reliability_flag") == "good" else "insufficient",
            "visual": "available" if visual_feats and visual_feats.get("tracking_reliability") == "good" and visual_feats.get("face_detected") else "insufficient",
            "transcript": "available" if len(curr_trans.split()) >= 3 else "insufficient",
        }

        # Extract evidence-backed strengths and growth targets
        strengths = []
        growth_targets = []

        valid_cats = [
            (cat, data) for cat, data in eval_data.items()
            if isinstance(data, dict) and isinstance(data.get("score"), (int, float)) and not isinstance(data.get("score"), bool)
        ]
        valid_cats.sort(key=lambda x: x[1]["score"], reverse=True)

        for cat, data in valid_cats:
            if data["score"] >= 65:
                www = data.get("what_went_well")
                if www and www != "N/A" and www not in strengths:
                    strengths.append(www)

        low_cats = sorted(valid_cats, key=lambda x: x[1]["score"])
        for cat, data in low_cats:
            if data["score"] < 80:
                rec = data.get("practical_recommendation") or data.get("what_needs_improvement")
                if rec and rec != "N/A" and rec not in growth_targets:
                    growth_targets.append(rec)

        if not growth_targets and low_cats:
            rec = low_cats[0][1].get("practical_recommendation") or low_cats[0][1].get("what_needs_improvement")
            if rec and rec != "N/A":
                growth_targets.append(rec)

        if not strengths:
            if valid_cats:
                strengths.append(f"Recorded delivery in {len(valid_cats)} observable multimodal dimension(s).")
            else:
                strengths.append("Baseline recording captured. Ensure audible speech and forward-facing camera framing to evaluate delivery.")

        if not growth_targets:
            growth_targets.append("Maintain clear articulation, natural pacing, and steady framing across extended speaking sessions.")

        partial = "insufficient" in modality_status.values()
        completed_payload = {
            "session_id": session_id,
            "status": "partial" if partial else "completed",
            "progress": 100,
            "message": "Partial analysis" if partial else "Analysis Complete",
            "overall_score": overall_score,
            "assessment_text": assessment_text,
            "strengths": strengths,
            "growth_targets": growth_targets,
            "categories": eval_data,
            "telemetry": telemetry,
            "transcript": curr_trans,
            "modality_status": modality_status,
        }

        analysis_sessions[session_id] = completed_payload
        _save_session_checkpoint(session_id, completed_payload)
    except Exception as e:
        logger.exception("Analysis unsuccessful (%s)", type(e).__name__)
        err_msg = "Could not evaluate this recording. Check for audible speech and retry."
        failed_payload = {
            "session_id": session_id,
            "status": "failed",
            "progress": 0,
            "error": err_msg,
        }
        analysis_sessions[session_id] = failed_payload
        _save_session_checkpoint(session_id, failed_payload)

    except asyncio.CancelledError:
        _save_session_checkpoint(session_id, {"status": "failed", "error": "Analysis interrupted. Retry upload."})
        raise
    finally:
        analysis_sessions.pop(session_id, None)
        for path in (audio_path, video_path):
            try:
                Path(path).unlink(missing_ok=True)
            except OSError:
                logger.warning("Unable to remove temporary recording")


@app.post("/api/analyze")
async def analyze_video(request: Request, response: Response, file: UploadFile = File(...)):
    if ANALYSIS_QUEUE.full():
        raise HTTPException(503, "Queue full. Please retry later.")
    session_id = str(uuid.uuid4())
    video_path, kind = await stage_media(file)
    try:
        if kind != "video":
            raise HTTPException(415, "Upload video with an audio track")
        if ANALYSIS_QUEUE.full():
            raise HTTPException(503, "Queue full. Please retry later.")
        queue_pos = ANALYSIS_QUEUE.qsize() + 1
        grant(response, session_id, request)
        _save_session_checkpoint(session_id, {
            "session_id": session_id, "status": "queued", "progress": 0,
            "message": f"Queued for analysis (position {queue_pos})",
        })
        ANALYSIS_QUEUE.put_nowait((session_id, video_path))
    except BaseException:
        Path(video_path).unlink(missing_ok=True)
        raise
    return {"message": "Analysis queued.", "session_id": session_id, "queue_position": queue_pos}


@app.get("/api/analysis/{session_id}")
def get_analysis_result(session_id: str, request: Request):
    require_access(request, session_id)
    data = _load_session_checkpoint(session_id) or analysis_sessions.get(session_id)
    if not data:
        raise HTTPException(404, "Analysis session not found")
    return data


def purge_session(sid):
    # Only server-issued IDs can have a grant. Leave pre-migration files alone.
    if sid.startswith("sess_"):
        session_service.delete_session(sid)
    elif re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", sid):
        (STORE / f"analysis_{sid}.json").unlink(missing_ok=True)
    revoke(sid)


async def retention_loop():
    while True:
        try:
            for sid in await asyncio.to_thread(expired_sessions):
                try:
                    if sid not in analysis_sessions:
                        await asyncio.to_thread(purge_session, sid)
                except Exception as exc:
                    logger.error("Session removal failed (%s)", type(exc).__name__)
        except Exception as exc:
            logger.error("Session expiry failed (%s)", type(exc).__name__)
        await asyncio.sleep(3600)


@app.delete("/api/sessions/{session_id}", status_code=204)
def delete_session(session_id: str, request: Request, response: Response):
    require_access(request, session_id)
    if not session_id.startswith("sess_"):
        data = _load_session_checkpoint(session_id)
        if data and data.get("status") in {"queued", "processing"}:
            raise HTTPException(409, "Wait for processing to finish")
    purge_session(session_id)
    response.delete_cookie("zaira_" + session_id)


@app.get("/api/sessions/{session_id}/export")
def export_session(session_id: str, request: Request):
    require_access(request, session_id)
    if not session_id.startswith("sess_"):
        return get_analysis_result(session_id, request)
    state = session_service.get_session(session_id)
    if not state:
        raise HTTPException(404, "Session not found")
    return {
        "interview": state,
        "questions": [session_service.qb.get_question_by_id(qid) for qid in state.question_history],
        "answers": [session_service.get_answer_record(aid) for aid in state.answer_history],
    }
