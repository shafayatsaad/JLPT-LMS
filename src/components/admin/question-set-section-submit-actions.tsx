"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionSetSectionSubmitActions({ setId, sectionCode, draftCount }: {
  setId: string;
  sectionCode: string;
  draftCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submitSection() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) {
      setError("Your editor session is unavailable. Sign in again and retry.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const { data, error: submitError } = await supabase.rpc("submit_question_set_section_for_review", {
      p_set_id: setId,
      p_section_code: sectionCode,
    });
    if (submitError) setError(submitError.message);
    else {
      setNotice(`${String(data ?? draftCount)} questions in this section submitted for review.`);
      router.refresh();
    }
    setBusy(false);
  }

  return <div className="question-set-section-review question-set-section-review--submit">
    <div className="question-set-section-review__intro">
      <strong>{draftCount} draft or returned question{draftCount === 1 ? "" : "s"} in this section</strong>
      <span>Resubmit this section only. Previously approved sections stay approved.</span>
    </div>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    <div className="question-set-actions__buttons">
      <button className="btn btn--primary" type="button" disabled={busy} onClick={() => void submitSection()}>{busy ? "Submitting…" : `Submit ${draftCount} in this section for review`}</button>
    </div>
  </div>;
}
