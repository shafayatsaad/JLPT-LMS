import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isPhoneVerificationRequired, safeNextPath } from "@/lib/auth-security";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { getSupabaseAuthCookieName, getSupabaseServerUrl } from "@/lib/supabase/server-config";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"), "/dashboard");

  if (url.searchParams.has("error") || url.searchParams.has("error_code")) {
    return NextResponse.redirect(new URL("/auth/login?notice=oauth-cancelled", request.url));
  }

  const config = getSupabasePublicConfig();

  if (!config || !code) {
    return NextResponse.redirect(new URL("/auth/login?notice=verification-link-invalid", request.url));
  }

  const pendingCookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  const pendingHeaders: Record<string, string> = {};
  const supabase = createServerClient(getSupabaseServerUrl(config.url), config.publishableKey, {
    cookieOptions: { name: getSupabaseAuthCookieName(config.url) },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        pendingCookies.push(...cookiesToSet);
        Object.assign(pendingHeaders, headers);
      },
    },
  });

  const { data: authData, error } = await supabase.auth.exchangeCodeForSession(code);
  const languagePreference = request.cookies.get("jlpt_ui_language")?.value;
  if (!error && authData.user && (languagePreference === "en" || languagePreference === "bn")) {
    // Best effort while migration 012 is being rolled out. OAuth should still
    // complete normally on a hosted project that has not received it yet.
    await supabase.from("profiles")
      .update({ ui_language: languagePreference, updated_at: new Date().toISOString() })
      .eq("user_id", authData.user.id);
  }
  const errorPath = next === "/auth/update-password"
    ? "/auth/login?notice=verification-failed"
    : "/auth/login?notice=oauth-session-failed";
  const needsPhoneVerification = !error
    && authData.user
    && isPhoneVerificationRequired()
    && (!authData.user.phone || !authData.user.phone_confirmed_at);
  const successPath = needsPhoneVerification
    ? `/auth/phone?next=${encodeURIComponent(next)}`
    : next;
  const response = NextResponse.redirect(new URL(error ? errorPath : successPath, request.url));

  for (const { name, value, options } of pendingCookies) {
    response.cookies.set(name, value, options);
  }
  for (const [name, value] of Object.entries(pendingHeaders)) {
    response.headers.set(name, value);
  }

  return response;
}
