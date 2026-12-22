"use client";

import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

export function PrivacyNotice({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [accepted, setAccepted] = useState(false);
  if (accepted || pathname === "/candidate-preview") return children;
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <p className="mb-4 text-sm font-semibold text-teal-300">Zaira AI · Practice session</p>
      <h1 className="text-3xl font-semibold">Before you begin</h1>
      <div className="my-6 space-y-4 text-sm leading-6 text-zinc-300">
        <p>Only share documents or recordings you have permission to use. Live Studio requests your camera and microphone. The interview checks your devices before recording.</p>
        <p>The server processes recordings and stores transcripts, resume details and reports. Browser access expires after 24 hours. Temporary media is removed after processing. Speech audio may be cached on the server.</p>
        <p>Depending on configuration, external AI providers may receive resume text, job details and answers. Speech and avatar providers may receive question text or audio. Browser transcription may send audio to a speech service.</p>
        <p>Scores are practice feedback. Ask a human reviewer about errors before using them in any evaluation.</p>
      </div>
      <button type="button" onClick={() => setAccepted(true)} className="rounded-xl bg-teal-400 px-5 py-3 font-semibold text-black hover:bg-teal-300">
        I agree to this processing and want to continue
      </button>
    </main>
  );
}
