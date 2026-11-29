"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createClientUuid } from "@/lib/client-uuid";

const mimeByExtension: Record<string, string> = {
  pdf: "application/pdf", mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", webm: "audio/webm",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", txt: "text/plain", csv: "text/csv", json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const roles = ["paper", "listening_paper", "audio", "image", "answer_key", "script", "reference"] as const;

function contentType(file: File) { return file.type || mimeByExtension[file.name.split(".").pop()?.toLowerCase() ?? ""] || ""; }

export function SourcePacketFileActions({ packetId, fileId, fileName, mediaType, fileSize, documentRole, sectionCode, userId }: {
  packetId: string; fileId: string; fileName: string; mediaType: string; fileSize: number; documentRole: string; sectionCode: string | null; userId: string;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [role, setRole] = useState(documentRole);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [removed, setRemoved] = useState(false);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    setError(""); setMessage("");
  }

  async function replace() {
    if (!file || busy) return;
    const type = contentType(file);
    const allowed = new Set(["application/pdf", "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm", "image/jpeg", "image/png", "image/webp", "text/plain", "text/csv", "application/json", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
    const sizeLimit = role === "audio" ? 50 : role === "paper" || role === "listening_paper" ? 100 : 25;
    if (!allowed.has(type)) return setError("Use a supported PDF, audio, image, text, JSON or office document.");
    if (file.size < 1 || file.size > sizeLimit * 1024 * 1024) return setError(`This file must be no larger than ${sizeLimit} MB for ${role.replaceAll("_", " ")} files.`);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setMessage("");
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "source-file";
    const path = `${userId}/${packetId}/${createClientUuid()}-${safeName}`;
    const { error: uploadError } = await supabase.storage.from("jlpt-demo-source-materials").upload(path, file, { contentType: type, cacheControl: "3600", upsert: false });
    if (uploadError) {
      setError(`Replacement upload failed: ${uploadError.message}`); setBusy(false); return;
    }
    const { data, error: replaceError } = await supabase.rpc("replace_demo_source_packet_file", {
      p_file_id: fileId, p_storage_path: path, p_file_name: file.name, p_media_type: type,
      p_file_size_bytes: file.size, p_document_role: role, p_section_code: sectionCode,
    });
    if (replaceError) {
      await supabase.storage.from("jlpt-demo-source-materials").remove([path]);
      setError(replaceError.message); setBusy(false); return;
    }
    const oldPath = typeof data === "string" ? data : "";
    const { error: cleanupError } = oldPath ? await supabase.storage.from("jlpt-demo-source-materials").remove([oldPath]) : { error: null };
    setMessage(cleanupError ? `File replaced. Old private file cleanup reported: ${cleanupError.message}` : "Source file replaced.");
    setFile(null); setBusy(false); router.refresh();
  }

  async function remove() {
    if (!window.confirm(`Remove “${fileName}” from this source packet and delete its private original? A packet must keep at least one PDF.`)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy) return setError("Your staff session is unavailable. Sign in again and retry.");
    setBusy(true); setError(""); setMessage("");
    const { data, error: removeError } = await supabase.rpc("remove_demo_source_packet_file", { p_file_id: fileId });
    if (removeError) { setError(removeError.message); setBusy(false); return; }
    const path = typeof data === "string" ? data : "";
    const { error: cleanupError } = path ? await supabase.storage.from("jlpt-demo-source-materials").remove([path]) : { error: null };
    setRemoved(true);
    setMessage(cleanupError ? `File removed from the packet. Private storage cleanup reported: ${cleanupError.message}` : "Source file removed.");
    setBusy(false); router.refresh();
  }

  if (removed) return <p className="source-file-actions__notice" role="status">{message}</p>;
  return <div className="source-file-actions">
    <label>Replace with<input type="file" accept=".pdf,.mp3,.m4a,.mp4,.aac,.ogg,.wav,.webm,.jpg,.jpeg,.png,.webp,.txt,.csv,.json,.docx,.xlsx,application/pdf,audio/*,image/*" disabled={busy} onChange={chooseFile} /></label>
    <label>Role<select value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>{roles.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
    {file ? <button className="text-link" type="button" disabled={busy} onClick={() => void replace()}>{busy ? "Replacing…" : `Replace with ${file.name}`}</button> : null}
    <button className="text-link source-file-actions__remove" type="button" disabled={busy} onClick={() => void remove()}>{busy ? "Working…" : "Remove file"}</button>
    {error ? <small role="alert">{error}</small> : null}{message ? <small role="status">{message}</small> : null}
    <span className="sr-only">Current file: {mediaType}, {(fileSize / 1024 / 1024).toFixed(1)} MB</span>
  </div>;
}
