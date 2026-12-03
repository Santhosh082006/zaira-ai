"use client";

import React from "react";
import { buildPhonemeTimeline, sampleVisemeTimeline, WordTiming } from "../../lib/visemeEngine";
import styles from "./IllustratedInterviewerAvatar.module.css";

export type InterviewerMood = "idle" | "listening" | "thinking" | "speaking";

interface IllustratedInterviewerAvatarProps {
  state: InterviewerMood;
  audioElement?: HTMLAudioElement | null;
  wordTimings?: WordTiming[];
  speechGeneration?: number;
  compact?: boolean;
}

export function IllustratedInterviewerAvatar({
  state,
  audioElement = null,
  wordTimings = [],
  speechGeneration = 0,
  compact = false,
}: IllustratedInterviewerAvatarProps) {
  const [mouthOpen, setMouthOpen] = React.useState(0);
  const [mouthWidth, setMouthWidth] = React.useState(1);
  const [isBlinking, setIsBlinking] = React.useState(false);

  React.useEffect(() => {
    let nextBlink = 0;
    let blinkRelease = 0;
    const scheduleBlink = () => {
      nextBlink = window.setTimeout(() => {
        setIsBlinking(true);
        blinkRelease = window.setTimeout(() => setIsBlinking(false), 135);
        scheduleBlink();
      }, 3000 + Math.random() * 2600);
    };
    scheduleBlink();
    return () => {
      window.clearTimeout(nextBlink);
      window.clearTimeout(blinkRelease);
      setIsBlinking(false);
    };
  }, []);

  React.useEffect(() => {
    const timeline = buildPhonemeTimeline(wordTimings);
    let frame = 0;
    let lastUpdate = 0;
    let fallbackStart = 0;

    const update = (now: number) => {
      if (now - lastUpdate > 45) {
        lastUpdate = now;
        if (state !== "speaking") {
          setMouthOpen(0);
          setMouthWidth(state === "thinking" ? 0.82 : 1);
        } else if (audioElement && !audioElement.paused && timeline.length) {
          const { weights } = sampleVisemeTimeline(timeline, audioElement.currentTime * 1000);
          setMouthOpen(Math.max(weights.jawOpen, weights.viseme_aa * 0.82, weights.viseme_O * 0.65));
          const stretch = Math.max(weights.mouthStretchLeft, weights.mouthStretchRight);
          const rounding = Math.max(weights.mouthPucker, weights.mouthFunnel, weights.viseme_O * 0.55, weights.viseme_U * 0.45);
          setMouthWidth(Math.max(0.62, Math.min(1.24, 1 + stretch * 0.25 - rounding * 0.38)));
        } else if (state === "speaking") {
          // SpeechSynthesis fallback has no audio clock; use a restrained conversational motion.
          if (!fallbackStart) fallbackStart = now;
          const phase = ((now - fallbackStart) % 520) / 520;
          setMouthOpen(0.08 + Math.max(0, Math.sin(phase * Math.PI * 2)) * 0.22);
          setMouthWidth(0.9 + Math.max(0, Math.sin(phase * Math.PI * 2)) * 0.14);
        }
      }
      frame = window.requestAnimationFrame(update);
    };

    frame = window.requestAnimationFrame(update);
    return () => window.cancelAnimationFrame(frame);
  }, [state, audioElement, wordTimings, speechGeneration]);

  const mouthHeight = 2.2 + mouthOpen * 10;
  return (
    <div className={`${styles.card} ${compact ? styles.compact : ""}`} data-avatar-state={state}>
      <div className={styles.glow} />
      <svg className={styles.portrait} viewBox="0 0 360 420" role="img" aria-label={`Zaira, ${state}`}>
        <defs>
          <linearGradient id="blazer" x2="1" y2="1"><stop stopColor="#34435a"/><stop offset=".46" stopColor="#202c40"/><stop offset="1" stopColor="#101927"/></linearGradient>
          <linearGradient id="hair" x2="0.9" y2="1"><stop stopColor="#463633"/><stop offset=".35" stopColor="#2b2221"/><stop offset=".72" stopColor="#1e1a1b"/><stop offset="1" stopColor="#13151a"/></linearGradient>
          <linearGradient id="skin" x2="0.8" y2="1"><stop stopColor="#f7d1b8"/><stop offset=".48" stopColor="#edbda3"/><stop offset="1" stopColor="#d5937e"/></linearGradient>
          <linearGradient id="neck" x2="1" y2="0"><stop stopColor="#d99780"/><stop offset=".5" stopColor="#edb69b"/><stop offset="1" stopColor="#cd8975"/></linearGradient>
          <linearGradient id="lapel" x2="1" y2="1"><stop stopColor="#48566a"/><stop offset="1" stopColor="#1a2638"/></linearGradient>
          <linearGradient id="blouse" x2="1" y2="0"><stop stopColor="#d8d3cc"/><stop offset=".5" stopColor="#f3eee7"/><stop offset="1" stopColor="#d1cbc4"/></linearGradient>
          <linearGradient id="faceContour" x2="1" y2="0"><stop stopColor="#a9645c" stopOpacity=".2"/><stop offset=".45" stopColor="#fff0dc" stopOpacity="0"/><stop offset="1" stopColor="#a9645c" stopOpacity=".16"/></linearGradient>
          <linearGradient id="hairRim" x2="1" y2="0"><stop stopColor="#785649" stopOpacity=".75"/><stop offset=".45" stopColor="#372927" stopOpacity=".2"/><stop offset="1" stopColor="#8b6450" stopOpacity=".58"/></linearGradient>
          <radialGradient id="backdrop"><stop stopColor="#1b4544"/><stop offset="1" stopColor="#0b1118"/></radialGradient>
          <radialGradient id="cheekShade"><stop stopColor="#d7867d" stopOpacity=".2"/><stop offset="1" stopColor="#d7867d" stopOpacity="0"/></radialGradient>
        </defs>
        <ellipse cx="180" cy="220" rx="166" ry="200" fill="url(#backdrop)" />
        <g className={styles.character}>
        <path d="M66 420c5-74 44-119 102-132l12-2 12 2c58 13 97 58 102 132Z" fill="url(#blazer)" />
        <path d="M155 276h50v55q-25 20-50 0Z" fill="url(#neck)" />
        <path d="M157 292q23 15 46 0v20q-24 17-46 0Z" fill="#9d6257" opacity=".18" />
        <path d="m143 294 37 42 37-42-18-22h-38Z" fill="#d9a58c" />
        <path d="m143 294 37 42-29 36-38-56Zm74 0-37 42 29 36 38-56Z" fill="url(#lapel)" />
        <path d="m166 328 14 15 14-15 14 92h-56Z" fill="url(#blouse)" />
        <path d="M180 344v70m-7-48 7 7 7-7" fill="none" stroke="#c2bbb3" strokeWidth="1.4" opacity=".72" />
        <circle cx="180" cy="372" r="1.6" fill="#a7a29e"/><circle cx="180" cy="392" r="1.6" fill="#a7a29e"/>
        <path d="M78 420q12-66 52-92l30 24-20 68Zm204 0q-12-66-52-92l-30 24 20 68Z" fill="#0c1420" opacity=".48" />
        <path d="M91 420q18-57 47-76m131 76q-18-57-47-76" fill="none" stroke="#637084" strokeWidth="1.8" opacity=".5" />
        <path d="M117 389h18l-2 19h-22Z" fill="#172234" stroke="#536074" strokeWidth="1" opacity=".85" />
        <path d="M120 393h12" stroke="#748094" strokeWidth=".8" opacity=".7" />
        <path d="m143 294 37 42-29 36-10-29 9-18-18-18Zm74 0-37 42 29 36 10-29-9-18 18-18Z" fill="#0d1624" opacity=".32" />
        {/* Shoulder-length hair silhouette */}
        <path d="M94 196c-10-74 17-135 86-139 80-4 106 62 91 146l-8 101c-2 20-14 35-33 40l-9-36 10-94-104 5 7 87-13 39c-23-4-37-19-39-43Z" fill="url(#hair)" />
        <path d="M101 181q-3-91 67-116m-56 166q-2 66 11 93m137-207q14 40 10 84m-19 119q21-7 30-31" fill="none" stroke="#5a4037" strokeWidth="3" strokeLinecap="round" opacity=".55" />
        <path d="M115 113q14-29 39-43M231 86q26 25 31 62M105 225q-2 42 7 74m143-74q5 40-3 69" fill="none" stroke="#171719" strokeWidth="7" strokeLinecap="round" opacity=".44" />
        <path d="M102 161q-8 61-1 111 3 22 18 35l-5-78 6-65Zm153-32q13 51 8 114l-5 50q17-7 21-28l7-90q-2-31-12-55Z" fill="url(#hairRim)" opacity=".85" />
        {/* Face */}
        <path d="M119 156c0-51 26-83 62-83s62 32 62 83v41c0 47-28 80-62 80s-62-33-62-80Z" fill="url(#skin)" />
        <path d="M125 188c5 37 22 67 55 74-29 11-59-14-61-62Z" fill="#a7675e" opacity=".1" />
        <path d="M125 142q5-49 43-67m-47 95q-4 62 28 91m83-112q-5 69-34 99" fill="none" stroke="url(#faceContour)" strokeWidth="9" opacity=".65" />
        <ellipse cx="145" cy="211" rx="20" ry="12" fill="url(#cheekShade)"/><ellipse cx="215" cy="211" rx="20" ry="12" fill="url(#cheekShade)"/>
        <ellipse cx="146" cy="211" rx="12" ry="6" fill="#cf7978" opacity=".1"/><ellipse cx="214" cy="211" rx="12" ry="6" fill="#cf7978" opacity=".1"/>
        <path d="M126 200q12 5 25 1m58 0q13 4 25-1" fill="none" stroke="#d99d8c" strokeWidth="1.2" opacity=".5" />
        <path d="M115 157c2-57 25-91 68-97-27 18-39 44-39 73-15 9-20 23-20 42l-8 4Zm134 8c-4-30-18-47-42-52l-7-47c38 9 57 47 49 99Z" fill="#292222" />
        <path d="M145 109q14-32 39-39m34 12q26 21 32 55" fill="none" stroke="#725149" strokeWidth="2" opacity=".45" strokeLinecap="round" />
        {/* Soft side-swept fringe and separated front hair layers */}
        <path d="M116 151c-1-32 7-59 28-76 23-19 54-18 76-3 20 13 31 34 31 57-18-17-38-24-58-21-27 4-49 29-67 48-4 4-7 3-10-5Z" fill="#302523" />
        <path d="M118 148c4-37 21-68 47-81 22-11 47-5 62 13-27-8-48 1-63 19-14 17-25 38-39 52-3 2-6 1-7-3Z" fill="#211c1c" />
        <path d="M111 151c-3-42 13-74 45-90 29-14 62-5 81 18 15 18 21 41 16 67-13-21-31-34-52-36-25-2-46 13-64 34-10 12-19 16-26 7Z" fill="url(#hair)" />
        <path d="M116 143c6-33 22-58 48-72 21-11 44-7 60 6" fill="none" stroke="#856250" strokeWidth="2.1" strokeLinecap="round" opacity=".62" />
        <path d="M119 145q14-48 50-67m-32 69q25-26 49-34m-40 37q27-20 47-25m-35-45q18-9 36-4" fill="none" stroke="#745448" strokeWidth="2.2" strokeLinecap="round" opacity=".62" />
        <path d="M177 63q-23 17-32 47" fill="none" stroke="#111316" strokeWidth="3.4" strokeLinecap="round" opacity=".88" />
        <path d="M180 63q-21 15-30 41" fill="none" stroke="#82604e" strokeWidth="1.4" strokeLinecap="round" opacity=".62" />
        <path d="M118 160q-5 54 2 101m129-101q8 55-2 100" fill="none" stroke="#171619" strokeWidth="9" strokeLinecap="round" opacity=".72" />
        {/* Brows and natural brown eyes */}
        <g className={styles.brows}>
          <path d="M132 165q15-13 33-4M195 161q17-9 34 4" fill="none" stroke="#50342d" strokeWidth="4.2" strokeLinecap="round" />
          <path d="M137 166q11-7 24-4m40-2q12-5 23 2" fill="none" stroke="#926450" strokeWidth="1.25" opacity=".7" />
        </g>
        <g className={`${styles.eyes} ${isBlinking ? styles.blinkNow : ""}`}>
          <path d="M132 181q16-13 34 0-2 13-17 14-15-1-17-14Zm62 0q16-13 34 0-2 13-17 14-15-1-17-14Z" fill="#fffaf3" />
          <path d="M132 180q16-13 34 0" fill="none" stroke="#362c29" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M194 180q16-13 34 0" fill="none" stroke="#362c29" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M133 181q16-13 32 0m30 0q16-13 32 0" fill="none" stroke="#49352e" strokeWidth="1.6" strokeLinecap="round" />
          <g className={styles.pupils}>
            <ellipse cx="149" cy="182" rx="5.2" ry="7" fill="#76503a"/><ellipse cx="211" cy="182" rx="5.2" ry="7" fill="#76503a"/>
            <circle cx="150" cy="181" r="2.6" fill="#201b19"/><circle cx="212" cy="181" r="2.6" fill="#201b19"/>
            <circle cx="151" cy="179" r="1.5" fill="white"/><circle cx="213" cy="179" r="1.5" fill="white"/>
          </g>
          <path d="M136 175q13-8 26-1m36 0q13-7 26 1" fill="none" stroke="#62463b" strokeWidth="1.2" opacity=".7" />
          <path d="M135 190q14 8 29 1m32-1q15 7 29-1" fill="none" stroke="#bd806e" strokeWidth="1.4" opacity=".72" strokeLinecap="round" />
        </g>
        <path d="M180 181q-4 19-9 31 5 4 11 1" fill="none" stroke="#bd806e" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M180 183q-2 17-7 28" fill="none" stroke="#f8d7bf" strokeWidth="1.2" opacity=".65" strokeLinecap="round" />
        <path d="M171 214q3-2 6 0m6 0q3-2 6 0" fill="none" stroke="#ab7164" strokeWidth="1.2" strokeLinecap="round" opacity=".74" />
        <ellipse cx="180" cy="215" rx="6" ry="4" fill="#dc9b87" opacity=".35" />
        <path d="M159 232q21 13 42 0" fill="none" stroke="#a85f61" strokeWidth="3" strokeLinecap="round" className={styles.smile} />
        <ellipse cx="180" cy="238" rx={(7.5 + mouthOpen * 2.4) * mouthWidth} ry={1.4 + mouthOpen * 8.5} fill="#703942" className={styles.mouth} />
        {mouthOpen > 0.28 && <path d="M173 236q7 2 14 0" fill="none" stroke="#f5e4d5" strokeWidth="1.7" strokeLinecap="round" opacity={Math.min(.8, mouthOpen)} />}
        <path d="M165 242q15 8 30 0" fill="none" stroke="#d88a82" strokeWidth="1.2" opacity=".72" />
        <path d="M159 232q4 7 9 8m37-8q-4 7-9 8" fill="none" stroke="#f0b7a3" strokeWidth="1.2" opacity=".8" strokeLinecap="round" />
        <path d="M174 260q6 3 12 0" fill="none" stroke="#b67668" strokeWidth="1" opacity=".55" />
        {/* Side locks and soft highlights */}
        <path d="M108 157q-6 65 5 121m140-119q8 67-3 120" fill="none" stroke="#443633" strokeWidth="5" strokeLinecap="round" />
        <path d="M139 101q22-28 47-29" fill="none" stroke="#54413a" strokeWidth="3" opacity=".55" strokeLinecap="round" />
        <path d="M108 158q-3 51 3 86m140-84q6 48 1 80" fill="none" stroke="#71544a" strokeWidth="1.5" opacity=".58" strokeLinecap="round" />
        <path d="M114 183q-3 49 4 88m130-87q5 47-1 82" fill="none" stroke="#9a6a52" strokeWidth="1.5" opacity=".62" strokeLinecap="round" />
        </g>
      </svg>
      <div className={styles.caption}>
        <span className={styles.statusDot} />
        <span>Zaira</span>
        <span className={styles.statusText}>{state === "thinking" ? "Considering your response" : state === "speaking" ? "Speaking" : state === "listening" ? "Listening" : "Interviewer"}</span>
      </div>
    </div>
  );
}
