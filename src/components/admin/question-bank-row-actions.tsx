"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionBankRowActions({ questionId, status, canManage }: { questionId: string; status: string; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canArchive = canManage && ["draft", "rejected", "approved", "eligible_for_exam"].includes(status);
  const detailHref = `/admin/questions/${questionId}`;

  async function archive() {
    const isDraft = status === "draft";
    const label = isDraft ? "Permanently delete this draft question, its answer key, and any unshared draft media" : "Archive this question revision";
    if (!window.confirm(`${label}? ${isDraft ? "Questions linked to an exam, review, attempt or student history cannot be deleted." : "Published exam snapshots remain unchanged."}`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError("");
    try {
      if (isDraft) {
        const { data, error: rpcError } = await supabase.rpc("delete_draft_question", { p_question_id: questionId });
        if (rpcError) return setError(rpcError.message);
        const result = data as { storage_paths?: unknown } | null;
        const paths = Array.isArray(result?.storage_paths) ? result.storage_paths.filter((path): path is string => typeof path === "string") : [];
        const { error: storageError } = paths.length ? await supabase.storage.from("jlpt-question-assets").remove(paths) : { error: null };
        if (storageError) setError(`Question deleted, but private media cleanup reported: ${storageError.message}`);
        router.refresh();
      } else {
        const { error: rpcError } = await supabase.rpc("retire_question", { p_question_id: questionId });
        if (rpcError) setError(rpcError.message);
        else router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The question could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="question-bank-row-actions">
    <Link className="text-link" href={detailHref}>{status === "draft" && canManage ? "Edit" : "Open"}</Link>
    {canArchive ? <button className="text-link" type="button" disabled={busy} onClick={() => void archive()}>{busy ? "Saving…" : status === "draft" ? "Delete draft" : "Archive"}</button> : null}
    {error ? <small role="alert">{error}</small> : null}
  </div>;
}
