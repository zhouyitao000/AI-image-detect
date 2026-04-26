import { type NextRequest, NextResponse } from "next/server";

import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import {
  getLocalDetectionUsage,
  grantLocalPremiumEntitlement,
  resolveLocalViewer,
} from "@/lib/server/local-store";
import { grantPremiumEntitlement, hasPremiumEntitlement } from "@/lib/server/store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const viewerContext = await resolveViewer(request);
    if (
      viewerContext.viewer.userType === "guest" ||
      (viewerContext.viewer.userType !== "admin" && viewerContext.viewer.emailVerified !== true)
    ) {
      const response = NextResponse.json({
        code: 0,
        message: "ok",
        data: {
          unlocked: false,
          tier: "free",
        },
      });
      applySessionCookie(response, viewerContext.cookieUserId);
      return response;
    }

    const unlocked = await hasPremiumEntitlement(viewerContext.viewer.id);
    const response = NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        unlocked,
        tier: unlocked ? "premium" : viewerContext.viewer.tier,
      },
    });

    applySessionCookie(response, viewerContext.cookieUserId);
    return response;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      const viewerContext = await resolveLocalViewer(request);
      if (
        viewerContext.viewer.userType === "guest" ||
        (viewerContext.viewer.userType !== "admin" && viewerContext.viewer.emailVerified !== true)
      ) {
        return NextResponse.json({
          code: 0,
          message: "ok",
          data: {
            unlocked: false,
            tier: "free",
          },
        });
      }

      const usage = await getLocalDetectionUsage(request);
      return NextResponse.json({
        code: 0,
        message: "ok",
        data: {
          unlocked: usage.premium,
          tier: viewerContext.viewer.tier,
        },
      });
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch entitlement" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const viewerContext = await resolveViewer(request);
    if (
      viewerContext.viewer.userType === "guest" ||
      (viewerContext.viewer.userType !== "admin" && viewerContext.viewer.emailVerified !== true)
    ) {
      return NextResponse.json({ error: "Log in to upgrade your plan." }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      source?: string;
      plan?: string;
    };
    const result = await grantPremiumEntitlement({
      userId: viewerContext.viewer.id,
      source: body.source,
      plan: body.plan,
    });
    const response = NextResponse.json({
      code: 0,
      message: "ok",
      data: {
        unlocked: true,
        tier: result.tier,
        plan: result.plan,
      },
    });

    applySessionCookie(response, viewerContext.cookieUserId || viewerContext.viewer.id);
    return response;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      const viewerContext = await resolveLocalViewer(request);
      if (
        viewerContext.viewer.userType === "guest" ||
        (viewerContext.viewer.userType !== "admin" && viewerContext.viewer.emailVerified !== true)
      ) {
        return NextResponse.json({ error: "Log in to upgrade your plan." }, { status: 401 });
      }

      const user = await grantLocalPremiumEntitlement(request);
      return NextResponse.json({
        code: 0,
        message: "ok",
        data: {
          unlocked: true,
          tier: user.tier,
          plan: "local_test_unlock",
        },
      });
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to unlock entitlement" },
      { status: 500 },
    );
  }
}
