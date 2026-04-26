import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import {
  finalizeEmailSignupAfterPendingVerification,
  getMemberSessionUser,
} from "@/lib/server/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { email?: string; password?: string };

    if (!body.email || !body.password) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const viewerContext = await resolveViewer(request);
    const user = await finalizeEmailSignupAfterPendingVerification({
      currentViewerId: viewerContext.viewer.id,
      email: body.email,
      password: body.password,
      device: viewerContext.device,
    });
    const sessionUser = await getMemberSessionUser(user.id);
    const response = NextResponse.json({
      code: 0,
      message: "ok",
      data: { user: sessionUser },
    });

    applySessionCookie(response, user.id);
    return response;
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Register failed" },
      { status: 400 },
    );
  }
}
