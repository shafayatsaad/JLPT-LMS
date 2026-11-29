"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type Blueprint = { id: string; level: string; version: number };
type Slot = { slot_order: number; test_section_code: string; score_category_code: string; item_type_code: string; question_quota: number; section_duration_seconds: number; required_asset_types: string[] };
type Question = { id: string; level: string; test_section_code: string; score_category_code: string; item_type_code: string; created_at: string; question_set_id?: string | null; question_set_title?: string | null; question_set_position?: number | null };
type ExamFormRow = { id: string; form_code: string; level: string; version: number; status: string; access_tier: string; is_frozen: boolean; published_at: string | null; created_by: string; item_count: number };
export type ApprovedQuestionSetChoice = { id: string; title: string; level: string; question_count: number };

function keyFor(value: { test_section_code: string; score_category_code: string; item_type_code: string }) {
  return [value.test_section_code, value.score_category_code, value.item_type_code].join("::");
}

export function ExamSetFormBuilder({ choices, allowFree }: { choices: ApprovedQuestionSetChoice[]; allowFree: boolean }) {
  const router = useRouter();
  const [setId, setSetId] = useState("");
  const [formCode, setFormCode] = useState("N5-MOCK-001");
  const [accessTier, setAccessTier] = useState("premium");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [createdFormId, setCreatedFormId] = useState("");
  const selectedSet = choices.find((choice) => choice.id === setId);

  async function createDraft() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Sign in again before building a mock.");
    setBusy(true); setError(""); setCreatedFormId("");
    const { data, error: createError } = await supabase.rpc("create_exam_form_from_question_set_draft", {
      p_set_id: setId,
      p_form_code: formCode.trim(),
      p_access_tier: accessTier,
    });
    setBusy(false);
    if (createError || typeof data !== "string") return setError(createError?.message ?? "The draft form could not be created.");
    setCreatedFormId(data);
    router.refresh();
  }

  return <div className="workflow-stack">
    <p className="workflow-note"><strong>One approved set builds the whole draft.</strong> Question counts and item types are taken from the set in its uploaded order. Standard section times are prefilled. The listening section still needs a complete approved recording before publication.</p>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {createdFormId ? <p className="form-message form-message--success" role="status">Draft created from {selectedSet?.question_count ?? "the approved"} questions. <Link className="text-link" href={`/admin/exam-forms/${createdFormId}`}>Open the form setup</Link> to attach listening audio and publish it.</p> : null}
    {choices.length ? <>
      <div className="workflow-form__row">
        <label>Approved question set<select value={setId} onChange={(event) => {
          const nextId = event.target.value;
          setSetId(nextId);
          const nextSet = choices.find((choice) => choice.id === nextId);
          if (nextSet) setFormCode(`${nextSet.level}-MOCK-001`);
          setCreatedFormId(""); setError("");
        }}><option value="">Choose a complete set</option>{choices.map((choice) => <option value={choice.id} key={choice.id}>{choice.title} · {choice.level} · {choice.question_count} questions</option>)}</select></label>
        <label>Form code<input value={formCode} onChange={(event) => setFormCode(event.target.value)} maxLength={64} required /></label>
        <label>Access<select value={accessTier} onChange={(event) => setAccessTier(event.target.value)}>{allowFree ? <option value="free">Free sample</option> : null}<option value="premium">Premium</option></select></label>
      </div>
      <button className="btn btn--primary" type="button" disabled={!setId || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(formCode.trim()) || busy} onClick={() => void createDraft()}>{busy ? "Building draft…" : `Build full ${selectedSet?.level ?? "JLPT"} mock draft`}</button>
    </> : <div className="empty-state"><p>No complete, approved question sets are ready to assemble.</p><Link className="text-link" href="/admin/questions">Open Question Sets</Link></div>}
  </div>;
}

