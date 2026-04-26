"use client";

const DEVICE_FINGERPRINT_KEY = "aid_device_fingerprint";

export function getDeviceFingerprint() {
  if (typeof window === "undefined") {
    return "server";
  }

  const existing = window.localStorage.getItem(DEVICE_FINGERPRINT_KEY);
  if (existing) {
    return existing;
  }

  const source = [
    navigator.userAgent,
    navigator.language,
    navigator.platform,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    String(window.screen.width),
    String(window.screen.height),
    String(navigator.hardwareConcurrency || 0),
  ].join("|");

  let hash = 0;
  for (let index = 0; index < source.length; index += 1) {
    hash = (hash << 5) - hash + source.charCodeAt(index);
    hash |= 0;
  }

  const fingerprint = `fp_${Math.abs(hash).toString(36)}_${source.length.toString(36)}`;
  window.localStorage.setItem(DEVICE_FINGERPRINT_KEY, fingerprint);
  return fingerprint;
}
