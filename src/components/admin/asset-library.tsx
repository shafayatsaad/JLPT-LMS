"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { QuestionSetMediaReviewActions } from "@/components/admin/question-set-media-review-actions";

export type AssetLibraryQuestion = { id: string; level: string; section: string; status: string; authored_by: string; purpose: string };
export type AssetLibraryDraftQuestion = { id: string; level: string; section: string };
export type AssetLibraryExam = { form_code: string; status: string };
export type AssetLibraryRow = {
  id: string;
  storage_path: string;
  media_type: string;
  duration_seconds: number | null;
  status: string;
  uploaded_by: string | null;
  created_at: string;
  file_name: string | null;
  file_size_bytes: number | null;
  processing_status: string;
  preview_url: string | null;
  questions: AssetLibraryQuestion[];
  exams: AssetLibraryExam[];
};

const maxBytes = 50 * 1024 * 1024;
const mediaTypes = new Set(["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm", "image/jpeg", "image/png", "image/webp"]);

function formatBytes(value: number | null) {
  if (!value) return "Size not recorded";
  return value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
}

export function AssetLibrary({
  rows,
  userId,
  isAdmin,
  canManage,
  canReview,
  draftQuestions,
  setId,
  hidePerFileReview = false,
}: {
  rows: AssetLibraryRow[];
  userId: string;
  isAdmin: boolean;
  canManage: boolean;
  canReview: boolean;
  draftQuestions: AssetLibraryDraftQuestion[];
  setId?: string;
  hidePerFileReview?: boolean;
}) {
  const router = useRouter();
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [editingId, setEditingId] = useState("");
  const [fileNames, setFileNames] = useState<Record<string, string>>({});
  const [linkTargets, setLinkTargets] = useState<Record<string, string>>({});
  const [linkPurposes, setLinkPurposes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function canManageRow(row: AssetLibraryRow) {
    return canManage && (isAdmin || row.uploaded_by === userId);
  }

  function canEditRowFile(row: AssetLibraryRow) {
    return canManageRow(row) && ["draft", "needs_review"].includes(row.status) && row.exams.length === 0;
  }

  function canLinkRow(row: AssetLibraryRow) {
    return canManage && (row.status !== "draft" || isAdmin || row.uploaded_by === userId);
  }

  async function linkToDraft(row: AssetLibraryRow) {
    const questionId = linkTargets[row.id] ?? "";
    const purpose = linkPurposes[row.id] ?? (row.media_type.startsWith("audio/") ? "question_audio" : "question_image");
    if (!questionId) return setError("Choose a draft question to link this file to.");
    if (row.questions.some((question) => question.id === questionId && question.purpose === purpose)) return setError("This file already has that purpose on the selected question.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { error: rpcError } = await supabase.rpc("link_existing_question_asset", { p_question_id: questionId, p_asset_id: row.id, p_purpose: purpose });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else { setNotice("File linked to the draft question and recorded in the audit log."); setLinkTargets((values) => ({ ...values, [row.id]: "" })); router.refresh(); }
  }

  async function saveFileName(row: AssetLibraryRow) {
    const fileName = (fileNames[row.id] ?? row.file_name ?? "").trim();
    if (!fileName || fileName.length > 240) return setError("File name must be between 1 and 240 characters.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { error: rpcError } = await supabase.rpc("update_question_asset_file_details", {
      p_asset_id: row.id,
      p_file_name: fileName,
      p_file_size_bytes: row.file_size_bytes,
    });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else { setNotice("File details saved and recorded in the audit log."); setEditingId(""); router.refresh(); }
  }

  async function submitForReview(row: AssetLibraryRow) {
    if (row.status !== "draft" || !canManageRow(row) || busyId) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { error: rpcError } = await supabase.rpc("submit_content_asset_for_review", { p_asset_id: row.id });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else { setNotice("Asset submitted. A different reviewer must approve it before it can be used in an exam."); router.refresh(); }
  }

  async function replaceFile(row: AssetLibraryRow, file: File | undefined) {
    if (!file) return;
    if (!canEditRowFile(row)) return setError("Only the uploader or an administrator can replace an unapproved file before it is assigned to an exam.");
    if (!mediaTypes.has(file.type)) return setError("Use MP3, MP4, AAC, OGG, WAV, WebM, JPEG, PNG or WebP media.");
    if (file.type !== row.media_type) return setError("The replacement must use the same file type so the question and exam media stay compatible.");
    if (file.size < 1 || file.size > maxBytes) return setError("The replacement must be between 1 byte and 50 MB.");
    if (!window.confirm(`Replace the private file for ${row.file_name ?? row.storage_path.split("/").at(-1)}? This updates every linked question in this set.`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { error: uploadError } = await supabase.storage.from("jlpt-question-assets").upload(row.storage_path, file, { upsert: true, contentType: file.type, cacheControl: "3600" });
    if (uploadError) { setBusyId(""); return setError(uploadError.message); }
    const { error: metadataError } = await supabase.rpc("update_question_asset_file_details", {
      p_asset_id: row.id,
      p_file_name: file.name,
      p_file_size_bytes: file.size,
    });
    setBusyId("");
    if (metadataError) setError(`The file was replaced, but its details could not be saved: ${metadataError.message}`);
    else { setNotice("File replaced and saved. You can approve all files together at the bottom when ready."); router.refresh(); }
  }

  const draftSubmittableRows = rows.filter((row) => row.status === "draft" && canManageRow(row));
  const approvableRows = rows.filter((row) =>
    canReview && (isAdmin ? row.status === "draft" || row.status === "needs_review" : row.status === "needs_review" && row.uploaded_by !== userId),
  );
  const approvedFileCount = rows.filter((row) => row.status === "approved" || row.status === "eligible_for_exam").length;

  async function submitAllDraftFiles() {
    if (!draftSubmittableRows.length || bulkBusy) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBulkBusy(true); setError(""); setNotice("");
    if (setId) {
      const { data, error: rpcError } = await supabase.rpc("submit_question_set_assets_for_review", { p_set_id: setId });
      setBulkBusy(false);
      if (rpcError) return setError(rpcError.message);
      setNotice(`${String(data ?? draftSubmittableRows.length)} question file(s) submitted for review.`);
      router.refresh();
      return;
    }
    let submitted = 0;
    for (const row of draftSubmittableRows) {
      const { error: rpcError } = await supabase.rpc("submit_content_asset_for_review", { p_asset_id: row.id });
      if (rpcError) {
        setBulkBusy(false);
        return setError(rpcError.message);
      }
      submitted += 1;
    }
    setBulkBusy(false);
    setNotice(`${submitted} question file(s) submitted for review.`);
    router.refresh();
  }

  async function approveAllQuestionFiles() {
    if (!approvableRows.length || bulkBusy) return;
    if (!window.confirm(`Approve all ${approvableRows.length} question file(s) together?`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBulkBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = setId
      ? await supabase.rpc("review_question_set_assets", { p_set_id: setId, p_decision: "approved", p_notes: null })
      : await supabase.rpc("review_pending_content_assets", { p_asset_ids: approvableRows.map((row) => row.id), p_decision: "approved", p_notes: null });
    setBulkBusy(false);
    if (rpcError) return setError(rpcError.message);
    setNotice(`${String(data ?? approvableRows.length)} question file(s) approved.`);
    router.refresh();
  }

  async function unlink(row: AssetLibraryRow, question: AssetLibraryQuestion) {
    if (question.status !== "draft" || (!isAdmin && question.authored_by !== userId)) return;
    if (!window.confirm(`Unlink this file from question ${question.id.slice(0, 8)}? The draft question will no longer show this asset.`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { error: rpcError } = await supabase.rpc("unlink_question_asset", { p_question_id: question.id, p_asset_id: row.id, p_purpose: question.purpose });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else { setNotice("The draft link was removed and recorded in the audit log."); router.refresh(); }
  }

  async function deleteUnusedFile(row: AssetLibraryRow) {
    if (row.questions.length || row.exams.length || !canManageRow(row) || !["draft", "retired"].includes(row.status)) return;
    if (!window.confirm(`Delete ${row.file_name ?? row.storage_path.split("/").at(-1)}? The private file will be removed; an archived metadata record will remain for audit history.`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    setBusyId(row.id); setError(""); setNotice("");
    const { data: storagePath, error: prepareError } = await supabase.rpc("request_question_asset_delete", { p_asset_id: row.id });
    if (prepareError || typeof storagePath !== "string") { setBusyId(""); return setError(prepareError?.message ?? "The file could not be marked for safe removal."); }
    const { error: storageError } = await supabase.storage.from("jlpt-question-assets").remove([storagePath]);
    setBusyId("");
    if (storageError) setError(`The unused asset is archived, but storage could not remove the file. Retry from the archived row: ${storageError.message}`);
    else { setNotice("Unused file deleted. Its archived metadata remains in the audit history."); router.refresh(); }
  }

  return <div className="asset-library">
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    {!rows.length ? <div className="empty-state"><p>No media assets match these filters.</p><Link className="text-link" href="/admin/questions/new">Upload media with a question set</Link></div> : rows.map((row) => (
      <article className="asset-library__item" key={row.id}>
        <header className="asset-library__header">
          <div><span className="status-chip">{row.status.replaceAll("_", " ")}</span> <span className="status-chip status-chip--muted">{row.processing_status}</span><h3>{row.file_name ?? row.storage_path.split("/").at(-1)}</h3></div>
          <code>{row.media_type}</code>
        </header>
        <dl className="asset-library__metadata">
          <div><dt>Size</dt><dd>{formatBytes(row.file_size_bytes)}</dd></div>
          <div><dt>Uploaded</dt><dd>{formatDate(row.created_at)}</dd></div>
          <div><dt>Uploaded by</dt><dd>{row.uploaded_by === userId ? "You" : row.uploaded_by ? row.uploaded_by.slice(0, 8) : "Legacy record"}</dd></div>
          <div><dt>Duration</dt><dd>{row.duration_seconds ? `${row.duration_seconds}s` : "—"}</dd></div>
        </dl>
        <div className="asset-library__preview">
          {row.preview_url && row.media_type.startsWith("image/") ? <img src={row.preview_url} alt={row.file_name ?? "Private question image"} />
            : row.preview_url && row.media_type.startsWith("audio/") ? <audio controls preload="metadata" src={row.preview_url}>Audio playback is not supported in this browser.</audio>
            : <p>Private preview is unavailable for this file type.</p>}
          {row.preview_url ? <a className="text-link" href={row.preview_url} download={row.file_name ?? undefined}>Download original</a> : null}
        </div>
        <div className="asset-library__links"><strong>Linked questions</strong>{row.questions.length ? <ul>{row.questions.map((question) => <li key={`${question.id}:${question.purpose}`}><Link className="text-link" href={`/admin/questions/${question.id}`}>{question.level} · {question.section} · {question.id.slice(0, 8)}</Link><span>{question.status.replaceAll("_", " ")} · {question.purpose.replaceAll("_", " ")}</span>{question.status === "draft" && (isAdmin || question.authored_by === userId) ? <button className="text-link" type="button" disabled={busyId === row.id} onClick={() => void unlink(row, question)}>Unlink</button> : null}</li>)}</ul> : <p>No question links.</p>}</div>
        <div className="asset-library__links"><strong>Linked exams</strong>{row.exams.length ? <ul>{row.exams.map((exam) => <li key={`${exam.form_code}:${exam.status}`}><span>{exam.form_code}</span><span>{exam.status}</span></li>)}</ul> : <p>No exam forms reference this file.</p>}</div>
        {!hidePerFileReview && canReview && row.status === "needs_review" && (isAdmin || row.uploaded_by !== userId) ? <QuestionSetMediaReviewActions assetId={row.id} fileName={row.file_name ?? row.storage_path.split("/").at(-1) ?? "media file"} isAdmin={isAdmin} /> : null}
        {canManageRow(row) || canLinkRow(row) ? <div className="asset-library__actions">
          {canLinkRow(row) && draftQuestions.length && row.status !== "retired" ? <div className="asset-library__link-form"><label>Link to a draft question<select value={linkTargets[row.id] ?? ""} onChange={(event) => setLinkTargets((values) => ({ ...values, [row.id]: event.target.value }))}><option value="">Choose question</option>{draftQuestions.filter((question) => !row.questions.some((linked) => linked.id === question.id && linked.purpose === (linkPurposes[row.id] ?? (row.media_type.startsWith("audio/") ? "question_audio" : "question_image")))).map((question) => <option key={question.id} value={question.id}>{question.level} · {question.section} · {question.id.slice(0, 8)}</option>)}</select></label><label>Purpose<select value={linkPurposes[row.id] ?? (row.media_type.startsWith("audio/") ? "question_audio" : "question_image")} onChange={(event) => setLinkPurposes((values) => ({ ...values, [row.id]: event.target.value }))}>{row.media_type.startsWith("audio/") ? <><option value="question_audio">Question audio</option><option value="stimulus_audio">Shared stimulus audio</option></> : <><option value="question_image">Question image</option><option value="stimulus_image">Shared stimulus image</option></>}</select></label><button className="btn btn--secondary" type="button" disabled={busyId === row.id || !linkTargets[row.id]} onClick={() => void linkToDraft(row)}>{busyId === row.id ? "Linking…" : "Link file"}</button></div> : null}
          {canManageRow(row) ? <>
          {!hidePerFileReview && row.status === "draft" ? (
            <button className="btn btn--secondary" type="button" disabled={busyId === row.id || bulkBusy} onClick={() => void submitForReview(row)}>{busyId === row.id ? "Submitting…" : "Submit asset for review"}</button>
          ) : null}
          {canEditRowFile(row) ? <>
            <button className="btn btn--secondary" type="button" disabled={busyId === row.id || bulkBusy} onClick={() => { setEditingId(editingId === row.id ? "" : row.id); setFileNames((values) => ({ ...values, [row.id]: row.file_name ?? "" })); }}>Edit details</button>
            <button className="btn btn--secondary" type="button" disabled={busyId === row.id || bulkBusy} onClick={() => inputRefs.current[row.id]?.click()}>Replace file</button>
            <input ref={(node) => { inputRefs.current[row.id] = node; }} className="sr-only" aria-label={`Choose a replacement for ${row.file_name ?? "question file"}`} type="file" accept="audio/*,image/jpeg,image/png,image/webp" disabled={busyId === row.id || bulkBusy} onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ""; void replaceFile(row, file); }} />
          </> : null}
          {row.questions.length === 0 && row.exams.length === 0 && ["draft", "retired"].includes(row.status) ? <button className="btn btn--secondary" type="button" disabled={busyId === row.id || bulkBusy} onClick={() => void deleteUnusedFile(row)}>{busyId === row.id ? "Removing…" : row.status === "retired" ? "Retry file removal" : "Delete unused file"}</button> : null}
          </> : null}
        </div> : null}
        {editingId === row.id ? <div className="asset-library__edit"><label>Display filename<input maxLength={240} value={fileNames[row.id] ?? ""} onChange={(event) => setFileNames((values) => ({ ...values, [row.id]: event.target.value }))} /></label><button className="btn btn--primary" type="button" disabled={busyId === row.id || bulkBusy} onClick={() => void saveFileName(row)}>{busyId === row.id ? "Saving…" : "Save file details"}</button></div> : null}
        {row.exams.length ? <p className="section-note">This media is referenced by an exam form and is protected from deletion so existing exam content keeps working. Unassign it from an editable draft form first; published forms keep their approved media.</p> : row.status === "approved" || row.status === "eligible_for_exam" || row.status === "rejected" || row.status === "retired" ? <p className="section-note">Reviewed media is immutable. Replace it by creating a new question revision and uploading a new asset.</p> : row.questions.length ? <p className="section-note">Edit or replace this file before final approval if needed. Final approval applies together at the end.</p> : null}
      </article>
    ))}
    {rows.length > 0 && (setId || approvableRows.length > 1 || draftSubmittableRows.length > 1) ? (
      <div className="question-set-section-review">
        <div className="question-set-section-review__intro">
          <strong>{approvedFileCount} of {rows.length} question files approved</strong>
          <span>
            {approvableRows.length > 0
              ? "Edit or replace any individual file above first, then approve all pending question files in one step."
              : draftSubmittableRows.length > 0
                ? "Edit or replace any individual file above first, then submit all draft files for review together."
                : "All files in this folder are already approved."}
          </span>
        </div>
        <div className="question-set-actions__buttons">
          {canReview && approvableRows.length > 0 ? (
            <button className="btn btn--primary" type="button" disabled={bulkBusy || Boolean(busyId)} onClick={() => void approveAllQuestionFiles()}>
              {bulkBusy ? "Approving files…" : `Approve all question files (${approvableRows.length})`}
            </button>
          ) : !canReview && draftSubmittableRows.length > 0 ? (
            <button className="btn btn--primary" type="button" disabled={bulkBusy || Boolean(busyId)} onClick={() => void submitAllDraftFiles()}>
              {bulkBusy ? "Submitting files…" : `Submit all draft files for review (${draftSubmittableRows.length})`}
            </button>
          ) : null}
        </div>
      </div>
    ) : null}
  </div>;
}
