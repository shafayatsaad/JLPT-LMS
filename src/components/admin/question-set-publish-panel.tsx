"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type LinkedExamFormSummary = {
  id: string;
  form_code: string;
  version: number;
  status: string;
  access_tier: string;
  is_frozen: boolean;
  published_at: string | null;
};

export function QuestionSetPublishPanel({
  setId,
  level,
  isLegacy,
  isArchived,
  isAdmin,
  canManage,
  questionCount,
  draftCount,
  needsReviewCount,
  unconfirmedCount,
  approvedCount,
  pendingSectionCodes,
  linkedForms,
}: {
  setId: string;
  level: string;
  isLegacy: boolean;
  isArchived: boolean;
  isAdmin: boolean;
  canManage: boolean;
  questionCount: number;
  draftCount: number;
  needsReviewCount: number;
  unconfirmedCount: number;
  approvedCount: number;
  pendingSectionCodes: string[];
  linkedForms: LinkedExamFormSummary[];
}) {
  const router = useRouter();
  const [formCode, setFormCode] = useState(`${level}-SET-${setId.slice(0, 6).toUpperCase()}`);
  const [accessTier, setAccessTier] = useState<"free" | "premium">("free");
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const publishedForms = linkedForms.filter((form) => form.status === "published" && form.is_frozen);
  const unpublishedForms = linkedForms.filter((form) => !(form.status === "published" && form.is_frozen));
  const fullyVerified = questionCount > 0 && approvedCount === questionCount && unconfirmedCount === 0;

  async function submitDrafts() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busyAction) return;
    setBusyAction("submit");
    setError("");
    setNotice("");
    const { data, error: rpcError } = await supabase.rpc("submit_question_set_for_review", { p_set_id: setId });
    setBusyAction("");
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setNotice(`${String(data ?? draftCount)} questions submitted for review. Next: approve the pending sections below.`);
    router.refresh();
  }

  async function approveAllPendingSections() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busyAction) return;
    setBusyAction("approve");
    setError("");
    setNotice("");
    let approvedQuestions = 0;
    for (const sectionCode of pendingSectionCodes) {
      const { data, error: rpcError } = await supabase.rpc("review_question_set_section", {
        p_set_id: setId,
        p_section_code: sectionCode,
        p_decision: "approved",
        p_notes: "Approved in Question Set publishing workflow.",
      });
      if (rpcError) {
        setBusyAction("");
        setError(`Could not approve section ${sectionCode}: ${rpcError.message}`);
        return;
      }
      approvedQuestions += Number(data ?? 0);
    }
    setBusyAction("");
    setNotice(`Approved ${approvedQuestions} questions across ${pendingSectionCodes.length} section(s). You can now publish this set as a student exam below.`);
    router.refresh();
  }

  async function createAndMaybePublishExam(publishNow: boolean) {
    const cleanedCode = formCode.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{2,63}$/.test(cleanedCode)) {
      setError("Form code must be 3 to 64 letters, numbers, dashes, or underscores (for example N5-MOCK-001).");
      return;
    }
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busyAction) return;
    setBusyAction(publishNow ? "publish" : "draft");
    setError("");
    setNotice("");

    const { data: createdId, error: createError } = await supabase.rpc("create_exam_form_from_question_set_draft", {
      p_set_id: setId,
      p_form_code: cleanedCode,
      p_access_tier: accessTier,
    });
    if (createError || typeof createdId !== "string") {
      setBusyAction("");
      setError(createError?.message ?? "Could not create exam form draft from this set.");
      return;
    }

    if (!publishNow) {
      setBusyAction("");
      setNotice(`Draft exam form ${cleanedCode} created. Open it to review/publish or attach listening audio.`);
      router.refresh();
      return;
    }

    const { error: validateError } = await supabase.rpc("validate_exam_form", {
      p_exam_form_id: createdId,
      p_notes: "Validated from Question Set publishing workflow.",
    });
    if (validateError) {
      setBusyAction("");
      setError(`Draft ${cleanedCode} was created (${createdId.slice(0, 8)}), but validation could not complete: ${validateError.message}`);
      router.refresh();
      return;
    }

    const { error: publishError } = await supabase.rpc("publish_exam_form", {
      p_exam_form_id: createdId,
      p_notes: "Published from Question Set publishing workflow.",
    });
    setBusyAction("");
    if (publishError) {
      setError(`Draft ${cleanedCode} was validated, but could not be published: ${publishError.message}`);
      router.refresh();
      return;
    }

    setNotice(`Exam form ${cleanedCode} (${accessTier}) is now published and live for students in Mock exams!`);
    router.refresh();
  }

  async function finishExistingForm(form: LinkedExamFormSummary) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busyAction) return;
    setBusyAction(form.id);
    setError("");
    setNotice("");
    if (form.status === "draft") {
      const { error: validateError } = await supabase.rpc("validate_exam_form", {
        p_exam_form_id: form.id,
        p_notes: "Validated from Question Set publishing workflow.",
      });
      if (validateError) {
        setBusyAction("");
        setError(validateError.message);
        return;
      }
    }
    const { error: publishError } = await supabase.rpc("publish_exam_form", {
      p_exam_form_id: form.id,
      p_notes: "Published from Question Set publishing workflow.",
    });
    setBusyAction("");
    if (publishError) {
      setError(publishError.message);
      return;
    }
    setNotice(`Exam form ${form.form_code} is now published and visible to students!`);
    router.refresh();
  }

  if (isLegacy || isArchived) return null;

  return (
    <div className="question-set-publish-panel">
      <div className="question-set-publish-panel__status">
        {publishedForms.length ? (
          <p className="form-message form-message--success" role="status">
            <strong>Live for students:</strong> Published in Mock exams as{" "}
            {publishedForms.map((form, index) => (
              <span key={form.id}>
                {index > 0 ? ", " : ""}
                <Link className="text-link" href={`/admin/exam-forms/${form.id}`}>
                  {form.form_code} ({form.access_tier})
                </Link>
              </span>
            ))}
            .{" "}
            <Link className="text-link" href={`/exams?level=${level}`}>
              Open student exam library
            </Link>
          </p>
        ) : (
          <p className="inline-notice" role="status">
            <strong>Not visible to students yet:</strong> Students only see published mock exam forms on{" "}
            <code>/exams</code> and <code>/dashboard</code> — uploaded question sets stay hidden in Admin until
            approved and published as an exam form.
          </p>
        )}
      </div>

      {unconfirmedCount > 0 ? (
        <p className="form-message form-message--error" role="alert">
          {unconfirmedCount} question(s) have source status <code>unconfirmed_reference</code> and cannot be published until edited to original, licensed, permission-granted, or public-domain.
        </p>
      ) : null}

      {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}

      <div className="question-set-actions__buttons">
        {draftCount > 0 && canManage ? (
          <button className="btn btn--primary" type="button" disabled={Boolean(busyAction)} onClick={() => void submitDrafts()}>
            {busyAction === "submit" ? "Submitting…" : `1. Submit ${draftCount} draft question(s) for review`}
          </button>
        ) : null}

        {pendingSectionCodes.length > 0 && isAdmin ? (
          <button className="btn btn--primary" type="button" disabled={Boolean(busyAction)} onClick={() => void approveAllPendingSections()}>
            {busyAction === "approve"
              ? "Approving sections…"
              : `2. Approve all pending sections (${needsReviewCount} questions)`}
          </button>
        ) : null}
      </div>

      {unpublishedForms.length > 0 && isAdmin ? (
        <div className="question-set-publish-panel__forms">
          <p className="field-hint">Draft/validated exam forms built from this set:</p>
          {unpublishedForms.map((form) => (
            <div className="question-set-actions__buttons" key={form.id}>
              <Link className="text-link" href={`/admin/exam-forms/${form.id}`}>
                {form.form_code} v{form.version} ({form.status} · {form.access_tier})
              </Link>
              <button
                className="btn btn--primary"
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void finishExistingForm(form)}
              >
                {busyAction === form.id ? "Publishing…" : "Validate & publish for students"}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {fullyVerified && isAdmin ? (
        <div className="question-set-publish-panel__builder">
          <p className="field-hint">
            All {questionCount} questions are approved. Publish this set as an exam form so students can open and take it on <code>/exams</code>.
          </p>
          <div className="workflow-form__row">
            <label>
              Exam form code
              <input
                value={formCode}
                onChange={(event) => setFormCode(event.target.value)}
                maxLength={64}
                placeholder={`${level}-MOCK-001`}
              />
            </label>
            <label>
              Student access tier
              <select value={accessTier} onChange={(event) => setAccessTier(event.target.value as "free" | "premium")}>
                <option value="free">Free (playable by all students)</option>
                <option value="premium">Premium (requires paid plan to start)</option>
              </select>
            </label>
          </div>
          <div className="question-set-actions__buttons">
            <button
              className="btn btn--primary"
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void createAndMaybePublishExam(true)}
            >
              {busyAction === "publish" ? "Publishing exam…" : "3. Publish to student exams"}
            </button>
            <button
              className="btn btn--secondary"
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void createAndMaybePublishExam(false)}
            >
              {busyAction === "draft" ? "Creating draft…" : "Create draft form only"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
