"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, RotateCcw } from "lucide-react";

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

export default function DebugPage() {
  const [data, setData] = useState<DebugPayload | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isResetting, setIsResetting] = useState(false);

  async function loadUsage() {
    setError("");
    setIsLoading(true);
    try {
      setData(await requestDebugUsage("GET"));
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
        user: current?.user ?? null,
        usage: next.usage,
      }));
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Reset failed.");
    } finally {
      setIsResetting(false);
    }
  }

  useEffect(() => {
    void loadUsage();
  }, []);

  const usage = data?.usage;
  const remaining = usage?.premium ? usage.limit : usage?.remaining ?? 0;

  return (
    <main className="min-h-screen bg-[#f6f7fb] px-4 py-8 text-[#111827] sm:px-6 lg:px-8">
      <section className="mx-auto w-full max-w-3xl">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#64748b] transition hover:text-[#111827]"
        >
          <ArrowLeft size={16} aria-hidden />
          Back to detector
        </Link>

        <div className="mt-6 rounded-lg border border-[#dbe3ef] bg-white p-6 shadow-sm sm:p-7">
          <p className="text-sm font-semibold uppercase tracking-normal text-[#64748b]">Debug</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-normal text-[#111827]">
            Usage controls
          </h1>

          {isLoading ? (
            <div className="mt-8 flex items-center gap-3 text-sm font-semibold text-[#64748b]">
              <Loader2 className="animate-spin" size={18} aria-hidden />
              Loading usage
            </div>
          ) : usage ? (
            <div className="mt-8 grid gap-4">
              <div className="grid gap-3 rounded-lg border border-[#dbe3ef] bg-[#f8fafc] p-5">
                <div>
                  <p className="text-sm font-medium text-[#64748b]">Free detections left</p>
                  <p className="mt-1 text-3xl font-semibold text-[#111827]">
                    {usage.premium ? "Unlimited" : remaining}
                  </p>
                </div>
                <p className="text-sm text-[#64748b]">
                  Plan status: {usage.premium ? "Pro unlocked" : "Free"}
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
      </section>
    </main>
  );
}
