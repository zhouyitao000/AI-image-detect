type MailLocale = "en" | "zh" | "ja";

function envUnquoted(key: string): string | undefined {
  const raw = process.env[key]?.trim();
  if (!raw) {
    return undefined;
  }
  if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function resolveLocale(locale: string): MailLocale {
  if (locale.startsWith("zh")) {
    return "zh";
  }
  if (locale.startsWith("ja")) {
    return "ja";
  }
  return "en";
}

function shouldLogEmailToConsoleOnly() {
  const value = process.env.EMAIL_LOG_TO_CONSOLE?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function isSendGridConfigured() {
  return Boolean(envUnquoted("SENDGRID_API_KEY"));
}

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST?.trim());
}

function verificationSubject(locale: MailLocale) {
  if (envUnquoted("EMAIL_VERIFICATION_SUBJECT")) {
    return envUnquoted("EMAIL_VERIFICATION_SUBJECT") as string;
  }
  if (locale === "zh") {
    return "验证你的邮箱 - AI Image Detect";
  }
  if (locale === "ja") {
    return "メールアドレスの確認 - AI Image Detect";
  }
  return "Verify your email - AI Image Detect";
}

function resetSubject(locale: MailLocale) {
  if (envUnquoted("EMAIL_PASSWORD_RESET_SUBJECT")) {
    return envUnquoted("EMAIL_PASSWORD_RESET_SUBJECT") as string;
  }
  if (locale === "zh") {
    return "重置你的密码 - AI Image Detect";
  }
  if (locale === "ja") {
    return "パスワードをリセット - AI Image Detect";
  }
  return "Reset your password - AI Image Detect";
}

function buildHtml(input: { username: string; code: string; kind: "verify" | "reset"; locale: MailLocale }) {
  const title =
    input.kind === "verify"
      ? input.locale === "zh"
        ? "邮箱验证码"
        : input.locale === "ja"
          ? "確認コード"
          : "Email verification code"
      : input.locale === "zh"
        ? "密码重置验证码"
        : input.locale === "ja"
          ? "パスワード再設定コード"
          : "Password reset code";
  const hint =
    input.locale === "zh"
      ? "验证码 10 分钟内有效。"
      : input.locale === "ja"
        ? "このコードは10分間有効です。"
        : "This code expires in 10 minutes.";

  return `
    <div style="font-family:Inter,Arial,sans-serif;line-height:1.6;color:#111827">
      <h1 style="font-size:20px;margin:0 0 12px">${title}</h1>
      <p style="margin:0 0 16px">Hi ${input.username},</p>
      <p style="margin:0 0 16px">${hint}</p>
      <div style="font-size:28px;font-weight:700;letter-spacing:6px;background:#f3f4f6;border-radius:8px;padding:14px 18px;display:inline-block">${input.code}</div>
    </div>
  `;
}

async function sendViaSendGrid(input: { to: string; subject: string; html: string }) {
  const apiKey = envUnquoted("SENDGRID_API_KEY");
  const fromEmail = envUnquoted("SENDGRID_FROM_EMAIL");
  if (!apiKey || !fromEmail) {
    console.error("[mail] SendGrid requires SENDGRID_API_KEY and SENDGRID_FROM_EMAIL.");
    return false;
  }

  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: input.to }] }],
      from: { email: fromEmail, name: envUnquoted("SENDGRID_FROM_NAME") || "AI Image Detect" },
      subject: input.subject,
      content: [{ type: "text/html", value: input.html }],
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`SendGrid HTTP ${response.status}: ${detail.slice(0, 500)}`);
  }

  return true;
}

async function sendMail(input: { to: string; subject: string; html: string }) {
  if (shouldLogEmailToConsoleOnly()) {
    const six = input.html.match(/\b(\d{6})\b/);
    console.info("[mail][EMAIL_LOG_TO_CONSOLE] skip real send; to=%s", input.to);
    console.info("[mail][EMAIL_LOG_TO_CONSOLE] subject=%s", input.subject);
    if (six) {
      console.info("[mail][EMAIL_LOG_TO_CONSOLE] OTP (6-digit)=%s", six[1]);
    }
    return;
  }

  if (isSendGridConfigured()) {
    await sendViaSendGrid(input);
    return;
  }

  if (!isSmtpConfigured()) {
    console.warn("[mail] No SendGrid or SMTP configured. Skipping send to", input.to);
    console.warn("[mail] Subject:", input.subject);
    const six = input.html.match(/\b(\d{6})\b/);
    if (six) {
      console.warn("[mail] OTP (6-digit):", six[1]);
    }
    return;
  }

  const nodemailer = (await import("nodemailer")).default;
  const port = Number(process.env.SMTP_PORT || "587");
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth:
      process.env.SMTP_USER || process.env.SMTP_PASS
        ? {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
          }
        : undefined,
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "noreply@localhost",
    to: input.to,
    subject: input.subject,
    html: input.html,
  });
}

export async function sendVerificationEmail(input: {
  to: string;
  username: string;
  code: string;
  locale: string;
}) {
  const locale = resolveLocale(input.locale);
  await sendMail({
    to: input.to,
    subject: verificationSubject(locale),
    html: buildHtml({ ...input, kind: "verify", locale }),
  });
}

export async function sendPasswordResetEmail(input: {
  to: string;
  username: string;
  code: string;
  locale: string;
}) {
  const locale = resolveLocale(input.locale);
  await sendMail({
    to: input.to,
    subject: resetSubject(locale),
    html: buildHtml({ ...input, kind: "reset", locale }),
  });
}
