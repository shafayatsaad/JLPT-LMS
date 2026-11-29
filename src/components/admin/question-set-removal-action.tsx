"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function QuestionSetRemovalAction({ setId, title, questionCount, status, isLegacy = false, compact = false }: {
  setId: string;
  title: string;
  questionCount: number;
  status: string;
  isLegacy?: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isPermanentDraftDelete = !isLegacy && status === "draft";

  async function remove() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true);
    setError("");

    if (isPermanentDraftDelete) {
      const { data, error: deleteError } = await supabase.rpc("delete_draft_question_set", { p_set_id: setId });
      if (!deleteError && data && typeof data === "object") {
        const result = data as { storage_paths?: unknown };
        const paths = Array.isArray(result.storage_paths) ? result.storage_paths.filter((path): path is string => typeof path === "string") : [];
        const storageResult = paths.length ? await supabase.storage.from("jlpt-question-assets").remove(paths) : { error: null };
        if (storageResult.error) {
          setError(`The draft set was removed, but private file cleanup reported: ${storageResult.error.message}`);
          setBusy(false);
          router.refresh();
          return;
        }
        router.replace("/admin/questions?status=active");
        router.refresh();
        return;
      }
      // A returned question or reviewed file has history. Retire the full set
      // safely if permanent draft deletion is no longer allowed.
    }

    const { error: archiveError } = await supabase.rpc("archive_question_set", { p_set_id: setId });
    if (archiveError) {
      setError(archiveError.message);
      setBusy(false);
      return;
    }
    router.replace("/admin/questions?status=active");
    router.refresh();
  }

  return <div className={compact ? "question-set-removal question-set-removal--compact" : "question-set-removal"}>
    <button className="btn btn--quiet-danger" type="button" onClick={() => { setError(""); setConfirming(true); }}>
      {compact ? "Delete" : "Delete set"}
    </button>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {confirming ? <div className="question-set-remove-backdrop" role="presentation">
      <section className="question-set-remove-dialog" role="dialog" aria-modal="true" aria-labelledby={`remove-set-title-${setId}`}>
        <p className="eyebrow">Question set</p>
        <h2 id={`remove-set-title-${setId}`}>Delete “{title}”?</h2>
        {isPermanentDraftDelete ? <p>This removes {questionCount} editable draft questions and eligible unshared files. If review history prevents permanent deletion, the set will be retired with its history kept.</p>
          : <p>This removes the set from active question and exam workflows. Question and review history stays available in the archived inventory. Published or frozen exam content remains protected.</p>}
        {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
        <div className="product-cta-row">
          <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button className="btn btn--quiet-danger" type="button" disabled={busy} onClick={() => void remove()}>{busy ? "Removing…" : "Confirm delete"}</button>
        </div>
      </section>
    </div> : null}
  </div>;
}
