import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { NextRequest } from "next/server";

import { getDeviceContext, type AuthUser } from "@/lib/server/auth";
import { FREE_DETECTION_LIMIT, type DetectionUsage } from "@/lib/server/store";

interface LocalUserRecord {
  id: string;
  email: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  userType: string;
  tier: string;
  freeDetectionUsed: number;
  emailVerified: boolean;
}

interface LocalStore {
  users: Record<string, LocalUserRecord>;
}

const STORE_PATH = join(process.cwd(), ".next", "cache", "ai-image-detect-local-store.json");

function hashValue(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function userIdForFingerprint(browserFingerprint: string) {
  return `local_${hashValue(browserFingerprint).slice(0, 24)}`;
}

async function readStore(): Promise<LocalStore> {
  try {
    return JSON.parse(await readFile(STORE_PATH, "utf8")) as LocalStore;
  } catch {
    return { users: {} };
  }
}

async function writeStore(store: LocalStore) {
  await mkdir(dirname(STORE_PATH), { recursive: true });
  await writeFile(STORE_PATH, JSON.stringify(store, null, 2));
}

function toAuthUser(record: LocalUserRecord): AuthUser {
  return {
    id: record.id,
    email: record.email,
    nickname: record.nickname,
    avatarUrl: record.avatarUrl,
    country: null,
    userType: record.userType,
    tier: record.tier,
    freeDetectionUsed: record.freeDetectionUsed,
    emailVerified: record.emailVerified,
    guestUpgradeGeneration: null,
  };
}

function buildUsage(record: LocalUserRecord): DetectionUsage {
  const premium =
    record.userType !== "guest" &&
    record.emailVerified &&
    ["premium", "vip"].includes(record.tier);
  return {
    used: record.freeDetectionUsed,
    limit: FREE_DETECTION_LIMIT,
    remaining: premium ? FREE_DETECTION_LIMIT : Math.max(0, FREE_DETECTION_LIMIT - record.freeDetectionUsed),
    premium,
  };
}

async function ensureLocalRecord(request: NextRequest) {
  const device = getDeviceContext(request);
  const id = userIdForFingerprint(device.browserFingerprint);
  const store = await readStore();
  let record = store.users[id];

  if (!record) {
    record = {
      id,
      email: null,
      nickname: null,
      avatarUrl: null,
      userType: "guest",
      tier: "free",
      freeDetectionUsed: 0,
      emailVerified: false,
    };
    store.users[id] = record;
    await writeStore(store);
  }

  return { store, record, device };
}

export async function resolveLocalViewer(request: NextRequest) {
  const { record, device } = await ensureLocalRecord(request);
  return {
    viewer: toAuthUser(record),
    cookieUserId: null,
    device,
  };
}

export async function localLoginWithAnyAccount(request: NextRequest, account: string) {
  const { store, record } = await ensureLocalRecord(request);
  const normalizedAccount = account.trim();
  const nickname = normalizedAccount.includes("@")
    ? normalizedAccount.split("@")[0]
    : normalizedAccount;

  record.email = normalizedAccount;
  record.nickname = nickname || "User";
  record.userType = "member";
  record.emailVerified = true;
  store.users[record.id] = record;
  await writeStore(store);
  return toAuthUser(record);
}

export async function getLocalDetectionUsage(request: NextRequest) {
  const { record } = await ensureLocalRecord(request);
  return buildUsage(record);
}

export async function consumeLocalDetectionQuota(request: NextRequest) {
  const { store, record } = await ensureLocalRecord(request);

  if (record.userType !== "guest" && record.emailVerified && ["premium", "vip"].includes(record.tier)) {
    return buildUsage(record);
  }

  if (record.freeDetectionUsed >= FREE_DETECTION_LIMIT) {
    throw new Error("FREE_LIMIT_REACHED");
  }

  record.freeDetectionUsed += 1;
  store.users[record.id] = record;
  await writeStore(store);
  return buildUsage(record);
}

export async function grantLocalPremiumEntitlement(request: NextRequest) {
  const { store, record } = await ensureLocalRecord(request);
  if (record.userType === "guest") {
    throw new Error("LOGIN_REQUIRED");
  }

  record.tier = "premium";
  record.emailVerified = true;
  store.users[record.id] = record;
  await writeStore(store);
  return toAuthUser(record);
}

export async function resetLocalDetectionUsage(request: NextRequest) {
  const { store, record } = await ensureLocalRecord(request);
  record.freeDetectionUsed = 0;
  store.users[record.id] = record;
  await writeStore(store);
  return buildUsage(record);
}

export async function resetLocalViewerToGuest(request: NextRequest) {
  const { store, record } = await ensureLocalRecord(request);
  record.email = null;
  record.nickname = null;
  record.avatarUrl = null;
  record.userType = "guest";
  record.tier = "free";
  record.freeDetectionUsed = 0;
  record.emailVerified = false;
  store.users[record.id] = record;
  await writeStore(store);
  return toAuthUser(record);
}
