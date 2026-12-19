import assert from "node:assert/strict";
import test from "node:test";
import { paymentRequestSchema } from "../../src/features/payments/payment-schema.ts";

const basePayload = {
  planId: "10000000-0000-4000-8000-000000000001",
  senderName: "Learner Example",
  senderNumber: "01700000000",
  transactionId: "TRX123456",
  referenceNumber: null,
  paymentAt: "2026-12-01T10:00:00.000Z",
  note: null,
  termsConfirmed: true,
  idempotencyKey: "20000000-0000-4000-8000-000000000002",
};

test("paymentRequestSchema accepts a single valid JLPT targetLevel N1-N5", () => {
  for (const targetLevel of ["N1", "N2", "N3", "N4", "N5"]) {
    const parsed = paymentRequestSchema.safeParse({ ...basePayload, targetLevel });
    assert.equal(parsed.success, true, `expected ${targetLevel} to be accepted`);
  }
});

test("paymentRequestSchema requires exactly one targetLevel and rejects missing or multi-level values", () => {
  const missingLevel = paymentRequestSchema.safeParse(basePayload);
  assert.equal(missingLevel.success, false);

  for (const invalid of ["ALL", "N5,N4", "", ["N5", "N4"]]) {
    const parsed = paymentRequestSchema.safeParse({ ...basePayload, targetLevel: invalid });
    assert.equal(parsed.success, false, `expected ${JSON.stringify(invalid)} to be rejected`);
  }
});
