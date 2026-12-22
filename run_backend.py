import sys
import os

# Ensure project root is in sys.path
root_dir = os.path.dirname(os.path.abspath(__file__))
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)

import uvicorn

if __name__ == "__main__":
    print("Starting Zaira FastAPI backend on http://127.0.0.1:8000 ...", flush=True)
    try:
        from backend.api import app
        print("Backend app loaded successfully. Starting uvicorn...", flush=True)
        uvicorn.run(app, host="127.0.0.1", port=8000, log_level="info", access_log=False, ws_max_size=65536)
    except Exception as e:
        print("Uvicorn startup error:", type(e).__name__, flush=True)
        sys.exit(1)
