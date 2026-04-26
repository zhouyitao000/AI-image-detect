import { type NextRequest, NextResponse } from "next/server";

import { sendVerificationEmail } from "@/lib/server/mail";
import {
  resendPendingSignupEmailOtp,
  resendVerificationEmailOtp,
} from "@/lib/server/store";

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

    let sent: { code: string; email: string; nickname: string };
    try {
      sent = await resendPendingSignupEmailOtp({ email: body.email });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "EMAIL_NOT_REGISTERED") {
        sent = await resendVerificationEmailOtp({ email: body.email });
      } else {
        throw error;
      }
    }

    await sendVerificationEmail({
      to: sent.email,
      username: sent.nickname,
      code: sent.code,
      locale: resolveLocale(request, body.locale),
    });

    return NextResponse.json({ code: 0, message: "ok", data: { sent: true } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Resend failed";
    return NextResponse.json(
      { error: message },
      { status: message === "RESEND_TOO_SOON" ? 429 : 400 },
    );
  }
}
