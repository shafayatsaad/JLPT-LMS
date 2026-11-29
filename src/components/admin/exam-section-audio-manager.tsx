"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { ContinuousAudioPlayer, type ListeningCue } from "@/components/exam/continuous-audio-player";

type AudioOption = {
  id: string;
  file_name: string | null;
  media_type: string;
  duration_seconds: number | null;
  status: string;
  url: string | null;
};
type CueFormRow = { key: string; start: string; end: string; target: "instruction" | "group" | "question" | "image"; itemId: string; label: string };
type Section = { code: string; questions: Array<{ form_item_id: string; position: number; item_type_code: string }> };

function labels(nowPlaying = "Now listening") {
  return {
    title: "Complete section recording",
    preparing: "Loading and checking the complete recording…",
    ready: "Recording is ready. Start it when instructed.",
    playing: "Audio is playing",
    start: "Start Listening",
    recovery: "Use the one allowed recovery play",
    loadingError: "The recording could not be loaded. Check your connection, then try loading it again before starting.",
    noRecovery: "Playback was already started. This form does not allow another full play; the exam clock continues.",
    interrupted: "Playback stopped unexpectedly. The exam clock continues.",
    buffering: "Audio is buffering. Playback will resume at its current position if the connection recovers.",
    completed: "Audio completed",
    retryCompletion: "Retry saving completion",
    nowPlaying,
    invalidFile: "The recording could not be validated. Ask staff to check the uploaded file.",
  };
}

function newCue(): CueFormRow {
  return { key: crypto.randomUUID(), start: "0", end: "5", target: "instruction", itemId: "", label: "Listening instructions" };
}

