import { type NextRequest, NextResponse } from "next/server";

import { sendPasswordResetEmail } from "@/lib/server/mail";
import { requestPasswordResetOtp } from "@/lib/server/store";

export const runtime = "nodejs";

function resolveLocale(request: NextRequest, bodyLocale?: string) {
  const fromBody = bodyLocale?.trim();
  if (fromBody) {
    return fromBody;
  }
  return request.headers.get("accept-language")?.split(",")[0]?.trim() || "en";
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { email?: string; locale?: string };

    if (!body.email) {
      return NextResponse.json({ error: "Missing email" }, { status: 400 });
    }

    const result = await requestPasswordResetOtp({ email: body.email });
    if (result.code && result.email) {
      await sendPasswordResetEmail({
        to: result.email,
        username: result.nickname || result.email.split("@")[0] || "User",
        code: result.code,
        locale: resolveLocale(request, body.locale),
      });
    }

    return NextResponse.json({ code: 0, message: "ok", data: { sent: true } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    return NextResponse.json(
      { error: message },
      { status: message === "RESEND_TOO_SOON" ? 429 : 400 },
    );
  }
}
