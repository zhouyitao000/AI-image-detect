import { type NextRequest, NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { DetectionResult, DetectionThresholds, DetectionVerdict } from "@/lib/types";
import { applySessionCookie, resolveViewer } from "@/lib/server/auth";
import { isDatabaseUnavailableError } from "@/lib/server/db";
import {
  consumeLocalDetectionQuota,
  getLocalDetectionUsage,
  resolveLocalViewer,
} from "@/lib/server/local-store";
import {
  consumeDetectionQuota,
  FREE_DETECTION_LIMIT,
  getDetectionUsage,
  type DetectionUsage,
} from "@/lib/server/store";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_REDIRECTS = 3;
const DETECTOR_SERVICE_URL = (process.env.DETECTOR_SERVICE_URL ?? "http://127.0.0.1:8000").replace(
  /\/+$/,
  "",
);
const DEFAULT_THRESHOLDS: DetectionThresholds = {
  likelyAi: 70,
  likelyHuman: 30,
};

interface ImagePayload {
  name: string;
  size: number;
  type: string;
  bytes: ArrayBuffer;
}

interface DetectorServicePrediction {
  ai_probability: number;
  verdict: DetectionVerdict;
  scores: Record<string, number>;
  model_id: string;
  device: string;
  inference_ms: number;
  thresholds?: {
    likely_ai?: number;
    likely_human?: number;
  };
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function isPrivateIPv4(address: string) {
  const parts = address.split(".").map(Number);

  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return true;
  }

  const [first, second] = parts;
  return (
    first === 10 ||
    first === 127 ||
    first === 0 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function isPrivateIPv6(address: string) {
  const normalized = address.toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:")
  );
}

function isBlockedAddress(address: string) {
  const version = isIP(address);

  if (version === 4) {
    return isPrivateIPv4(address);
  }

  if (version === 6) {
    return isPrivateIPv6(address);
  }

  return true;
}

async function assertPublicImageUrl(urlString: string) {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(urlString);
  } catch {
    throw new Error("Enter a valid image URL.");
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("Image URL must start with http or https.");
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new Error("Image URL cannot contain credentials.");
  }

  const hostname = parsedUrl.hostname.toLowerCase();

  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new Error("Local image URLs are not supported.");
  }

  if (isIP(hostname)) {
    if (isBlockedAddress(hostname)) {
      throw new Error("Private network image URLs are not supported.");
    }
    return parsedUrl;
  }

  const addresses = await lookup(hostname, { all: true });

  if (!addresses.length || addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new Error("Private network image URLs are not supported.");
  }

  return parsedUrl;
}

