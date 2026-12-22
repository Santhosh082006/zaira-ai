import os
import shutil
import subprocess

def get_ffmpeg_binary() -> str:
    """Find a runnable FFmpeg, preferring a system installation.

    CI and production should install FFmpeg as an OS package. The imageio
    wheel remains a Windows/local fallback, but is never copied or aliased;
    on POSIX an absent execute bit makes it unusable and it is rejected.
    """
    system_exe = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if system_exe:
        return system_exe

    try:
        import imageio_ffmpeg
        bundled_exe = imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, OSError, RuntimeError):
        bundled_exe = None

    if bundled_exe and os.path.isfile(bundled_exe) and os.access(bundled_exe, os.X_OK):
        return bundled_exe
    raise RuntimeError("FFmpeg is unavailable. Install FFmpeg and ensure it is on PATH.")

def extract_audio_from_video(video_path: str, output_path: str) -> bool:
    """
    Extracts the audio track from a video file using FFmpeg and saves it as a WAV file.
    Returns True if successful, False otherwise.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video file not found: {video_path}")

    ffmpeg_exe = get_ffmpeg_binary()

    try:
        # -y : overwrite output file if it exists
        # -vn : no video
        # -acodec pcm_s16le : WAV format
        # -ar 16000 : 16kHz sampling rate (good for Whisper)
        # -ac 1 : mono
        cmd = [
            ffmpeg_exe,
            "-y",
            "-nostdin", "-protocol_whitelist", "file", "-i", video_path, "-t", "601",
            "-vn",
            "-acodec", "pcm_s16le",
            "-ar", "16000",
            "-ac", "1",
            output_path
        ]
        
        # Run ffmpeg, suppress stdout/stderr unless it fails
        result = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=60, check=False
        )
        
        if result.returncode != 0:
            # Check if it's because there's no audio stream
            if "does not contain any stream" in result.stderr or "Output file is empty" in result.stderr:
                raise ValueError("Video does not contain an audio track.")
            raise RuntimeError(f"FFmpeg extraction failed: {result.stderr}")
            
        if not os.path.exists(output_path):
            raise RuntimeError("FFmpeg extraction succeeded but output file is missing.")
            
        return True

    except FileNotFoundError:
        # ffmpeg is not installed or not in PATH
        raise RuntimeError(
            "FFmpeg is missing. Install imageio-ffmpeg ('pip install imageio-ffmpeg') "
            "or install FFmpeg on your system to process video audio."
        )
    except Exception as e:
        raise e
