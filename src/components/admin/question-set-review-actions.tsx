"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionSetReviewActions({ setId, questionCount, isLegacy }: { setId: string; questionCount: number; isLegacy: boolean }) {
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
    const label = decision === "approved" ? "Approve all questions" : decision === "needs_changes" ? "Return the set for changes" : "Reject the set";
    if (!window.confirm(`${label} (${questionCount} questions)?`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your reviewer session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setNotice("");
    const { data, error: reviewError } = await supabase.rpc("review_question_set", {
      p_set_id: setId,
      p_decision: decision,
      p_notes: notes.trim() || null,
    });
    if (reviewError) setError(reviewError.message);
    else {
      const verb = decision === "approved" ? "approved" : decision === "needs_changes" ? "returned for changes" : "rejected";
      setNotice(`${String(data ?? questionCount)} questions ${verb}.`);
      router.refresh();
    }
    setBusy(false);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void decide("approved");
  }

  if (isLegacy) return <p className="inline-notice">This is a legacy inventory group, not a submitted paper. Review its question revisions individually.</p>;
  return <form className="question-set-review-actions" onSubmit={onSubmit}>
    <p>Review the complete paper above, including every prompt, option, answer key, source note and linked asset before deciding.</p>
    <label>Review note <span className="field-hint">Required when returning or rejecting</span><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={3} /></label>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    <div className="question-set-actions__buttons">
      <button className="btn btn--primary" type="submit" disabled={busy}>{busy ? "Saving…" : `Approve all ${questionCount}`}</button>
      <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void decide("needs_changes")}>Return for changes</button>
      <button className="btn btn--quiet-danger" type="button" disabled={busy} onClick={() => void decide("rejected")}>Reject set</button>
    </div>
  </form>;
}
