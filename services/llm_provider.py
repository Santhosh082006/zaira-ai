"""
services/llm_provider.py
─────────────────────────────────────────────────────────────────────────────
TruthLens AI — Stage 3: Modular LLM provider.

This module acts as a thin adapter layer so the rest of the application
never needs to know which LLM backend is in use.  The active provider is
chosen at runtime via the LLM_PROVIDER environment variable.

Supported providers
───────────────────
  • "openrouter" – OpenRouter unified API  ← recommended
  • "gemini"     – Google Gemini API
  • "groq"       – Groq API (OpenAI-compatible)
  • "openai"     – OpenAI Chat Completions API
  • "ollama"     – Local Ollama instance (no API key required)

Environment variables (see .env.example for full reference)
────────────────────────────────────────────────────────────
  LLM_PROVIDER         "auto" uses Gemini → Groq → OpenRouter. Default: "auto"

  OPENROUTER_API_KEY   Required when using OpenRouter.
  OPENROUTER_MODEL     Optional.                Default: "google/gemini-3.8-flash"

  GEMINI_API_KEY       Required when using Gemini.
  GEMINI_MODEL         Optional.                Default: "gemini-3.5-flash-lite"

  GROQ_API_KEY         Required when using Groq.
  GROQ_MODEL           Optional.                Default: "openai/gpt-oss-120b"

  OPENAI_API_KEY       Required when using OpenAI.
  OPENAI_MODEL         Optional.                Default: "gpt-3.5-turbo"

  OLLAMA_BASE_URL      Optional.                Default: "http://localhost:11434"
  OLLAMA_MODEL         Optional.                Default: "qwen2.5:7b"
"""

from __future__ import annotations

import os
from typing import Optional, Callable

from core.config import (
    DEFAULT_GEMINI_MODEL,
    DEFAULT_GROQ_MODEL,
    DEFAULT_LLM_PROVIDER,
    DEFAULT_OPENROUTER_MODEL,
)


_FALLBACK_ORDER = ("gemini", "groq", "openrouter")
_PROVIDER_LABELS = {"gemini": "Gemini", "groq": "Groq", "openrouter": "OpenRouter"}
_API_KEY_ENV = {
    "gemini": "GEMINI_API_KEY",
    "groq": "GROQ_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
}


# ── Public interface ───────────────────────────────────────────────────────────

def get_active_provider() -> str:
    """Return the name of the currently configured LLM provider."""
    return os.getenv("LLM_PROVIDER", DEFAULT_LLM_PROVIDER).strip().lower()


def _is_transient_provider_error(error: BaseException) -> bool:
    """Identify outage, throttling, and transport errors without logging details."""
    pending: list[BaseException] = [error]
    seen: set[int] = set()
    while pending:
        current = pending.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        status = getattr(current, "status_code", None)
        if status is None:
            status = getattr(current, "code", None)
        response = getattr(current, "response", None)
        if status is None and response is not None:
            status = getattr(response, "status_code", None)
        try:
            status = int(status) if status is not None else None
        except (TypeError, ValueError):
            status = None
        if status in {408, 425, 429} or (status is not None and 500 <= status <= 599):
            return True
        if any(token in type(current).__name__.lower() for token in (
            "timeout", "connection", "temporarilyunavailable", "servererror", "internalserver",
            "gaierror", "nameresolution", "proxyerror",
        )):
            return True
        message = str(current).lower()
        if any(token in message for token in (
            "rate limit", "rate_limit", "too many requests", "temporarily unavailable",
            "resource_exhausted", "resource exhausted", "deadline exceeded",
            "service unavailable", "connection error", "connection reset", "connection refused",
            "could not connect", "timed out", "timeout", "network is unreachable",
            "name or service not known", "failed to resolve", "getaddrinfo", "name resolution",
            "proxy error",
            "temporary failure", "bad gateway", "gateway timeout", "http 429", "http 500",
            "http 502", "http 503", "http 504", " 429", " 500", " 502", " 503", " 504",
        )):
            return True
        for linked in (current.__cause__, current.__context__):
            if linked is not None:
                pending.append(linked)
    return False


