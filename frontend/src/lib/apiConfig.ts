import axios from "axios";

import type CategoryCards from "../components/CategoryCards";
import type TelemetrySection from "../components/TelemetrySection";

export interface AnalysisResult {
  session_id: string;
  status: "completed" | "partial";
  overall_score?: number | string;
  assessment_text?: string;
  strengths?: string[];
  growth_targets?: string[];
  categories?: React.ComponentProps<typeof CategoryCards>["categories"];
  telemetry?: React.ComponentProps<typeof TelemetrySection>["telemetry"];
  transcript?: string;
  modality_status?: React.ComponentProps<typeof TelemetrySection>["modalityStatus"];
}

export const api = axios.create({ withCredentials: true });

export function getApiBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "");
  if (typeof window === "undefined") return "http://127.0.0.1:8000";
  return window.location.protocol === "https:" ? window.location.origin : `http://${window.location.hostname}:8000`;
}

export function getWsBase(): string {
  return process.env.NEXT_PUBLIC_WS_URL?.replace(/\/$/, "") || getApiBase().replace(/^http/, "ws");
}
