import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";

import type { DetectionResult } from "@/lib/types";

interface DetectionResultCardProps {
  result: DetectionResult | null;
  isLoading: boolean;
}

function signalLabel(result: DetectionResult) {
  if (result.verdict === "likely_ai") {
    return "Likely AI";
  }

  if (result.verdict === "uncertain") {
    return "Mixed signals";
  }

  return "Low AI signal";
}

export default function DetectionResultCard({
  result,
  isLoading,
}: DetectionResultCardProps) {
  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-[#e2e8f0] bg-white p-8 text-center">
        <Loader2 className="mb-4 animate-spin text-[#111827]" size={34} aria-hidden />
        <h3 className="text-lg font-semibold text-[#111827]">Analyzing image</h3>
        <p className="mt-2 max-w-sm text-sm leading-6 text-[#64748b]">
          Reviewing visual patterns, file characteristics, and generation likelihood.
        </p>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-[#e2e8f0] bg-white p-8 text-center">
        <h3 className="text-lg font-semibold text-[#111827]">No result yet</h3>
      </div>
    );
  }

  const probability = Math.round(result.aiProbability);
  const signalTone =
    probability >= result.thresholds.likelyAi
      ? "high"
      : probability <= result.thresholds.likelyHuman
        ? "low"
        : "medium";
  const toneStyles = {
    high: {
      card: "border-[#fecaca]",
      badge: "bg-[#fef2f2] text-[#b91c1c] ring-1 ring-[#fecaca]",
      bar: "bg-[#ef4444]",
      percent: "text-[#b91c1c]",
    },
    medium: {
      card: "border-[#fde68a]",
      badge: "bg-[#fffbeb] text-[#92400e] ring-1 ring-[#fde68a]",
      bar: "bg-[#f59e0b]",
      percent: "text-[#92400e]",
    },
    low: {
      card: "border-[#bbf7d0]",
      badge: "bg-[#ecfdf5] text-[#047857] ring-1 ring-[#bbf7d0]",
      bar: "bg-[#10b981]",
      percent: "text-[#047857]",
    },
  }[signalTone];

  return (
    <div className="grid gap-4">
      <div className={`rounded-lg border bg-white p-6 ${toneStyles.card}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-[#64748b]">AI-generated probability</p>
            <p className={`mt-3 text-6xl font-semibold tracking-normal ${toneStyles.percent}`}>
              {probability}%
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold ${toneStyles.badge}`}
          >
            {signalTone === "low" ? (
              <CheckCircle2 size={16} aria-hidden />
            ) : (
              <TriangleAlert size={16} aria-hidden />
            )}
            {signalLabel(result)}
          </span>
        </div>

        <div className="mt-6 h-3 overflow-hidden rounded-full bg-[#e2e8f0]">
          <div
            className={`h-full rounded-full ${toneStyles.bar}`}
            style={{ width: `${probability}%` }}
          />
        </div>

        <p className="mt-5 text-base font-semibold leading-7 text-[#111827]">{result.summary}</p>
      </div>

      <div className="rounded-lg border border-[#e2e8f0] bg-white p-5">
        <div className="grid gap-4">
          <div>
            <p className="text-sm font-medium text-[#64748b]">Model</p>
            <p className="mt-1 break-words text-base font-semibold text-[#111827]">{result.modelId}</p>
          </div>
          <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-md border border-[#e2e8f0] bg-[#f8fafc] p-3">
              <p className="font-medium text-[#64748b]">Inference</p>
              <p className="mt-1 font-semibold text-[#111827]">{Math.round(result.inferenceMs)} ms</p>
            </div>
            <div className="rounded-md border border-[#e2e8f0] bg-[#f8fafc] p-3">
              <p className="font-medium text-[#64748b]">Device</p>
              <p className="mt-1 font-semibold text-[#111827]">{result.device}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