def _provider_error_category(error: BaseException) -> str:
    """Return a short, credential-safe failure category for the fallback summary."""
    pending: list[BaseException] = [error]
    seen: set[int] = set()
    while pending:
        current = pending.pop(0)
        if id(current) in seen:
            continue
        seen.add(id(current))
        name = type(current).__name__.lower()
        message = str(current).lower()
        status = getattr(current, "status_code", None)
        if status is None:
            status = getattr(current, "code", None)
        response = getattr(current, "response", None)
        if status is None and response is not None:
            status = getattr(response, "status_code", None)
        try:
            status = int(status) if status is not None else None
        except (TypeError, ValueError):
            status = None
        if status is not None:
            if status in (401, 403): return f"HTTP {status} authentication"
            if status in (402, 429): return f"HTTP {status} quota/rate limit"
            if status == 404: return "HTTP 404 invalid model/endpoint"
            if status in (408, 504): return f"HTTP {status} timeout"
            if status >= 500: return f"HTTP {status} provider outage"
            return f"HTTP {status} error"
        if "ssl" in name or "tls" in message: return "TLS failure"
        if any(token in name for token in ("gaierror", "nameresolution")) or any(token in message for token in (
            "name or service not known", "failed to resolve", "getaddrinfo", "name resolution",
        )): return "DNS failure"
        if "timeout" in name or "timed out" in message or "deadline exceeded" in message: return "timeout"
        if "proxy" in name: return "proxy/network failure"
        if "connection" in name or any(token in message for token in (
            "connection error", "connection reset", "connection refused", "could not connect",
        )): return "network connection failure"
        if any(token in message for token in ("rate limit", "too many requests", "resource exhausted")):
            return "quota/rate limit"
        if "service unavailable" in message or "bad gateway" in message: return "provider outage"
        for linked in (current.__cause__, current.__context__):
            if linked is not None:
                pending.append(linked)
    return "temporary provider failure"


def _emit_buffered_chunks(chunks: list[str], callback: Optional[Callable[[str], None]]) -> None:
    """Publish only the successful provider's chunks, never partial failed output."""
    if callback:
        for chunk in chunks:
            callback(chunk)


