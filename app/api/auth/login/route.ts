import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import { localLoginWithAnyAccount } from "@/lib/server/local-store";
import { getMemberSessionUser, loginWithEmail, toSessionUser } from "@/lib/server/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = (await request.json()) as { email?: string; password?: string };

  if (!body.email || !body.password) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  try {
    const viewerContext = await resolveViewer(request);
    const user = await loginWithEmail({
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
    if (isDatabaseUnavailableError(error)) {
      const user = await localLoginWithAnyAccount(request, body.email);
      return NextResponse.json({
        code: 0,
        message: "ok",
        data: { user: toSessionUser(user) },
      });
    }

    const message = error instanceof Error ? error.message : "Login failed";
    return NextResponse.json(
      { error: message },
      { status: message === "EMAIL_NOT_VERIFIED" ? 403 : 400 },
    );
  }
}
