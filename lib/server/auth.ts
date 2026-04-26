import { createHmac, randomUUID } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { NextRequest, NextResponse } from "next/server";

import { execute, queryRows, withTransaction } from "@/lib/server/db";

const SESSION_COOKIE = "aid_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

export interface DeviceContext {
  browserFingerprint: string;
  ipAddress: string | null;
  ipCountry: string | null;
  userAgent: string | null;
}

export interface AuthUser {
  id: string;
  email: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  country: string | null;
  userType: string;
  tier: string;
  freeDetectionUsed: number;
  emailVerified?: boolean;
  guestUpgradeGeneration?: number | null;
}

interface ViewerContext {
  viewer: AuthUser;
  cookieUserId: string | null;
  device: DeviceContext;
}

function generateId() {
  return randomUUID().replace(/-/g, "");
}

function getSessionSecret() {
  return process.env.AUTH_SESSION_SECRET || process.env.NEXTAUTH_SECRET || "ai-image-detect-dev-secret";
}

function signValue(value: string) {
  return createHmac("sha256", getSessionSecret()).update(value).digest("hex");
}

function createSessionToken(userId: string) {
  const issuedAt = Date.now().toString();
  const payload = `${userId}.${issuedAt}`;
  return `${payload}.${signValue(payload)}`;
}

function verifySessionToken(token: string | undefined) {
  if (!token) {
    return null;
  }

  const [userId, issuedAt, signature] = token.split(".");
  if (!userId || !issuedAt || !signature) {
    return null;
  }

  const payload = `${userId}.${issuedAt}`;
  if (signValue(payload) !== signature) {
    return null;
  }

  if (Date.now() - Number(issuedAt) > SESSION_MAX_AGE * 1000) {
    return null;
  }

  return userId;
}

function parseCookie(header: string | null, name: string) {
  if (!header) {
    return undefined;
  }

  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) {
      return decodeURIComponent(rawValue.join("="));
    }
  }

  return undefined;
}

function mapUser(row: RowDataPacket): AuthUser {
  return {
    id: String(row.id),
    email: row.email ? String(row.email) : null,
    nickname: row.nickname ? String(row.nickname) : null,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    country: row.last_login_country ? String(row.last_login_country) : null,
    userType: String(row.user_type || "guest"),
    tier: String(row.tier || "free"),
    freeDetectionUsed: Number(row.free_detection_used || 0),
    emailVerified: row.email_verified_at != null,
    guestUpgradeGeneration:
      row.guest_upgrade_generation != null && row.guest_upgrade_generation !== ""
        ? Number(row.guest_upgrade_generation)
        : null,
  };
}

export async function findUserById(userId: string) {
  const rows = await queryRows<RowDataPacket>(
    `
      SELECT id, email, nickname, avatar_url, last_login_country, user_type, tier,
             free_detection_used, email_verified_at, guest_upgrade_generation
      FROM users
      WHERE id = ?
      LIMIT 1
    `,
    [userId],
  );

  return rows[0] ? mapUser(rows[0]) : null;
}

async function findUserByFingerprint(browserFingerprint: string) {
  const rows = await queryRows<RowDataPacket>(
    `
      SELECT u.id, u.email, u.nickname, u.avatar_url, u.last_login_country, u.user_type, u.tier,
             u.free_detection_used, u.email_verified_at, u.guest_upgrade_generation
      FROM user_devices d
      INNER JOIN users u ON u.id = d.user_id
      WHERE d.browser_fingerprint = ?
        AND u.user_type = 'guest'
      LIMIT 1
    `,
    [browserFingerprint],
  );

  return rows[0] ? mapUser(rows[0]) : null;
}

export async function upsertDevice(connection: PoolConnection, userId: string, device: DeviceContext) {
  await connection.execute(
    `
      INSERT INTO user_devices (
        id, user_id, browser_fingerprint, user_agent, ip_address, ip_country,
        first_seen_at, last_seen_at, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW(), NOW(), NOW())
      ON DUPLICATE KEY UPDATE
        user_id = VALUES(user_id),
        user_agent = VALUES(user_agent),
        ip_address = VALUES(ip_address),
        ip_country = VALUES(ip_country),
        last_seen_at = NOW(),
        updated_at = NOW()
    `,
    [
      generateId(),
      userId,
      device.browserFingerprint,
      device.userAgent,
      device.ipAddress,
      device.ipCountry,
    ],
  );
}

async function createGuestUser(device: DeviceContext) {
  return withTransaction<AuthUser>(async (connection) => {
    const userId = generateId();
    await connection.execute(
      `
        INSERT INTO users (
          id, user_type, tier, free_detection_used, last_login_ip, last_login_country,
          last_login_at, created_at, updated_at
        )
        VALUES (?, 'guest', 'free', 0, ?, ?, NOW(), NOW(), NOW())
      `,
      [userId, device.ipAddress, device.ipCountry],
    );
    await upsertDevice(connection, userId, device);

    return {
      id: userId,
      email: null,
      nickname: null,
      avatarUrl: null,
      country: device.ipCountry,
      userType: "guest",
      tier: "free",
      freeDetectionUsed: 0,
      emailVerified: false,
      guestUpgradeGeneration: null,
    };
  });
}

export function getDeviceContext(request: NextRequest): DeviceContext {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ipAddress =
    forwardedFor?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
  const browserFingerprint =
    request.headers.get("x-device-fingerprint") ||
    signValue(
      [
        request.headers.get("user-agent") || "",
        request.headers.get("accept-language") || "",
        ipAddress || "",
      ].join("|"),
    );

  return {
    browserFingerprint,
    ipAddress,
    ipCountry:
      request.headers.get("cf-ipcountry") ||
      request.headers.get("x-vercel-ip-country") ||
      null,
    userAgent: request.headers.get("user-agent") || null,
  };
}

export async function resolveViewer(request: NextRequest) {
  const cookieToken = parseCookie(request.headers.get("cookie"), SESSION_COOKIE);
  const cookieUserId = verifySessionToken(cookieToken);
  const device = getDeviceContext(request);

  if (cookieUserId) {
    const viewer = await findUserById(cookieUserId);
    if (viewer) {
      await withTransaction(async (connection) => {
        await upsertDevice(connection, viewer.id, device);
      });
      return { viewer, cookieUserId: null, device } satisfies ViewerContext;
    }
  }

  const matchedUser = await findUserByFingerprint(device.browserFingerprint);
  if (matchedUser) {
    await withTransaction(async (connection) => {
      await upsertDevice(connection, matchedUser.id, device);
    });
    return { viewer: matchedUser, cookieUserId: matchedUser.id, device } satisfies ViewerContext;
  }

  const guest = await createGuestUser(device);
  return { viewer: guest, cookieUserId: guest.id, device } satisfies ViewerContext;
}

export function applySessionCookie(response: NextResponse, userId: string | null) {
  if (!userId) {
    return;
  }

  response.cookies.set({
    name: SESSION_COOKIE,
    value: createSessionToken(userId),
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function clearDeviceBindingForFingerprint(browserFingerprint: string) {
  await execute("DELETE FROM user_devices WHERE browser_fingerprint = ?", [browserFingerprint]);
}
