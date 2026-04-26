"use client";

import { Check, Loader2, X } from "lucide-react";

import type { DetectionUsage } from "@/lib/types";

interface PaywallModalProps {
  open: boolean;
  usage: DetectionUsage | null;
  isUnlocking: boolean;
  unlockingPlanId: string | null;
  onClose: () => void;
  onBuyPlan: (planId: string) => void;
}

const PLANS = [
  {
    id: "monthly",
    name: "Monthly",
    price: "$6.9",
    cadence: "/ month",
    note: "Flexible access",
    benefits: ["Unlimited detections", "All detector models", "Cancel anytime"],
  },
  {
    id: "yearly",
    name: "Yearly",
    price: "$49",
    cadence: "/ year",
    note: "Best for regular use",
    benefits: ["Unlimited detections", "All detector models", "Priority updates"],
  },
  {
    id: "lifetime",
    name: "Lifetime",
    price: "$99",
    cadence: "one-time",
    note: "Buy once, use forever",
    badge: "most popular",
    benefits: [
      "Unlimited detections forever",
      "All current detector models",
      "Future premium features",
      "Priority support",
    ],
  },
];

export default function PaywallModal({
  open,
  usage,
  isUnlocking,
  unlockingPlanId,
  onClose,
  onBuyPlan,
}: PaywallModalProps) {
  if (!open) {
    return null;
  }

  const remaining = usage?.premium ? usage.limit : usage?.remaining ?? 0;

  return (
    <div className="fixed inset-0 z-[180] flex items-center justify-center bg-[#0f172a]/45 px-4 py-6 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-lg border border-[#dbe3ef] bg-white p-5 text-[#111827] shadow-2xl sm:p-7">
        <button
          type="button"
          onClick={onClose}
          disabled={isUnlocking}
          className="absolute right-4 top-4 rounded-md p-2 text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#111827] disabled:opacity-50"
          aria-label="Close"
        >
          <X size={18} aria-hidden />
        </button>

        <div className="pr-10">
          <h2 className="text-3xl font-semibold tracking-normal text-[#111827] sm:text-4xl">
            upgrade your plan
          </h2>
          <p className="mt-2 text-base font-medium text-[#64748b]">
            unlock unlimited detections
          </p>
          {!usage?.premium ? (
            <p className="mt-4 inline-flex rounded-md border border-[#dbe3ef] bg-[#f8fafc] px-3 py-2 text-sm font-semibold text-[#334155]">
              {remaining} free detections left
            </p>
          ) : null}
        </div>

        <div className="mt-7 grid gap-4 lg:grid-cols-3">
          {PLANS.map((plan) => {
            const isFeatured = plan.id === "lifetime";
            const isLoading = isUnlocking && unlockingPlanId === plan.id;

            return (
              <div
                key={plan.id}
                className={[
                  "group relative flex min-h-[430px] flex-col overflow-hidden rounded-lg border p-5 transition duration-200 ease-out hover:-translate-y-1 sm:p-6",
                  isFeatured
                    ? "border-[#facc15] bg-[#fffbeb] shadow-[0_0_0_1px_rgba(250,204,21,0.28),0_20px_46px_rgba(202,138,4,0.18)] hover:border-[#eab308] hover:bg-[#fef3c7] hover:shadow-[0_0_0_1px_rgba(234,179,8,0.48),0_26px_62px_rgba(202,138,4,0.25)]"
                    : "border-[#dbe3ef] bg-white shadow-[0_14px_34px_rgba(15,23,42,0.08)] hover:border-[#94a3b8] hover:bg-[#f8fafc] hover:shadow-[0_22px_50px_rgba(15,23,42,0.14)]",
                ].join(" ")}
              >
                {plan.badge ? (
                  <span className="absolute right-5 top-5 rounded-full bg-[#111827] px-3 py-1 text-xs font-bold uppercase tracking-normal text-white">
                    {plan.badge}
                  </span>
                ) : null}

                <div className="min-h-[142px] pr-28 lg:pr-0 xl:pr-24">
                  <h3 className="text-2xl font-semibold tracking-normal text-[#111827]">
                    {plan.name}
                  </h3>
                  <p className="mt-3 text-sm font-medium text-[#64748b]">{plan.note}</p>
                  <div className="mt-6 flex flex-wrap items-end gap-x-2 gap-y-1">
                    <span className="text-5xl font-semibold leading-none tracking-normal text-[#111827]">
                      {plan.price}
                    </span>
                    <span className="pb-1 text-base font-semibold text-[#475569]">
                      {plan.cadence}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onBuyPlan(plan.id)}
                  disabled={isUnlocking}
                  className={[
                    "mt-8 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-60",
                    isFeatured
                      ? "bg-[#facc15] text-[#111827] shadow-[0_14px_32px_rgba(250,204,21,0.24)] hover:bg-[#fde047]"
                      : "bg-[#111827] text-white hover:bg-[#020617]",
                  ].join(" ")}
                >
                  {isLoading ? <Loader2 className="animate-spin" size={17} aria-hidden /> : null}
                  Buy
                </button>

                <div className="mt-7 grid gap-4 border-t border-[#e2e8f0] pt-6">
                  {plan.benefits.map((item) => (
                    <div key={item} className="flex items-start gap-3 text-sm font-medium text-[#334155]">
                      <span
                        className={[
                          "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full",
                          isFeatured ? "bg-[#facc15] text-[#111827]" : "bg-[#dcfce7] text-[#047857]",
                        ].join(" ")}
                      >
                        <Check size={13} strokeWidth={3} aria-hidden />
                      </span>
                      <span className="leading-6">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
