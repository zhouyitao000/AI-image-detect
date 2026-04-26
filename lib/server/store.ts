import { createHash, randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import {
  findUserById,
  upsertDevice,
  type AuthUser,
  type DeviceContext,
} from "@/lib/server/auth";
import { queryRows, withTransaction } from "@/lib/server/db";

export const FREE_DETECTION_LIMIT = 5;
const PREMIUM_TIERS = new Set(["premium", "vip"]);
const OTP_TTL_MS = 10 * 60 * 1000;
const PENDING_SIGNUP_TTL_MS = 24 * 60 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;

function generateId() {
  return randomUUID().replace(/-/g, "");
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function randomSixDigitCode() {
  return String(Math.floor(100_000 + Math.random() * 900_000));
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

async function getUserByIdForUpdate(connection: PoolConnection, userId: string) {
  const [rows] = await connection.query<RowDataPacket[]>(
    `
      SELECT id, email, nickname, avatar_url, last_login_country, user_type, tier,
             free_detection_used, email_verified_at, guest_upgrade_generation
      FROM users
      WHERE id = ?
      LIMIT 1
      FOR UPDATE
    `,
    [userId],
  );

  return rows[0] ? mapUser(rows[0]) : null;
}

async function findAuthAccount(
  connection: PoolConnection,
  provider: string,
  where: { loginIdentifier?: string; providerUid?: string; passwordSha256?: string },
) {
  const conditions = ["provider = ?"];
  const params: unknown[] = [provider];

  if (where.loginIdentifier) {
    conditions.push("login_identifier = ?");
    params.push(where.loginIdentifier);
  }
  if (where.providerUid) {
    conditions.push("provider_uid = ?");
    params.push(where.providerUid);
  }
  if (where.passwordSha256) {
    conditions.push("password_sha256 = ?");
    params.push(where.passwordSha256);
  }

  const [rows] = await connection.query<RowDataPacket[]>(
    `
      SELECT *
      FROM user_auth_accounts
      WHERE ${conditions.join(" AND ")}
      LIMIT 1
    `,
    params,
  );

  return rows[0] || null;
}

async function nextGuestUpgradeGeneration(
  connection: PoolConnection,
  browserFingerprint: string,
) {
  await connection.execute(
    `
      INSERT INTO device_visitor_stats (browser_fingerprint, guest_to_member_count, updated_at)
      VALUES (?, 1, NOW())
      ON DUPLICATE KEY UPDATE
        guest_to_member_count = guest_to_member_count + 1,
        updated_at = NOW()
    `,
    [browserFingerprint],
  );
  const [rows] = await connection.query<RowDataPacket[]>(
    "SELECT guest_to_member_count AS n FROM device_visitor_stats WHERE browser_fingerprint = ?",
    [browserFingerprint],
  );
  return Number(rows[0]?.n ?? 1);
}

async function touchUserLogin(connection: PoolConnection, userId: string, device: DeviceContext) {
  await connection.execute(
    `
      UPDATE users
      SET last_login_ip = ?,
          last_login_country = ?,
          last_login_at = NOW(),
          updated_at = NOW()
      WHERE id = ?
    `,
    [device.ipAddress, device.ipCountry, userId],
  );
}

async function mergeUsers(connection: PoolConnection, sourceUserId: string, targetUserId: string) {
  if (sourceUserId === targetUserId) {
    return;
  }

  const sourceUser = await getUserByIdForUpdate(connection, sourceUserId);
  const targetUser = await getUserByIdForUpdate(connection, targetUserId);

  if (!sourceUser || !targetUser) {
    return;
  }

  const mergedFreeDetectionUsed = Math.min(
    FREE_DETECTION_LIMIT,
    sourceUser.freeDetectionUsed + targetUser.freeDetectionUsed,
  );
  const shouldGrantPremium =
    PREMIUM_TIERS.has(sourceUser.tier) || PREMIUM_TIERS.has(targetUser.tier);

  await connection.execute(
    `
      UPDATE users
      SET free_detection_used = ?,
          tier = CASE WHEN ? THEN 'premium' ELSE tier END,
          updated_at = NOW()
      WHERE id = ?
    `,
    [mergedFreeDetectionUsed, shouldGrantPremium, targetUserId],
  );

  await connection.execute(
    `
      UPDATE subscriptions
      SET user_id = ?
      WHERE user_id = ?
    `,
    [targetUserId, sourceUserId],
  );

  await connection.execute(
    `
      UPDATE user_devices
      SET user_id = ?, updated_at = NOW()
      WHERE user_id = ?
    `,
    [targetUserId, sourceUserId],
  );
}

async function createOtpChallenge(
  connection: PoolConnection,
  userId: string,
  userEmail: string,
  purpose: "verify_email" | "reset_password",
) {
  await connection.execute(
    "DELETE FROM email_pending WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL",
    [userId, purpose],
  );

  const code = randomSixDigitCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await connection.execute(
    `
      INSERT INTO email_pending (
        id, purpose, user_id, email, password_sha256,
        otp_code_hash, otp_code_plain, otp_expires_at, otp_sent_at,
        verified_at, consumed_at, expires_at, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NOW(), NULL, NULL, ?, NOW(), NOW())
    `,
    [generateId(), purpose, userId, userEmail, sha256(code), code, expiresAt, expiresAt],
  );

  return code;
}

export async function beginEmailSignupRequest(input: {
  email: string;
  password: string;
}) {
  const email = input.email.trim().toLowerCase();
  const passwordSha256 = sha256(input.password);
  const nickname = email.split("@")[0] || "User";

  return withTransaction(async (connection) => {
    if (await findAuthAccount(connection, "email", { loginIdentifier: email })) {
      throw new Error("EMAIL_ALREADY_REGISTERED");
    }

    const [existingRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT password_sha256, verified_at, otp_expires_at, expires_at, otp_code_plain
        FROM email_pending
        WHERE email = ? AND purpose = 'signup'
        LIMIT 1
        FOR UPDATE
      `,
      [email],
    );
    const existing = existingRows[0];
    const now = Date.now();

    if (
      existing &&
      String(existing.password_sha256) === passwordSha256 &&
      new Date(String(existing.expires_at)).getTime() > now
    ) {
      if (existing.verified_at != null) {
        return {
          email,
          nickname,
          verificationCode: null,
          reusedPending: true,
          registerReadyAfterVerify: true,
        };
      }

      const otpExpiresMs =
        existing.otp_expires_at != null
          ? new Date(String(existing.otp_expires_at)).getTime()
          : 0;
      if (otpExpiresMs > now) {
        const plain =
          existing.otp_code_plain != null ? String(existing.otp_code_plain).trim() : "";
        return {
          email,
          nickname,
          verificationCode: plain.length === 6 ? plain : null,
          reusedPending: true,
          registerReadyAfterVerify: false,
        };
      }
    }

    const code = randomSixDigitCode();
    const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    const rowExpiresAt = new Date(Date.now() + PENDING_SIGNUP_TTL_MS);

    await connection.execute("DELETE FROM email_pending WHERE email = ? AND purpose = 'signup'", [
      email,
    ]);
    await connection.execute(
      `
        INSERT INTO email_pending (
          id, purpose, user_id, email, password_sha256,
          otp_code_hash, otp_code_plain, otp_expires_at, otp_sent_at,
          verified_at, consumed_at, expires_at, created_at, updated_at
        )
        VALUES (?, 'signup', NULL, ?, ?, ?, ?, ?, NOW(), NULL, NULL, ?, NOW(), NOW())
      `,
      [
        generateId(),
        email,
        passwordSha256,
        sha256(code),
        code,
        otpExpiresAt,
        rowExpiresAt,
      ],
    );

    return {
      email,
      nickname,
      verificationCode: code,
      reusedPending: false,
      registerReadyAfterVerify: false,
    };
  });
}

export async function verifyPendingEmailSignupOtp(input: { email: string; code: string }) {
  const email = input.email.trim().toLowerCase();
  const code = input.code.replace(/\s/g, "");

  return withTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, otp_code_hash, otp_expires_at, verified_at
        FROM email_pending
        WHERE email = ? AND purpose = 'signup'
        LIMIT 1
        FOR UPDATE
      `,
      [email],
    );
    const row = rows[0];
    if (!row) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    if (row.verified_at) {
      return;
    }

    const otpExpiresMs =
      row.otp_expires_at != null ? new Date(String(row.otp_expires_at)).getTime() : 0;
    if (!otpExpiresMs || otpExpiresMs < Date.now()) {
      throw new Error("OTP_EXPIRED");
    }
    if (sha256(code) !== String(row.otp_code_hash)) {
      throw new Error("OTP_INCORRECT");
    }

    await connection.execute(
      `
        UPDATE email_pending
        SET verified_at = NOW(),
            otp_code_hash = '',
            otp_code_plain = NULL,
            otp_expires_at = NULL,
            updated_at = NOW()
        WHERE id = ?
      `,
      [String(row.id)],
    );
  });
}

export async function finalizeEmailSignupAfterPendingVerification(input: {
  currentViewerId: string;
  email: string;
  password: string;
  device: DeviceContext;
}) {
  const email = input.email.trim().toLowerCase();
  const passwordSha256 = sha256(input.password);
  const nickname = email.split("@")[0] || "User";

  return withTransaction<AuthUser>(async (connection) => {
    if (await findAuthAccount(connection, "email", { loginIdentifier: email })) {
      throw new Error("EMAIL_ALREADY_REGISTERED");
    }

    const [pendingRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, password_sha256, verified_at, expires_at
        FROM email_pending
        WHERE email = ? AND purpose = 'signup'
        LIMIT 1
        FOR UPDATE
      `,
      [email],
    );
    const pending = pendingRows[0];
    if (!pending || !pending.verified_at) {
      throw new Error("SIGNUP_VERIFY_FIRST");
    }
    if (new Date(String(pending.expires_at)).getTime() < Date.now()) {
      await connection.execute("DELETE FROM email_pending WHERE id = ?", [String(pending.id)]);
      throw new Error("SIGNUP_SESSION_EXPIRED");
    }
    if (String(pending.password_sha256) !== passwordSha256) {
      throw new Error("INVALID_CREDENTIALS");
    }

    const viewer = await getUserByIdForUpdate(connection, input.currentViewerId);
    const userId = viewer?.id || generateId();
    const fromGuest = Boolean(viewer && viewer.userType === "guest");
    const guestGen = fromGuest
      ? await nextGuestUpgradeGeneration(connection, input.device.browserFingerprint)
      : null;

    if (!viewer) {
      await connection.execute(
        `
          INSERT INTO users (
            id, nickname, email, user_type, tier, free_detection_used,
            last_login_ip, last_login_country, last_login_at, email_verified_at,
            created_at, updated_at
          )
          VALUES (?, ?, ?, 'member', 'free', 0, ?, ?, NOW(), NOW(), NOW(), NOW())
        `,
        [userId, nickname, email, input.device.ipAddress, input.device.ipCountry],
      );
    } else {
      await connection.execute(
        `
          UPDATE users
          SET nickname = ?,
              email = ?,
              user_type = 'member',
              last_login_ip = ?,
              last_login_country = ?,
              last_login_at = NOW(),
              email_verified_at = NOW(),
              guest_upgrade_generation = COALESCE(?, guest_upgrade_generation),
              updated_at = NOW()
          WHERE id = ?
        `,
        [
          nickname,
          email,
          input.device.ipAddress,
          input.device.ipCountry,
          guestGen,
          userId,
        ],
      );
    }

    await connection.execute(
      `
        INSERT INTO user_auth_accounts (
          id, user_id, provider, login_identifier, password_sha256, provider_email,
          provider_name, last_login_at, created_at, updated_at
        )
        VALUES (?, ?, 'email', ?, ?, ?, ?, NOW(), NOW(), NOW())
      `,
      [generateId(), userId, email, passwordSha256, email, nickname],
    );

    await upsertDevice(connection, userId, input.device);
    await touchUserLogin(connection, userId, input.device);
    await connection.execute("DELETE FROM email_pending WHERE id = ?", [String(pending.id)]);

    const user = await getUserByIdForUpdate(connection, userId);
    if (!user) {
      throw new Error("USER_CREATION_FAILED");
    }
    return user;
  });
}

export async function loginWithEmail(input: {
  currentViewerId: string;
  email: string;
  password: string;
  device: DeviceContext;
}) {
  const email = input.email.trim().toLowerCase();
  const passwordSha256 = sha256(input.password);

  return withTransaction<AuthUser>(async (connection) => {
    const viewer = await getUserByIdForUpdate(connection, input.currentViewerId);
    const account = await findAuthAccount(connection, "email", {
      loginIdentifier: email,
    });
    const targetUserId = account?.user_id ? String(account.user_id) : viewer?.id || generateId();

    if (!account) {
      const nickname = email.split("@")[0] || email || "User";

      if (!viewer) {
        await connection.execute(
          `
            INSERT INTO users (
              id, nickname, email, user_type, tier, free_detection_used,
              last_login_ip, last_login_country, last_login_at, email_verified_at,
              created_at, updated_at
            )
            VALUES (?, ?, ?, 'member', 'free', 0, ?, ?, NOW(), NOW(), NOW(), NOW())
          `,
          [targetUserId, nickname, email, input.device.ipAddress, input.device.ipCountry],
        );
      } else {
        await connection.execute(
          `
            UPDATE users
            SET nickname = COALESCE(nickname, ?),
                email = ?,
                user_type = 'member',
                last_login_ip = ?,
                last_login_country = ?,
                last_login_at = NOW(),
                email_verified_at = NOW(),
                updated_at = NOW()
            WHERE id = ?
          `,
          [
            nickname,
            email,
            input.device.ipAddress,
            input.device.ipCountry,
            targetUserId,
          ],
        );
      }

      await connection.execute(
        `
          INSERT INTO user_auth_accounts (
            id, user_id, provider, login_identifier, password_sha256, provider_email,
            provider_name, last_login_at, created_at, updated_at
          )
          VALUES (?, ?, 'email', ?, ?, ?, ?, NOW(), NOW(), NOW())
        `,
        [generateId(), targetUserId, email, passwordSha256, email, nickname],
      );
    }

    if (viewer?.userType === "guest" && viewer.id !== targetUserId) {
      await mergeUsers(connection, viewer.id, targetUserId);
    }

    if (account) {
      await connection.execute(
        "UPDATE user_auth_accounts SET last_login_at = NOW(), updated_at = NOW() WHERE id = ?",
        [account.id],
      );
      await connection.execute(
        `
          UPDATE users
          SET user_type = 'member',
              email_verified_at = COALESCE(email_verified_at, NOW()),
              updated_at = NOW()
          WHERE id = ?
        `,
        [targetUserId],
      );
    }
    await upsertDevice(connection, targetUserId, input.device);
    await touchUserLogin(connection, targetUserId, input.device);

    const user = await getUserByIdForUpdate(connection, targetUserId);
    if (!user) {
      throw new Error("USER_NOT_FOUND");
    }
    return user;
  });
}

export async function loginWithGoogle(input: {
  currentViewerId: string;
  providerUid: string;
  email: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  device: DeviceContext;
  rawProfile: Record<string, unknown>;
}) {
  return withTransaction<AuthUser>(async (connection) => {
    const accountByUid = await findAuthAccount(connection, "google", {
      providerUid: input.providerUid,
    });
    const accountByEmail = input.email
      ? await findAuthAccount(connection, "google", { loginIdentifier: input.email.toLowerCase() })
      : null;
    const emailPasswordAccount = input.email
      ? await findAuthAccount(connection, "email", { loginIdentifier: input.email.toLowerCase() })
      : null;
    let targetUserId = accountByUid?.user_id ? String(accountByUid.user_id) : null;
    if (!targetUserId && accountByEmail?.user_id) {
      targetUserId = String(accountByEmail.user_id);
    }
    if (!targetUserId && emailPasswordAccount?.user_id) {
      targetUserId = String(emailPasswordAccount.user_id);
    }

    const viewer = await getUserByIdForUpdate(connection, input.currentViewerId);

    if (!targetUserId) {
      targetUserId = viewer?.id || generateId();
      const fromGuest = Boolean(viewer && viewer.userType === "guest");
      const guestGen = fromGuest
        ? await nextGuestUpgradeGeneration(connection, input.device.browserFingerprint)
        : null;

      if (!viewer) {
        await connection.execute(
          `
            INSERT INTO users (
              id, nickname, email, avatar_url, user_type, tier, free_detection_used,
              last_login_ip, last_login_country, last_login_at, email_verified_at,
              created_at, updated_at
            )
            VALUES (?, ?, ?, ?, 'member', 'free', 0, ?, ?, NOW(), NOW(), NOW(), NOW())
          `,
          [
            targetUserId,
            input.nickname,
            input.email,
            input.avatarUrl,
            input.device.ipAddress,
            input.device.ipCountry,
          ],
        );
      } else {
        await connection.execute(
          `
            UPDATE users
            SET nickname = COALESCE(?, nickname),
                email = COALESCE(?, email),
                avatar_url = COALESCE(?, avatar_url),
                user_type = 'member',
                last_login_ip = ?,
                last_login_country = ?,
                last_login_at = NOW(),
                email_verified_at = COALESCE(email_verified_at, NOW()),
                guest_upgrade_generation = COALESCE(?, guest_upgrade_generation),
                updated_at = NOW()
            WHERE id = ?
          `,
          [
            input.nickname,
            input.email,
            input.avatarUrl,
            input.device.ipAddress,
            input.device.ipCountry,
            guestGen,
            targetUserId,
          ],
        );
      }

      await connection.execute(
        `
          INSERT INTO user_auth_accounts (
            id, user_id, provider, login_identifier, provider_uid, provider_email,
            provider_name, provider_avatar_url, last_login_at, meta, created_at, updated_at
          )
          VALUES (?, ?, 'google', ?, ?, ?, ?, ?, NOW(), ?, NOW(), NOW())
        `,
        [
          generateId(),
          targetUserId,
          input.email,
          input.providerUid,
          input.email,
          input.nickname,
          input.avatarUrl,
          JSON.stringify(input.rawProfile),
        ],
      );
    } else if (viewer?.userType === "guest" && viewer.id !== targetUserId) {
      await mergeUsers(connection, viewer.id, targetUserId);
    }

    await connection.execute(
      `
        INSERT INTO user_auth_accounts (
          id, user_id, provider, login_identifier, provider_uid, provider_email,
          provider_name, provider_avatar_url, last_login_at, meta, created_at, updated_at
        )
        VALUES (?, ?, 'google', ?, ?, ?, ?, ?, NOW(), ?, NOW(), NOW())
        ON DUPLICATE KEY UPDATE
          user_id = VALUES(user_id),
          provider_uid = VALUES(provider_uid),
          provider_email = VALUES(provider_email),
          provider_name = VALUES(provider_name),
          provider_avatar_url = VALUES(provider_avatar_url),
          last_login_at = NOW(),
          meta = VALUES(meta),
          updated_at = NOW()
      `,
      [
        generateId(),
        targetUserId,
        input.email,
        input.providerUid,
        input.email,
        input.nickname,
        input.avatarUrl,
        JSON.stringify(input.rawProfile),
      ],
    );

    await connection.execute(
      `
        UPDATE users
        SET email_verified_at = COALESCE(email_verified_at, NOW()),
            updated_at = NOW()
        WHERE id = ?
      `,
      [targetUserId],
    );
    await connection.execute(
      `
        UPDATE user_auth_accounts
        SET login_identifier = COALESCE(?, login_identifier),
            provider_email = COALESCE(?, provider_email),
            provider_name = COALESCE(?, provider_name),
            provider_avatar_url = COALESCE(?, provider_avatar_url),
            last_login_at = NOW(),
            updated_at = NOW()
        WHERE provider = 'google' AND provider_uid = ?
      `,
      [input.email, input.email, input.nickname, input.avatarUrl, input.providerUid],
    );
    await upsertDevice(connection, targetUserId, input.device);
    await touchUserLogin(connection, targetUserId, input.device);

    const user = await getUserByIdForUpdate(connection, targetUserId);
    if (!user) {
      throw new Error("USER_NOT_FOUND");
    }
    return user;
  });
}

export async function hasEmailPasswordAccount(email: string) {
  const rows = await queryRows<RowDataPacket>(
    `
      SELECT 1 AS ok
      FROM user_auth_accounts
      WHERE provider = 'email' AND login_identifier = ?
      LIMIT 1
    `,
    [email.trim().toLowerCase()],
  );
  return Boolean(rows[0]);
}

export async function verifyEmailWithCode(input: { email: string; code: string }) {
  const email = input.email.trim().toLowerCase();
  const code = input.code.replace(/\s/g, "");

  return withTransaction<AuthUser>(async (connection) => {
    const account = await findAuthAccount(connection, "email", { loginIdentifier: email });
    if (!account) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    const userId = String(account.user_id);
    const [otpRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, otp_code_hash, otp_expires_at, consumed_at
        FROM email_pending
        WHERE user_id = ? AND purpose = 'verify_email' AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId],
    );
    const otp = otpRows[0];
    if (!otp) {
      throw new Error("OTP_MISSING");
    }
    const expiresMs =
      otp.otp_expires_at != null ? new Date(String(otp.otp_expires_at)).getTime() : 0;
    if (!expiresMs || expiresMs < Date.now()) {
      throw new Error("OTP_EXPIRED");
    }
    if (sha256(code) !== String(otp.otp_code_hash)) {
      throw new Error("OTP_INCORRECT");
    }

    await connection.execute(
      `
        UPDATE email_pending
        SET consumed_at = NOW(),
            otp_code_hash = '',
            otp_code_plain = NULL,
            otp_expires_at = NULL,
            updated_at = NOW()
        WHERE id = ?
      `,
      [String(otp.id)],
    );
    await connection.execute(
      "UPDATE users SET email_verified_at = NOW(), updated_at = NOW() WHERE id = ?",
      [userId],
    );

    const updated = await getUserByIdForUpdate(connection, userId);
    if (!updated) {
      throw new Error("USER_NOT_FOUND");
    }
    return updated;
  });
}

export async function resendVerificationEmailOtp(input: { email: string }) {
  const email = input.email.trim().toLowerCase();

  return withTransaction(async (connection) => {
    const account = await findAuthAccount(connection, "email", { loginIdentifier: email });
    if (!account) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    const userId = String(account.user_id);
    const user = await getUserByIdForUpdate(connection, userId);
    if (!user?.email) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    if (user.emailVerified) {
      throw new Error("EMAIL_ALREADY_VERIFIED");
    }

    const [recentRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT created_at
        FROM email_pending
        WHERE user_id = ? AND purpose = 'verify_email'
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId],
    );
    const last = recentRows[0]?.created_at ? new Date(String(recentRows[0].created_at)).getTime() : 0;
    if (last && Date.now() - last < RESEND_COOLDOWN_MS) {
      throw new Error("RESEND_TOO_SOON");
    }

    const code = await createOtpChallenge(connection, userId, user.email, "verify_email");
    return {
      code,
      email: user.email,
      nickname: user.nickname || user.email.split("@")[0] || "User",
    };
  });
}

export async function resendPendingSignupEmailOtp(input: { email: string }) {
  const email = input.email.trim().toLowerCase();

  return withTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, otp_sent_at
        FROM email_pending
        WHERE email = ? AND purpose = 'signup'
        LIMIT 1
        FOR UPDATE
      `,
      [email],
    );
    const row = rows[0];
    if (!row) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    const last = row.otp_sent_at ? new Date(String(row.otp_sent_at)).getTime() : 0;
    if (last && Date.now() - last < RESEND_COOLDOWN_MS) {
      throw new Error("RESEND_TOO_SOON");
    }

    const code = randomSixDigitCode();
    const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    const rowExpiresAt = new Date(Date.now() + PENDING_SIGNUP_TTL_MS);

    await connection.execute(
      `
        UPDATE email_pending
        SET otp_code_hash = ?,
            otp_code_plain = ?,
            otp_expires_at = ?,
            otp_sent_at = NOW(),
            verified_at = NULL,
            expires_at = ?,
            updated_at = NOW()
        WHERE id = ?
      `,
      [sha256(code), code, otpExpiresAt, rowExpiresAt, String(row.id)],
    );

    return {
      code,
      email,
      nickname: email.split("@")[0] || "User",
    };
  });
}

export async function requestPasswordResetOtp(input: { email: string }) {
  const email = input.email.trim().toLowerCase();

  return withTransaction(async (connection) => {
    const account = await findAuthAccount(connection, "email", { loginIdentifier: email });
    const passwordHash = account ? String(account.password_sha256 || "") : "";
    if (!account || !passwordHash) {
      return { code: null, email: null, nickname: null };
    }

    const userId = String(account.user_id);
    const user = await getUserByIdForUpdate(connection, userId);
    if (!user?.email) {
      return { code: null, email: null, nickname: null };
    }

    const [recentRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT created_at
        FROM email_pending
        WHERE user_id = ? AND purpose = 'reset_password'
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId],
    );
    const last = recentRows[0]?.created_at ? new Date(String(recentRows[0].created_at)).getTime() : 0;
    if (last && Date.now() - last < RESEND_COOLDOWN_MS) {
      throw new Error("RESEND_TOO_SOON");
    }

    const code = await createOtpChallenge(connection, userId, user.email, "reset_password");
    return {
      code,
      email: user.email,
      nickname: user.nickname || user.email.split("@")[0] || "User",
    };
  });
}

export async function resetPasswordWithOtp(input: {
  email: string;
  code: string;
  password: string;
}) {
  const email = input.email.trim().toLowerCase();
  const code = input.code.replace(/\s/g, "");
  const passwordSha256 = sha256(input.password);

  return withTransaction(async (connection) => {
    const account = await findAuthAccount(connection, "email", { loginIdentifier: email });
    if (!account) {
      throw new Error("EMAIL_NOT_REGISTERED");
    }
    const userId = String(account.user_id);

    const [otpRows] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, otp_code_hash, otp_expires_at, consumed_at
        FROM email_pending
        WHERE user_id = ? AND purpose = 'reset_password' AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId],
    );
    const otp = otpRows[0];
    if (!otp) {
      throw new Error("OTP_MISSING");
    }
    const expiresMs =
      otp.otp_expires_at != null ? new Date(String(otp.otp_expires_at)).getTime() : 0;
    if (!expiresMs || expiresMs < Date.now()) {
      throw new Error("OTP_EXPIRED");
    }
    if (sha256(code) !== String(otp.otp_code_hash)) {
      throw new Error("OTP_INCORRECT");
    }

    await connection.execute(
      `
        UPDATE email_pending
        SET consumed_at = NOW(),
            otp_code_hash = '',
            otp_code_plain = NULL,
            otp_expires_at = NULL,
            updated_at = NOW()
        WHERE id = ?
      `,
      [String(otp.id)],
    );
    await connection.execute(
      "UPDATE user_auth_accounts SET password_sha256 = ?, updated_at = NOW() WHERE id = ?",
      [passwordSha256, account.id],
    );
    await connection.execute(
      `
        UPDATE users
        SET email_verified_at = COALESCE(email_verified_at, NOW()),
            updated_at = NOW()
        WHERE id = ?
      `,
      [userId],
    );
  });
}

