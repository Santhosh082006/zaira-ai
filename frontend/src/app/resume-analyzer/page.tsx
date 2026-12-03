"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChangeEvent, useState } from "react";
import { ArrowLeft, FileSearch, Loader2, Sparkles, UploadCloud } from "lucide-react";
import { parseResumeFile, ResumeParseResult } from "@/lib/interviewApi";

const RESUME_INTERVIEW_HANDOFF_KEY = "zaira.resumeInterviewContext";

export default function ResumeAnalyzerPage() {
  const router = useRouter();
  const [result, setResult] = useState<ResumeParseResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const parsed = await parseResumeFile(file);
      if (!parsed.success || !parsed.text) setError(parsed.error || "We could not extract readable text from this file.");
      else setResult(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Resume parsing failed. Check that the backend is running and try again.");
    } finally {
      setBusy(false);
    }
  };

  const startResumeInterview = () => {
    if (!result?.text) return;
    setStarting(true);
    setError("");
    try {
      window.sessionStorage.setItem(RESUME_INTERVIEW_HANDOFF_KEY, JSON.stringify({
        resumeText: result.text,
        filename: result.filename,
      }));
      router.push("/");
    } catch {
      setError("Your browser could not prepare the interview. Please enable session storage and try again.");
      setStarting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050508] text-zinc-100">
      <header className="border-b border-white/[0.08] bg-[#07080c] px-5 py-4 md:px-8 flex items-center justify-between">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white"><ArrowLeft className="w-4 h-4"/>Back to Zaira AI</Link>
        <span className="text-xs text-zinc-500">Resume-based interview</span>
      </header>
      <main className="max-w-5xl mx-auto px-5 py-10 md:px-8 md:py-14 space-y-7">
        <div>
          <div className="inline-flex items-center gap-2 text-xs uppercase tracking-widest text-emerald-300 mb-3"><FileSearch className="w-4 h-4"/>Resume Analyzer</div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Start an interview from your resume</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">Upload your resume and Zaira will use its experience, projects, and skills to generate a relevant opening question and personalize follow-up questions.</p>
        </div>
        <label className="flex min-h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center hover:border-emerald-400/40">
          <input className="sr-only" type="file" accept=".pdf,.docx,.txt,.md,.rtf" onChange={handleFile} disabled={busy || starting}/>
          {busy ? <Loader2 className="w-8 h-8 animate-spin text-emerald-300"/> : <UploadCloud className="w-8 h-8 text-emerald-300"/>}
          <span className="font-medium">{busy ? "Reading your resume…" : result ? "Choose a different resume" : "Choose a resume to begin"}</span>
          <span className="text-xs text-zinc-500">PDF, DOCX, TXT, MD or RTF</span>
        </label>
        {error && <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}
        {result && <section className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.04] p-5 md:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-wider text-emerald-300">Resume read successfully</div>
              <h2 className="mt-2 break-all text-lg font-semibold text-white">{result.filename}</h2>
              <p className="mt-1 text-sm text-zinc-400">{result.page_count} {result.page_count === 1 ? "page" : "pages"} · {result.word_count} words. The extracted resume will ground the interview questions.</p>
            </div>
            <button type="button" onClick={startResumeInterview} disabled={starting} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-5 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-wait disabled:opacity-70">
              {starting ? <Loader2 className="h-4 w-4 animate-spin"/> : <Sparkles className="h-4 w-4"/>}
              {starting ? "Opening interview setup…" : "Start resume-based interview"}
            </button>
          </div>
          <details className="mt-5 border-t border-white/10 pt-4">
            <summary className="cursor-pointer text-xs font-medium text-zinc-400 hover:text-white">Review extracted resume text</summary>
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-zinc-400">{result.text}</pre>
          </details>
        </section>}
      </main>
    </div>
  );
}
