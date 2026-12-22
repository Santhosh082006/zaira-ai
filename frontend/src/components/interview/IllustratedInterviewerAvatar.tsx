"use client";

import Image from "next/image";
import React from "react";
import { WordTiming } from "../../lib/visemeEngine";
import styles from "./IllustratedInterviewerAvatar.module.css";

export type InterviewerMood = "idle" | "listening" | "thinking" | "speaking";

interface IllustratedInterviewerAvatarProps {
  state: InterviewerMood;
  audioElement?: HTMLAudioElement | null;
  wordTimings?: WordTiming[];
  speechGeneration?: number;
  compact?: boolean;
}

const STATE_LABELS: Record<InterviewerMood, string> = {
  idle: "Interviewer",
  listening: "Listening",
  thinking: "Considering your response",
  speaking: "Speaking",
};

export function IllustratedInterviewerAvatar({
  state,
  audioElement = null,
  compact = false,
}: IllustratedInterviewerAvatarProps) {
  const audioPlaying = React.useSyncExternalStore(
    React.useCallback((notify) => {
      const events = ["play", "playing", "pause", "ended", "emptied"];
      events.forEach(event => audioElement?.addEventListener(event, notify));
      return () => events.forEach(event => audioElement?.removeEventListener(event, notify));
    }, [audioElement]),
    () => Boolean(audioElement && !audioElement.paused && !audioElement.ended),
    () => false,
  );

  return (
    <section
      className={`${styles.card} ${compact ? styles.compact : ""}`}
      data-avatar-state={state}
      aria-label={`Zaira interviewer, ${STATE_LABELS[state].toLowerCase()}`}
    >
      <div className={styles.portraitStage}>
        <Image
          className={styles.portrait}
          src="/images/zaira-interviewer-reference.jpg"
          alt="Zaira, a professional female interviewer in a dark blazer"
          width={1080}
          height={1080}
          sizes={compact ? "(max-width: 1024px) 100vw, 28vw" : "(max-width: 640px) 100vw, 384px"}
          priority={!compact}
        />

        <div className={styles.topline}>
          <span className={styles.identity}>ZAIRA <span>AI INTERVIEWER</span></span>
          <span className={styles.stateBadge} aria-live="polite">
            <span className={styles.statusDot} />
            {STATE_LABELS[state]}
          </span>
        </div>

        {state === "speaking" && (
          <div
            className={`${styles.audioIndicator} ${audioPlaying ? styles.audioActive : ""}`}
            aria-label={audioPlaying ? "Interviewer audio is playing" : "Interviewer speech state"}
            title={audioPlaying ? "Audio playing" : "Speaking"}
          >
            {[0, 1, 2, 3, 4].map((bar) => <span key={bar} style={{ "--bar-index": bar } as React.CSSProperties} />)}
          </div>
        )}

        <div className={styles.bottomShade} />
      </div>
    </section>
  );
}
