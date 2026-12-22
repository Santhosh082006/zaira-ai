"use client";

import { useState } from "react";
import { api, getApiBase } from "../lib/apiConfig";

type Props = { sessionId: string; onDeleted: () => void; label?: string };

export default function SessionActions({ sessionId, onDeleted, label = "session" }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}`;

  async function run(remove: boolean) {
    if (remove && !window.confirm(`Delete this ${label} and its results from Zaira's session store? This cannot be undone. Downloads and provider copies are separate.`)) return;
    setBusy(true);
    setError("");
    try {
      if (remove) {
        await api.delete(path, { timeout: 15000 });
        onDeleted();
      } else {
        const { data } = await api.get(path + "/export", { responseType: "blob", timeout: 15000 });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(data);
        link.download = `zaira-${label.replaceAll(" ", "-")}.json`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
    } catch {
      setError(`Could not ${remove ? "delete" : "export"} your ${label}. Check your connection and try again. Access expires after 24 hours.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-4 text-sm print:hidden">
      <button type="button" disabled={busy} className="py-2 text-teal-300 underline" onClick={() => run(false)}>Export {label} (JSON)</button>
      <button type="button" disabled={busy} className="py-2 text-rose-300 underline" onClick={() => run(true)}>Delete {label}</button>
      {error && <p role="alert" className="text-amber-300">{error}</p>}
    </div>
  );
}
