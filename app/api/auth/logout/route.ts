import { type NextRequest, NextResponse } from "next/server";

import {
  clearDeviceBindingForFingerprint,
  clearSessionCookie,
  getDeviceContext,
} from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import { resetLocalViewerToGuest } from "@/lib/server/local-store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const device = getDeviceContext(request);
  try {
    await clearDeviceBindingForFingerprint(device.browserFingerprint);
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) {
      throw error;
    }

    await resetLocalViewerToGuest(request);
  }

  const response = NextResponse.json({
    code: 0,
    message: "ok",
    data: { success: true },
  });
  clearSessionCookie(response);
  return response;
}
