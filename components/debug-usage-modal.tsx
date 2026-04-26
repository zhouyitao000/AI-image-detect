"use client";

import { useEffect, useState } from "react";
import { Bug, Loader2, RotateCcw, X } from "lucide-react";

import { getDeviceFingerprint } from "@/lib/client-device";
import type { DetectionUsage } from "@/lib/types";

interface DebugPayload {
  user: {
    id: string;
    email: string | null;
    name: string;
    tier: string;
    userType: string;
  } | null;
  usage: DetectionUsage;
}

interface DebugUsageModalProps {
  open: boolean;
  onClose: () => void;
  onUsageChange?: (usage: DetectionUsage) => void;
}

async function requestDebugUsage(method: "GET" | "POST") {
  const response = await fetch("/api/debug/usage", {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Device-Fingerprint": getDeviceFingerprint(),
    },
    body: method === "POST" ? JSON.stringify({}) : undefined,
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error ?? "Debug request failed.");
  }

  return payload.data as DebugPayload;
}

export default function DebugUsageModal({
  open,
  onClose,
  onUsageChange,
}: DebugUsageModalProps) {
  const [data, setData] = useState<DebugPayload | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  async function loadUsage() {
    setError("");
    setIsLoading(true);
    try {
      const next = await requestDebugUsage("GET");
      setData(next);
      onUsageChange?.(next.usage);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Debug request failed.");
    } finally {
      setIsLoading(false);
    }
  }

  async function resetUsage() {
    setError("");
    setIsResetting(true);
    try {
      const next = await requestDebugUsage("POST");
      setData((current) => ({
        user: current?.user ?? data?.user ?? null,
        usage: next.usage,
      }));
      onUsageChange?.(next.usage);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Reset failed.");
    } finally {
      setIsResetting(false);
    }
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    void loadUsage();
  }, [open]);

  if (!open) {
    return null;
  }

  const usage = data?.usage;
  const remaining = usage?.premium ? usage.limit : usage?.remaining ?? 0;

  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center bg-[#020617]/60 px-4 py-6 backdrop-blur-sm">
      <div className="relative w-full max-w-lg rounded-lg border border-[#dbe3ef] bg-white p-6 text-[#111827] shadow-2xl sm:p-7">
        <button
          type="button"
          onClick={onClose}
          disabled={isResetting}
          className="absolute right-4 top-4 rounded-md p-2 text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#111827] disabled:opacity-50"
          aria-label="Close debug modal"
        >
          <X size={18} aria-hidden />
        </button>

        <div className="grid h-11 w-11 place-items-center rounded-lg bg-[#111827] text-white">
          <Bug size={20} aria-hidden />
        </div>

        <h2 className="mt-4 text-2xl font-semibold tracking-normal text-[#111827]">
          Usage controls
        </h2>

        {isLoading ? (
          <div className="mt-7 flex min-h-28 items-center gap-3 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-5 text-sm font-semibold text-[#64748b]">
            <Loader2 className="animate-spin" size={18} aria-hidden />
            Loading usage
          </div>
        ) : usage ? (
          <div className="mt-7 grid gap-4">
            <div className="rounded-lg border border-[#dbe3ef] bg-[#f8fafc] p-5">
              <p className="text-sm font-medium text-[#64748b]">Free detections left</p>
              <p className="mt-2 text-4xl font-semibold text-[#111827]">
                {usage.premium ? "Unlimited" : remaining}
              </p>
            </div>

            <div className="rounded-lg border border-[#dbe3ef] bg-white p-5">
              <p className="text-sm font-medium text-[#64748b]">Current user</p>
              <p className="mt-1 break-all text-sm font-semibold text-[#111827]">
                {data?.user?.email || data?.user?.id || "Guest"}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void resetUsage()}
              disabled={isResetting}
              className="inline-flex min-h-12 w-fit items-center justify-center gap-2 rounded-lg bg-[#111827] px-5 text-sm font-bold text-white transition hover:bg-[#020617] disabled:bg-[#cbd5e1] disabled:text-[#64748b]"
            >
              {isResetting ? (
                <Loader2 className="animate-spin" size={17} aria-hidden />
              ) : (
                <RotateCcw size={17} aria-hidden />
              )}
              Reset free usage
            </button>
          </div>
        ) : null}

        {error ? <p className="mt-5 text-sm font-semibold text-[#b91c1c]">{error}</p> : null}
      </div>
    </div>
  );
}
