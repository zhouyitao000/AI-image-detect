"use client";

import type * as React from "react";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, Hash, Loader2, Lock, Mail, X } from "lucide-react";

import { useAuth } from "@/contexts/auth-context";

type AuthView = "main" | "verify" | "forgot" | "reset";

function authErrorMessage(error: unknown) {
  if (!(error instanceof Error)) {
    return "Something went wrong.";
  }

  switch (error.message.trim()) {
    case "EMAIL_ALREADY_REGISTERED":
      return "This email is already registered.";
    case "EMAIL_NOT_REGISTERED":
      return "This email is not registered.";
    case "OTP_EXPIRED":
      return "Verification code expired.";
    case "OTP_INCORRECT":
      return "Incorrect verification code.";
    case "OTP_MISSING":
      return "Request a verification code first.";
    case "SIGNUP_VERIFY_FIRST":
      return "Complete email verification first.";
    case "SIGNUP_SESSION_EXPIRED":
      return "This signup session expired. Please register again.";
    case "INVALID_CREDENTIALS":
      return "Incorrect email or password.";
    case "EMAIL_NOT_VERIFIED":
      return "Verify your email before logging in.";
    case "RESEND_TOO_SOON":
      return "Please wait before requesting another code.";
    case "Password too short":
      return "Password must be at least 6 characters.";
    default:
      return error.message || "Something went wrong.";
  }
}

function locale() {
  if (typeof navigator === "undefined") {
    return "en";
  }
  return navigator.language || "en";
}