export async function getMemberSessionUser(userId: string) {
  const user = await findUserById(userId);
  if (!user || !["member", "admin"].includes(user.userType)) {
    return null;
  }

  return toSessionUser(user);
}

export function toSessionUser(user: AuthUser) {
  return {
    id: user.id,
    email: user.email,
    name: user.nickname || user.email?.split("@")[0] || "Guest",
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    tier: user.tier,
    userType: user.userType,
    freeDetectionUsed: user.freeDetectionUsed,
    freeDetectionLimit: FREE_DETECTION_LIMIT,
    emailVerified: user.emailVerified ?? false,
    guestUpgradeGeneration: user.guestUpgradeGeneration ?? null,
  };
}

export async function hasPremiumEntitlement(userId: string) {
  const rows = await queryRows<RowDataPacket>(
    `
      SELECT tier, user_type, email_verified_at
      FROM users
      WHERE id = ?
      LIMIT 1
    `,
    [userId],
  );

  return String(rows[0]?.user_type || "guest") !== "guest" &&
    (String(rows[0]?.user_type || "guest") === "admin" || rows[0]?.email_verified_at != null) &&
    PREMIUM_TIERS.has(String(rows[0]?.tier || "free"));
}

export async function grantPremiumEntitlement(input: {
  userId: string;
  plan?: string;
  source?: string;
}) {
  const plan = input.plan?.trim() || "ai_image_detect_pro_test";
  const source = input.source?.trim() || "test_unlock";

  return withTransaction(async (connection) => {
    const [users] = await connection.query<RowDataPacket[]>(
      `
        SELECT id, tier, user_type
        FROM users
        WHERE id = ?
        LIMIT 1
        FOR UPDATE
      `,
      [input.userId],
    );
    const user = users[0];
    if (!user) {
      throw new Error("USER_NOT_FOUND");
    }
    if (String(user.user_type || "guest") === "guest") {
      throw new Error("LOGIN_REQUIRED");
    }

    await connection.execute(
      "UPDATE users SET tier = 'premium', updated_at = NOW() WHERE id = ?",
      [input.userId],
    );
    await connection.execute(
      `
        UPDATE subscriptions
        SET status = 'inactive'
        WHERE user_id = ? AND plan = ? AND status = 'active'
      `,
      [input.userId, plan],
    );

    const subscriptionId = generateId();
    await connection.execute(
      `
        INSERT INTO subscriptions (
          id, user_id, plan, status, provider, provider_sub_id, started_at,
          expires_at, meta, created_at
        )
        VALUES (?, ?, ?, 'active', 'internal_test', ?, NOW(), NULL, ?, NOW())
      `,
      [
        subscriptionId,
        input.userId,
        plan,
        `${input.userId}:${Date.now()}`,
        JSON.stringify({ source }),
      ],
    );

    return {
      userId: input.userId,
      tier: "premium",
      subscriptionId,
      plan,
    };
  });
}

