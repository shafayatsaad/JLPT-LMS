"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createClientUuid } from "@/lib/client-uuid";

type FileRow = { id: string; name: string; storagePath: string; size: number; createdAt: string; source: "source" };
type AssetRow = { id: string; name: string; storagePath: string; size: number; duration: number | null; createdAt: string; status: string; uploaded_by: string | null; url: string | null; source: "exam" };
const supportedAudioTypes = new Set(["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm"]);

function audioMediaType(file: File) {
  if (supportedAudioTypes.has(file.type)) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase();
  const byExtension: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", webm: "audio/webm" };
  return extension ? byExtension[extension] ?? "" : "";
}

function duration(file: File) {
  return new Promise<number>((resolve, reject) => {
    const audio = new Audio(); const url = URL.createObjectURL(file);
    const timeout = window.setTimeout(() => finish(), 15000);
    let settled = false;
    const finish = (value?: number) => { if (settled) return; settled = true; window.clearTimeout(timeout); URL.revokeObjectURL(url); audio.removeAttribute("src"); audio.load(); if (value) resolve(value); else reject(new Error("Could not read audio duration within 15 seconds. Try MP3, M4A/MP4, AAC, OGG, WAV or WebM.")); };
    audio.addEventListener("loadedmetadata", () => finish(audio.duration), { once: true });
    audio.addEventListener("error", () => finish(), { once: true }); audio.src = url;
  });
}

export function ExamSetListeningUpload({ setId, userId, canManage, isAdmin, sourceFiles, directAssets }: {
  setId: string; userId: string; canManage: boolean; isAdmin: boolean; sourceFiles: FileRow[]; directAssets: AssetRow[];
}) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
    const type = audioMediaType(file);
    if (!type || file.size < 1 || file.size > 100 * 1024 * 1024) return setError("Choose one supported complete audio file up to 100 MB.");
    const supabase = createSupabaseBrowserClient(); if (!supabase) return setError("Sign in again before uploading.");
    setBusy(true); setError(""); setNotice("");
    try {
      const seconds = await duration(file); const path = `${userId}/exam-audio/${setId}/${createClientUuid()}-${file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120)}`;
      const uploaded = await supabase.storage.from("jlpt-question-assets").upload(path, file, { contentType: type, upsert: false });
      if (uploaded.error) throw uploaded.error;
      const registered = await supabase.rpc("register_exam_section_audio_asset", { p_storage_path: path, p_media_type: type, p_file_name: file.name, p_file_size_bytes: file.size, p_duration_seconds: seconds });
      if (registered.error || typeof registered.data !== "string") { await supabase.storage.from("jlpt-question-assets").remove([path]); throw registered.error ?? new Error("Audio registration failed."); }
      const submitted = await supabase.rpc("submit_content_asset_for_review", { p_asset_id: registered.data });
      if (submitted.error) throw submitted.error;
      setNotice("Complete audio uploaded and added to the listening section review. Approve it together with that section's questions."); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Audio upload failed."); }
    finally { setBusy(false); }
  }
  async function remove(asset: AssetRow) {
    if (!window.confirm(`Remove ${asset.name} from this set?`)) return;
    const supabase = createSupabaseBrowserClient(); if (!supabase) return setError("Sign in again before removing files.");
    setBusy(true); setError(""); const result = await supabase.rpc("request_question_asset_delete", { p_asset_id: asset.id });
    if (result.error) setError(result.error.message);
    else { const path = typeof result.data === "string" ? result.data : ""; if (path) await supabase.storage.from("jlpt-question-assets").remove([path]); setNotice("Audio removed from this set."); router.refresh(); }
    setBusy(false);
  }
  async function submit(asset: AssetRow) {
    const supabase = createSupabaseBrowserClient(); if (!supabase) return setError("Sign in again before submitting this recording.");
    setBusy(true); setError(""); setNotice("");
    const result = await supabase.rpc("submit_content_asset_for_review", { p_asset_id: asset.id });
    if (result.error) setError(result.error.message);
    else { setNotice("Recording added to the listening section review."); router.refresh(); }
    setBusy(false);
  }
  const date = (value: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(value));
  return <div className="set-listening-files">
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}{notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    {canManage ? <label className="btn btn--secondary set-listening-files__upload">Upload complete listening audio<input type="file" accept="audio/*" disabled={busy} onChange={(event) => void upload(event)} /></label> : null}
    <p className="field-hint">Upload the complete listening recording here. It is reviewed with the listening section in one action, then can be attached to the exam form.</p>
    {directAssets.map((asset) => <article className="set-listening-file" key={asset.id}><div><strong>{asset.name}</strong><small>{asset.status.replaceAll("_", " ")} · {asset.duration ? `${Math.round(asset.duration)} sec · ` : ""}{(asset.size / 1024 / 1024).toFixed(1)} MB · uploaded {date(asset.createdAt)}</small>{asset.url ? <audio controls preload="metadata" src={asset.url}>Audio preview unavailable.</audio> : null}{asset.status === "draft" && (isAdmin || asset.uploaded_by === userId) ? <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void submit(asset)}>{busy ? "Saving…" : "Add to listening section review"}</button> : null}</div>{canManage ? <button className="text-link source-file-actions__remove" type="button" disabled={busy} onClick={() => void remove(asset)}>Remove</button> : null}</article>)}
    {sourceFiles.map((file) => <article className="set-listening-file" key={file.id}><div><strong>{file.name}</strong><small>Source original · uploaded {date(file.createdAt)}</small></div><span className="status-chip status-chip--muted">Original</span></article>)}
    {!directAssets.length && !sourceFiles.length ? <p className="empty-state">No listening recording uploaded for this set yet.</p> : null}
  </div>;
}
