import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import {
  getLocalDetectionUsage,
  resetLocalDetectionUsage,
  resolveLocalViewer,
} from "@/lib/server/local-store";
import { getDetectionUsage, resetDetectionUsage, toSessionUser } from "@/lib/server/store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const viewerContext = await resolveViewer(request);
    const usage = await getDetectionUsage(viewerContext.viewer.id);
    const response = NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        user: toSessionUser(viewerContext.viewer),
        usage,
      },
    });
    applySessionCookie(response, viewerContext.cookieUserId);
    return response;
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) {
      throw error;
    }

    const viewerContext = await resolveLocalViewer(request);
    return NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        user: toSessionUser(viewerContext.viewer),
        usage: await getLocalDetectionUsage(request),
      },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const viewerContext = await resolveViewer(request);
    const usage = await resetDetectionUsage(viewerContext.viewer.id);
    const response = NextResponse.json({
      code: 0,
      message: "ok",
      data: { usage },
    });
    applySessionCookie(response, viewerContext.cookieUserId);
    return response;
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) {
      throw error;
    }

    return NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        usage: await resetLocalDetectionUsage(request),
      },
    });
  }
}
