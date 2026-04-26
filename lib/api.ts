"use client";

import { getDeviceFingerprint } from "@/lib/client-device";

export interface ApiResponse<T> {
  code: number;
  message: string;
  data: T;
}

export interface AuthUser {
  id: string;
  email: string | null;
  name: string;
  nickname?: string | null;
  avatarUrl?: string | null;
  tier: string;
  userType: string;
  freeDetectionUsed: number;
  freeDetectionLimit: number;
  emailVerified?: boolean;
  guestUpgradeGeneration?: number | null;
}

function buildHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Device-Fingerprint": getDeviceFingerprint(),
  };
}

async function request<T>(
  endpoint: string,
  options?: {
    method?: "GET" | "POST" | "DELETE";
    body?: unknown;
  },
): Promise<ApiResponse<T>> {
  const response = await fetch(`/api${endpoint}`, {
    method: options?.method || "POST",
    headers: buildHeaders(),
    body: options?.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: "same-origin",
  });

  if (!response.ok) {
    let detail = `API Error: ${response.status}`;
    try {
      const errorBody = (await response.json()) as {
        detail?: string;
        error?: string;
        message?: string;
      };
      detail = errorBody.detail || errorBody.message || errorBody.error || detail;
    } catch {
      // ignore malformed error bodies
    }
    throw new Error(detail);
  }

  return response.json();
}

export const api = {
  auth: {
    session: () => request<{ user: AuthUser | null }>("/auth/session", { method: "GET" }),
    login: (data: { email: string; password: string }) =>
      request<{ user: AuthUser }>("/auth/login", { body: data }),
    signupRequest: (data: { email: string; password: string; locale?: string }) =>
      request<{
        sent: boolean;
        reusedPending?: boolean;
        registerReadyAfterVerify?: boolean;
      }>("/auth/signup-request", { body: data }),
    register: (data: { email: string; password: string; locale?: string }) =>
      request<{ user: AuthUser }>("/auth/register", { body: data }),
    verifyEmail: (data: { email: string; code: string }) =>
      request<{ user: AuthUser | null; signupReady?: boolean }>("/auth/verify-email", {
        body: data,
      }),
    resendVerification: (data: { email: string; locale?: string }) =>
      request<{ sent: boolean }>("/auth/resend-verification", { body: data }),
    forgotPassword: (data: { email: string; locale?: string }) =>
      request<{ sent: boolean }>("/auth/forgot-password", { body: data }),
    resetPassword: (data: { email: string; code: string; password: string }) =>
      request<{ success: boolean }>("/auth/reset-password", { body: data }),
    logout: () => request<{ success: boolean }>("/auth/logout", { body: {} }),
  },
  subscription: {
    unlockTrial: (data?: { source?: string; plan?: string }) =>
      request<{ unlocked: boolean; tier: string; plan?: string }>("/subscription/unlock", {
        body: data || {},
      }),
    getUnlockStatus: () =>
      request<{ unlocked: boolean; tier: string }>("/subscription/unlock", { method: "GET" }),
  },
};
