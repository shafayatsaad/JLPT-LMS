import assert from "node:assert/strict";
import test from "node:test";
import {
  checkRateLimit,
  loginPayloadSchema,
  normalizePhoneE164,
  safeNextPath,
  signupPayloadSchema,
  validatePasswordStrength,
} from "../../src/lib/auth-security.ts";
import { paymentRequestSchema } from "../../src/features/payments/payment-schema.ts";

test("normalizePhoneE164 canonicalizes Bangladeshi and international numbers", () => {
  assert.equal(normalizePhoneE164("+880 1712-345678"), "+8801712345678");
  assert.equal(normalizePhoneE164("+88001712345678"), "+8801712345678");
  assert.equal(normalizePhoneE164("01712345678"), "+8801712345678");
  assert.equal(normalizePhoneE164("008801712345678"), "+8801712345678");
  assert.equal(normalizePhoneE164("8801712345678"), "+8801712345678");
  assert.equal(normalizePhoneE164("12345"), null);
  assert.equal(normalizePhoneE164("+012345678"), null);
  assert.equal(normalizePhoneE164("not-a-phone"), null);
});

test("validatePasswordStrength rejects weak, short, and non-alphanumeric passwords", () => {
  assert.deepEqual(validatePasswordStrength("short1"), { ok: false, reason: "length" });
  assert.deepEqual(validatePasswordStrength("12345678"), { ok: false, reason: "common" });
  assert.deepEqual(validatePasswordStrength("abcdefgh"), { ok: false, reason: "complexity" });
  assert.deepEqual(validatePasswordStrength("98765432"), { ok: false, reason: "complexity" });
  assert.deepEqual(validatePasswordStrength("N5learn26!"), { ok: true });
});

test("signupPayloadSchema and paymentRequestSchema reject privilege-escalation payload fields", () => {
  const tamperedSignup = signupPayloadSchema.safeParse({
    identifier: "attacker@example.com",
    password: "Password123",
    phone: "+8801712345678",
    role: "admin",
    is_premium: true,
  });
  assert.equal(tamperedSignup.success, false);

  const tamperedLogin = loginPayloadSchema.safeParse({
    identifier: "attacker@example.com",
    password: "Password123",
    aal: "aal2",
  });
  assert.equal(tamperedLogin.success, false);

  const tamperedPayment = paymentRequestSchema.safeParse({
    planId: "11111111-1111-4111-8111-111111111111",
    senderName: "Attacker",
    senderNumber: "+8801712345678",
    transactionId: "TX123456",
    referenceNumber: null,
    paymentAt: new Date().toISOString(),
    note: null,
    termsConfirmed: true,
    idempotencyKey: "22222222-2222-4222-8222-222222222222",
    status: "verified",
    amount: 0,
  });
  assert.equal(tamperedPayment.success, false);
});

test("safeNextPath rejects open redirects, control characters, and /auth loops", () => {
  assert.equal(safeNextPath("/exams/123?tab=1"), "/exams/123?tab=1");
  assert.equal(safeNextPath("//evil.example"), "/dashboard");
  assert.equal(safeNextPath("/\\evil.example"), "/dashboard");
  assert.equal(safeNextPath("https://evil.example"), "/dashboard");
  assert.equal(safeNextPath("/auth/login"), "/dashboard");
  assert.equal(safeNextPath("/dashboard\nSet-Cookie: a=1"), "/dashboard");
});

test("checkRateLimit enforces sliding window caps cleanly", () => {
  const now = 1_700_000_000_000;
  assert.equal(checkRateLimit("test-bucket", "ip-1", 2, 60_000, now).allowed, true);
  assert.equal(checkRateLimit("test-bucket", "ip-1", 2, 60_000, now + 1000).allowed, true);
  const blocked = checkRateLimit("test-bucket", "ip-1", 2, 60_000, now + 2000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 58);
  assert.equal(checkRateLimit("test-bucket", "ip-1", 2, 60_000, now + 61_000).allowed, true);
});
