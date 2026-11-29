"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionRevisionActions({ questionId, status, canManage }: { questionId: string; status: string; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function branch(duplicate: boolean) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setMessage("");
    const { data, error: rpcError } = await supabase.rpc("create_question_revision_draft", { p_question_id: questionId, p_duplicate: duplicate });
    setBusy(false);
    if (rpcError || typeof data !== "string") return setError(rpcError?.message ?? "The draft revision could not be created.");
    setMessage(duplicate ? "A separate question draft was created." : "A new immutable-family revision was created as a draft.");
    router.push(`/admin/questions/${data}`);
    router.refresh();
  }

  async function retire() {
    if (!window.confirm("Retire this question revision? It will no longer be available for new exam forms. Existing published exam snapshots and attempts remain preserved.")) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setMessage("");
    const { error: rpcError } = await supabase.rpc("retire_question", { p_question_id: questionId });
    setBusy(false);
    if (rpcError) setError(rpcError.message);
    else { setMessage("Question revision retired. Historical exam content remains preserved."); router.refresh(); }
  }

  if (!canManage) return null;
  return <div className="question-revision-actions">
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
    <div className="question-revision-actions__buttons"><button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void branch(false)}>{busy ? "Working…" : "Create new revision"}</button><button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void branch(true)}>Duplicate as separate question</button>{status !== "retired" && status !== "needs_review" ? <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void retire()}>Retire revision</button> : null}</div>
  </div>;
}
