import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import { resolveLocalViewer } from "@/lib/server/local-store";
import { toSessionUser } from "@/lib/server/store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  let viewerContext: Awaited<ReturnType<typeof resolveViewer>> | null = null;

  try {
    viewerContext = await resolveViewer(request);
  } catch (error) {
    if (!isDatabaseUnavailableError(error)) {
      throw error;
    }

    const localViewerContext = await resolveLocalViewer(request);
    return NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        user: toSessionUser(localViewerContext.viewer),
      },
    });
  }

  const response = NextResponse.json({
    code: 0,
    message: "ok",
    data: {
      user: toSessionUser(viewerContext.viewer),
    },
  });

  applySessionCookie(response, viewerContext.cookieUserId);
  return response;
}
