"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { Question, fetchQuestionAudio, fetchQuestionTimedAudio } from "../lib/interviewApi";
import { QuestionSpeaker } from "../lib/speechSynthesis";
import { WordTiming } from "../lib/visemeEngine";

interface UseAvatarVoiceOptions {
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
}

type SpeechTimingSource = "none" | "edge-word-boundaries" | "duration-estimate" | "browser-word-boundaries";

function estimateWordTimings(text: string, durationMs: number): WordTiming[] {
  // Plain MP3 has no timing metadata. Distribute its measured duration by word
  // length; these are estimates, not provider word boundaries or phoneme times.
  const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
  if (!words.length || !Number.isFinite(durationMs) || durationMs <= 0) return [];

  const gapMs = Math.min(90, durationMs / Math.max(8, words.length * 3));
  const speechDurationMs = Math.max(0, durationMs - gapMs * Math.max(0, words.length - 1));
  const weights = words.map((word) => Math.max(1, word.replace(/[^\p{L}\p{N}]/gu, "").length));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  let offsetMs = 0;

  return words.map((word, index) => {
    const wordDurationMs = speechDurationMs * (weights[index] / weightSum);
    const timing = { word, offset_ms: offsetMs, duration_ms: wordDurationMs };
    offsetMs += wordDurationMs + gapMs;
    return timing;
  });
}

