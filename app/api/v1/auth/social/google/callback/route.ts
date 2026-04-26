import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import {
  exchangeGoogleAuthorizationCode,
  fetchGoogleUserInfo,
  getAppOrigin,
  getGoogleOAuthRedirectUri,
  GOOGLE_OAUTH_NEXT_COOKIE,
  GOOGLE_OAUTH_STATE_COOKIE,
  safeOAuthNextPath,
} from "@/lib/server/google-oauth";
import { loginWithGoogle } from "@/lib/server/store";

export const runtime = "nodejs";

function clearOAuthCookies(response: NextResponse) {
  const empty = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };

  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, "", empty);
  response.cookies.set(GOOGLE_OAUTH_NEXT_COOKIE, "", empty);
}

function buildReturnUrl(request: NextRequest, nextPath: string, error?: string) {
  const url = new URL(nextPath, `${getAppOrigin(request)}/`);
  if (error) {
    url.searchParams.set("auth_error", error);
  }
  return url.toString();
}

export async function GET(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = getGoogleOAuthRedirectUri(request);
  const nextRaw = request.cookies.get(GOOGLE_OAUTH_NEXT_COOKIE)?.value;
  const nextPath = safeOAuthNextPath(nextRaw ? decodeURIComponent(nextRaw) : null);

  if (!clientId || !clientSecret) {
    const response = NextResponse.redirect(buildReturnUrl(request, nextPath, "config"));
    clearOAuthCookies(response);
    return response;
  }

  const googleError = request.nextUrl.searchParams.get("error");
  if (googleError) {
    const response = NextResponse.redirect(buildReturnUrl(request, nextPath, googleError));
    clearOAuthCookies(response);
    return response;
  }

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const cookieState = request.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;

  if (!code || !state || !cookieState || state !== cookieState) {
    const response = NextResponse.redirect(buildReturnUrl(request, nextPath, "state"));
    clearOAuthCookies(response);
    return response;
  }

  try {
    const { access_token: accessToken } = await exchangeGoogleAuthorizationCode({
      code,
      clientId,
      clientSecret,
      redirectUri,
    });
    const profile = await fetchGoogleUserInfo(accessToken);
    const viewerContext = await resolveViewer(request);
    const user = await loginWithGoogle({
      currentViewerId: viewerContext.viewer.id,
      providerUid: profile.sub,
      email: profile.email ?? null,
      nickname: profile.name ?? null,
      avatarUrl: profile.picture ?? null,
      device: viewerContext.device,
      rawProfile: profile as Record<string, unknown>,
    });

    const response = NextResponse.redirect(buildReturnUrl(request, nextPath));
    applySessionCookie(response, user.id);
    clearOAuthCookies(response);
    return response;
  } catch (error) {
    console.error("[google-oauth] callback failed:", error);
    const response = NextResponse.redirect(buildReturnUrl(request, nextPath, "oauth"));
    clearOAuthCookies(response);
    return response;
  }
}
