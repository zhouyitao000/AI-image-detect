import { type NextRequest, NextResponse } from "next/server";

import { sendVerificationEmail } from "@/lib/server/mail";
import { beginEmailSignupRequest } from "@/lib/server/store";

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
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      locale?: string;
    };

    if (!body.email || !body.password) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    if (body.password.length < 6) {
      return NextResponse.json({ error: "Password too short" }, { status: 400 });
    }

    const result = await beginEmailSignupRequest({
      email: body.email,
      password: body.password,
    });

    if (result.verificationCode) {
      void sendVerificationEmail({
        to: result.email,
        username: result.nickname,
        code: result.verificationCode,
        locale: resolveLocale(request, body.locale),
      }).catch((error) => {
        console.error("[auth/signup-request] send mail failed:", error);
      });
    }

    return NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        sent: Boolean(result.verificationCode),
        reusedPending: result.reusedPending,
        registerReadyAfterVerify: result.registerReadyAfterVerify,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Signup request failed" },
      { status: 400 },
    );
  }
}