export function ExamSectionAudioManager({ formId, frozen, canEdit, sections, audioOptions, assignedAudio }: {
  formId: string;
  frozen: boolean;
  canEdit: boolean;
  sections: Section[];
  audioOptions: AudioOption[];
  assignedAudio: Record<string, { asset_id: string; cue_map: ListeningCue[]; recovery_policy: "no_replay" | "one_recovery" }>;
}) {
  const router = useRouter();
  const [selectedAssets, setSelectedAssets] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(assignedAudio).map(([code, value]) => [code, value.asset_id])));
  const [cueRows, setCueRows] = useState<Record<string, CueFormRow[]>>(() => Object.fromEntries(Object.entries(assignedAudio).map(([code, value]) => [code, value.cue_map.map((cue) => ({
    key: crypto.randomUUID(), start: (cue.start_ms / 1000).toString(), end: (cue.end_ms / 1000).toString(),
    target: cue.target_type ?? "instruction", itemId: cue.form_item_id ?? "", label: cue.label ?? "",
  }))])));
  const [recoveryPolicies, setRecoveryPolicies] = useState<Record<string, "no_replay" | "one_recovery">>(() => Object.fromEntries(Object.entries(assignedAudio).map(([code, value]) => [code, value.recovery_policy])));
  const [busySection, setBusySection] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const optionsById = useMemo(() => new Map(audioOptions.map((asset) => [asset.id, asset])), [audioOptions]);

  function changeCue(sectionCode: string, key: string, patch: Partial<CueFormRow>) {
    setCueRows((current) => ({
      ...current,
      [sectionCode]: (current[sectionCode] ?? []).map((cue) => cue.key === key ? { ...cue, ...patch } : cue),
    }));
  }

  async function saveSection(section: Section) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Your staff session is unavailable. Sign in again.");
    const assetId = selectedAssets[section.code];
    if (!assetId) return setError(`Select an approved full recording for ${section.code}.`);
    const cues: ListeningCue[] = [];
    for (const row of cueRows[section.code] ?? []) {
      const startSeconds = Number(row.start);
      const endSeconds = Number(row.end);
      if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
        return setError(`Check the start and end timestamps for ${section.code}.`);
      }
      const target = row.target;
      const question = section.questions.find((item) => item.form_item_id === row.itemId);
      if (target !== "instruction" && !question) return setError(`Choose a question for the ${target} cue in ${section.code}.`);
      cues.push({
        start_ms: Math.round(startSeconds * 1000),
        end_ms: Math.round(endSeconds * 1000),
        target_type: target,
        ...(target === "instruction" ? {} : { form_item_id: row.itemId }),
        label: row.label.trim() || (question ? `Question ${question.position}` : "Listening instructions"),
      });
    }
    setBusySection(section.code); setError(""); setNotice("");
    const { error: saveError } = await supabase.rpc("set_exam_form_section_audio", {
      p_exam_form_id: formId,
      p_section_code: section.code,
      p_asset_id: assetId,
      p_cue_map: cues,
      p_recovery_policy: recoveryPolicies[section.code] ?? "no_replay",
    });
    setBusySection("");
    if (saveError) setError(saveError.message);
    else { setNotice(`${section.code} recording and playback settings saved. New attempts will use this exact original file.`); router.refresh(); }
  }

  return <section className="exam-section-audio-manager" aria-label="Full listening recordings">
    <header className="exam-section-audio-manager__header"><div><p className="exam-kicker">Listening setup</p><h2>Approved section recordings</h2><p>Select a complete recording that has been reviewed from its question set. Keep the source file whole; do not split it by question.</p></div><Link className="text-link" href="/admin/questions">Open Question Sets</Link></header>
    {!canEdit || frozen ? <p className="inline-notice">This form is no longer an editable draft, or your role is read-only. Create a new draft form to change section audio.</p> : null}
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {notice ? <p className="form-message form-message--success" role="status">{notice}</p> : null}
    <div className="exam-section-audio-manager__sections">{sections.map((section) => {
      const assigned = assignedAudio[section.code];
      const selected = optionsById.get(selectedAssets[section.code] ?? assigned?.asset_id);
      return <article className="exam-section-audio-manager__card" key={section.code}>
        <div className="exam-section-audio-manager__card-title"><span>{section.code.replaceAll("_", " ")}</span><small>{section.questions.length} questions</small></div>
        <label>Approved recording<select disabled={!canEdit || frozen || busySection === section.code} value={selectedAssets[section.code] ?? assigned?.asset_id ?? ""} onChange={(event) => setSelectedAssets((current) => ({ ...current, [section.code]: event.target.value }))}>
          <option value="">Choose one full recording</option>{audioOptions.map((asset) => <option key={asset.id} value={asset.id}>{asset.file_name ?? asset.id.slice(0, 8)} · {asset.status.replaceAll("_", " ")}</option>)}
        </select></label>
        {selected?.url ? <ContinuousAudioPlayer src={selected.url} fileName={selected.file_name ?? selected.id} durationSeconds={selected.duration_seconds} cues={assigned?.asset_id === selected.id ? assigned.cue_map : []} recoveryPolicy={recoveryPolicies[section.code] ?? assigned?.recovery_policy ?? "no_replay"} initialStatus="not_started" labels={labels()} preview /> : assigned && !selected ? <p className="inline-notice">The currently assigned recording is not in the available preview list.</p> : null}
        {canEdit && !frozen ? <>
          <details className="exam-section-audio-manager__advanced"><summary>Optional question and instruction timestamps</summary>
            <p>Use timestamps to show the current instruction, passage group, image or question while the complete recording continues.</p>
            {(cueRows[section.code] ?? []).map((cue, index) => <div className="exam-section-audio-manager__cue" key={cue.key}>
              <label>Start (seconds)<input type="number" min="0" step="0.1" value={cue.start} onChange={(event) => changeCue(section.code, cue.key, { start: event.target.value })} /></label>
              <label>End (seconds)<input type="number" min="0" step="0.1" value={cue.end} onChange={(event) => changeCue(section.code, cue.key, { end: event.target.value })} /></label>
              <label>Show for<select value={cue.target} onChange={(event) => changeCue(section.code, cue.key, { target: event.target.value as CueFormRow["target"] })}><option value="instruction">Instruction</option><option value="question">Question</option><option value="group">Passage group</option><option value="image">Image</option></select></label>
              {cue.target !== "instruction" ? <label>Question reference<select value={cue.itemId} onChange={(event) => changeCue(section.code, cue.key, { itemId: event.target.value })}><option value="">Choose question</option>{section.questions.map((question) => <option value={question.form_item_id} key={question.form_item_id}>Question {question.position} · {question.item_type_code.replaceAll("_", " ")}</option>)}</select></label> : null}
              <label className="exam-section-audio-manager__cue-label">Cue label<input maxLength={160} value={cue.label} onChange={(event) => changeCue(section.code, cue.key, { label: event.target.value })} placeholder={cue.target === "instruction" ? "Opening instructions" : `Question ${index + 1}`} /></label>
              <button className="exam-finish-link" type="button" aria-label={`Remove timestamp cue ${index + 1}`} onClick={() => setCueRows((current) => ({ ...current, [section.code]: (current[section.code] ?? []).filter((row) => row.key !== cue.key) }))}><Trash2 size={15} aria-hidden="true" /> Remove</button>
            </div>)}
            <button className="btn btn--secondary" type="button" onClick={() => setCueRows((current) => ({ ...current, [section.code]: [...(current[section.code] ?? []), newCue()] }))}><Plus size={15} aria-hidden="true" /> Add timestamp cue</button>
          </details>
          <label className="exam-section-audio-manager__recovery">Interruption policy<select value={recoveryPolicies[section.code] ?? assigned?.recovery_policy ?? "no_replay"} onChange={(event) => setRecoveryPolicies((current) => ({ ...current, [section.code]: event.target.value as "no_replay" | "one_recovery" }))}><option value="no_replay">No replay after an interruption (recommended)</option><option value="one_recovery">Allow one explicit full recovery replay</option></select><small>The clock never stops. Completing the recording always prevents another play.</small></label>
          <div className="product-cta-row"><button className="btn btn--primary" type="button" disabled={busySection === section.code || frozen || !canEdit || !selectedAssets[section.code]} onClick={() => void saveSection(section)}>{busySection === section.code ? "Saving…" : "Save section recording"}</button></div>
          <p className="section-note">To add or review a recording, open the related question set and use its Full listening recordings section. Approved files appear in this list after review.</p>
        </> : null}
      </article>;
    })}</div>
  </section>;
}
