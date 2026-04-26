"use client";

import { CheckCircle2 } from "lucide-react";

export default function PaymentSuccessToast({ open }: { open: boolean }) {
  if (!open) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed left-1/2 top-1/2 z-[220] flex w-[min(360px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-lg border border-[#bbf7d0] bg-white px-6 py-5 text-center text-sm font-semibold text-[#047857] shadow-2xl"
    >
      <CheckCircle2 size={34} aria-hidden />
      Payment successful. Pro is unlocked.
    </div>
  );
}