export function ExamFormAssembly({ enabled, allowFree }: { enabled: boolean; allowFree: boolean }) {
  const router = useRouter();
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [blueprintsLoading, setBlueprintsLoading] = useState(enabled);
  const [blueprintId, setBlueprintId] = useState("");
  const [wizardStep, setWizardStep] = useState(1);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [formCode, setFormCode] = useState("N5-DEMO-01");
  const [version, setVersion] = useState("1");
  const [accessTier, setAccessTier] = useState("premium");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    async function loadBlueprints() {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        if (!cancelled) { setError("Supabase is not configured in this browser session."); setBlueprintsLoading(false); }
        return;
      }
      const { data, error: queryError } = await supabase.from("exam_blueprints").select("id,level,version").in("status", ["approved", "eligible_for_exam"]).order("level").order("version", { ascending: false }).limit(100);
      if (cancelled) return;
      if (queryError) setError(queryError.message);
      setBlueprints((data ?? []) as Blueprint[]);
      setBlueprintsLoading(false);
    }
    void loadBlueprints();
    return () => { cancelled = true; };
  }, [enabled]);

  useEffect(() => {
    if (!blueprintId) return;
    let cancelled = false;
    async function loadAssemblySource() {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;
      setLoading(true);
      setError("");
      const chosen = blueprints.find((row) => row.id === blueprintId);
      if (!chosen) return setLoading(false);
      const [slotResult, questionResult, formResult] = await Promise.all([
        supabase.from("blueprint_slots").select("slot_order,test_section_code,score_category_code,item_type_code,question_quota,section_duration_seconds,required_asset_types").eq("blueprint_id", blueprintId).order("slot_order"),
        supabase.from("questions").select("id,level,test_section_code,score_category_code,item_type_code,created_at,question_set_items(set_id,position,question_sets(title))").eq("level", chosen.level).in("status", ["approved", "eligible_for_exam"]).order("created_at", { ascending: false }).limit(1500),
        supabase.from("exam_forms").select("version").eq("blueprint_id", blueprintId).order("version", { ascending: false }).limit(100),
      ]);
      if (cancelled) return;
      setLoading(false);
      const queryError = slotResult.error ?? questionResult.error ?? formResult.error;
      if (queryError) setError(queryError.message);
      setSlots((slotResult.data ?? []) as Slot[]);
      const groupedQuestions = (questionResult.data ?? []).map((raw) => {
        const row = raw as unknown as Question & { question_set_items?: { set_id: string; position: number; question_sets?: { title: string } | null }[] };
        const group = row.question_set_items?.[0];
        return { ...row, question_set_id: group?.set_id ?? null, question_set_position: group?.position ?? null, question_set_title: group?.question_sets?.title ?? "Loose question" };
      });
      setQuestions(groupedQuestions);
      setVersion(String(Math.max(0, ...((formResult.data ?? []) as { version: number }[]).map((form) => form.version)) + 1));
      setSelected([]);
    }
    void loadAssemblySource();
    return () => { cancelled = true; };
  }, [blueprintId, blueprints]);

  const expected = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const slot of slots) counts[keyFor(slot)] = (counts[keyFor(slot)] ?? 0) + slot.question_quota;
    return counts;
  }, [slots]);
  const selectedByKey = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const question of questions) if (selected.includes(question.id)) counts[keyFor(question)] = (counts[keyFor(question)] ?? 0) + 1;
    return counts;
  }, [questions, selected]);
  const countsComplete = slots.length > 0 && Object.entries(expected).every(([key, count]) => selectedByKey[key] === count) && selected.length === Object.values(expected).reduce((sum, count) => sum + count, 0);
  const canCreate = wizardStep === 3 && countsComplete && /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(formCode.trim());
  const visibleQuestions = questions.filter((question) => {
    const belongs = Object.hasOwn(expected, keyFor(question));
    const searchable = `${question.test_section_code} ${question.score_category_code} ${question.item_type_code} ${question.id}`.toLowerCase();
    return belongs && searchable.includes(filter.toLowerCase());
  });

  function toggleQuestion(question: Question) {
    setSelected((current) => {
      if (current.includes(question.id)) return current.filter((id) => id !== question.id);
      const key = keyFor(question);
      if ((selectedByKey[key] ?? 0) >= (expected[key] ?? 0)) return current;
      return [...current, question.id];
    });
  }

  async function createDraft() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    setError("");
    setMessage("");
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc("create_exam_form_draft", {
      p_blueprint_id: blueprintId,
      p_form_code: formCode.trim(),
      p_version: Number(version),
      p_access_tier: accessTier,
      p_question_ids: selected,
    });
    setBusy(false);
    if (rpcError) return setError(rpcError.message);
    setMessage(`Draft form ${formCode.toUpperCase()} created (${String(data)}). A different reviewer must validate and publish it.`);
    setSelected([]);
    setWizardStep(1);
    router.refresh();
  }

  if (!enabled) return <div className="empty-state"><p>Your role can review forms but cannot assemble them.</p></div>;
  return <div className="workflow-stack">
    <p className="workflow-note"><strong>Build a paper in three steps.</strong> Choose the approved blueprint, assemble reviewed questions to the exact counts, then check the form details and create a draft. A separate reviewer validates, previews, and publishes the frozen snapshot. Premium is the default; only an administrator can designate a reviewed demo or introductory form as free.</p>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
    <label>Approved blueprint<select value={blueprintId} onChange={(event) => {
      const nextBlueprintId = event.target.value;
      setBlueprintId(nextBlueprintId);
      setWizardStep(nextBlueprintId ? 2 : 1);
      setSlots([]);
      setQuestions([]);
      setSelected([]);
      setError("");
    }}><option value="">Choose a blueprint</option>{blueprints.map((blueprint) => <option key={blueprint.id} value={blueprint.id}>{blueprint.level} · version {blueprint.version}</option>)}</select></label>
    {blueprintsLoading ? <p className="section-note" role="status">Loading approved blueprints…</p> : null}
    {!blueprintsLoading && !error && !blueprints.length ? <p className="section-note">No approved blueprint is available yet. <Link href="/admin/blueprints#create-blueprint">Create a draft in Exam Blueprints</Link>, submit it for review, then ask a different reviewer to approve it.</p> : null}
    {slots.length ? <>
      <ol className="exam-builder-steps" aria-label="Exam form build steps"><li className={wizardStep === 1 ? "is-active" : "is-complete"}><span>1</span><strong>Blueprint</strong></li><li className={wizardStep === 2 ? "is-active" : wizardStep > 2 ? "is-complete" : ""}><span>2</span><strong>Questions</strong></li><li className={wizardStep === 3 ? "is-active" : ""}><span>3</span><strong>Form details</strong></li></ol>
      <div className="table-scroll"><table><thead><tr><th>Section</th><th>Category</th><th>Item type</th><th>Required</th><th>Selected</th><th>Timing</th></tr></thead><tbody>{slots.map((slot) => <tr key={slot.slot_order}><td>{slot.test_section_code}</td><td>{slot.score_category_code}</td><td>{slot.item_type_code}</td><td>{slot.question_quota}</td><td>{selectedByKey[keyFor(slot)] ?? 0}</td><td>{Math.round(slot.section_duration_seconds / 60)} min</td></tr>)}</tbody></table></div>
      {wizardStep === 2 ? <>
      <div className="exam-builder-section-heading"><h3>Choose approved questions</h3><p>{selected.length} of {Object.values(expected).reduce((sum, count) => sum + count, 0)} selected · grouped by uploaded question set; quotas must be met exactly.</p></div>
      <div className="workflow-form__row">
        <label>Filter eligible questions<input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Section, item type, or question ID" /></label>
      </div>
      {loading ? <p className="section-note">Loading approved questions…</p> : !visibleQuestions.length ? <p className="section-note">No approved questions match these blueprint slots at this level.</p> : <div className="workflow-question-list">{visibleQuestions.map((question) => {
        const isSelected = selected.includes(question.id);
        const key = keyFor(question);
        const atCapacity = !isSelected && (selectedByKey[key] ?? 0) >= (expected[key] ?? 0);
        return <label className="workflow-question" key={question.id}><input type="checkbox" checked={isSelected} disabled={atCapacity || loading} onChange={() => toggleQuestion(question)} /><span><strong>{question.test_section_code} · {question.item_type_code}</strong><small>{question.question_set_title ?? "Loose question"} · {question.question_set_position ? `Question ${question.question_set_position} · ` : ""}{question.score_category_code} · <code>{question.id.slice(0, 12)}</code></small></span><span className="workflow-question__state">{isSelected ? "Selected" : `${selectedByKey[key] ?? 0}/${expected[key] ?? 0} in slot`}</span></label>;
      })}</div>}
      <button className="btn btn--primary" type="button" onClick={() => { setWizardStep(3); setError(""); }} disabled={!countsComplete || busy || loading}>Review form details</button>
      </> : null}
      {wizardStep === 3 ? <div className="exam-builder-form-details"><div className="exam-builder-section-heading"><h3>Review the assembled form</h3><p>All section quotas are met. The form will remain a draft until an independent reviewer validates and publishes it.</p></div><div className="workflow-form__row">
        <label>Form code<input value={formCode} onChange={(event) => setFormCode(event.target.value)} required maxLength={64} /></label>
        <label>Version<input type="number" min="1" value={version} onChange={(event) => setVersion(event.target.value)} required /></label>
        <label>Access tier<select value={accessTier} onChange={(event) => setAccessTier(event.target.value)}>{allowFree ? <option value="free">Free · reviewed demo/intro</option> : null}<option value="premium">Premium · full mock</option></select></label>
      </div><ul className="exam-builder-review-list">{slots.map((slot) => <li key={slot.slot_order}><span>{slot.test_section_code} · {slot.score_category_code} · {slot.item_type_code}</span><strong>{selectedByKey[keyFor(slot)] ?? 0}/{slot.question_quota} questions · {Math.round(slot.section_duration_seconds / 60)} min</strong></li>)}</ul><div className="product-cta-row"><button className="btn btn--secondary" type="button" onClick={() => setWizardStep(2)}>Back to question selection</button><button className="btn btn--primary" type="button" onClick={() => void createDraft()} disabled={!canCreate || busy || loading}>{busy ? "Creating draft…" : `Create ${formCode.toUpperCase()} draft`}</button></div></div> : null}
    </> : null}
  </div>;
}

