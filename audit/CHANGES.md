# Implementation inventory

See the [engineering report](REPORT.md), [test-by-test results](tests.csv) and [software inventory](sbom.cdx.json). Test results are derived from the final unittest logs for the focused and broad profiles. Both used a mock evaluator. The CSV omits personal content, console output and stack traces.

## API and code map

| Entry point | Main changes |
|---|---|
| `backend/access.py` | `grant`, `authorized`, `require_access`, `revoke`, `expired_sessions` and `RequestLimits` handle 24-hour HTTP-only SameSite Strict cookies, HTTPS secure flag, SHA-256 token digests, origin checks, local admission, safe headers and template logging. |
| `backend/api.py` | `lifespan`, `_analysis_worker`, `start_analysis_workers`, `stop_analysis_workers`, `run_real_pipeline`, `_save_session_checkpoint`, `_load_session_checkpoint` manage local work and results. `analyze_video` handles POST /api/analyze. `get_analysis_result` and `websocket_endpoint` serve GET /api/analysis/{session_id} and WS /api/ws/status/{session_id}. Removed /api/candidate/save-preview. |
| Session management | `purge_session`, `retention_loop`, `delete_session` and `export_session` implement expiry, DELETE /api/sessions/{session_id} and GET /api/sessions/{session_id}/export. The result UI exposes these actions through SessionActions. |
| Interview router under /api/interview | `start_interview` POST /start, `submit_answer` POST /answer, `retry_answer` POST /retry, `get_interview_state` GET /state/{session_id}, `get_interview_report` GET /{session_id}/report, `submit_media_answer` POST /{session_id}/answer/media. Added grants, checks, revision-aware reporting, media validation and safer error handling. |
| Interview integrations | `parse_resume_endpoint` POST /parse-resume, `generate_avatar_session_token` POST /avatar/token and `generate_speech_audio` POST /tts under the same prefix. Size limits, reduced upstream detail and opt-in disk cache. `interview_websocket` at /ws/interview/{session_id} validates ownership and messages and sends progress instead of reasoning fragments. HTTP and socket schema files updated alongside clients. |
| Media and text | `stage_media`, `inspect_media`, `parse_resume_document`, `extract_text_from_pdf`, `MediaProcessor._normalize_audio` and `extract_audio_from_video` bound common upload and conversion paths. |
| Core | `InterviewSessionService` initialization, `start_interview`, `process_media_answer`, `process_candidate_answer`, `prepare_retry`, `get_session`, `get_answer_record`, `delete_session`, `_save_checkpoint` and the state schema handle local persistence, conflict detection and retry. `QuestionBank` keeps runtime questions out of the curated pool. `AnswerEvaluator` and generated records use longer IDs. |
| Models and scoring | `call_llm` honors the selected provider. `generate_structured_evaluation`, evidence verification and rubric aggregation validate scores and reduce disclosure. Question prompts and IDs changed in the generator. Story analysis and comparison reduce exception detail. Deterministic evaluator, visual and vocal feedback use more cautious language about observed behavior. |
| Frontend | Dashboard, CompareDashboard and LiveCamera handle credentials, upload state, status, errors, partial evidence and cleanup. PrivacyNotice wraps the layout. InterviewDashboard, InterviewPreflight, AudioRecorder, EvaluationPanel, InterviewConfig and InterviewCompleted handle device lifecycle, results and feedback. Zaira3DAvatar and the preview page expose load errors, retry and model choice. Retained alternate avatar components with type/lint fixes. |
| Client libraries | `getApiBase`, `getWsBase`, axios instance, REST helpers, InterviewWebSocketClient, useInterviewSession, useAudioRecorder, useAvatarVoice, useLiveAvatar and motion helpers handle endpoint selection, type checking, socket lifecycle, playback state and error reduction. |
| Tooling | Updated dependencies, ignored secrets, build context, launch and stop behavior, Compose and Next headers. Added offline test runner, CI workflow, regression coverage and operational documentation. |

## Files touched in this pass

Paths are relative to the repository root. Existing in-progress user edits overlap some files. The original START_ZAIRA.bat, illustrated avatar CSS module and interviewer reference image remain outside this change list. No staged commit was created.

