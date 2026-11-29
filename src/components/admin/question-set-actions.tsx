"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { QuestionSetRemovalAction } from "@/components/admin/question-set-removal-action";

export function QuestionSetActions({
  setId,
  title,
  notes,
  sourcePacketId,
  sourcePackets,
  canManage,
  isArchived,
  isLegacy,
  questionCount,
  status,
}: {
  setId: string;
  title: string;
  notes: string;
  sourcePacketId: string | null;
  sourcePackets: { id: string; title: string; level: string; release_label: string }[];
  canManage: boolean;
  isArchived: boolean;
  isLegacy: boolean;
  questionCount: number;
  status: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [nextTitle, setNextTitle] = useState(title);
  const [nextNotes, setNextNotes] = useState(notes);
  const [nextPacket, setNextPacket] = useState(sourcePacketId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function saveMetadata(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setNotice("");
    const { error: updateError } = await supabase.rpc("update_question_set_metadata", {
      p_set_id: setId,
      p_title: nextTitle,
      p_authoring_notes: nextNotes,
      p_source_packet_id: nextPacket || null,
    });
    if (updateError) setError(updateError.message);
    else { setEditing(false); setNotice("Set details saved."); router.refresh(); }
    setBusy(false);
  }

  async function submitForReview() {
    if (!window.confirm(`Submit all ${questionCount} questions in this set for independent review?`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setNotice("");
    const { data, error: submitError } = await supabase.rpc("submit_question_set_for_review", { p_set_id: setId });
    if (submitError) setError(submitError.message);
    else { setNotice(`${String(data ?? questionCount)} questions submitted for review.`); router.refresh(); }
    setBusy(false);
  }

  if (!canManage || isArchived) return null;

  return <div className="question-set-actions">
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {editing ? <form className="question-set-edit" onSubmit={(event) => void saveMetadata(event)}>
      <label>Set name<input value={nextTitle} onChange={(event) => setNextTitle(event.target.value)} minLength={2} maxLength={160} required /></label>
      <label>Optional original source folder<select value={nextPacket} onChange={(event) => setNextPacket(event.target.value)}><option value="">No source folder linked</option>{sourcePackets.map((packet) => <option key={packet.id} value={packet.id}>{packet.release_label} · {packet.title}</option>)}</select><span className="field-hint">Keeps private reference files together. It does not affect question editing or exam access.</span></label>
      <label>Set notes<textarea value={nextNotes} onChange={(event) => setNextNotes(event.target.value)} maxLength={2000} rows={3} /></label>
      <div className="question-set-actions__buttons"><button className="btn btn--primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save set details"}</button><button className="btn btn--secondary" type="button" onClick={() => setEditing(false)}>Cancel</button></div>
    </form> : <div className="question-set-actions__buttons">
      <button className="btn btn--secondary" type="button" onClick={() => setEditing(true)}>Edit set details</button>
      {!isLegacy && status === "draft" ? <button className="btn btn--primary" type="button" disabled={busy || questionCount === 0} onClick={() => void submitForReview()}>{busy ? "Submitting…" : `Submit ${questionCount} for review`}</button> : null}
      {!isLegacy ? <QuestionSetRemovalAction setId={setId} title={title} questionCount={questionCount} status={status} /> : <QuestionSetRemovalAction setId={setId} title={title} questionCount={questionCount} status={status} isLegacy />}
    </div>}
    {isLegacy ? <p className="field-hint">Legacy groups are for organizing older inventory; they cannot be submitted as a paper. Removal keeps their historical records.</p> : status !== "draft" ? <p className="field-hint">Reviewed sets are removed from the active list while review history is retained. Published or frozen exam content stays protected.</p> : null}
  </div>;
}
