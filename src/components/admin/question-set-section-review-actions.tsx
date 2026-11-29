"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionSetSectionReviewActions({
  setId,
  sectionCode,
  pendingQuestionCount,
  pendingAssetCount,
  isAdmin,
}: {
  setId: string;
  sectionCode: string;
  pendingQuestionCount: number;
  pendingAssetCount: number;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function decide(decision: "approved" | "needs_changes" | "rejected") {
    if (decision !== "approved" && notes.trim().length < 5) {
      setError("Add at least five characters explaining the return or rejection.");
      return;
    }
    const summary = [pendingQuestionCount ? `${pendingQuestionCount} question${pendingQuestionCount === 1 ? "" : "s"}` : "", pendingAssetCount ? `${pendingAssetCount} linked file${pendingAssetCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    if (!window.confirm(`${decision === "approved" ? "Approve" : decision === "needs_changes" ? "Return" : "Reject"} ${summary} in ${sectionCode.replaceAll("_", " ")} together?`)) return;

    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) {
      setError("Your reviewer session is unavailable. Sign in again and retry.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const { error: reviewError } = await supabase.rpc("review_question_set_section", {
      p_set_id: setId,
      p_section_code: sectionCode,
      p_decision: decision,
      p_notes: notes.trim() || null,
    });
    if (reviewError) setError(reviewError.message);
    else {
      const verb = decision === "approved" ? "approved" : decision === "needs_changes" ? "returned for changes" : "rejected";
      setNotice(`${pendingQuestionCount} questions and ${pendingAssetCount} linked files in this section ${verb} together.`);
      setNotes("");
      router.refresh();
    }
    setBusy(false);
  }

  return <div className="question-set-section-review">
    <div className="question-set-section-review__intro">
      <strong>{pendingQuestionCount} questions and {pendingAssetCount} linked files awaiting review in this section</strong>
      <span>Questions, images and listening audio share one section decision.</span>
      {isAdmin ? <span>Administrator decisions are recorded in the audit history.</span> : null}
    </div>
    <label>Section review note <span className="field-hint">Required to return or reject</span>
      <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={2} disabled={busy} />
    </label>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    <div className="question-set-actions__buttons">
      <button className="btn btn--primary" type="button" disabled={busy} onClick={() => void decide("approved")}>{busy ? "Saving…" : `Approve section (${pendingQuestionCount} questions · ${pendingAssetCount} files)`}</button>
      <button className="btn btn--secondary" type="button" disabled={busy || notes.trim().length < 5} onClick={() => void decide("needs_changes")}>Return section for changes</button>
      <button className="btn btn--quiet-danger" type="button" disabled={busy || notes.trim().length < 5} onClick={() => void decide("rejected")}>Reject section</button>
    </div>
  </div>;
}
