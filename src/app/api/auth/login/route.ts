import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/auth-step-up";
import {
  checkRateLimit,
  clientIpFromRequest,
  loginPayloadSchema,
  normalizePhoneE164,
} from "@/lib/auth-security";

export const runtime = "nodejs";

function json(status: number, body: Record<string, unknown>, extraHeaders?: Record<string, string>) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", ...(extraHeaders ?? {}) },
  });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return json(403, { error: "Request origin rejected." });
  }

  const clientIp = clientIpFromRequest(request);
  const ipLimit = checkRateLimit("auth-login-ip", clientIp, 25, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    return json(
      429,
      { error: "Too many sign-in attempts. Wait a few minutes before trying again." },
      { "Retry-After": String(ipLimit.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2048) {
      return json(413, { error: "Request payload too large." });
    }
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "Invalid sign-in payload." });
  }

  const parsed = loginPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return json(400, { error: "Invalid sign-in payload." });
  }

  const phoneEnabled = process.env.NEXT_PUBLIC_AUTH_ENABLE_PHONE === "true";
  const rawIdentifier = parsed.data.identifier.trim();
  const isEmail = rawIdentifier.includes("@");
  const normalizedIdentifier = isEmail
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier)
      ? rawIdentifier.toLowerCase()
      : null
    : phoneEnabled
      ? normalizePhoneE164(rawIdentifier)
      : null;

  if (!normalizedIdentifier) {
    return json(400, {
      error: phoneEnabled
        ? "Enter a valid email address or international mobile number."
        : "Enter a valid email address.",
    });
  }

  const accountLimit = checkRateLimit("auth-login-account", `${clientIp}:${normalizedIdentifier}`, 10, 15 * 60 * 1000);
  if (!accountLimit.allowed) {
    return json(
      429,
      { error: "Too many sign-in attempts for this account. Please wait a few minutes." },
      { "Retry-After": String(accountLimit.retryAfterSeconds) },
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return json(503, { error: "Authentication service is unavailable." });
  }

  const result = isEmail
    ? await supabase.auth.signInWithPassword({ email: normalizedIdentifier, password: parsed.data.password })
    : await supabase.auth.signInWithPassword({ phone: normalizedIdentifier, password: parsed.data.password });

  if (result.error || !result.data.session) {
    return json(401, { error: "Invalid login credentials" });
  }

  return json(200, { ok: true });
}