export function useAvatarVoice(
  _currentQuestion?: Question | null,
  _autoSpeak?: boolean,
  options: UseAvatarVoiceOptions = {}
) {
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [questionPhase, setQuestionPhase] = useState<"SPEAKING" | "READY_TO_ANSWER">("READY_TO_ANSWER");
  const [speechFailed, setSpeechFailed] = useState<boolean>(false);
  const [activeWord, setActiveWord] = useState<string>("");
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [wordTimings, setWordTimings] = useState<WordTiming[]>([]);
  const [spokenText, setSpokenText] = useState<string>("");
  const [audioElementState, setAudioElementState] = useState<HTMLAudioElement | null>(null);
  const [speechGeneration, setSpeechGeneration] = useState<number>(0);
  const [timingSource, setTimingSource] = useState<SpeechTimingSource>("none");

  const persistentAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const speakerRef = useRef<QuestionSpeaker | null>(null);
  const currentBlobUrlRef = useRef<string | null>(null);
  const speechIdRef = useRef<number>(0);
  const playbackModeRef = useRef<"none" | "audio" | "browser">("none");
  const voiceDiagnosticRef = useRef<Record<string, unknown>>({
    playbackMode: "none",
    wordBoundaryCallbackCount: 0,
    lastBoundaryWord: "",
  });
  const publishVoiceDiagnostic = useCallback((patch: Record<string, unknown> = {}) => {
    if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
    Object.assign(voiceDiagnosticRef.current, patch);
    (window as Window & { __ZAIRA_VOICE_DIAGNOSTICS__?: Record<string, unknown> }).__ZAIRA_VOICE_DIAGNOSTICS__ = { ...voiceDiagnosticRef.current };
  }, []);

  useEffect(() => {
    const audio = persistentAudioRef.current;
    publishVoiceDiagnostic({
      playbackMode: playbackModeRef.current,
      isSpeaking,
      isPaused,
      activeWord,
      timingSource,
      wordTimingCount: wordTimings.length,
      wordBoundaryCallbackCount: Number(voiceDiagnosticRef.current.wordBoundaryCallbackCount || 0),
      audioState: audio ? (audio.ended ? "ended" : audio.paused ? "paused" : "playing") : "no-audio",
      audioCurrentTime: audio ? Number(audio.currentTime.toFixed(3)) : null,
      audioDuration: audio && Number.isFinite(audio.duration) ? Number(audio.duration.toFixed(3)) : null,
    });
  }, [isSpeaking, isPaused, activeWord, timingSource, wordTimings, publishVoiceDiagnostic]);

  // Initialize persistent Audio element & Web Audio Analyser on mount
  useEffect(() => {
    speakerRef.current = new QuestionSpeaker();

    // Create a single persistent Audio element
    if (typeof window !== "undefined") {
      const audio = new Audio();
      audio.crossOrigin = "anonymous";
      persistentAudioRef.current = audio;
      // Publish the audio element when playback begins.
    }

    return () => {
      if (persistentAudioRef.current) {
        persistentAudioRef.current.onplay = null;
        persistentAudioRef.current.onpause = null;
        persistentAudioRef.current.onended = null;
        persistentAudioRef.current.ontimeupdate = null;
        persistentAudioRef.current.onloadedmetadata = null;
        persistentAudioRef.current.onerror = null;
        persistentAudioRef.current.pause();
        persistentAudioRef.current.src = "";
        persistentAudioRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      if (currentBlobUrlRef.current) {
        URL.revokeObjectURL(currentBlobUrlRef.current);
        currentBlobUrlRef.current = null;
      }
      if (speakerRef.current) {
        speakerRef.current.stop();
        speakerRef.current = null;
      }
    };
  }, []);

  // Lazily connect persistent Audio element to Web Audio AnalyserNode (called on user gesture)
  const ensureAudioGraph = useCallback((): AnalyserNode | null => {
    if (analyserRef.current) return analyserRef.current;
    if (typeof window === "undefined" || !persistentAudioRef.current) return null;

    try {
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) return null;

      const ctx = new AudioCtxClass();
      audioContextRef.current = ctx;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.4;
      analyserRef.current = analyser;

      const source = ctx.createMediaElementSource(persistentAudioRef.current);
      source.connect(analyser);
      analyser.connect(ctx.destination);

      setAnalyserNode(analyser);
      return analyser;
    } catch (err) {
      console.warn("[AvatarVoice] Web Audio graph setup notice:", err);
      return null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speechIdRef.current += 1;
    if (persistentAudioRef.current) {
      persistentAudioRef.current.onplay = null;
      persistentAudioRef.current.onpause = null;
      persistentAudioRef.current.onended = null;
      persistentAudioRef.current.ontimeupdate = null;
      persistentAudioRef.current.onloadedmetadata = null;
      persistentAudioRef.current.onerror = null;
      persistentAudioRef.current.pause();
      persistentAudioRef.current.currentTime = 0;
    }
    if (currentBlobUrlRef.current) {
      URL.revokeObjectURL(currentBlobUrlRef.current);
      currentBlobUrlRef.current = null;
    }
    if (speakerRef.current) {
      speakerRef.current.stop();
    }
    playbackModeRef.current = "none";
    publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, activeWord: "", timingSource: "none" });
    setIsSpeaking(false);
    setIsPaused(false);
    setQuestionPhase("READY_TO_ANSWER");
    setActiveWord("");
    setWordTimings([]);
    setSpokenText("");
    setTimingSource("none");
    setAudioElementState(persistentAudioRef.current);
  }, [publishVoiceDiagnostic]);

  const pauseSpeaking = useCallback(() => {
    if (playbackModeRef.current === "audio" && persistentAudioRef.current) {
      persistentAudioRef.current.pause();
      setIsPaused(true);
      publishVoiceDiagnostic({ isPaused: true });
    } else if (playbackModeRef.current === "browser" && typeof window !== "undefined") {
      window.speechSynthesis?.pause();
      setIsPaused(true);
      publishVoiceDiagnostic({ isPaused: true });
    }
  }, [publishVoiceDiagnostic]);

  const resumeSpeaking = useCallback(() => {
    if (playbackModeRef.current === "audio" && persistentAudioRef.current) {
      persistentAudioRef.current.play().catch((err) => {
        console.warn("[AvatarVoice] Audio resume failed:", err);
      });
    } else if (playbackModeRef.current === "browser" && typeof window !== "undefined") {
      window.speechSynthesis?.resume();
      setIsPaused(false);
      publishVoiceDiagnostic({ isPaused: false });
    }
  }, [publishVoiceDiagnostic]);

  // Authoritative single-channel speech articulation
  const speakText = useCallback(
    async (text: string): Promise<boolean> => {
      if (!text || !text.trim()) return false;

      // Stop any existing playback first to guarantee zero overlap across repeated questions
      stopSpeaking();
      const mySpeechId = ++speechIdRef.current;

      // Ensure AudioContext is ready and resumed
      ensureAudioGraph();
      if (audioContextRef.current && audioContextRef.current.state === "suspended") {
        audioContextRef.current.resume().catch(() => {});
      }

      setQuestionPhase("SPEAKING");
      setSpeechFailed(false);
      setSpokenText(text);
      setWordTimings([]);
      setTimingSource("none");
      setActiveWord("");
      setIsPaused(false);
      setSpeechGeneration((prev) => prev + 1);
      voiceDiagnosticRef.current.wordBoundaryCallbackCount = 0;
      publishVoiceDiagnostic({ playbackMode: "pending", isSpeaking: false, isPaused: false, activeWord: "", timingSource: "none", wordTimingCount: 0, wordBoundaryCallbackCount: 0 });

      const playBrowserSpeechFallback = (resolve: (ok: boolean) => void) => {
        if (mySpeechId !== speechIdRef.current) {
          resolve(false);
          return;
        }
        if (playbackModeRef.current === "audio" && persistentAudioRef.current) {
          const fallbackAudio = persistentAudioRef.current;
          fallbackAudio.onplay = null;
          fallbackAudio.onpause = null;
          fallbackAudio.onended = null;
          fallbackAudio.ontimeupdate = null;
          fallbackAudio.onloadedmetadata = null;
          fallbackAudio.onerror = null;
          fallbackAudio.pause();
          fallbackAudio.removeAttribute("src");
          fallbackAudio.load();
          if (currentBlobUrlRef.current) {
            URL.revokeObjectURL(currentBlobUrlRef.current);
            currentBlobUrlRef.current = null;
          }
        }
        playbackModeRef.current = "browser";
        setAudioElementState(null);
        setWordTimings([]);
        setTimingSource("browser-word-boundaries");
        setIsPaused(false);
        publishVoiceDiagnostic({ playbackMode: "browser-speech-synthesis", timingSource: "browser-word-boundaries", wordTimingCount: 0, isPaused: false });
        if (speakerRef.current && speakerRef.current.isAvailable()) {
          speakerRef.current.speak(
            text,
            () => {
              if (mySpeechId !== speechIdRef.current) return;
              setIsSpeaking(true);
              setIsPaused(false);
              publishVoiceDiagnostic({ isSpeaking: true, isPaused: false, playbackMode: "browser-speech-synthesis" });
              setQuestionPhase("SPEAKING");
              options.onSpeechStart?.();
            },
            () => {
              if (mySpeechId !== speechIdRef.current) {
                resolve(false);
                return;
              }
              setIsSpeaking(false);
              setIsPaused(false);
              playbackModeRef.current = "none";
              setAudioElementState(persistentAudioRef.current);
              setQuestionPhase("READY_TO_ANSWER");
              setActiveWord("");
              setTimingSource("none");
              publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, activeWord: "", timingSource: "none" });
              options.onSpeechEnd?.();
              resolve(true);
            },
            () => {
              if (mySpeechId !== speechIdRef.current) {
                resolve(false);
                return;
              }
              setIsSpeaking(false);
              setIsPaused(false);
              playbackModeRef.current = "none";
              setAudioElementState(persistentAudioRef.current);
              setQuestionPhase("READY_TO_ANSWER");
              setActiveWord("");
              setTimingSource("none");
              publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, activeWord: "", timingSource: "none" });
              setSpeechFailed(true);
              options.onSpeechEnd?.();
              resolve(false);
            },
            (_charIdx, _charLen, word) => {
              if (mySpeechId !== speechIdRef.current) return;
              if (word) setActiveWord(word);
              const callbackCount = Number(voiceDiagnosticRef.current.wordBoundaryCallbackCount || 0) + 1;
              voiceDiagnosticRef.current.wordBoundaryCallbackCount = callbackCount;
              publishVoiceDiagnostic({ wordBoundaryCallbackCount: callbackCount, lastBoundaryWord: word || "", activeWord: word || "" });
            }
          );
        } else {
          setIsSpeaking(false);
          setIsPaused(false);
          playbackModeRef.current = "none";
          setAudioElementState(persistentAudioRef.current);
          setQuestionPhase("READY_TO_ANSWER");
          setTimingSource("none");
          publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, activeWord: "", timingSource: "none" });
          setSpeechFailed(true);
          options.onSpeechEnd?.();
          resolve(false);
        }
      };

      try {
        // 1. Fetch Edge-TTS neural speech audio + WordBoundary phoneme timings
        const timed = await fetchQuestionTimedAudio(text);
        if (mySpeechId !== speechIdRef.current) return false;

        const audioBlob = timed?.audioBlob ?? (await fetchQuestionAudio(text));
        if (mySpeechId !== speechIdRef.current) return false;

        if (timed?.wordTimings?.length) {
          setWordTimings(timed.wordTimings);
          setTimingSource("edge-word-boundaries");
          publishVoiceDiagnostic({ timingSource: "edge-word-boundaries", wordTimingCount: timed.wordTimings.length });
        }
        if (timed?.spokenText) {
          setSpokenText(timed.spokenText);
        }

        if (audioBlob && persistentAudioRef.current) {
          return new Promise<boolean>((resolve) => {
            const audio = persistentAudioRef.current!;
            const url = URL.createObjectURL(audioBlob);
            currentBlobUrlRef.current = url;
            playbackModeRef.current = "audio";
            setAudioElementState(audio);
            publishVoiceDiagnostic({ playbackMode: "html-audio", audioState: "loading" });

            audio.onloadedmetadata = () => {
              if (mySpeechId !== speechIdRef.current) return;
              publishVoiceDiagnostic({ audioDuration: Number.isFinite(audio.duration) ? Number(audio.duration.toFixed(3)) : null, audioCurrentTime: Number(audio.currentTime.toFixed(3)), audioState: audio.paused ? "paused" : "playing" });
              if (timed?.wordTimings?.length) return;
              const estimated = estimateWordTimings(timed?.spokenText || text, audio.duration * 1000);
              setWordTimings(estimated);
              setTimingSource(estimated.length ? "duration-estimate" : "none");
              publishVoiceDiagnostic({ timingSource: estimated.length ? "duration-estimate" : "none", wordTimingCount: estimated.length, audioDuration: Number(audio.duration.toFixed(3)) });
            };

            audio.ontimeupdate = () => {
              if (mySpeechId !== speechIdRef.current) return;
              const timeMs = audio.currentTime * 1000;
              const activeTimedWord = timed?.wordTimings?.find(
                ({ offset_ms, duration_ms }) => timeMs >= offset_ms && timeMs <= offset_ms + duration_ms
              )?.word ?? "";
              publishVoiceDiagnostic({ audioState: audio.paused ? "paused" : "playing", audioCurrentTime: Number(audio.currentTime.toFixed(3)), audioDuration: Number.isFinite(audio.duration) ? Number(audio.duration.toFixed(3)) : null });
              publishVoiceDiagnostic({ activeTimedWord });
            };

            // Only enter speaking state when audio genuinely begins playing
            audio.onplay = () => {
              if (mySpeechId !== speechIdRef.current) return;
              setIsSpeaking(true);
              setIsPaused(false);
              publishVoiceDiagnostic({ playbackMode: "html-audio", isSpeaking: true, isPaused: false, audioState: "playing" });
              setQuestionPhase("SPEAKING");
              options.onSpeechStart?.();
            };

            audio.onpause = () => {
              if (mySpeechId !== speechIdRef.current || playbackModeRef.current !== "audio" || audio.ended) return;
              setIsPaused(true);
              publishVoiceDiagnostic({ isPaused: true, audioState: "paused", audioCurrentTime: Number(audio.currentTime.toFixed(3)) });
            };

            audio.onended = () => {
              if (currentBlobUrlRef.current === url) {
                URL.revokeObjectURL(url);
                currentBlobUrlRef.current = null;
              }
              if (mySpeechId !== speechIdRef.current) {
                resolve(false);
                return;
              }
              setIsSpeaking(false);
              setIsPaused(false);
              playbackModeRef.current = "none";
              publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, audioState: "ended", audioCurrentTime: Number(audio.currentTime.toFixed(3)) });
              setQuestionPhase("READY_TO_ANSWER");
              setActiveWord("");
              setWordTimings([]);
              setTimingSource("none");
              options.onSpeechEnd?.();
              resolve(true);
            };

            audio.onerror = (err) => {
              console.warn("[AvatarVoice] Audio playback error:", err);
              if (currentBlobUrlRef.current === url) {
                URL.revokeObjectURL(url);
                currentBlobUrlRef.current = null;
              }
              if (mySpeechId !== speechIdRef.current) {
                resolve(false);
                return;
              }
              setIsSpeaking(false);
              setIsPaused(false);
              playbackModeRef.current = "none";
              publishVoiceDiagnostic({ playbackMode: "none", isSpeaking: false, isPaused: false, audioState: "error" });
              setQuestionPhase("READY_TO_ANSWER");
              setActiveWord("");
              setWordTimings([]);
              setTimingSource("none");
              setSpeechFailed(true);
              options.onSpeechEnd?.();
              resolve(false);
            };

            audio.src = url;
            audio.play().catch((playErr) => {
              console.warn("[AvatarVoice] Audio play error, using browser speech:", playErr);
              playBrowserSpeechFallback(resolve);
            });
          });
        }

        // 2. Fallback to browser SpeechSynthesis if backend audio is null
        return new Promise<boolean>((resolve) => {
          playBrowserSpeechFallback(resolve);
        });
      } catch (err) {
        console.warn("[AvatarVoice] speakText error:", err);
        if (mySpeechId === speechIdRef.current) {
          setIsSpeaking(false);
          setIsPaused(false);
          playbackModeRef.current = "none";
          setQuestionPhase("READY_TO_ANSWER");
          setActiveWord("");
          setWordTimings([]);
          setTimingSource("none");
          setSpeechFailed(true);
          options.onSpeechEnd?.();
        }
        return false;
      }
    },
    [stopSpeaking, ensureAudioGraph, options, publishVoiceDiagnostic]
  );

  const speakQuestion = useCallback(
    async (question: Question): Promise<boolean> => {
      return speakText(question.question_text);
    },
    [speakText]
  );

  const handleAvatarSpeechEnd = useCallback(() => {
    setActiveWord("");
    setWordTimings([]);
    setIsSpeaking(false);
    setIsPaused(false);
    playbackModeRef.current = "none";
    setTimingSource("none");
    setQuestionPhase("READY_TO_ANSWER");
  }, []);

  const resetVoiceState = useCallback(() => {
    stopSpeaking();
    setSpeechFailed(false);
    setActiveWord("");
    setWordTimings([]);
    setSpokenText("");
    setQuestionPhase("READY_TO_ANSWER");
  }, [stopSpeaking]);

  return {
    isSpeaking,
    isPaused,
    questionPhase,
    setQuestionPhase,
    speechFailed,
    activeWord,
    wordTimings,
    spokenText,
    speechGeneration,
    timingSource,
    analyserNode,
    audioElement: audioElementState,
    questionAudioBlob: null,
    speakText,
    speakQuestion,
    stopSpeaking,
    pauseSpeaking,
    resumeSpeaking,
    handleAvatarSpeechEnd,
    resetVoiceState,
  };
}
