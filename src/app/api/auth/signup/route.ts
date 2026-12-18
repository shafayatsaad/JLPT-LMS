import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { isSameOriginRequest } from "@/lib/auth-step-up";
import {
  checkRateLimit,
  clientIpFromRequest,
  normalizePhoneE164,
  safeNextPath,
  signupPayloadSchema,
  validatePasswordStrength,
} from "@/lib/auth-security";

export const runtime = "nodejs";

function json(status: number, body: Record<string, unknown>, extraHeaders?: Record<string, string>) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", ...(extraHeaders ?? {}) },
  });
}

function parseEmail(value: string): string | null {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return json(403, { error: "Request origin rejected." });
  }

  const clientIp = clientIpFromRequest(request);
  const ipLimit = checkRateLimit("auth-signup-ip", clientIp, 12, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    return json(
      429,
      { error: "Too many sign-up attempts. Wait a few minutes and try again." },
      { "Retry-After": String(ipLimit.retryAfterSeconds) },
    );
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4096) {
      return json(413, { error: "Request payload too large." });
    }
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "Invalid sign-up request payload." });
  }

  const parsed = signupPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return json(400, { error: "Invalid or unsupported fields in sign-up payload." });
  }

  const input = parsed.data;
  const passwordCheck = validatePasswordStrength(input.password);
  if (!passwordCheck.ok) {
    const message =
      passwordCheck.reason === "length"
        ? "Password must be between 8 and 128 characters."
        : passwordCheck.reason === "common"
          ? "Choose a stronger, less predictable password."
          : "Password must include at least one letter and one number.";
    return json(400, { error: message });
  }

  const phoneEnabled = process.env.NEXT_PUBLIC_AUTH_ENABLE_PHONE === "true";
  const email = input.identifier.includes("@") ? parseEmail(input.identifier) : null;
  const identifierPhone = !input.identifier.includes("@") && phoneEnabled ? normalizePhoneE164(input.identifier) : null;

  if (!email && !identifierPhone) {
    return json(400, {
      error: phoneEnabled
        ? "Enter a valid email address or international mobile number (+8801XXXXXXXXX)."
        : "Enter a valid email address.",
    });
  }

  const normalizedPhone = normalizePhoneE164(input.phone);
  if (!normalizedPhone) {
    return json(400, {
      error: "A valid mobile number is required (one verified mobile per account), for example +8801XXXXXXXXX.",
    });
  }

  if (identifierPhone && identifierPhone !== normalizedPhone) {
    return json(400, {
      error: "The sign-in and verification mobile numbers must match.",
    });
  }

  const targetKey = `${email ?? identifierPhone}:${normalizedPhone}`;
  const targetLimit = checkRateLimit("auth-signup-target", targetKey, 5, 15 * 60 * 1000);
  if (!targetLimit.allowed) {
    return json(
      429,
      { error: "Too many sign-up attempts for this account. Please wait and try again." },
      { "Retry-After": String(targetLimit.retryAfterSeconds) },
    );
  }

  const service = createSupabaseServiceClient();
  if (service) {
    const { data: phoneCheck, error: checkError } = await service.rpc("check_phone_registration_status", {
      p_phone: normalizedPhone,
    });
    const status = phoneCheck && typeof phoneCheck === "object" ? (phoneCheck as Record<string, unknown>) : null;
    if (!checkError && status && status.available !== true) {
      if (status.reason === "verified_exists" || status.reason === "recent_claim") {
        return json(409, {
          error: "This mobile number is already linked to another account. Each mobile number can only be used for one account.",
        });
      }
      return json(400, { error: "Enter a valid mobile number in international format." });
    }
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return json(503, { error: "Authentication service is unavailable." });
  }

  const requestOrigin = new URL(request.url).origin;
  let safeRedirectNext = "/dashboard";
  if (input.redirectTo) {
    try {
      const parsedRedirect = new URL(input.redirectTo);
      if (parsedRedirect.origin === requestOrigin) {
        safeRedirectNext = safeNextPath(parsedRedirect.searchParams.get("next"), "/dashboard");
      }
    } catch {
      safeRedirectNext = "/dashboard";
    }
  }
  const emailRedirectUrl = new URL("/auth/callback", requestOrigin);
  emailRedirectUrl.searchParams.set("next", safeRedirectNext);

  const sanitizedMetadata = {
    display_name: input.displayName.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80),
    target_level: input.targetLevel || null,
    ui_language: input.uiLanguage,
    phone_number: normalizedPhone,
  };

  const signup = email
    ? await supabase.auth.signUp({
        email,
        password: input.password,
        options: {
          emailRedirectTo: emailRedirectUrl.toString(),
          data: sanitizedMetadata,
        },
      })
    : await supabase.auth.signUp({
        phone: identifierPhone!,
        password: input.password,
        options: {
          channel: "sms",
          data: sanitizedMetadata,
        },
      });

  if (signup.error) {
    const lowered = signup.error.message.toLowerCase();
    if (lowered.includes("already linked") || lowered.includes("already registered") || lowered.includes("duplicate")) {
      return json(409, {
        error: "An account with this email or mobile number already exists. Sign in instead.",
      });
    }
    if (lowered.includes("password")) {
      return json(400, { error: "Password does not meet security requirements (minimum 8 characters with letters and numbers)." });
    }
    return json(400, { error: "Could not create account. Check your details and try again." });
  }

  return json(200, {
    kind: email ? "email" : "phone",
    hasSession: Boolean(signup.data.session),
    normalizedPhone,
  });
}
