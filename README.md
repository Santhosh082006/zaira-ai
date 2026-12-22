# TruthLens AI & Zaira AI Interviewer Suite

**Author:** Santhosh ([santhoshgg08@gmail.com](mailto:santhoshgg08@gmail.com))  
**Repository:** [https://github.com/Santhosh082006/zaira-ai](https://github.com/Santhosh082006/zaira-ai)  

This is a local practice application. Zaira offers adaptive interviews with a 3D avatar and speech feedback. TruthLens provides recording analysis and comparison tools. The legacy Streamlit studio also offers narrative and timeline analysis. A human must evaluate consequential decisions. These scores cannot establish truthfulness, intent or suitability for employment.

**Before upgrading** read the [engineering report](audit/REPORT.md). New sessions use a browser cookie and local storage on the server. Access expires after 24 hours. The API leaves earlier JSON sessions untouched and cannot reopen them. Keep this service on loopback.

---

## ⚡ Quick Start (New Laptop Setup)

### 1. Clone the Repository
```bash
git clone https://github.com/Santhosh082006/zaira-ai.git
cd zaira-ai
```

### 2. Python Environment Setup
Ensure Python 3.10+ and `ffmpeg` are installed.
```bash
# Create and activate virtual environment
python -m venv venv

# Windows:
venv\Scripts\activate
# macOS / Linux:
source venv/bin/activate

# Install all backend and analytical dependencies
pip install -r requirements.txt
```

### 3. Frontend Setup (Zaira AI)
Use Node.js 22 or newer. The audit build ran on Node.js 26.
```bash
cd frontend
npm ci
cd ..
```

### 4. Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Set `LLM_PROVIDER` to a specific provider to restrict model calls to that provider. The default `auto` can send input to Gemini, Groq and OpenRouter in succession when keys are configured. For a local LLM, use `ollama` and install the model configured by `OLLAMA_MODEL` (default `qwen2.5:7b`). Edge TTS, browser speech services, LiveAvatar and first-time model downloads can still use the network. Never set `TEST_MOCK_LLM=1` for real practice.

---

## 🚀 Running the Applications

### Option A: One-Click Launcher (Windows / Mac / Linux)
**Windows**: Double-click `START_ZAIRA.bat` (automatically installs venv & npm packages on first run).
**macOS / Linux**: Run `./start_zaira.sh`.

### Option B: Docker Compose (experimental)
Configure provider access first. Compose uses new named volumes for server data. The images have not been validated in this audit.
```bash
docker compose up --build
```
- FastAPI Backend: `http://localhost:8000`
- Next.js Frontend: `http://localhost:3000`

### Option C: Manual Start
1. **Start the FastAPI Backend**:
   ```bash
   python run_backend.py
   ```
2. **Start the Next.js Frontend**:
   ```bash
   cd frontend
   npm run dev -- -H 127.0.0.1 -p 3000
   ```
3. Open `http://127.0.0.1:3000` in your browser.

### Option D: Streamlit Multimodal Consistency Studio
Install the optional dependencies listed in `requirements.txt` in a separate environment. This legacy tool has its own storage and access behavior.
```bash
streamlit run app.py --server.address 127.0.0.1
```
Opens in your browser at `http://localhost:8501`.

---

## Working with the current application

Open the frontend and API using the same hostname, either `127.0.0.1` or `localhost`. For the interview model, open `/candidate-preview`, choose Live Animation & Speech, then Preview interview model. The main dashboard uses `frontend/public/models/zaira.glb`. The candidate model is separate.

The FastAPI service stores new sessions in `ZAIRA_DATA_DIR` (default `.sessions`). Use one server process and a private directory on a local disk. Export or delete completed sessions from the results view before leaving. Exports contain personal data. Lost cookies cannot be recovered. Automatic cleanup runs at startup and then hourly. Existing TTS files are untouched. New TTS disk caching is disabled unless you set `ZAIRA_TTS_DISK_CACHE=1`.

Run these checks from the repository root with the virtual environment active.

```bash
python scripts/test_offline.py
npm --prefix frontend run lint
npm --prefix frontend run build
```

The broader `python scripts/test_offline.py --broad` suite needs Streamlit and includes tests that require genuine semantic scoring to pass. See the [test record and known failures](audit/REPORT.md#verification).
