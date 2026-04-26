"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { api, type AuthUser } from "@/lib/api";

interface AuthContextValue {
  user: AuthUser | null;
  isLoggedIn: boolean;
  modalOpen: boolean;
  modalTab: "login" | "register";
  openModal: (tab?: "login" | "register") => void;
  closeModal: () => void;
  refreshSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  requestSignupVerification: (
    email: string,
    password: string,
    locale?: string,
  ) => Promise<{
    sent: boolean;
    reusedPending?: boolean;
    registerReadyAfterVerify?: boolean;
  }>;
  register: (email: string, password: string, locale?: string) => Promise<void>;
  verifyEmail: (email: string, code: string) => Promise<{ signupReady: boolean }>;
  resendVerification: (email: string, locale?: string) => Promise<void>;
  forgotPassword: (email: string, locale?: string) => Promise<void>;
  resetPassword: (email: string, code: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<"login" | "register">("login");

  const refreshSession = useCallback(async () => {
    const response = await api.auth.session();
    setUser(response.data.user);
  }, []);

  useEffect(() => {
    let active = true;

    void api.auth
      .session()
      .then((response) => {
        if (active) {
          setUser(response.data.user);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const openModal = useCallback((tab: "login" | "register" = "login") => {
    setModalTab(tab);
    setModalOpen(true);
  }, []);

  const closeModal = useCallback(() => setModalOpen(false), []);

  const login = useCallback(async (email: string, password: string) => {
    const response = await api.auth.login({ email, password });
    setUser(response.data.user);
    setModalOpen(false);
  }, []);

  const requestSignupVerification = useCallback(
    async (email: string, password: string, locale?: string) => {
      const response = await api.auth.signupRequest({ email, password, locale });
      return response.data;
    },
    [],
  );

  const register = useCallback(async (email: string, password: string, locale?: string) => {
    const response = await api.auth.register({ email, password, locale });
    setUser(response.data.user);
    setModalOpen(false);
  }, []);

  const verifyEmail = useCallback(async (email: string, code: string) => {
    const response = await api.auth.verifyEmail({ email, code });
    if (response.data.user) {
      setUser(response.data.user);
      setModalOpen(false);
    }
    return { signupReady: Boolean(response.data.signupReady) };
  }, []);

  const resendVerification = useCallback(async (email: string, locale?: string) => {
    await api.auth.resendVerification({ email, locale });
  }, []);

  const forgotPassword = useCallback(async (email: string, locale?: string) => {
    await api.auth.forgotPassword({ email, locale });
  }, []);

  const resetPassword = useCallback(async (email: string, code: string, password: string) => {
    await api.auth.resetPassword({ email, code, password });
  }, []);

  const logout = useCallback(async () => {
    await api.auth.logout().catch(() => undefined);
    try {
      const response = await api.auth.session();
      setUser(response.data.user);
    } catch {
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoggedIn:
        Boolean(user) &&
        user?.userType !== "guest" &&
        (user?.userType === "admin" || user?.emailVerified === true),
      modalOpen,
      modalTab,
      openModal,
      closeModal,
      refreshSession,
      login,
      requestSignupVerification,
      register,
      verifyEmail,
      resendVerification,
      forgotPassword,
      resetPassword,
      logout,
    }),
    [
      closeModal,
      forgotPassword,
      login,
      logout,
      modalOpen,
      modalTab,
      openModal,
      refreshSession,
      register,
      requestSignupVerification,
      resendVerification,
      resetPassword,
      user,
      verifyEmail,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return context;
}
