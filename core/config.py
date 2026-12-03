"""
core/config.py
─────────────────────────────────────────────────────────────────────────────
TruthLens AI — Configuration manager.
"""

from __future__ import annotations
import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()

DEFAULT_LLM_PROVIDER = "auto"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
DEFAULT_OPENROUTER_MODEL = "google/gemini-3.8-flash"


@dataclass(frozen=True)
class AppConfig:
    llm_provider: str = os.getenv("LLM_PROVIDER", DEFAULT_LLM_PROVIDER).strip().lower()
    gemini_model: str = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
    groq_model: str = os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL).strip()
    openrouter_model: str = os.getenv("OPENROUTER_MODEL", DEFAULT_OPENROUTER_MODEL).strip()
    # Keep only status in config; API key values stay in the process environment.
    gemini_api_key_configured: bool = bool(os.getenv("GEMINI_API_KEY", "").strip())
    groq_api_key_configured: bool = bool(os.getenv("GROQ_API_KEY", "").strip())
    openrouter_api_key_configured: bool = bool(os.getenv("OPENROUTER_API_KEY", "").strip())
    whisper_model: str = os.getenv("WHISPER_MODEL", "base")
    sample_rate: int = 16000
    video_fps_target: int = 30
    min_speech_duration_sec: float = 3.0
    min_transcript_words: int = 6


config = AppConfig()