export default function AuthModal() {
  const {
    modalOpen,
    modalTab,
    closeModal,
    login,
    requestSignupVerification,
    register,
    verifyEmail,
    resendVerification,
    forgotPassword,
    resetPassword,
  } = useAuth();

  const [tab, setTab] = useState<"login" | "register">(modalTab);
  const [view, setView] = useState<AuthView>("main");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [resendSec, setResendSec] = useState(0);
  const [signupOtpReused, setSignupOtpReused] = useState(false);
  const [googleHref, setGoogleHref] = useState("/api/v1/auth/social/google?next=%2F&hl=en");

  useEffect(() => {
    setTab(modalTab);
  }, [modalTab]);

  useEffect(() => {
    if (!modalOpen) {
      return;
    }

    const nextPath = `${window.location.pathname}${window.location.search}`;
    const params = new URLSearchParams();
    params.set("next", nextPath);
    params.set("hl", locale().startsWith("zh") ? "zh-CN" : locale().startsWith("ja") ? "ja" : "en");
    setGoogleHref(`/api/v1/auth/social/google?${params.toString()}`);
    setView("main");
    setEmail("");
    setPassword("");
    setVerifyCode("");
    setResetPasswordValue("");
    setAgreed(false);
    setError("");
    setLoading(false);
    setResendSec(0);
    setSignupOtpReused(false);
  }, [modalOpen]);

  useEffect(() => {
    if (resendSec <= 0) {
      return;
    }

    const timer = window.setInterval(() => {
      setResendSec((seconds) => (seconds <= 1 ? 0 : seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSec]);

  useEffect(() => {
    if (!modalOpen) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeModal();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeModal, modalOpen]);

  if (!modalOpen) {
    return null;
  }

  function goMain() {
    setView("main");
    setError("");
    setSignupOtpReused(false);
  }

  async function handleMainSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");

    if (!email.trim()) {
      setError(tab === "login" ? "Enter any account name." : "Enter your email.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }
    if (tab === "register" && password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (tab === "register" && !agreed) {
      setError("Confirm that you agree before creating an account.");
      return;
    }

    setLoading(true);
    try {
      if (tab === "login") {
        try {
          await login(email, password);
        } catch (caughtError) {
          if (caughtError instanceof Error && caughtError.message === "EMAIL_NOT_VERIFIED") {
            setView("verify");
            setVerifyCode("");
            setResendSec(0);
            setSignupOtpReused(false);
            setError("");
          } else {
            throw caughtError;
          }
        }
      } else {
        const result = await requestSignupVerification(email, password, locale());
        if (result.registerReadyAfterVerify) {
          await register(email, password, locale());
        } else {
          setSignupOtpReused(Boolean(result.reusedPending));
          setView("verify");
          setVerifyCode("");
          setResendSec(0);
        }
      }
    } catch (caughtError) {
      setError(authErrorMessage(caughtError));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifySubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");

    if (!verifyCode.trim()) {
      setError("Enter the verification code.");
      return;
    }
    if (!email.trim()) {
      setError("Go back and enter your email again.");
      return;
    }

    setLoading(true);
    try {
      const { signupReady } = await verifyEmail(email, verifyCode.trim());
      if (signupReady) {
        await register(email, password, locale());
      }
    } catch (caughtError) {
      setError(authErrorMessage(caughtError));
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (resendSec > 0 || loading) {
      return;
    }

    setError("");
    setLoading(true);
    try {
      await resendVerification(email, locale());
      setResendSec(60);
    } catch (caughtError) {
      setError(authErrorMessage(caughtError));
      if (caughtError instanceof Error && caughtError.message === "RESEND_TOO_SOON") {
        setResendSec(60);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");

    if (!email.trim()) {
      setError("Enter the email address you used to register.");
      return;
    }

    setLoading(true);
    try {
      await forgotPassword(email, locale());
      setView("reset");
      setVerifyCode("");
      setResetPasswordValue("");
    } catch (caughtError) {
      setError(authErrorMessage(caughtError));
    } finally {
      setLoading(false);
    }
  }

  async function handleResetSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");

    if (!verifyCode.trim()) {
      setError("Enter the reset code.");
      return;
    }
    if (!resetPasswordValue) {
      setError("Enter a new password.");
      return;
    }
    if (resetPasswordValue.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setLoading(true);
    try {
      await resetPassword(email, verifyCode.trim(), resetPasswordValue);
      setView("main");
      setTab("login");
      setPassword("");
      setVerifyCode("");
      setResetPasswordValue("");
      setError("");
    } catch (caughtError) {
      setError(authErrorMessage(caughtError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[#020617]/70 px-4 py-6 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-lg border border-[#dbe3ef] bg-white p-6 text-[#111827] shadow-2xl sm:p-7">
        <button
          type="button"
          onClick={closeModal}
          className="absolute right-4 top-4 rounded-md p-2 text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#111827]"
          aria-label="Close"
        >
          <X size={18} aria-hidden />
        </button>

        <div className="pr-10">
          <p className="text-sm font-semibold uppercase tracking-normal text-[#64748b]">
            AI Image Detect
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-normal text-[#111827]">
            {view === "verify"
              ? "Verify your email"
              : view === "forgot"
                ? "Reset password"
                : view === "reset"
                  ? "Set a new password"
                  : "Account access"}
          </h2>
        </div>

        {view === "main" ? (
          <>
            <a
              href={googleHref}
              className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-lg border border-[#dbe3ef] bg-white px-4 text-sm font-semibold text-[#111827] transition hover:bg-[#f8fafc]"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full border border-[#dbe3ef] text-xs font-bold">
                G
              </span>
              Continue with Google
            </a>

            <div className="mt-5 grid grid-cols-2 rounded-lg border border-[#dbe3ef] bg-[#f8fafc] p-1">
              {(["login", "register"] as const).map((nextTab) => (
                <button
                  key={nextTab}
                  type="button"
                  onClick={() => {
                    setTab(nextTab);
                    setError("");
                  }}
                  className={`min-h-10 rounded-md text-sm font-semibold transition ${
                    tab === nextTab
                      ? "bg-white text-[#111827] shadow-sm"
                      : "text-[#64748b] hover:text-[#111827]"
                  }`}
                >
                  {nextTab === "login" ? "Log in" : "Register"}
                </button>
              ))}
            </div>

            <form onSubmit={handleMainSubmit} className="mt-5 grid gap-4">
              <InputField
                icon={<Mail size={17} aria-hidden />}
                label={tab === "login" ? "Account" : "Email"}
                type={tab === "login" ? "text" : "email"}
                value={email}
                autoComplete={tab === "login" ? "username" : "email"}
                placeholder={tab === "login" ? "Any account name" : "you@example.com"}
                onChange={setEmail}
              />
              <InputField
                icon={<Lock size={17} aria-hidden />}
                label="Password"
                type="password"
                value={password}
                autoComplete={tab === "login" ? "current-password" : "new-password"}
                placeholder={tab === "login" ? "Any password" : "At least 6 characters"}
                onChange={setPassword}
              />

              {tab === "login" ? (
                <button
                  type="button"
                  onClick={() => {
                    setView("forgot");
                    setError("");
                  }}
                  className="-mt-1 justify-self-end text-sm font-semibold text-[#2563eb] hover:text-[#1d4ed8]"
                >
                  Forgot password?
                </button>
              ) : (
                <label className="flex items-start gap-3 rounded-lg border border-[#dbe3ef] bg-[#f8fafc] p-3 text-sm text-[#475569]">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={agreed}
                    onClick={() => setAgreed((value) => !value)}
                    className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border transition ${
                      agreed
                        ? "border-[#111827] bg-[#111827] text-white"
                        : "border-[#cbd5e1] bg-white text-transparent"
                    }`}
                  >
                    <Check size={13} strokeWidth={3} aria-hidden />
                  </button>
                  <span>I agree to create an account for saving usage and payment status.</span>
                </label>
              )}

              {error ? <p className="text-sm font-medium text-[#b91c1c]">{error}</p> : null}

              <SubmitButton loading={loading} disabled={loading || (tab === "register" && !agreed)}>
                {tab === "login" ? "Log in" : "Register"}
              </SubmitButton>
            </form>
          </>
        ) : null}

        {view === "verify" ? (
          <form onSubmit={handleVerifySubmit} className="mt-6 grid gap-4">
            <BackButton onClick={goMain}>Back</BackButton>
            <p className="text-sm leading-6 text-[#64748b]">
              {signupOtpReused
                ? `Use the verification code already sent to ${email}.`
                : `We sent a 6-digit verification code to ${email}.`}
            </p>
            <InputField
              icon={<Hash size={17} aria-hidden />}
              label="Verification code"
              type="text"
              value={verifyCode}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              onChange={(value) => setVerifyCode(value.replace(/\D/g, "").slice(0, 8))}
            />
            {error ? <p className="text-sm font-medium text-[#b91c1c]">{error}</p> : null}
            <SubmitButton loading={loading} disabled={loading}>
              Verify
            </SubmitButton>
            <button
              type="button"
              disabled={resendSec > 0 || loading}
              onClick={() => void handleResend()}
              className="text-sm font-semibold text-[#2563eb] disabled:text-[#94a3b8]"
            >
              {resendSec > 0 ? `Resend in ${resendSec}s` : "Resend code"}
            </button>
          </form>
        ) : null}

        {view === "forgot" ? (
          <form onSubmit={handleForgotSubmit} className="mt-6 grid gap-4">
            <BackButton onClick={goMain}>Back to login</BackButton>
            <p className="text-sm leading-6 text-[#64748b]">
              Enter your email and we will send a password reset code.
            </p>
            <InputField
              icon={<Mail size={17} aria-hidden />}
              label="Email"
              type="email"
              value={email}
              autoComplete="email"
              placeholder="you@example.com"
              onChange={setEmail}
            />
            {error ? <p className="text-sm font-medium text-[#b91c1c]">{error}</p> : null}
            <SubmitButton loading={loading} disabled={loading}>
              Send reset code
            </SubmitButton>
          </form>
        ) : null}

        {view === "reset" ? (
          <form onSubmit={handleResetSubmit} className="mt-6 grid gap-4">
            <BackButton onClick={() => setView("forgot")}>Back</BackButton>
            <p className="text-sm leading-6 text-[#64748b]">
              Enter the reset code sent to {email || "your email"} and choose a new password.
            </p>
            <InputField
              icon={<Hash size={17} aria-hidden />}
              label="Reset code"
              type="text"
              value={verifyCode}
              inputMode="numeric"
              placeholder="000000"
              onChange={(value) => setVerifyCode(value.replace(/\D/g, "").slice(0, 8))}
            />
            <InputField
              icon={<Lock size={17} aria-hidden />}
              label="New password"
              type="password"
              value={resetPasswordValue}
              autoComplete="new-password"
              placeholder="At least 6 characters"
              onChange={setResetPasswordValue}
            />
            {error ? <p className="text-sm font-medium text-[#b91c1c]">{error}</p> : null}
            <SubmitButton loading={loading} disabled={loading}>
              Update password
            </SubmitButton>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function BackButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-[#64748b] transition hover:text-[#111827]"
    >
      <ArrowLeft size={16} aria-hidden />
      {children}
    </button>
  );
}

function SubmitButton({
  children,
  disabled,
  loading,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#111827] px-5 text-sm font-bold text-white transition hover:bg-[#020617] disabled:bg-[#cbd5e1] disabled:text-[#64748b]"
    >
      {loading ? <Loader2 className="animate-spin" size={17} aria-hidden /> : null}
      {children}
    </button>
  );
}

function InputField({
  icon,
  label,
  value,
  onChange,
  type,
  placeholder,
  autoComplete,
  inputMode,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type: string;
  placeholder?: string;
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-xs font-semibold uppercase tracking-normal text-[#64748b]">{label}</span>
      <span className="relative block">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94a3b8]">
          {icon}
        </span>
        <input
          type={type}
          value={value}
          inputMode={inputMode}
          autoComplete={autoComplete}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-12 w-full rounded-lg border border-[#dbe3ef] bg-white pl-10 pr-4 text-sm font-medium text-[#111827] outline-none transition placeholder:text-[#94a3b8] focus:border-[#111827] focus:ring-2 focus:ring-[#111827]/10"
        />
      </span>
    </label>
  );
}
