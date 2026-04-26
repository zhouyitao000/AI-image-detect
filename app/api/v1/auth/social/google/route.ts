import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

import {
  buildGoogleAuthorizationUrl,
  getGoogleOAuthRedirectUri,
  GOOGLE_OAUTH_NEXT_COOKIE,
  GOOGLE_OAUTH_STATE_COOKIE,
  safeOAuthNextPath,
} from "@/lib/server/google-oauth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  if (!clientId || !clientSecret) {
    return NextResponse.json(
      { error: "Google OAuth is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)" },
      { status: 501 },
    );
  }

  const redirectUri = getGoogleOAuthRedirectUri(request);
  const nextPath = safeOAuthNextPath(request.nextUrl.searchParams.get("next"));
  const state = randomBytes(24).toString("hex");
  const locale = request.nextUrl.searchParams.get("hl") || undefined;

  const response = NextResponse.redirect(
    buildGoogleAuthorizationUrl({
      clientId,
      redirectUri,
      state,
      locale,
    }),
  );

  const cookieBase = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  };

  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, state, cookieBase);
  response.cookies.set(GOOGLE_OAUTH_NEXT_COOKIE, encodeURIComponent(nextPath), cookieBase);

  return response;
}