export function ExamFormReviewQueue({ rows, currentUserId, isAdmin = false }: { rows: ExamFormRow[]; currentUserId: string; isAdmin?: boolean }) {
  const router = useRouter();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  async function decide(row: ExamFormRow, decision: "validate" | "publish") {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    setError("");
    setBusyId(row.id);
    const { error: rpcError } = await supabase.rpc(decision === "validate" ? "validate_exam_form" : "publish_exam_form", {
      p_exam_form_id: row.id,
      p_notes: notes[row.id]?.trim() || null,
    });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else router.refresh();
  }

  if (!rows.length) return <div className="empty-state"><p>No exam forms have been assembled yet.</p></div>;
  return <div className="workflow-stack">
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {rows.map((row) => {
      const isAuthor = row.created_by === currentUserId;
      const canReview = !isAuthor || isAdmin;
      return <article className="workflow-form-card" key={row.id}>
        <div className="review-queue__meta"><span>{row.form_code} · {row.level} v{row.version}</span><span>{row.item_count} questions</span><span>{row.access_tier}</span><span>{row.status}{row.is_frozen ? " · frozen" : ""}</span></div>
        <p className="workflow-form-card__id">Form ID <code>{row.id}</code>{row.published_at ? ` · Published ${new Date(row.published_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}` : ""}</p>
        <div className="exam-form-review-links"><Link className="btn btn--secondary" href={`/admin/exam-forms/${row.id}`}>Review form and checklist</Link><Link className="btn btn--secondary" href={`/admin/exam-preview?form=${row.id}`}>Preview candidate experience</Link></div>
        {row.status === "draft" || row.status === "validated" ? <label className="review-queue__notes">Review note <span className="field-optional">Optional</span><textarea maxLength={2000} value={notes[row.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))} /></label> : null}
        <div className="review-queue__actions">
          {row.status === "draft" ? <button className="btn btn--secondary" type="button" disabled={!canReview || busyId === row.id} onClick={() => void decide(row, "validate")}>{busyId === row.id ? "Validating…" : "Validate form"}</button> : null}
          {row.status === "validated" ? <button className="btn btn--primary" type="button" disabled={!canReview || busyId === row.id} onClick={() => void decide(row, "publish")}>{busyId === row.id ? "Publishing…" : "Publish frozen form"}</button> : null}
          {isAuthor && !isAdmin && row.status !== "published" ? <span className="section-note">Only an administrator may validate or publish this form.</span> : null}
        </div>
      </article>;
    })}
  </div>;
}
