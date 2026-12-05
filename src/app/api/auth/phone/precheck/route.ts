import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/auth-step-up";
import {
  checkRateLimit,
  clientIpFromRequest,
  normalizePhoneE164,
  phonePrecheckSchema,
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

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return json(503, { error: "Authentication service is unavailable." });
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return json(401, { error: "Sign in before verifying your mobile number." });
  }

  const clientIp = clientIpFromRequest(request);
  const limit = checkRateLimit("auth-phone-precheck", `${user.id}:${clientIp}`, 10, 15 * 60 * 1000);
  if (!limit.allowed) {
    return json(
      429,
      { error: "Too many verification attempts. Please wait a few minutes and try again." },
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 1024) {
      return json(413, { error: "Request payload too large." });
    }
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "Invalid verification request." });
  }

  const parsed = phonePrecheckSchema.safeParse(body);
  if (!parsed.success) {
    return json(400, { error: "Enter a valid mobile number in international format." });
  }

  const normalized = normalizePhoneE164(parsed.data.phone);
  if (!normalized) {
    return json(400, { error: "Use international format, for example +8801XXXXXXXXX." });
  }

  const { data: available, error: rpcError } = await supabase.rpc("is_my_candidate_phone_available", {
    p_phone: normalized,
  });
  if (rpcError) {
    return json(503, { error: "Could not check mobile number availability right now." });
  }

  if (available !== true) {
    return json(409, {
      error: "This mobile number is already linked to another account. Use a different mobile number.",
      normalized,
      available: false,
    });
  }

  return json(200, { normalized, available: true });
}
