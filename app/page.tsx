"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Bug, Loader2, LogOut, UserRound } from "lucide-react";

import DebugUsageModal from "@/components/debug-usage-modal";
import DetectionResultCard from "@/components/detection-result";
import ImageUploader from "@/components/image-uploader";
import PaymentSuccessToast from "@/components/payment-success-toast";
import PaywallModal from "@/components/paywall-modal";
import { useAuth } from "@/contexts/auth-context";
import { api } from "@/lib/api";
import { getDeviceFingerprint } from "@/lib/client-device";
import type { DetectionResult, DetectionUsage, DetectorModelOption } from "@/lib/types";

const GUEST_USAGE: DetectionUsage = {
  used: 0,
  limit: 5,
  remaining: 5,
  premium: false,
};

function parseImageUrl(value: string) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return "";
  }

  try {
    const parsedUrl = new URL(trimmedValue);

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      return "";
    }

    return parsedUrl.toString();
  } catch {
    return "";
  }
}

export default function Home() {
  const { user, isLoggedIn, openModal, logout, refreshSession } = useAuth();
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [result, setResult] = useState<DetectionResult | null>(null);
  const [modelOptions, setModelOptions] = useState<DetectorModelOption[]>([]);
  const [selectedModelId, setSelectedModelId] = useState("cifake-vit");
  const [notice, setNotice] = useState("");
  const [isDetecting, setIsDetecting] = useState(false);
  const [usage, setUsage] = useState<DetectionUsage | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockingPlanId, setUnlockingPlanId] = useState<string | null>(null);
  const [pendingPurchasePlanId, setPendingPurchasePlanId] = useState<string | null>(null);
  const [showPaymentSuccess, setShowPaymentSuccess] = useState(false);
  const [showDebugModal, setShowDebugModal] = useState(false);

  const activeImageUrl = imageUrl || parseImageUrl(urlInput);
  const hasInput = Boolean(imageFile || urlInput.trim());
  const paywallUsage = useMemo<DetectionUsage | null>(() => {
    if (usage) {
      return usage;
    }
    if (!user) {
      return null;
    }

    const premium =
      user.userType !== "guest" &&
      (user.userType === "admin" || user.emailVerified === true) &&
      ["premium", "vip"].includes(user.tier);
    return {
      used: user.freeDetectionUsed,
      limit: user.freeDetectionLimit,
      remaining: premium
        ? user.freeDetectionLimit
        : Math.max(0, user.freeDetectionLimit - user.freeDetectionUsed),
      premium,
    };
  }, [usage, user]);

  useEffect(() => {
    if (!user) {
      return;
    }

    const premium =
      user.userType !== "guest" &&
      (user.userType === "admin" || user.emailVerified === true) &&
      ["premium", "vip"].includes(user.tier);
    setUsage({
      used: user.freeDetectionUsed,
      limit: user.freeDetectionLimit,
      remaining: premium
        ? user.freeDetectionLimit
        : Math.max(0, user.freeDetectionLimit - user.freeDetectionUsed),
      premium,
    });
  }, [user]);

  useEffect(() => {
    if (!notice) {
      return;
    }

    const timeoutId = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);

  useEffect(() => {
    let ignore = false;

    async function loadModels() {
      try {
        const response = await fetch("/api/models");
        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload.error ?? "Unable to load detector models.");
        }

        if (!ignore) {
          const options = payload as DetectorModelOption[];
          setModelOptions(options);
          setSelectedModelId((current) =>
            options.some((option) => option.id === current) ? current : options[0]?.id ?? current,
          );
        }
      } catch (error) {
        if (!ignore) {
          showNotice(error instanceof Error ? error.message : "Unable to load detector models.");
        }
      }
    }

    loadModels();

    return () => {
      ignore = true;
    };
  }, []);

  function showNotice(message: string) {
    setNotice(message);
  }

  function clearImage() {
    setImageFile(null);
    setImageUrl("");
    setUrlInput("");
    setResult(null);
  }

  async function handleDetect() {
    if (!hasInput) {
      showNotice("Add an image before running detection.");
      return;
    }

    if (!imageFile && !activeImageUrl) {
      showNotice("Enter a valid http or https image URL.");
      return;
    }

    setIsDetecting(true);
    setResult(null);
    const startedAt = performance.now();
    let nextResult: DetectionResult | null = null;
    let nextError = "";

    try {
      const response = imageFile
        ? await detectFile(imageFile, selectedModelId)
        : await detectUrl(activeImageUrl, selectedModelId);
      const payload = await response.json();

      if (response.status === 402 && payload.paywallRequired) {
        setUsage((payload.usage as DetectionUsage | undefined) ?? null);
        setShowPaywall(true);
        return;
      }

      if (!response.ok) {
        throw new Error(payload.error ?? "Detection failed.");
      }

      nextResult = payload as DetectionResult;
      if (nextResult.usage) {
        setUsage(nextResult.usage);
      }
      void refreshSession();
    } catch (caughtError) {
      nextError = caughtError instanceof Error ? caughtError.message : "Detection failed.";
    } finally {
      const elapsed = performance.now() - startedAt;
      if (elapsed < 550) {
        await new Promise((resolve) => window.setTimeout(resolve, 550 - elapsed));
      }

      setResult(nextResult);
      if (nextError) {
        showNotice(nextError);
      }
      setIsDetecting(false);
    }
  }

  useEffect(() => {
    if (!pendingPurchasePlanId || !isLoggedIn) {
      return;
    }

    const planId = pendingPurchasePlanId;
    setPendingPurchasePlanId(null);
    void completeUnlock(planId);
  }, [isLoggedIn, pendingPurchasePlanId]);

  function handleBuyPlan(planId: string) {
    if (isUnlocking) {
      return;
    }

    if (!isLoggedIn) {
      setPendingPurchasePlanId(planId);
      openModal("login");
      return;
    }

    void completeUnlock(planId);
  }

  async function completeUnlock(planId: string) {
    if (isUnlocking) {
      return;
    }

    setIsUnlocking(true);
    setUnlockingPlanId(planId);
    try {
      await api.subscription.unlockTrial({
        source: `detect_paywall_${planId}_test_unlock`,
        plan: `ai_image_detect_${planId}`,
      });
      await refreshSession();
      setShowPaywall(false);
      setUsage((current) =>
        current
          ? { ...current, premium: true, remaining: current.limit }
          : {
              used: user?.freeDetectionUsed ?? 0,
              limit: user?.freeDetectionLimit ?? 5,
              remaining: user?.freeDetectionLimit ?? 5,
              premium: true,
            },
      );
      setShowPaymentSuccess(true);
      window.setTimeout(() => setShowPaymentSuccess(false), 1800);
      window.setTimeout(() => {
        void handleDetect();
      }, 160);
    } catch (caughtError) {
      showNotice(caughtError instanceof Error ? caughtError.message : "Unlock failed.");
    } finally {
      setIsUnlocking(false);
      setUnlockingPlanId(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#f6f7fb] text-[#111827]">
      {notice ? (
        <div
          role="status"
          className="fixed left-1/2 top-1/2 z-50 flex w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 items-start gap-3 rounded-lg border border-[#fecaca] bg-white px-5 py-4 text-sm font-medium text-[#991b1b] shadow-xl"
        >
          <AlertCircle className="mt-0.5 shrink-0 text-[#dc2626]" size={18} aria-hidden />
          <span className="leading-6">{notice}</span>
        </div>
      ) : null}
      <PaywallModal
        open={showPaywall}
        usage={paywallUsage}
        isUnlocking={isUnlocking}
        unlockingPlanId={unlockingPlanId}
        onClose={() => setShowPaywall(false)}
        onBuyPlan={handleBuyPlan}
      />
      <DebugUsageModal
        open={showDebugModal}
        onClose={() => setShowDebugModal(false)}
        onUsageChange={setUsage}
      />
      <PaymentSuccessToast open={showPaymentSuccess} />

      <section className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="text-center sm:text-left">
            <h1 className="text-4xl font-semibold tracking-normal text-[#111827] sm:text-5xl">
              AI Image Detect
            </h1>
            <p className="mt-3 text-sm font-medium text-[#64748b]">
              Upload, paste, or link an image and review its AI-generation likelihood.
            </p>
          </div>

          <div className="flex flex-col items-stretch gap-3 sm:min-w-[320px] sm:items-end">
            {isLoggedIn && user ? (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDebugModal(true)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#dbe3ef] bg-white px-3 text-sm font-semibold text-[#111827] shadow-sm transition hover:bg-[#f8fafc]"
                >
                  <Bug size={16} aria-hidden />
                  Debug
                </button>
                <div className="inline-flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-[#dbe3ef] bg-white px-3 text-sm font-semibold text-[#111827] shadow-sm">
                  <UserRound size={16} className="shrink-0 text-[#64748b]" aria-hidden />
                  <span className="max-w-[180px] truncate">{user.email || user.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUsage(GUEST_USAGE);
                    setShowPaywall(false);
                    setShowDebugModal(false);
                    void logout();
                  }}
                  className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#dbe3ef] bg-white px-3 text-[#64748b] shadow-sm transition hover:text-[#111827]"
                  aria-label="Log out"
                >
                  <LogOut size={17} aria-hidden />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDebugModal(true)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#dbe3ef] bg-white px-3 text-sm font-semibold text-[#111827] shadow-sm transition hover:bg-[#f8fafc]"
                >
                  <Bug size={16} aria-hidden />
                  Debug
                </button>
                <button
                  type="button"
                  onClick={() => openModal("login")}
                  className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#dbe3ef] bg-white px-4 text-sm font-semibold text-[#111827] shadow-sm transition hover:bg-[#f8fafc]"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => openModal("register")}
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#111827] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-[#020617]"
                >
                  Register
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="grid flex-1 grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.95fr)_minmax(360px,0.7fr)]">
          <div className="min-w-0 overflow-hidden rounded-lg border border-[#e2e8f0] bg-white p-5 shadow-sm sm:p-7">
            <ImageUploader
              file={imageFile}
              imageUrl={activeImageUrl}
              urlInput={urlInput}
              onFileSelect={(file) => {
                setImageFile(file);
                setImageUrl("");
                setUrlInput("");
                setResult(null);
              }}
              onUrlInputChange={(value) => {
                setUrlInput(value);
                setImageFile(null);
                setImageUrl(parseImageUrl(value));
                setResult(null);
              }}
              onUrlSelect={(url) => {
                setImageUrl(url);
                setImageFile(null);
                setResult(null);
              }}
              onClear={clearImage}
              onError={(message) => {
                showNotice(message);
                setResult(null);
              }}
            />

            <div className="mt-5 grid min-w-0 gap-2">
              <label className="text-sm font-medium text-[#334155]" htmlFor="detector-model">
                Detector model
              </label>
              <select
                id="detector-model"
                value={selectedModelId}
                onChange={(event) => {
                  setSelectedModelId(event.target.value);
                  setResult(null);
                }}
                className="min-h-12 w-full min-w-0 rounded-md border border-[#d9dee7] bg-white px-4 text-sm font-semibold text-[#111827] outline-none transition focus:border-[#111827]"
              >
                {modelOptions.length ? (
                  modelOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))
                ) : (
                  <option value="cifake-vit">CIFAKE ViT baseline</option>
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={handleDetect}
              disabled={!hasInput || isDetecting}
              className="mt-6 inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-lg bg-[#111827] px-6 text-base font-bold text-white transition hover:bg-[#020617] disabled:cursor-not-allowed disabled:bg-[#cbd5e1] disabled:text-[#64748b] sm:text-lg"
            >
              {isDetecting ? (
                <>
                  <Loader2 className="animate-spin" size={22} aria-hidden />
                  Analyzing image
                </>
              ) : (
                "Detect"
              )}
            </button>
          </div>

          <aside className="flex min-h-[420px] min-w-0 flex-col rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-5 shadow-sm sm:p-7">
            <div className="mb-6 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 className="text-2xl font-semibold tracking-normal text-[#111827]">
                detect result
              </h2>
            </div>

            <DetectionResultCard result={result} isLoading={isDetecting} />
          </aside>
        </div>
      </section>
    </main>
  );
}

function detectFile(file: File, modelId: string) {
  const formData = new FormData();
  formData.append("image", file);
  formData.append("modelId", modelId);

  return fetch("/api/detect", {
    method: "POST",
    headers: {
      "X-Device-Fingerprint": getDeviceFingerprint(),
    },
    body: formData,
  });
}

function detectUrl(imageUrl: string, modelId: string) {
  return fetch("/api/detect", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-Fingerprint": getDeviceFingerprint(),
    },
    body: JSON.stringify({ imageUrl, modelId }),
  });
}