export interface DetectionUsage {
  used: number;
  limit: number;
  remaining: number;
  premium: boolean;
}

function buildUsage(
  row: Pick<AuthUser, "tier" | "userType" | "emailVerified" | "freeDetectionUsed">,
): DetectionUsage {
  const premium =
    row.userType !== "guest" &&
    (row.userType === "admin" || row.emailVerified === true) &&
    PREMIUM_TIERS.has(row.tier);
  const used = Number(row.freeDetectionUsed || 0);
  return {
    used,
    limit: FREE_DETECTION_LIMIT,
    remaining: premium ? FREE_DETECTION_LIMIT : Math.max(0, FREE_DETECTION_LIMIT - used),
    premium,
  };
}

export async function getDetectionUsage(userId: string): Promise<DetectionUsage> {
  const user = await findUserById(userId);
  if (!user) {
    throw new Error("USER_NOT_FOUND");
  }
  return buildUsage(user);
}

export async function consumeDetectionQuota(userId: string): Promise<DetectionUsage> {
  return withTransaction(async (connection) => {
    const user = await getUserByIdForUpdate(connection, userId);
    if (!user) {
      throw new Error("USER_NOT_FOUND");
    }
    if (
      user.userType !== "guest" &&
      (user.userType === "admin" || user.emailVerified === true) &&
      PREMIUM_TIERS.has(user.tier)
    ) {
      return buildUsage(user);
    }
    if (user.freeDetectionUsed >= FREE_DETECTION_LIMIT) {
      throw new Error("FREE_LIMIT_REACHED");
    }

    const [result] = await connection.execute<ResultSetHeader>(
      `
        UPDATE users
        SET free_detection_used = free_detection_used + 1,
            updated_at = NOW()
        WHERE id = ? AND free_detection_used < ?
      `,
      [userId, FREE_DETECTION_LIMIT],
    );
    if (result.affectedRows !== 1) {
      throw new Error("FREE_LIMIT_REACHED");
    }

    return {
      used: user.freeDetectionUsed + 1,
      limit: FREE_DETECTION_LIMIT,
      remaining: Math.max(0, FREE_DETECTION_LIMIT - user.freeDetectionUsed - 1),
      premium: false,
    };
  });
}

export async function resetDetectionUsage(userId: string): Promise<DetectionUsage> {
  await withTransaction(async (connection) => {
    const user = await getUserByIdForUpdate(connection, userId);
    if (!user) {
      throw new Error("USER_NOT_FOUND");
    }

    await connection.execute(
      `
        UPDATE users
        SET free_detection_used = 0,
            updated_at = NOW()
        WHERE id = ?
      `,
      [userId],
    );
  });

  return getDetectionUsage(userId);
}
