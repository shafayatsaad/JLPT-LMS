"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createClientUuid } from "@/lib/client-uuid";
import { SourcePdfWorkbench } from "@/components/admin/source-pdf-workbench";
import { SourcePacketFileActions } from "@/components/admin/source-packet-file-actions";

export type SourcePacketFileRow = {
  id: string;
  file_name: string;
  media_type: string;
  file_size_bytes: number;
  document_role: string;
  section_code: string | null;
  file_url: string | null;
};

export type DemoSourcePacketRow = {
  id: string;
  title: string;
  level: string;
  release_label: string;
  source_kind: string;
  section_code: string | null;
  pdf_file_name: string;
  pdf_bytes: number;
  audio_file_name: string | null;
  audio_bytes: number | null;
  uploaded_by: string;
  rights_status: string;
  rights_notes: string;
  created_at: string;
  pdf_url: string | null;
  audio_url: string | null;
  files: SourcePacketFileRow[];
};

type DocumentRole = "paper" | "listening_paper" | "audio" | "image" | "answer_key" | "script" | "reference";
type SelectedSourceFile = { file: File; role: DocumentRole };
type UploadSpec = { path: string; file: File; role: DocumentRole; type: string };

const maxFileBytes: Record<DocumentRole, number> = { paper: 100, listening_paper: 100, audio: 50, image: 25, answer_key: 25, script: 25, reference: 25 };
const allowedMimeTypes = new Set([
  "application/pdf", "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm",
  "image/jpeg", "image/png", "image/webp", "text/plain", "text/csv", "application/json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const mimeByExtension: Record<string, string> = {
  pdf: "application/pdf", mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", webm: "audio/webm",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", txt: "text/plain", csv: "text/csv", json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function mimeFor(file: File) { return allowedMimeTypes.has(file.type) ? file.type : mimeByExtension[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? ""; }
function roleFor(file: File): DocumentRole {
  const type = mimeFor(file); const name = file.name.toLowerCase();
  if (type === "application/pdf") return name.includes("listen") ? "listening_paper" : "paper";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("image/")) return "image";
  if (/answer|key|solution/.test(name)) return "answer_key";
  if (/script|transcript/.test(name)) return "script";
  return "reference";
}

export function DemoSourcePacketManager({ packets, canUpload = true, canArchive = false, canManage = canUpload, userId }: { packets: DemoSourcePacketRow[]; canUpload?: boolean; canArchive?: boolean; canManage?: boolean; userId: string }) {
  const router = useRouter();
  const folderRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<SelectedSourceFile[]>([]);
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState("N5");
  const [releaseLabel, setReleaseLabel] = useState("");
  const [sourceKind, setSourceKind] = useState("practice_paper");
  const [sectionCode, setSectionCode] = useState("");
  const [rightsStatus, setRightsStatus] = useState("unconfirmed");
  const [rightsNotes, setRightsNotes] = useState("Owner-provided file for the private local demo; rights for public redistribution are unconfirmed.");
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [archivedPacketIds, setArchivedPacketIds] = useState<Set<string>>(() => new Set());
  const visiblePackets = packets.filter((packet) => !archivedPacketIds.has(packet.id));

  useEffect(() => { folderRef.current?.setAttribute("webkitdirectory", ""); }, []);

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    setError(""); setMessage("");
    setSelectedFiles(files.map((file) => ({ file, role: roleFor(file) })));
    const pdf = files.find((file) => mimeFor(file) === "application/pdf");
    const folder = (pdf as (File & { webkitRelativePath?: string }) | undefined)?.webkitRelativePath?.split("/")[0] ?? "";
    if (!title && folder) setTitle(folder.replaceAll("_", " ").replaceAll("-", " "));
    if (!releaseLabel && pdf) setReleaseLabel(pdf.name.replace(/\.pdf$/i, ""));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setMessage("");
    const pdfs = selectedFiles.filter(({ file }) => mimeFor(file) === "application/pdf");
    if (!pdfs.length) return setError("Add at least one source PDF. You may select more PDFs, complete audio, images, and answer-key or script documents too.");
    if (selectedFiles.length > 40) return setError("A source packet can contain up to 40 files.");
    for (const item of selectedFiles) {
      const type = mimeFor(item.file);
      if (!type || !allowedMimeTypes.has(type)) return setError(`“${item.file.name}” is not a supported source file. Use PDF, supported audio/image, TXT, CSV, JSON, DOCX, or XLSX.`);
      const max = maxFileBytes[item.role] * 1024 * 1024;
      if (item.file.size < 1 || item.file.size > max) return setError(`“${item.file.name}” must be no larger than ${maxFileBytes[item.role]} MB for ${item.role.replaceAll("_", " ")} files.`);
    }
    if (rightsNotes.trim().length < 10) return setError("Add a note about the source rights and intended private use.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return setError("Sign in again before uploading source material.");

    setBusy(true); setUploadProgress(0);
    const packetKey = createClientUuid();
    const uploads: UploadSpec[] = selectedFiles.map(({ file, role }) => ({
      path: `${user.id}/${packetKey}/${createClientUuid()}-${file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120)}`,
      file, role, type: mimeFor(file),
    }));
    const uploaded: string[] = [];
    try {
      const uploadBatchSize = 3;
      for (let offset = 0; offset < uploads.length; offset += uploadBatchSize) {
        const batch = uploads.slice(offset, offset + uploadBatchSize);
        const results = await Promise.all(batch.map(async (item) => {
          const { error: uploadError } = await supabase.storage.from("jlpt-demo-source-materials").upload(item.path, item.file, { contentType: item.type, cacheControl: "3600", upsert: false });
          return { item, uploadError };
        }));
        for (const result of results) {
          if (!result.uploadError) uploaded.push(result.item.path);
        }
        setUploadProgress(uploaded.length);
        const failed = results.find((result) => result.uploadError);
        if (failed?.uploadError) throw new Error(`Could not upload ${failed.item.file.name}: ${failed.uploadError.message}`);
      }
      const { error: packetError } = await supabase.rpc("create_demo_source_packet_with_files", {
        p_title: title.trim(), p_level: level, p_release_label: releaseLabel.trim(), p_source_kind: sourceKind,
        p_section_code: sectionCode || null, p_rights_status: rightsStatus, p_rights_notes: rightsNotes.trim(),
        p_files: uploads.map((item) => ({ storage_path: item.path, file_name: item.file.name, media_type: item.type, file_size_bytes: item.file.size, document_role: item.role, section_code: sectionCode || null })),
      });
      if (packetError) throw new Error(packetError.message);
      setMessage("Private source packet saved with all originals. Files are staff-only; the supplied rights status remains visible to reviewers.");
      setSelectedFiles([]); setTitle(""); setReleaseLabel(""); setSectionCode("");
      if (folderRef.current) folderRef.current.value = "";
      router.refresh();
    } catch (cause) {
      if (uploaded.length) await supabase.storage.from("jlpt-demo-source-materials").remove(uploaded);
      setError(cause instanceof Error ? cause.message : "The source packet could not be saved.");
    } finally { setBusy(false); setUploadProgress(0); }
  }

  async function archive(packetId: string) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return;
    setBusy(true); setError(""); setMessage("");
    const { error: archiveError } = await supabase.rpc("archive_demo_source_packet", { p_packet_id: packetId });
    if (archiveError) setError(archiveError.message);
    else {
      setArchivedPacketIds((current) => new Set(current).add(packetId));
      setMessage("Source packet archived; the private originals remain preserved.");
      router.refresh();
    }
    setBusy(false);
  }

  return <div className="demo-source-manager">
    <p className="workflow-note"><strong>Private source library.</strong> Upload a group of examination originals together: one or more PDFs, complete audio, images, answer keys, scripts, and notes. Nothing in this library is published to learners. Rights must be confirmed before adapting material for publication.</p>
    {canUpload ? <form className="auth-form demo-source-form" onSubmit={(event) => void save(event)}>
      <div className="source-upload-picker"><label>Choose multiple source files<input type="file" multiple accept=".pdf,.mp3,.m4a,.mp4,.aac,.ogg,.wav,.webm,.jpg,.jpeg,.png,.webp,.txt,.csv,.json,.docx,.xlsx,application/pdf,audio/*,image/*" onChange={addFiles} /></label><label>Or select a source folder<input ref={folderRef} type="file" multiple onChange={addFiles} /></label></div>
      <div className="source-file-role-list">{selectedFiles.map((item, index) => <div className="source-file-role-row" key={`${item.file.name}-${item.file.size}-${index}`}><span><strong>{item.file.name}</strong><small>{(item.file.size / 1024 / 1024).toFixed(1)} MB · {mimeFor(item.file) || "unknown file type"}</small></span><label>File role<select value={item.role} onChange={(event) => setSelectedFiles((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, role: event.target.value as DocumentRole } : row))}>{(["paper", "listening_paper", "audio", "image", "answer_key", "script", "reference"] as DocumentRole[]).map((role) => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}</select></label></div>)}</div>
      <div className="question-authoring-form__grid">
        <label>Display title<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>JLPT level<select value={level} onChange={(event) => setLevel(event.target.value)}>{["N1", "N2", "N3", "N4", "N5"].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Year / session<input required maxLength={100} placeholder="2013年7月" value={releaseLabel} onChange={(event) => setReleaseLabel(event.target.value)} /></label>
        <label>Exam section<select value={sectionCode} onChange={(event) => setSectionCode(event.target.value)}><option value="">Not set / mixed source</option><option value="vocabulary">Vocabulary</option><option value="grammar-reading">Grammar and reading</option><option value="listening">Listening</option></select></label>
        <label>Use<select value={sourceKind} onChange={(event) => setSourceKind(event.target.value)}><option value="practice_paper">Practice paper source</option><option value="layout_reference">Layout reference only</option></select></label>
        <label>Rights status<select value={rightsStatus} onChange={(event) => setRightsStatus(event.target.value)}><option value="unconfirmed">Unconfirmed · private source only</option><option value="licensed">Licensed</option><option value="permission_granted">Permission granted</option><option value="public_domain">Public domain</option></select></label>
      </div>
      <label>Rights and usage notes<textarea required minLength={10} maxLength={2000} rows={3} value={rightsNotes} onChange={(event) => setRightsNotes(event.target.value)} /></label>
      {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
      {busy ? <p className="section-note" role="status" aria-live="polite">Uploading {uploadProgress} of {selectedFiles.length} private source files…</p> : null}
      <button className="btn btn--primary" type="submit" disabled={busy}>{busy ? `Uploading ${uploadProgress}/${selectedFiles.length}…` : "Upload private source packet"}</button>
    </form> : <p className="section-note">Source uploads are available to content editors and administrators.</p>}
    <div className="demo-source-list">
      {visiblePackets.length ? visiblePackets.map((packet) => <article className="paper-panel demo-source-card" key={packet.id}>
        <header><div><span className="status-chip status-chip--muted">{packet.level}{packet.section_code ? ` · ${packet.section_code}` : ""} · {packet.rights_status.replaceAll("_", " ")}</span><h3>{packet.title}</h3><p>{packet.release_label} · {packet.source_kind.replaceAll("_", " ")}</p></div>{canArchive ? <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void archive(packet.id)}>Archive</button> : null}</header>
        <div className="demo-source-card__files"><span>{packet.files.length} private source file{packet.files.length === 1 ? "" : "s"} · primary PDF: {packet.pdf_file_name}</span><span>Uploaded {new Date(packet.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" })} by {packet.uploaded_by === userId ? "you" : packet.uploaded_by.slice(0, 8)}</span></div>
        <details className="source-packet-file-details"><summary>View, replace or remove original files</summary><ul>{packet.files.map((file) => <li key={file.id}><div className="source-packet-file-details__file"><span><strong>{file.file_name}</strong><small>{file.document_role.replaceAll("_", " ")}{file.section_code ? ` · ${file.section_code}` : ""} · {file.media_type} · {(file.file_size_bytes / (1024 * 1024)).toFixed(1)} MB</small></span>{file.file_url ? <a className="text-link" href={file.file_url} download={file.file_name}>Download original</a> : <small>Download link unavailable</small>}{file.document_role === "audio" && file.file_url ? <audio controls preload="none" src={file.file_url}>Audio preview is unavailable in this browser.</audio> : null}{file.document_role === "image" && file.file_url ? <details><summary>Preview source image</summary><img className="source-packet-image-preview" src={file.file_url} alt={`Source asset ${file.file_name}`} loading="lazy" /></details> : null}{canManage && packet.uploaded_by === userId ? <SourcePacketFileActions packetId={packet.id} fileId={file.id} fileName={file.file_name} mediaType={file.media_type} fileSize={file.file_size_bytes} documentRole={file.document_role} sectionCode={file.section_code} userId={userId} /> : null}</div></li>)}</ul></details>
        {packet.pdf_url ? <><details><summary>Preview primary paper reference</summary><iframe title={`${packet.title} PDF reference`} src={packet.pdf_url} loading="lazy" /></details><a className="text-link" href={packet.pdf_url} download={packet.pdf_file_name}>Download original PDF</a><SourcePdfWorkbench packet={{ id: packet.id, title: packet.title, level: packet.level, releaseLabel: packet.release_label, pdfName: packet.pdf_file_name, rightsStatus: packet.rights_status, rightsNotes: packet.rights_notes, pdfFiles: packet.files.filter((file) => file.media_type === "application/pdf" && file.file_url).map((file) => ({ fileName: file.file_name, url: file.file_url! })) }} pdfUrl={packet.pdf_url} /></> : <p className="section-note">PDF preview URL could not be created.</p>}
        {packet.audio_url ? <><audio controls preload="none" src={packet.audio_url}>Audio playback is not supported in this browser.</audio><a className="text-link" href={packet.audio_url} download={packet.audio_file_name ?? undefined}>Download primary original audio</a></> : null}
        <p className="section-note">Rights note: {packet.rights_notes}</p>
      </article>) : <div className="empty-state"><p>No private source packets have been uploaded yet.</p></div>}
    </div>
  </div>;
}
