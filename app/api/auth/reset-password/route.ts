import { type NextRequest, NextResponse } from "next/server";

import { resetPasswordWithOtp } from "@/lib/server/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      email?: string;
      code?: string;
      password?: string;
    };

    if (!body.email || !body.code || !body.password) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    if (body.password.length < 6) {
      return NextResponse.json({ error: "Password too short" }, { status: 400 });
    }

    await resetPasswordWithOtp({
      email: body.email,
      code: body.code,
      password: body.password,
    });

    return NextResponse.json({ code: 0, message: "ok", data: { success: true } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Reset failed" },
      { status: 400 },
    );
  }
}