- [.dockerignore](../.dockerignore)
- [.env.example](../.env.example)
- [.github/workflows/checks.yml](../.github/workflows/checks.yml)
- [.gitignore](../.gitignore)
- [Dockerfile.backend](../Dockerfile.backend)
- [Dockerfile.frontend](../Dockerfile.frontend)
- [HLD.md](../HLD.md)
- [LLD.md](../LLD.md)
- [PRD.md](../PRD.md)
- [README.md](../README.md)
- [START_ZAIRA.ps1](../START_ZAIRA.ps1)
- [STOP_ZAIRA.bat](../STOP_ZAIRA.bat)
- [analytical_engine/evaluator.py](../analytical_engine/evaluator.py)
- [analytical_engine/visual_metrics.py](../analytical_engine/visual_metrics.py)
- [analytical_engine/vocal_metrics.py](../analytical_engine/vocal_metrics.py)
- [audit/CHANGES.md](../audit/CHANGES.md)
- [audit/REPORT.md](../audit/REPORT.md)
- [audit/sbom.cdx.json](../audit/sbom.cdx.json)
- [audit/tests.csv](../audit/tests.csv)
- [backend/access.py](../backend/access.py)
- [backend/api.py](../backend/api.py)
- [backend/routes/interview.py](../backend/routes/interview.py)
- [backend/routes/interview_ws.py](../backend/routes/interview_ws.py)
- [backend/schemas/interview.py](../backend/schemas/interview.py)
- [backend/schemas/interview_ws.py](../backend/schemas/interview_ws.py)
- [backend/uploads.py](../backend/uploads.py)
- [core/answer_evaluator.py](../core/answer_evaluator.py)
- [core/interview_session.py](../core/interview_session.py)
- [core/media_processor.py](../core/media_processor.py)
- [core/question_bank.py](../core/question_bank.py)
- [core/schemas.py](../core/schemas.py)
- [docker-compose.yml](../docker-compose.yml)
- [frontend/next.config.ts](../frontend/next.config.ts)
- [frontend/package-lock.json](../frontend/package-lock.json)
- [frontend/package.json](../frontend/package.json)
- [frontend/src/app/candidate-preview/page.tsx](../frontend/src/app/candidate-preview/page.tsx)
- [frontend/src/app/layout.tsx](../frontend/src/app/layout.tsx)
- [frontend/src/app/page.tsx](../frontend/src/app/page.tsx)
- [frontend/src/components/AudioRecorder.tsx](../frontend/src/components/AudioRecorder.tsx)
- [frontend/src/components/CompareDashboard.tsx](../frontend/src/components/CompareDashboard.tsx)
- [frontend/src/components/InterviewDashboard.tsx](../frontend/src/components/InterviewDashboard.tsx)
- [frontend/src/components/InterviewerAvatar.tsx](../frontend/src/components/InterviewerAvatar.tsx)
- [frontend/src/components/LiveCamera.tsx](../frontend/src/components/LiveCamera.tsx)
- [frontend/src/components/PrivacyNotice.tsx](../frontend/src/components/PrivacyNotice.tsx)
- [frontend/src/components/SessionActions.tsx](../frontend/src/components/SessionActions.tsx)
- [frontend/src/components/Zaira3DAvatar.tsx](../frontend/src/components/Zaira3DAvatar.tsx)
- [frontend/src/components/interview/EvaluationPanel.tsx](../frontend/src/components/interview/EvaluationPanel.tsx)
- [frontend/src/components/interview/IllustratedInterviewerAvatar.tsx](../frontend/src/components/interview/IllustratedInterviewerAvatar.tsx)
- [frontend/src/components/interview/InterviewCompleted.tsx](../frontend/src/components/interview/InterviewCompleted.tsx)
- [frontend/src/components/interview/InterviewConfig.tsx](../frontend/src/components/interview/InterviewConfig.tsx)
- [frontend/src/components/interview/InterviewPreflight.tsx](../frontend/src/components/interview/InterviewPreflight.tsx)
- [frontend/src/hooks/useAudioRecorder.ts](../frontend/src/hooks/useAudioRecorder.ts)
- [frontend/src/hooks/useAvatarVoice.ts](../frontend/src/hooks/useAvatarVoice.ts)
- [frontend/src/hooks/useInterviewSession.ts](../frontend/src/hooks/useInterviewSession.ts)
- [frontend/src/hooks/useLiveAvatar.ts](../frontend/src/hooks/useLiveAvatar.ts)
- [frontend/src/lib/apiConfig.ts](../frontend/src/lib/apiConfig.ts)
- [frontend/src/lib/interviewApi.ts](../frontend/src/lib/interviewApi.ts)
- [frontend/src/lib/interviewWebSocket.ts](../frontend/src/lib/interviewWebSocket.ts)
- [frontend/src/lib/motion.tsx](../frontend/src/lib/motion.tsx)
- [requirements.txt](../requirements.txt)
- [run_backend.py](../run_backend.py)
- [scripts/test_offline.py](../scripts/test_offline.py)
- [services/answer_evaluator_llm.py](../services/answer_evaluator_llm.py)
- [services/llm_provider.py](../services/llm_provider.py)
- [services/media_utils.py](../services/media_utils.py)
- [services/question_generator_llm.py](../services/question_generator_llm.py)
- [services/resume_parser.py](../services/resume_parser.py)
- [services/story_analyzer.py](../services/story_analyzer.py)
- [services/story_comparator.py](../services/story_comparator.py)
- [start_zaira.sh](../start_zaira.sh)
- [tests/test_evidence_grounded_assessment.py](../tests/test_evidence_grounded_assessment.py)
- [tests/test_local_integrity.py](../tests/test_local_integrity.py)
- [tests/test_video_analysis_pipeline.py](../tests/test_video_analysis_pipeline.py)
