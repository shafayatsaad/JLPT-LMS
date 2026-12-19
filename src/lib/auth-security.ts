import { z } from "zod";

const COMMON_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password1",
  "password123",
  "qwerty123",
  "abc12345",
  "admin123",
  "admin1234",
]);

/**
 * Normalizes a phone number into canonical E.164 format (+<country><number>).
 * Collapses accidental Bangladesh trunk zeros after +880 (+88001... -> +8801...)
 * so one SIM card maps cleanly to one canonical identifier.
 */
export function normalizePhoneE164(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim().replace(/[\s().-]+/g, "");
  if (!cleaned) return null;

  if (cleaned.startsWith("00")) {
    cleaned = `+${cleaned.slice(2)}`;
  } else if (!cleaned.startsWith("+")) {
    if (/^01[3-9]\d{8}$/.test(cleaned)) {
      cleaned = `+880${cleaned.slice(1)}`;
    } else {
      cleaned = `+${cleaned}`;
    }
  }

  if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) return null;

  const bdMatch = cleaned.match(/^\+8800(1[3-9]\d{8})$/);
  if (bdMatch) {
    cleaned = `+880${bdMatch[1]}`;
  }

  return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : null;
}

export function validatePasswordStrength(
  password: string,
): { ok: true } | { ok: false; reason: "length" | "complexity" | "common" } {
  if (password.length < 8 || password.length > 128) {
    return { ok: false, reason: "length" };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, reason: "common" };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, reason: "complexity" };
  }
  return { ok: true };
}

export function safeNextPath(value: string | string[] | null | undefined, defaultPath = "/dashboard"): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return defaultPath;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return defaultPath;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return defaultPath;
  }
  try {
    const parsed = new URL(trimmed, "https://local.invalid");
    if (parsed.origin !== "https://local.invalid" || parsed.pathname.startsWith("/auth/")) {
      return defaultPath;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return defaultPath;
  }
}

export function isPhoneVerificationRequired(): boolean {
  if (process.env.AUTH_REQUIRE_PHONE_VERIFICATION === "false") return false;
  return process.env.NEXT_PUBLIC_AUTH_ENABLE_PHONE === "true" || process.env.AUTH_REQUIRE_PHONE_VERIFICATION === "true";
}

export const signupPayloadSchema = z.object({
  identifier: z.string().trim().min(3).max(160),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().max(80).optional().default(""),
  targetLevel: z.enum(["N1", "N2", "N3", "N4", "N5", ""]).optional().default(""),
  uiLanguage: z.enum(["en", "bn"]).optional().default("en"),
  phone: z.string().trim().max(24).optional().default(""),
  redirectTo: z.string().url().optional(),
}).strict();

export const loginPayloadSchema = z.object({
  identifier: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(128),
}).strict();

export const phonePrecheckSchema = z.object({
  phone: z.string().trim().min(8).max(24),
}).strict();

type RateBucketEntry = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucketEntry>();
const MAX_RATE_BUCKET_KEYS = 10_000;

export function checkRateLimit(
  bucket: string,
  key: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  if (rateBuckets.size >= MAX_RATE_BUCKET_KEYS) {
    for (const [entryKey, entry] of rateBuckets) {
      if (entry.resetAt <= now) rateBuckets.delete(entryKey);
      if (rateBuckets.size < MAX_RATE_BUCKET_KEYS / 2) break;
    }
    if (rateBuckets.size >= MAX_RATE_BUCKET_KEYS) {
      rateBuckets.clear();
    }
  }

  const compositeKey = `${bucket}:${key}`;
  const current = rateBuckets.get(compositeKey);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(compositeKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (current.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export function clientIpFromRequest(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}
