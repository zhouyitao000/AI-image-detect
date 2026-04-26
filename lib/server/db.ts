import mysql, {
  type ExecuteValues,
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";

const SCHEMA_INIT_VERSION = 1;

declare global {
  var __aiImageDetectMysqlPool: Pool | undefined;
  var __aiImageDetectSchemaInit: Promise<void> | undefined;
  var __aiImageDetectSchemaInitVersion: number | undefined;
}

function getPool() {
  if (!globalThis.__aiImageDetectMysqlPool) {
    globalThis.__aiImageDetectMysqlPool = mysql.createPool({
      host: process.env.MYSQL_HOST || "127.0.0.1",
      port: Number(process.env.MYSQL_PORT || "3306"),
      user: process.env.MYSQL_USER || "root",
      password: process.env.MYSQL_PASSWORD || "",
      database: process.env.MYSQL_DATABASE || "ai_image_detect",
      connectionLimit: 10,
      charset: "utf8mb4",
    });
  }

  return globalThis.__aiImageDetectMysqlPool;
}

async function safeExecute(connection: PoolConnection, sql: string) {
  try {
    await connection.query(sql);
  } catch (error) {
    const err = error as { errno?: number; message?: string };
    if ([1060, 1061, 1091, 1826].includes(err.errno || 0)) {
      return;
    }
    if (/(Duplicate column|Duplicate key name|already exists|check that column\/key exists)/i.test(err.message || "")) {
      return;
    }
    throw error;
  }
}

async function initSchema() {
  const connection = await getPool().getConnection();

  try {
    await connection.query("SET NAMES utf8mb4");

    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(32) PRIMARY KEY,
        nickname VARCHAR(100) NULL,
        email VARCHAR(255) NULL UNIQUE,
        avatar_url VARCHAR(500) NULL,
        user_type VARCHAR(20) NOT NULL DEFAULT 'guest',
        tier VARCHAR(20) NOT NULL DEFAULT 'free',
        free_detection_used INT NOT NULL DEFAULT 0,
        last_login_ip VARCHAR(64) NULL,
        last_login_country VARCHAR(100) NULL,
        last_login_at DATETIME NULL,
        email_verified_at DATETIME NULL,
        guest_upgrade_generation INT NULL,
        meta JSON NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_type (user_type),
        INDEX idx_user_tier (tier),
        INDEX idx_user_last_login_at (last_login_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await safeExecute(connection, "ALTER TABLE users ADD COLUMN free_detection_used INT NOT NULL DEFAULT 0");
    await safeExecute(connection, "ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL");
    await safeExecute(connection, "ALTER TABLE users ADD COLUMN guest_upgrade_generation INT NULL");
    await safeExecute(connection, "CREATE INDEX idx_user_tier ON users (tier)");

    await connection.query(`
      CREATE TABLE IF NOT EXISTS user_auth_accounts (
        id VARCHAR(32) PRIMARY KEY,
        user_id VARCHAR(32) NOT NULL,
        provider VARCHAR(20) NOT NULL,
        login_identifier VARCHAR(255) NULL,
        provider_uid VARCHAR(255) NULL,
        password_sha256 VARCHAR(64) NULL,
        provider_email VARCHAR(255) NULL,
        provider_name VARCHAR(100) NULL,
        provider_avatar_url VARCHAR(500) NULL,
        last_login_at DATETIME NULL,
        meta JSON NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_auth_user (user_id),
        INDEX idx_auth_provider (provider),
        INDEX idx_auth_identifier (login_identifier),
        INDEX idx_auth_provider_uid (provider_uid),
        UNIQUE KEY uniq_auth_provider_identifier (provider, login_identifier),
        UNIQUE KEY uniq_auth_provider_uid (provider, provider_uid),
        CONSTRAINT fk_auth_accounts_user FOREIGN KEY (user_id) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS user_devices (
        id VARCHAR(32) PRIMARY KEY,
        user_id VARCHAR(32) NOT NULL,
        browser_fingerprint VARCHAR(255) NOT NULL,
        user_agent VARCHAR(1000) NULL,
        ip_address VARCHAR(64) NULL,
        ip_country VARCHAR(100) NULL,
        first_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        meta JSON NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_device_fingerprint (browser_fingerprint),
        INDEX idx_device_user (user_id),
        INDEX idx_device_last_seen (last_seen_at),
        CONSTRAINT fk_user_devices_user FOREIGN KEY (user_id) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS device_visitor_stats (
        browser_fingerprint VARCHAR(255) NOT NULL PRIMARY KEY,
        guest_to_member_count INT NOT NULL DEFAULT 0,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS email_pending (
        id VARCHAR(32) PRIMARY KEY,
        purpose VARCHAR(32) NOT NULL DEFAULT 'signup',
        user_id VARCHAR(32) NULL,
        email VARCHAR(255) NULL,
        password_sha256 VARCHAR(64) NULL,
        otp_code_hash VARCHAR(64) NOT NULL,
        otp_code_plain VARCHAR(6) NULL,
        otp_expires_at DATETIME NULL,
        otp_sent_at DATETIME NOT NULL,
        verified_at DATETIME NULL,
        consumed_at DATETIME NULL,
        expires_at DATETIME NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_email_pending_expires (expires_at),
        INDEX idx_email_pending_user_purpose (user_id, purpose, consumed_at),
        INDEX idx_email_pending_signup_email (email, purpose),
        CONSTRAINT fk_email_pending_user FOREIGN KEY (user_id) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id VARCHAR(32) PRIMARY KEY,
        user_id VARCHAR(32) NOT NULL,
        plan VARCHAR(50) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        provider VARCHAR(50) NULL,
        provider_sub_id VARCHAR(255) NULL,
        started_at DATETIME NULL,
        expires_at DATETIME NULL,
        meta JSON NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_sub_user (user_id),
        INDEX idx_sub_status (status),
        CONSTRAINT fk_subscriptions_user FOREIGN KEY (user_id) REFERENCES users(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } finally {
    connection.release();
  }
}

export async function ensureSchema() {
  if (
    !globalThis.__aiImageDetectSchemaInit ||
    globalThis.__aiImageDetectSchemaInitVersion !== SCHEMA_INIT_VERSION
  ) {
    globalThis.__aiImageDetectSchemaInitVersion = SCHEMA_INIT_VERSION;
    globalThis.__aiImageDetectSchemaInit = initSchema();
  }

  await globalThis.__aiImageDetectSchemaInit;
}

export async function queryRows<T extends RowDataPacket = RowDataPacket>(
  sql: string,
  params: unknown[] = [],
) {
  await ensureSchema();
  const [rows] = await getPool().query<T[]>(sql, params);
  return rows;
}

export async function execute(sql: string, params: ExecuteValues[] = []) {
  await ensureSchema();
  const [result] = await getPool().execute<ResultSetHeader>(sql, params);
  return result;
}

export function isDatabaseUnavailableError(error: unknown) {
  const databaseError = error as { code?: string; errno?: number };

  return (
    databaseError.code === "ECONNREFUSED" ||
    databaseError.code === "ENOTFOUND" ||
    databaseError.code === "ETIMEDOUT" ||
    databaseError.code === "PROTOCOL_CONNECTION_LOST" ||
    databaseError.errno === -61
  );
}

export async function withTransaction<T>(
  work: (connection: PoolConnection) => Promise<T>,
) {
  await ensureSchema();
  const connection = await getPool().getConnection();

  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
