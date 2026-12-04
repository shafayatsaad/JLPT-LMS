import Link from "next/link";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireStaff } from "@/lib/auth";
import { isLocalDemoEnvironment } from "@/lib/local-demo";
import { QuestionSetRemovalAction } from "@/components/admin/question-set-removal-action";

export const dynamic = "force-dynamic";
export const metadata = { title: "Question sets · Administration" };

type SectionCount = { code: string; count: number };
type QuestionSet = {
  id: string; title: string; level: string; status: string; question_count: number;
  source_packet_id: string | null; source_packet_title: string | null; created_by: string;
  created_at: string; updated_at: string; is_legacy: boolean; is_qa_fixture: boolean;
  archived_at: string | null; authoring_notes: string; section_counts: SectionCount[];
};

function queryValue(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka",
  }).format(date);
}

function humanize(value: string) {
  return value.replaceAll("_", " ").replaceAll("-", " ");
}

export default async function AdminQuestionSetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const search = queryValue(params.q).slice(0, 120);
  const rawLevel = queryValue(params.level);
  const level = ["N1", "N2", "N3", "N4", "N5"].includes(rawLevel) ? rawLevel : "";
  const includeArchived = queryValue(params.archived) === "1";
  const rawStatus = queryValue(params.status);
  const status = ["active", "draft", "needs_review", "approved", "eligible_for_exam", "rejected", "retired", "mixed"].includes(rawStatus) ? rawStatus : includeArchived ? "retired" : "active";
  const localDemo = isLocalDemoEnvironment();
  const includeQa = localDemo && queryValue(params.include_qa) === "1";
  const includeLegacy = queryValue(params.legacy) === "1";
  const { supabase, user, role } = await requireStaff(["admin", "reviewer", "content_editor"], "/admin/questions");
  const canUpload = role === "content_editor" || role === "admin";

  if (!supabase) {
    return <ProductPage eyebrow="Staff workspace" title="Question sets unavailable" description="Connect the database and sign in with a content editor, reviewer or administrator account."><ProductSection title="Setup required"><PaperPanel><p>Apply the latest database migrations to organize question uploads into sets.</p></PaperPanel></ProductSection></ProductPage>;
  }

  const [{ data, error }, { data: examFormRows }] = await Promise.all([
    supabase.rpc("list_question_sets", {
      p_search: search || null,
      p_level: level || null,
      p_status: status,
      p_include_qa_fixtures: includeQa,
      p_include_archived: includeArchived,
    }),
    supabase.from("exam_forms").select("id,form_code,status,is_frozen,manifest").order("created_at", { ascending: false }).limit(250),
  ]);
  const allRows = (data ?? []) as unknown as QuestionSet[];
  const rows = allRows.filter((row) => includeLegacy || !row.is_legacy);
  const formsBySetId = new Map<string, { id: string; form_code: string; status: string; is_frozen: boolean }[]>();
  for (const form of examFormRows ?? []) {
    const manifest = form.manifest && typeof form.manifest === "object" ? (form.manifest as Record<string, unknown>) : null;
    const setId = typeof manifest?.source_question_set_id === "string" ? manifest.source_question_set_id : "";
    if (!setId) continue;
    formsBySetId.set(setId, [...(formsBySetId.get(setId) ?? []), { id: form.id, form_code: form.form_code, status: form.status, is_frozen: form.is_frozen }]);
  }
  const canManageSet = (row: QuestionSet) => role === "admin" || (role === "content_editor" && row.created_by === user?.id);

  return (
    <ProductPage eyebrow="Staff workspace · content" title="Question sets" description="Each paper stays together: sections, question parts, source files, upload time and review status are all in one place." className="product-page--admin" navigation={<AdminNavigation activePath="/admin/questions" />}>
      <ProductSection title="Your question sets" className="product-section--tint">
        <PaperPanel className="data-panel question-sets-panel">
          <div className="question-sets-toolbar">
            <p>Open a set to review its sections, edit or archive draft questions, and manage the full paper as one workflow.</p>
            {canUpload ? <Link className="btn btn--primary" href="/admin/questions/new">Upload a set</Link> : null}
          </div>
          <form className="question-sets-filters" method="get">
            <label>Find a set<input name="q" defaultValue={search} maxLength={120} placeholder="Set name or source packet" /></label>
            <label>JLPT level<select name="level" defaultValue={level}><option value="">All levels</option>{["N1", "N2", "N3", "N4", "N5"].map((value) => <option key={value}>{value}</option>)}</select></label>
            <label>Status<select name="status" defaultValue={status}><option value="active">Active sets</option>{["draft", "needs_review", "approved", "eligible_for_exam", "rejected", "mixed", ...(includeArchived ? ["retired"] : [])].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label>
            {localDemo ? <label className="question-sets-filter-check"><input type="checkbox" name="include_qa" value="1" defaultChecked={includeQa} />Include QA fixtures</label> : null}
            <label className="question-sets-filter-check"><input type="checkbox" name="legacy" value="1" defaultChecked={includeLegacy} />Show legacy inventory</label>
            {includeArchived ? <input type="hidden" name="archived" value="1" /> : null}
            <button className="btn btn--secondary" type="submit">Filter sets</button>
            <Link className="text-link" href="/admin/questions">Clear</Link>
          </form>
          {error ? <p className="inline-notice">Could not load question sets. Apply migration 069 and check the content staff role. Details: {error.message}</p> : rows.length ? (
            <div className="question-set-list" aria-label="Question set list">
              {rows.map((row) => (
                <article className="question-set-card" key={row.id}>
                  <div className="question-set-card__main">
                    <div className="question-set-card__eyebrow">
                      <span>{row.level}</span>
                      <span className={`status-chip status-chip--${row.status === "needs_review" ? "review" : row.status === "approved" || row.status === "eligible_for_exam" ? "success" : "muted"}`}>{humanize(row.status)}</span>
                      {!row.is_legacy ? (() => {
                        const setForms = formsBySetId.get(row.id) ?? [];
                        const liveForm = setForms.find((item) => item.status === "published" && item.is_frozen);
                        if (liveForm) return <span className="status-chip status-chip--success">Live exam · {liveForm.form_code}</span>;
                        return <span className="status-chip status-chip--muted">Not live for students</span>;
                      })() : null}
                      {row.is_legacy ? <span className="status-chip status-chip--muted">Legacy group</span> : null}
                      {row.is_qa_fixture ? <span className="status-chip status-chip--muted">QA fixture</span> : null}
                    </div>
                    <h3><Link href={`/admin/question-sets/${row.id}`}>{row.title}</Link></h3>
                    {row.is_legacy ? <p className="question-set-card__note">{row.authoring_notes || "Legacy inventory group; this is not an exam paper."}</p> : null}
                    <div className="question-set-card__sections">{row.section_counts.map((section) => <span key={section.code}>{humanize(section.code)} <strong>{section.count}</strong></span>)}</div>
                    {row.source_packet_title ? <p className="question-set-card__source">Source packet · {row.source_packet_title}</p> : null}
                  </div>
                  <div className="question-set-card__side">
                    <strong>{row.question_count} <small>questions</small></strong>
                    <time dateTime={row.created_at} title={new Date(row.created_at).toISOString()}>Uploaded {dateTime(row.created_at)}</time>
                    <div className="question-set-card__actions">
                      <Link className="btn btn--secondary" href={`/admin/question-sets/${row.id}#set-overview`}>{canManageSet(row) ? "Edit set" : "Open set"}</Link>
                      {canManageSet(row) && !row.archived_at ? <QuestionSetRemovalAction compact setId={row.id} title={row.title} questionCount={row.question_count} status={row.status} isLegacy={row.is_legacy} /> : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="question-sets-empty"><strong>No new question sets yet.</strong><p>Upload one JSON, ZIP or folder package to create a complete question set.{allRows.some((row) => row.is_legacy) && !includeLegacy ? " Older imports are available by checking Show legacy inventory." : ""}</p>{canUpload ? <Link className="btn btn--primary" href="/admin/questions/new">Upload a set</Link> : null}</div>}
          <div className="question-sets-footer"><span>{rows.length} set{rows.length === 1 ? "" : "s"}{allRows.length !== rows.length ? ` · ${allRows.length - rows.length} legacy groups hidden` : ""}</span>{includeArchived ? <Link className="text-link" href="/admin/questions">Hide archived sets</Link> : <Link className="text-link" href="/admin/questions?archived=1">Show archived sets</Link>}</div>
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