def call_llm(
    prompt: str,
    system_prompt: Optional[str] = None,
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """
    Send a prompt to the configured LLM and return the text response.

    Parameters
    ----------
    prompt : str
        The user-facing prompt (e.g., the extraction request with transcript).
    system_prompt : str | None
        Optional system-level instructions for the model.
    on_chunk : Callable[[str], None] | None
        Optional callback invoked with each generated text token chunk.

    Returns
    -------
    str
        The model's raw text response.

    Raises
    ------
    ValueError
        If LLM_PROVIDER is set to an unknown value, or a required API key
        is missing.
    ImportError
        If the Python package for the chosen provider is not installed.
    RuntimeError
        If the LLM call fails for any other reason.
    """
    if os.environ.get("TEST_MOCK_LLM") == "1":
        from tests.mock_llm import mock_call_llm
        return mock_call_llm(prompt, system_prompt, on_chunk=on_chunk)

    provider = get_active_provider()

    dispatch = {
        "openrouter": _call_openrouter,
        "gemini":     _call_gemini,
        "groq":       _call_groq,
        "openai":     _call_openai,
        "ollama":     _call_ollama,
    }

    # Only auto mode authorizes sending the same prompt to multiple providers.
    if provider in dispatch:
        return dispatch[provider](prompt, system_prompt, on_chunk=on_chunk)

    if provider != "auto":
        raise ValueError(
            f"Unknown LLM_PROVIDER: '{provider}'. "
            "Valid options are: auto, gemini, groq, openrouter, openai, ollama."
        )

    configured = [name for name in _FALLBACK_ORDER if os.getenv(_API_KEY_ENV[name], "").strip()]
    if not configured:
        required = ", ".join(_API_KEY_ENV[name] for name in _FALLBACK_ORDER)
        raise ValueError(f"No LLM provider API key is configured. Set one of: {required}.")

    failures: list[str] = []
    for index, name in enumerate(configured):
        chunks: list[str] = []
        buffered_callback = chunks.append if on_chunk else None
        try:
            response = dispatch[name](prompt, system_prompt, on_chunk=buffered_callback)
            _emit_buffered_chunks(chunks, on_chunk)
            return response
        except Exception as exc:
            if not _is_transient_provider_error(exc):
                raise
            failures.append(f"{_PROVIDER_LABELS[name]}: {_provider_error_category(exc)}")
            if index == len(configured) - 1:
                raise RuntimeError(
                    "All configured LLM providers had temporary failures "
                    f"(attempt order: {'; '.join(failures)})."
                ) from None
    raise RuntimeError("No configured LLM provider returned a response.")


# ── Provider implementations ───────────────────────────────────────────────────

def _call_openrouter(
    prompt: str,
    system_prompt: Optional[str],
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """
    Call any model through OpenRouter (https://openrouter.ai).

    OpenRouter exposes an OpenAI-compatible REST API, so we reuse the
    official `openai` Python package — just pointing it at a different
    base URL with your OpenRouter key.

    Env vars
    --------
    OPENROUTER_API_KEY  Your OpenRouter API key.
    OPENROUTER_MODEL    Any model slug from openrouter.ai/models.
                        Default: "google/gemini-3.8-flash"
    """
    try:
        from openai import OpenAI
    except ImportError as exc:
        raise ImportError(
            "openai is not installed. Run: pip install openai"
        ) from exc

    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise ValueError(
            "OPENROUTER_API_KEY is not set. "
            "Add it to your .env file: OPENROUTER_API_KEY=sk-or-..."
        )

    model_name = os.getenv("OPENROUTER_MODEL", DEFAULT_OPENROUTER_MODEL).strip()
    max_tokens_env = os.getenv("OPENROUTER_MAX_TOKENS", "").strip()
    try:
        max_tokens = int(max_tokens_env) if max_tokens_env else 1600
    except ValueError:
        max_tokens = 1600

    client = OpenAI(
        api_key=api_key,
        base_url="https://openrouter.ai/api/v1",
        timeout=30.0,
        default_headers={
            # OpenRouter recommends including these headers
            "HTTP-Referer": "https://github.com/truthlens-ai",
            "X-Title":      "TruthLens AI",
        },
    )

    messages: list[dict] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    import time
    import re
    max_retries = 3
    for attempt in range(max_retries):
        try:
            if on_chunk:
                response = client.chat.completions.create(
                    model=model_name,
                    messages=messages,
                    temperature=0.0,
                    max_tokens=max_tokens,
                    stream=True,
                )
                chunks = []
                for chunk in response:
                    delta = chunk.choices[0].delta.content if (chunk.choices and chunk.choices[0].delta) else ""
                    if delta:
                        chunks.append(delta)
                        on_chunk(delta)
                return "".join(chunks)
            else:
                response = client.chat.completions.create(
                    model=model_name,
                    messages=messages,
                    temperature=0.0,
                    max_tokens=max_tokens,
                )
                return response.choices[0].message.content
        except Exception as exc:
            err_str = str(exc)
            # 1. Token allocation adjustment (adaptive retry)
            if "fewer max_tokens" in err_str and attempt < max_retries - 1:
                m = re.search(r"can only afford (\d+)", err_str)
                if m:
                    max_tokens = max(400, int(m.group(1)) - 50)
                else:
                    max_tokens = max(400, max_tokens // 2)
                time.sleep(1.0)
                continue

            # 2. Permanent errors: Never retry insufficient credits, invalid credentials, or forbidden requests
            err_lower = err_str.lower()
            if (
                "insufficient credits" in err_lower
                or "never purchased credits" in err_lower
                or "invalid api key" in err_lower
                or "unauthorized" in err_lower
                or "401" in err_str
                or "403" in err_str
            ):
                raise RuntimeError(f"OpenRouter API call failed (permanent error): {exc}") from exc

            # 3. Transient errors: Retry only rate limits or in-flight buffer exhaustion
            if ("429" in err_str or "in_flight" in err_str or "rate limit" in err_lower) and attempt < max_retries - 1:
                time.sleep(3.0 * (attempt + 1))
                continue

            raise RuntimeError(f"OpenRouter API call failed: {exc}") from exc


def _call_gemini(
    prompt: str,
    system_prompt: Optional[str],
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """Call the Google Gemini API."""
    try:
        import google.generativeai as genai
    except ImportError as exc:
        raise ImportError(
            "google-generativeai is not installed. "
            "Run: pip install google-generativeai"
        ) from exc

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError(
            "GEMINI_API_KEY is not set. "
            "Add it to your .env file or set it as an environment variable."
        )

    model_name = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
    genai.configure(api_key=api_key)

    # Combine system prompt and user prompt for Gemini
    full_prompt = f"{system_prompt}\n\n{prompt}" if system_prompt else prompt

    gen_config = {"temperature": 0.0}
    max_tokens_env = os.getenv("GEMINI_MAX_TOKENS", "").strip()
    if max_tokens_env:
        try:
            gen_config["max_output_tokens"] = int(max_tokens_env)
        except ValueError:
            pass

    try:
        model = genai.GenerativeModel(
            model_name=model_name,
            generation_config=gen_config,
        )
        if on_chunk:
            response = model.generate_content(full_prompt, stream=True, request_options={"timeout": 30})
            chunks = []
            for chunk in response:
                t = chunk.text or ""
                if t:
                    chunks.append(t)
                    on_chunk(t)
            return "".join(chunks)
        else:
            response = model.generate_content(full_prompt, request_options={"timeout": 30})
            return response.text
    except Exception as exc:
        raise RuntimeError(f"Gemini API call failed: {exc}") from exc


def _call_groq(
    prompt: str,
    system_prompt: Optional[str],
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """Call Groq's OpenAI-compatible Chat Completions API."""
    try:
        from openai import OpenAI
    except ImportError as exc:
        raise ImportError(
            "openai is not installed. Run: pip install openai"
        ) from exc

    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise ValueError("GROQ_API_KEY is not set. Add it to your backend .env file.")

    model_name = os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL).strip()
    max_tokens_env = os.getenv("GROQ_MAX_TOKENS", "").strip()
    try:
        max_tokens = int(max_tokens_env) if max_tokens_env else 2048
    except ValueError:
        max_tokens = 2048

    client = OpenAI(
        api_key=api_key,
        base_url="https://api.groq.com/openai/v1",
        timeout=30.0,
    )
    messages: list[dict] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    try:
        response = client.chat.completions.create(
            model=model_name,
            messages=messages,
            temperature=0.0,
            max_tokens=max_tokens,
            stream=bool(on_chunk),
        )
        if on_chunk:
            chunks = []
            for chunk in response:
                delta = chunk.choices[0].delta.content if (chunk.choices and chunk.choices[0].delta) else ""
                if delta:
                    chunks.append(delta)
                    on_chunk(delta)
            return "".join(chunks)
        return response.choices[0].message.content
    except Exception:
        # Do not include request details or headers in messages that may be logged.
        raise RuntimeError("Groq API call failed; check the provider response and configuration.") from None


def _call_openai(
    prompt: str,
    system_prompt: Optional[str],
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """Call the OpenAI Chat Completions API."""
    try:
        from openai import OpenAI
    except ImportError as exc:
        raise ImportError(
            "openai is not installed. Run: pip install openai"
        ) from exc

    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise ValueError(
            "OPENAI_API_KEY is not set. "
            "Add it to your .env file or set it as an environment variable."
        )

    model_name = os.getenv("OPENAI_MODEL", "gpt-3.5-turbo").strip()
    max_tokens_env = os.getenv("OPENAI_MAX_TOKENS", "").strip()
    try:
        max_tokens = int(max_tokens_env) if max_tokens_env else 2048
    except ValueError:
        max_tokens = 2048

    client = OpenAI(api_key=api_key, timeout=30.0)

    messages: list[dict] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    try:
        if on_chunk:
            response = client.chat.completions.create(
                model=model_name,
                messages=messages,
                temperature=0.0,
                max_tokens=max_tokens,
                stream=True,
            )
            chunks = []
            for chunk in response:
                delta = chunk.choices[0].delta.content if (chunk.choices and chunk.choices[0].delta) else ""
                if delta:
                    chunks.append(delta)
                    on_chunk(delta)
            return "".join(chunks)
        else:
            response = client.chat.completions.create(
                model=model_name,
                messages=messages,
                temperature=0.0,   # deterministic — no creative additions
                max_tokens=max_tokens,
            )
            return response.choices[0].message.content
    except Exception as exc:
        raise RuntimeError(f"OpenAI API call failed: {exc}") from exc


def _call_ollama(
    prompt: str,
    system_prompt: Optional[str],
    on_chunk: Optional[Callable[[str], None]] = None
) -> str:
    """
    Call a locally running Ollama model via its HTTP API.

    Env vars
    --------
    OLLAMA_BASE_URL   Base URL for local Ollama daemon. Default: "http://localhost:11434"
    OLLAMA_MODEL      Model name.                       Default: "qwen2.5:7b"
    OLLAMA_TIMEOUT    Request timeout in seconds.       Default: 300.0
    OLLAMA_MAX_TOKENS Maximum tokens to generate.       Default: 1024
    """
    try:
        import requests
    except ImportError as exc:
        raise ImportError(
            "requests is not installed. Run: pip install requests"
        ) from exc

    base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
    model_name = os.getenv("OLLAMA_MODEL", "qwen2.5:7b").strip()

    timeout_env = os.getenv("OLLAMA_TIMEOUT", "").strip()
    try:
        timeout = float(timeout_env) if timeout_env else 300.0
    except ValueError:
        timeout = 300.0

    max_tokens_env = os.getenv("OLLAMA_MAX_TOKENS", "").strip()
    try:
        max_tokens = int(max_tokens_env) if max_tokens_env else 1024
    except ValueError:
        max_tokens = 1024

    payload: dict = {
        "model": model_name,
        "prompt": prompt,
        "stream": bool(on_chunk),
        "options": {
            "temperature": 0.0,
            "num_predict": max_tokens,
        },
    }
    if system_prompt:
        payload["system"] = system_prompt

    # If JSON output is requested, enforce Ollama's schema-constrained JSON format
    combined_instructions = (prompt + " " + (system_prompt or "")).lower()
    if "json" in combined_instructions and any(
        kw in combined_instructions
        for kw in ("schema", "format", "valid json", "raw json", "output json", "json only", "respond only with")
    ):
        payload["format"] = "json"

    try:
        if on_chunk:
            response = requests.post(
                f"{base_url}/api/generate",
                json=payload,
                timeout=timeout,
                stream=True,
            )
            if response.status_code == 404:
                raise RuntimeError(
                    f"Ollama model '{model_name}' not found at {base_url} (HTTP 404). "
                    f"Ensure the model is pulled by running 'ollama pull {model_name}'."
                )
            response.raise_for_status()
            chunks = []
            for line in response.iter_lines():
                if line:
                    try:
                        data = json.loads(line.decode("utf-8"))
                        tok = data.get("response", "")
                        if tok:
                            chunks.append(tok)
                            on_chunk(tok)
                    except Exception:
                        pass
            return "".join(chunks)
        else:
            response = requests.post(
                f"{base_url}/api/generate",
                json=payload,
                timeout=timeout,
            )
            if response.status_code == 404:
                raise RuntimeError(
                    f"Ollama model '{model_name}' not found at {base_url} (HTTP 404). "
                    f"Ensure the model is pulled by running 'ollama pull {model_name}'."
                )
            response.raise_for_status()
            resp_json = response.json()
            return resp_json.get("response", "")
    except requests.exceptions.ConnectionError as exc:
        raise RuntimeError(
            f"Ollama connection failed: Could not connect to Ollama at {base_url} (port 11434). "
            "Ensure the local Ollama daemon is running."
        ) from exc
    except requests.exceptions.Timeout as exc:
        raise RuntimeError(
            f"Ollama request to model '{model_name}' timed out after {timeout}s."
        ) from exc
    except Exception as exc:
        if isinstance(exc, RuntimeError):
            raise
        raise RuntimeError(f"Ollama call failed: {exc}") from exc