async function fetchImageFromUrl(urlString: string, redirectCount = 0): Promise<ImagePayload> {
  if (redirectCount > MAX_REDIRECTS) {
    throw new Error("Image URL redirected too many times.");
  }

  const imageUrl = await assertPublicImageUrl(urlString);
  const response = await fetch(imageUrl, {
    redirect: "manual",
    headers: {
      Accept: "image/jpeg,image/png,image/webp",
      "User-Agent": "AI-Image-Detect/1.0",
    },
  });

  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");

    if (!location) {
      throw new Error("Image URL redirected without a location.");
    }

    return fetchImageFromUrl(new URL(location, imageUrl).toString(), redirectCount + 1);
  }

  if (!response.ok) {
    throw new Error("Unable to load the image URL.");
  }

  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";

  if (!SUPPORTED_TYPES.has(contentType)) {
    throw new Error("Unsupported image URL type. Use JPG, PNG, or WEBP.");
  }

  const contentLengthHeader = response.headers.get("content-length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_SIZE) {
    throw new Error("Image URL file is too large. Maximum size is 10MB.");
  }

  const buffer = await response.arrayBuffer();

  if (buffer.byteLength > MAX_FILE_SIZE) {
    throw new Error("Image URL file is too large. Maximum size is 10MB.");
  }

  const pathnameName = imageUrl.pathname.split("/").filter(Boolean).at(-1) ?? imageUrl.hostname;

  return {
    name: pathnameName,
    size: buffer.byteLength,
    type: contentType,
    bytes: buffer,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDetectionVerdict(value: unknown): value is DetectionVerdict {
  return value === "likely_ai" || value === "likely_human" || value === "uncertain";
}

function parseScores(value: unknown) {
  if (!isRecord(value)) {
    return null;
  }

  const scores: Record<string, number> = {};

  for (const [label, score] of Object.entries(value)) {
    if (typeof score === "number" && Number.isFinite(score)) {
      scores[label] = score;
    }
  }

  return scores;
}

function parseDetectorPrediction(payload: unknown): DetectorServicePrediction | null {
  if (!isRecord(payload)) {
    return null;
  }

  const scores = parseScores(payload.scores);

  if (
    typeof payload.ai_probability !== "number" ||
    !Number.isFinite(payload.ai_probability) ||
    !isDetectionVerdict(payload.verdict) ||
    !scores ||
    typeof payload.model_id !== "string" ||
    typeof payload.device !== "string" ||
    typeof payload.inference_ms !== "number" ||
    !Number.isFinite(payload.inference_ms)
  ) {
    return null;
  }

  const prediction: DetectorServicePrediction = {
    ai_probability: payload.ai_probability,
    verdict: payload.verdict,
    scores,
    model_id: payload.model_id,
    device: payload.device,
    inference_ms: payload.inference_ms,
  };

  if (isRecord(payload.thresholds)) {
    prediction.thresholds = {
      likely_ai:
        typeof payload.thresholds.likely_ai === "number" ? payload.thresholds.likely_ai : undefined,
      likely_human:
        typeof payload.thresholds.likely_human === "number"
          ? payload.thresholds.likely_human
          : undefined,
    };
  }

  return prediction;
}

function parseThresholds(prediction: DetectorServicePrediction): DetectionThresholds {
  return {
    likelyAi: prediction.thresholds?.likely_ai ?? DEFAULT_THRESHOLDS.likelyAi,
    likelyHuman: prediction.thresholds?.likely_human ?? DEFAULT_THRESHOLDS.likelyHuman,
  };
}

function buildSummary(verdict: DetectionVerdict) {
  if (verdict === "likely_ai") {
    return "This image is likely AI-generated.";
  }

  if (verdict === "likely_human") {
    return "This image is likely camera-captured or manually edited.";
  }

  return "This image has mixed signals and needs additional review.";
}

function buildResult(prediction: DetectorServicePrediction): DetectionResult {
  return {
    aiProbability: Math.max(0, Math.min(100, prediction.ai_probability)),
    verdict: prediction.verdict,
    summary: buildSummary(prediction.verdict),
    scores: prediction.scores,
    modelId: prediction.model_id,
    device: prediction.device,
    inferenceMs: prediction.inference_ms,
    thresholds: parseThresholds(prediction),
  };
}

function isQuotaBlocked(usage: DetectionUsage) {
  return !usage.premium && usage.used >= usage.limit;
}

function paywallPayload(usage: DetectionUsage) {
  return {
    error: "Free detection limit reached.",
    paywallRequired: true,
    freeLimit: FREE_DETECTION_LIMIT,
    usage,
  };
}

function offlineUsage(): DetectionUsage {
  return {
    used: 0,
    limit: FREE_DETECTION_LIMIT,
    remaining: FREE_DETECTION_LIMIT,
    premium: false,
  };
}

async function payloadFromFile(image: File): Promise<ImagePayload> {
  return {
    name: image.name || "uploaded-image",
    size: image.size,
    type: image.type,
    bytes: await image.arrayBuffer(),
  };
}

async function readJson(response: Response) {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function detectorErrorMessage(payload: unknown) {
  if (!isRecord(payload)) {
    return "Detector service failed.";
  }

  if (typeof payload.detail === "string") {
    return payload.detail;
  }

  if (typeof payload.error === "string") {
    return payload.error;
  }

  return "Detector service failed.";
}

function modelIdFromValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

async function runDetector(image: ImagePayload, modelId = ""): Promise<DetectionResult> {
  const formData = new FormData();
  const imageBlob = new Blob([image.bytes], { type: image.type });
  formData.append("image", imageBlob, image.name);

  if (modelId) {
    formData.append("model_id", modelId);
  }

  let response: Response;

  try {
    response = await fetch(`${DETECTOR_SERVICE_URL}/predict`, {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new ApiError(
      "Detector service is unavailable. Start it with `npm run detector:dev`.",
      503,
    );
  }

  const payload = await readJson(response);

  if (!response.ok) {
    throw new ApiError(detectorErrorMessage(payload), response.status >= 500 ? 502 : response.status);
  }

  const prediction = parseDetectorPrediction(payload);

  if (!prediction) {
    throw new ApiError("Detector service returned an invalid response.", 502);
  }

  return buildResult(prediction);
}

export async function POST(request: NextRequest) {
  let viewerContext: Awaited<ReturnType<typeof resolveViewer>> | null = null;
  let useLocalQuota = false;

  function jsonWithSession(body: unknown, init?: ResponseInit) {
    const response = NextResponse.json(body, init);
    if (viewerContext) {
      applySessionCookie(response, viewerContext.cookieUserId);
    }
    return response;
  }

  async function getCurrentUsage() {
    if (useLocalQuota) {
      return getLocalDetectionUsage(request);
    }
    if (!viewerContext) {
      return offlineUsage();
    }

    return getDetectionUsage(viewerContext.viewer.id);
  }

  async function getNextUsage() {
    if (useLocalQuota) {
      return consumeLocalDetectionQuota(request);
    }
    if (!viewerContext) {
      return offlineUsage();
    }

    return consumeDetectionQuota(viewerContext.viewer.id);
  }

  try {
    try {
      viewerContext = await resolveViewer(request);
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) {
        throw error;
      }

      viewerContext = await resolveLocalViewer(request);
      useLocalQuota = true;
    }

    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("application/json")) {
      const body = (await request.json()) as { imageUrl?: unknown; modelId?: unknown };

      if (typeof body.imageUrl !== "string" || !body.imageUrl.trim()) {
        return jsonWithSession({ error: "Enter an image URL." }, { status: 400 });
      }

      const currentUsage = await getCurrentUsage();
      if (isQuotaBlocked(currentUsage)) {
        return jsonWithSession(paywallPayload(currentUsage), { status: 402 });
      }

      const image = await fetchImageFromUrl(body.imageUrl.trim());
      const result = await runDetector(image, modelIdFromValue(body.modelId));
      const usage = await getNextUsage();
      return jsonWithSession({ ...result, usage });
    }

    const formData = await request.formData();
    const image = formData.get("image");
    const modelId = modelIdFromValue(formData.get("modelId"));

    if (!(image instanceof File)) {
      return jsonWithSession({ error: "Please upload one image file." }, { status: 400 });
    }

    if (!SUPPORTED_TYPES.has(image.type)) {
      return jsonWithSession(
        { error: "Unsupported file type. Please upload JPG, PNG, or WEBP." },
        { status: 400 },
      );
    }

    if (image.size > MAX_FILE_SIZE) {
      return jsonWithSession(
        { error: "File is too large. Maximum size is 10MB." },
        { status: 400 },
      );
    }

    const currentUsage = await getCurrentUsage();
    if (isQuotaBlocked(currentUsage)) {
      return jsonWithSession(paywallPayload(currentUsage), { status: 402 });
    }

    const result = await runDetector(await payloadFromFile(image), modelId);
    const usage = await getNextUsage();
    return jsonWithSession({ ...result, usage });
  } catch (error) {
    if (error instanceof Error && error.message === "FREE_LIMIT_REACHED") {
      const usage = useLocalQuota
        ? await getLocalDetectionUsage(request)
        : viewerContext
          ? await getDetectionUsage(viewerContext.viewer.id)
          : {
              used: FREE_DETECTION_LIMIT,
              limit: FREE_DETECTION_LIMIT,
              remaining: 0,
              premium: false,
            };
      return jsonWithSession(paywallPayload(usage), { status: 402 });
    }

    return jsonWithSession(
      { error: error instanceof Error ? error.message : "Detection failed." },
      { status: error instanceof ApiError ? error.status : 400 },
    );
  }
}
