"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { normalizePhoneE164, safeNextPath as strictSafeNextPath } from "@/lib/auth-security";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function safeNextPath() {
  return strictSafeNextPath(new URLSearchParams(window.location.search).get("next"), "/dashboard");
}

export function AuthPhoneVerification() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"phone" | "code">("phone");
  const [verifyType, setVerifyType] = useState<"phone_change" | "sms">("phone_change");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    void supabase.auth.getUser().then(({ data, error: authError }) => {
      if (cancelled) return;
      if (authError || !data.user) {
        router.replace(`/auth/login?next=${encodeURIComponent(safeNextPath())}`);
        return;
      }
      if (data.user.phone && data.user.phone_confirmed_at) {
        router.replace(safeNextPath());
        return;
      }
      const metadataPhone = typeof data.user.user_metadata?.phone_number === "string"
        ? normalizePhoneE164(data.user.user_metadata.phone_number) ?? data.user.user_metadata.phone_number
        : "";
      setPhone(normalizePhoneE164(data.user.phone) ?? metadataPhone);
    });
    return () => { cancelled = true; };
  }, [router]);

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizePhoneE164(phone);
    if (!normalized) {
      setError("Use international format, for example +8801XXXXXXXXX.");
      return;
    }
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const precheckResponse = await fetch("/api/auth/phone/precheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalized }),
        cache: "no-store",
      });
      const precheck = (await precheckResponse.json().catch(() => ({}))) as {
        available?: boolean;
        normalized?: string;
        error?: string;
      };
      if (!precheckResponse.ok || !precheck.available) {
        throw new Error(precheck.error || "This mobile number cannot be linked to this account.");
      }

      const canonical = precheck.normalized || normalized;
      const { data: userData } = await supabase.auth.getUser();
      const currentPhone = normalizePhoneE164(userData.user?.phone);
      if (currentPhone && currentPhone === canonical && !userData.user?.phone_confirmed_at) {
        const { error: resendError } = await supabase.auth.resend({ type: "sms", phone: canonical });
        if (resendError) throw resendError;
        setVerifyType("sms");
      } else {
        const { error: updateError } = await supabase.auth.updateUser({ phone: canonical });
        if (updateError) throw updateError;
        setVerifyType("phone_change");
      }
      setPhone(canonical);
      setStage("code");
      setMessage(`A verification code was sent to ${canonical}.`);
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "The verification code could not be sent.";
      setError(/already linked|duplicate/i.test(text)
        ? "This mobile number is already linked to another account. Use a different mobile number."
        : text);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({
        phone,
        token: code.trim(),
        type: verifyType,
      });
      if (verifyError) throw verifyError;
      window.location.assign(safeNextPath());
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "That verification code could not be confirmed.";
      setError(/already linked|duplicate/i.test(text)
        ? "This mobile number is already linked to another account. Use a different mobile number."
        : text);
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={(event) => void (stage === "phone" ? sendCode(event) : verifyCode(event))}>
      {stage === "phone" ? (
        <label>
          Mobile number <span className="field-required">Required · 1 account per number</span>
          <input required type="tel" autoComplete="tel" inputMode="tel" maxLength={24} placeholder="+8801XXXXXXXXX" value={phone} onChange={(event) => setPhone(event.target.value)} />
          <span className="field-hint">Use international format (e.g. +8801XXXXXXXXX). One verified mobile number is required per account.</span>
        </label>
      ) : (
        <>
          <p className="field-hint">Enter the code sent to <strong>{phone}</strong>.</p>
          <label>
            Verification code
            <input required inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(event) => setCode(event.target.value.replace(/\s/g, ""))} />
          </label>
        </>
      )}
      {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
      <button className="btn btn--primary auth-submit" type="submit" disabled={busy}>
        {busy ? "Please wait…" : stage === "phone" ? "Send verification code" : "Verify and continue"}
      </button>
      {stage === "code" ? (
        <button className="text-link" type="button" disabled={busy} onClick={() => { setStage("phone"); setCode(""); setMessage(""); }}>
          Change phone number
        </button>
      ) : null}
    </form>
  );
}
