import { NextResponse } from "next/server";

import type { DetectorModelOption } from "@/lib/types";

export const runtime = "nodejs";

const DETECTOR_SERVICE_URL = (process.env.DETECTOR_SERVICE_URL ?? "http://127.0.0.1:8000").replace(
  /\/+$/,
  "",
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isModelOption(value: unknown): value is DetectorModelOption {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.model_id === "string" &&
    typeof value.label === "string" &&
    typeof value.description === "string" &&
    Array.isArray(value.tags) &&
    value.tags.every((tag) => typeof tag === "string")
  );
}

export async function GET() {
  try {
    const response = await fetch(`${DETECTOR_SERVICE_URL}/models`, { cache: "no-store" });
    const payload = (await response.json()) as unknown;

    if (!response.ok || !Array.isArray(payload) || !payload.every(isModelOption)) {
      return NextResponse.json({ error: "Detector model registry is unavailable." }, { status: 502 });
    }

    return NextResponse.json(payload);
  } catch {
    return NextResponse.json(
      { error: "Detector service is unavailable. Start it with `npm run detector:dev`." },
      { status: 503 },
    );
  }
}
