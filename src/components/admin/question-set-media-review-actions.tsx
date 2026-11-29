"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionSetMediaReviewActions({ assetId, fileName, isAdmin = false }: { assetId: string; fileName: string; isAdmin?: boolean }) {
  const router = useRouter();
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision: "approved" | "needs_changes" | "rejected") {
    if (decision !== "approved" && notes.trim().length < 5) {
      setError("Add at least five characters explaining the return or rejection.");
      return;
    }
    if (!window.confirm(`${decision === "approved" ? "Approve" : decision === "needs_changes" ? "Return" : "Reject"} ${fileName}?`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your reviewer session is unavailable. Sign in again and retry.");
    setBusy(true);
    setError("");
    const { error: reviewError } = await supabase.rpc("review_content_asset", {
      p_asset_id: assetId,
      p_decision: decision,
      p_notes: notes.trim() || null,
    });
    if (reviewError) setError(reviewError.message);
    else router.refresh();
    setBusy(false);
  }

  return <div className="question-set-media-review">
    <label>Media review note <span className="field-hint">Required to return or reject</span>
      <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={2} disabled={busy} />
    </label>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    <div className="question-set-actions__buttons">
      <button className="btn btn--primary" type="button" disabled={busy} onClick={() => void decide("approved")}>{busy ? "Saving…" : "Approve media"}</button>
      <button className="btn btn--secondary" type="button" disabled={busy || notes.trim().length < 5} onClick={() => void decide("needs_changes")}>Return for changes</button>
      <button className="btn btn--quiet-danger" type="button" disabled={busy || notes.trim().length < 5} onClick={() => void decide("rejected")}>Reject media</button>
    </div>
    <p className="field-hint">{isAdmin ? "Administrators may review their own files. Decisions are recorded in the audit history." : "Reviewers cannot review their own uploads. Decisions are recorded in the audit history."}</p>
  </div>;
}
