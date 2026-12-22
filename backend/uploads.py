"""Local media intake. Probe supported containers with the bundled FFmpeg."""
import asyncio
import os
import re
import subprocess
import tempfile
from pathlib import Path

from fastapi import HTTPException

from services.media_utils import get_ffmpeg_binary

MIB = 1024 * 1024
MAX_MEDIA = 64 * MIB
MAX_DOCUMENT = 5 * MIB
MAX_SECONDS = 600
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,ogg,flac,aac,avi"


def inspect_media(path):
    # A browser WebM may have no duration metadata. Scan packet timestamps with
    # stream copy up to the limit instead of relying on container metadata.
    try:
        result = subprocess.run([
            get_ffmpeg_binary(), "-hide_banner", "-nostdin", "-nostats", "-xerror",
            "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-i", path,
            "-map", "0:a:0", "-map", "0:v:0?", "-t", str(MAX_SECONDS + 1),
            "-c", "copy", "-progress", "pipe:1", "-f", "null", "-"
        ], capture_output=True, timeout=15, encoding="utf-8", errors="replace")
    except (OSError, RuntimeError, subprocess.TimeoutExpired):
        raise HTTPException(503, "Media inspection unavailable or timed out")
    times = re.findall(r"^out_time_us=(\d+)", result.stdout, re.M)
    if result.returncode or not times or int(times[-1]) < 1:
        raise HTTPException(415, "Use a valid recording with an audio track")
    if int(times[-1]) > MAX_SECONDS * 1_000_000:
        raise HTTPException(413, "Recording exceeds 10 minutes")
    video = [line for line in result.stderr.split("Stream mapping:")[0].splitlines() if "Video:" in line]
    if not video:
        return "audio"
    dims = re.search(r"\b(\d{2,6})x(\d{2,6})\b", video[0])
    frames = re.findall(r"^frame=\s*(\d+)", result.stdout, re.M)
    if len(video) != 1 or not dims or max(map(int, dims.groups())) > 3840 or not frames or int(frames[-1]) > 36000:
        raise HTTPException(413, "Use one video track up to 3840 pixels per side and 36,000 frames")
    return "video"


async def stage_media(upload):
    if upload.size is not None and upload.size > MAX_MEDIA:
        raise HTTPException(413, "Recording exceeds 64 MiB")
    with tempfile.NamedTemporaryFile(delete=False, suffix=".media") as tmp:
        path = tmp.name
    try:
        with open(path, "wb") as output:
            while chunk := await upload.read(MIB):
                if output.tell() + len(chunk) > MAX_MEDIA:
                    raise HTTPException(413, "Recording exceeds 64 MiB")
                await asyncio.to_thread(output.write, chunk)
        return path, await asyncio.to_thread(inspect_media, path)
    except BaseException:
        Path(path).unlink(missing_ok=True)
        raise
