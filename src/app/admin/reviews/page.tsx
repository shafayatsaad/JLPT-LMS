import Link from "next/link";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review question sets · Administration" };

type ReviewSet = {
  id: string; title: string; level: string; question_count: number; source_packet_title: string | null;
  created_at: string; is_legacy: boolean; section_counts: { code: string; count: number }[];
};

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(date);
}

function ReviewSetCard({ set, legacy = false }: { set: ReviewSet; legacy?: boolean }) {
  return <article className="question-set-card">
    <div className="question-set-card__main">
      <div className="question-set-card__eyebrow"><span>{set.level}</span><span className="status-chip status-chip--review">Needs review</span>{legacy ? <span className="status-chip status-chip--muted">Legacy questions</span> : null}</div>
      <h2><Link href={`/admin/question-sets/${set.id}`}>{set.title}</Link></h2>
      {legacy ? <p className="question-set-card__note">Older questions are grouped for navigation, not as one paper. Open the group to review items individually.</p> : null}
      <div className="question-set-card__sections">{(set.section_counts ?? []).map((section) => <span key={section.code}>{section.code.replaceAll("-", " ")} <strong>{section.count}</strong></span>)}</div>
      {set.source_packet_title ? <p className="question-set-card__source">Source packet · {set.source_packet_title}</p> : null}
    </div>
    <div className="question-set-card__side"><strong>{set.question_count} <small>questions</small></strong><time dateTime={set.created_at}>Submitted {formatTime(set.created_at)}</time><Link className="btn btn--primary" href={`/admin/question-sets/${set.id}`}>{legacy ? "Review individually" : "Open paper review"}</Link></div>
  </article>;
}

export default async function AdminQuestionSetReviewPage() {
  const { supabase } = await requireStaff(["reviewer", "admin"], "/admin/reviews");
  if (!supabase) return <ProductPage eyebrow="Staff workspace" title="Review queue unavailable" description="Connect the database and sign in with a reviewer or administrator account."><ProductSection title="Setup required"><PaperPanel><p>Apply the latest question-set review migration.</p></PaperPanel></ProductSection></ProductPage>;
  const { data, error } = await supabase.rpc("get_question_set_review_queue");
  const sets = (data ?? []) as unknown as ReviewSet[];
  const submittedSets = sets.filter((set) => !set.is_legacy);
  const legacySets = sets.filter((set) => set.is_legacy);
  return (
    <ProductPage eyebrow="Staff workspace · review" title="Review question sets" description="Select a complete submitted paper, check its questions in order and make one audited decision for the set." className="product-page--admin" navigation={<AdminNavigation activePath="/admin/reviews" />}>
      <ProductSection title="Waiting for review" className="product-section--tint">
        <PaperPanel className="data-panel">
          {error ? <p className="inline-notice">The review list could not be loaded. Confirm migration 069 and the reviewer role. Details: {error.message}</p> : <>
            {submittedSets.length ? <div className="question-set-list">{submittedSets.map((set) => <ReviewSetCard set={set} key={set.id} />)}</div> : <div className="question-sets-empty"><strong>No complete question sets are waiting.</strong><p>When an editor submits a paper, it will appear here.</p><Link className="btn btn--secondary" href="/admin/questions">Open question sets</Link></div>}
            {legacySets.length ? <details className="question-set-legacy-review"><summary>Older individual reviews <span>{legacySets.reduce((count, set) => count + set.question_count, 0)} questions across {legacySets.length} groups</span></summary><div className="question-set-list">{legacySets.map((set) => <ReviewSetCard set={set} legacy key={set.id} />)}</div></details> : null}
          </>}
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
