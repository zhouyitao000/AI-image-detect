import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie } from "@/lib/server/auth";
import {
  getMemberSessionUser,
  hasEmailPasswordAccount,
  verifyEmailWithCode,
  verifyPendingEmailSignupOtp,
} from "@/lib/server/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { email?: string; code?: string };

    if (!body.email || !body.code) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const email = body.email.trim().toLowerCase();
    const memberAccount = await hasEmailPasswordAccount(email);

    if (memberAccount) {
      const user = await verifyEmailWithCode({ email, code: body.code });
      const sessionUser = await getMemberSessionUser(user.id);
      const response = NextResponse.json({
        code: 0,
        message: "ok",
        data: { user: sessionUser, signupReady: false },
      });
      applySessionCookie(response, user.id);
      return response;
    }

    await verifyPendingEmailSignupOtp({ email, code: body.code });
    return NextResponse.json({
      code: 0,
      message: "ok",
      data: { user: null, signupReady: true },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Verify failed" },
      { status: 400 },
    );
  }
}
