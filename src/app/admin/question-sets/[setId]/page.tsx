import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { AssetLibrary, type AssetLibraryRow } from "@/components/admin/asset-library";
import { QuestionBankRowActions } from "@/components/admin/question-bank-row-actions";
import { QuestionSetSectionReviewActions } from "@/components/admin/question-set-section-review-actions";
import { QuestionSetSectionSubmitActions } from "@/components/admin/question-set-section-submit-actions";
import { QuestionSetActions } from "@/components/admin/question-set-actions";
import { QuestionSetPublishPanel, type LinkedExamFormSummary } from "@/components/admin/question-set-publish-panel";
import { ExamSetListeningUpload } from "@/components/admin/exam-set-listening-upload";
import { ReviewQueue, type ReviewQueueItem } from "@/components/admin/review-queue";
import { SourcePacketFileActions } from "@/components/admin/source-packet-file-actions";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";

type Asset = {
  id: string; file_name: string | null; media_type: string; status: string; purpose: string;
  duration_seconds: number | null; file_size_bytes: number | null; storage_path: string;
  uploaded_by: string | null; created_at: string; processing_status: string;
  questions: { id: string; level: string; section: string; status: string; authored_by: string; purpose: string }[];
  exams: { form_code: string; status: string }[];
};
type SetQuestion = {
  id: string; position: number; part_label: string; level: string; test_section_code: string; score_category_code: string;
  item_type_code: string; difficulty_estimate: number | null; stimulus?: unknown; metadata?: Record<string, unknown> | null; prompt: unknown; options: unknown; status: string;
  authored_by: string; created_at: string; source_type: string; source_reference: string | null; rights_notes: string | null;
  answer_key: { correct_option_id: string; explanation: unknown; distractor_rationales: unknown } | null;
  tags: string[]; assets: Asset[];
};
type SetRecord = {
  id: string; title: string; level: string; source_packet_id: string | null; created_by: string; authoring_notes: string;
  is_legacy: boolean; is_qa_fixture: boolean; archived_at: string | null; created_at: string; updated_at: string;
};
type Packet = { id: string; title: string; release_label: string; source_kind: string; rights_status: string; section_code: string | null };
type SourceFile = { id: string; file_name: string; media_type: string; file_size_bytes: number; document_role: string; section_code: string | null; storage_path: string; created_at: string };
  type DirectAudio = { id: string; file_name: string | null; media_type: string; duration_seconds: number | null; status: string; storage_path: string; created_at: string; uploaded_by: string | null; file_size_bytes: number | null };
type SourcePacketOption = { id: string; title: string; level: string; release_label: string };
type SetDetail = { set: SetRecord; source_packet: Packet | null; source_files: SourceFile[]; items: SetQuestion[] };

function contentText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join("");
  if (!value || typeof value !== "object") return "";
  const row = value as Record<string, unknown>;
  if (row.type === "text") return String(row.text ?? row.value ?? "");
  if (row.type === "ruby") return `${contentText(row.base ?? row.text)}（${contentText(row.reading ?? row.rt)}）`;
  if (row.type === "line_break") return "\n";
  if ("content" in row) return contentText(row.content);
  if ("text" in row) return contentText(row.text);
  return Object.values(row).map(contentText).filter(Boolean).join(" · ");
}

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(date);
}

function readable(value: string) { return value.replaceAll("_", " ").replaceAll("-", " "); }

export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  return { title: `Question set ${setId.slice(0, 8)} · Administration` };
}

export default async function AdminQuestionSetDetailPage({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(setId)) notFound();
  const { supabase, user, role } = await requireStaff(["admin", "reviewer", "content_editor"], `/admin/question-sets/${setId}`);
  if (!supabase || !user) return <ProductPage eyebrow="Staff workspace" title="Question set unavailable" description="Connect the database and sign in with an authorized staff account."><ProductSection title="Setup required"><PaperPanel><p>Question set detail requires the latest database migration.</p></PaperPanel></ProductSection></ProductPage>;
  const [{ data, error }, packetResult] = await Promise.all([
    supabase.rpc("get_question_set_detail", { p_set_id: setId }),
    supabase.from("demo_source_packets").select("id,title,level,release_label").is("archived_at", null).order("created_at", { ascending: false }),
  ]);
  if (error && /not found/i.test(error.message)) notFound();
  const detail = (data ?? null) as unknown as SetDetail | null;
  if (!detail?.set || !Array.isArray(detail.items)) notFound();
  const { set } = detail;
  const items = [...detail.items].sort((a, b) => a.position - b.position);
  const currentStatuses = new Set(items.map((item) => item.status));
  const setStatus = items.length === 0 ? "empty" : currentStatuses.size === 1 ? items[0].status : "mixed";
  const canEdit = (role === "content_editor" || role === "admin") && (set.created_by === user.id || role === "admin");
  const isAdmin = role === "admin";
  const isReviewer = role === "reviewer" || isAdmin;
  const reviewRows: ReviewQueueItem[] = items.filter((item) => item.status === "needs_review").map((item) => ({
    id: item.id, level: item.level, test_section_code: item.test_section_code, score_category_code: item.score_category_code,
    item_type_code: item.item_type_code, created_at: item.created_at, stimulus: item.stimulus, metadata: item.metadata ?? {}, prompt: item.prompt, options: item.options,
    correct_option_id: item.answer_key?.correct_option_id ?? "", explanation: item.answer_key?.explanation ?? {},
    distractor_rationales: item.answer_key?.distractor_rationales ?? {}, source_type: item.source_type,
    source_reference: item.source_reference, rights_notes: item.rights_notes, authored_by: item.authored_by,
  }));
  const groups = new Map<string, SetQuestion[]>();
  for (const item of items) {
    const group = groups.get(item.test_section_code) ?? [];
    group.push(item);
    groups.set(item.test_section_code, group);
  }
  const sectionOrder = ["vocabulary", "language-knowledge-reading", "grammar-reading", "listening"];
  const orderedGroups = [...groups].sort(([a], [b]) => {
    const ai = sectionOrder.indexOf(a); const bi = sectionOrder.indexOf(b);
    return (ai < 0 ? sectionOrder.length : ai) - (bi < 0 ? sectionOrder.length : bi) || a.localeCompare(b);
  });
  const questionAssetRows = new Map<string, AssetLibraryRow>();
  for (const item of items) {
    for (const asset of item.assets) {
      if (questionAssetRows.has(asset.id)) continue;
      questionAssetRows.set(asset.id, {
        ...asset,
        uploaded_by: asset.uploaded_by,
        processing_status: asset.processing_status,
        preview_url: null,
      });
    }
  }
  const questionAssets = [...questionAssetRows.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const questionAssetPaths = [...new Set(questionAssets.map((asset) => asset.storage_path))];
  const sourceFiles = [...(detail.source_files ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const sourcePaths = [...new Set(sourceFiles.map((file) => file.storage_path))];
  const [questionSignedResult, sourceSignedResult] = await Promise.all([
    questionAssetPaths.length ? supabase.storage.from("jlpt-question-assets").createSignedUrls(questionAssetPaths, 600) : Promise.resolve({ data: [], error: null }),
    sourcePaths.length ? supabase.storage.from("jlpt-demo-source-materials").createSignedUrls(sourcePaths, 600) : Promise.resolve({ data: [], error: null }),
  ]);
  const [{ data: directAudioRows }, { data: linkedFormRows }] = await Promise.all([
    supabase.from("content_assets").select("id,file_name,media_type,duration_seconds,status,storage_path,created_at,uploaded_by,file_size_bytes")
      .like("storage_path", `%/exam-audio/${set.id}/%`).like("media_type", "audio/%").order("created_at", { ascending: false }).limit(100),
    supabase.from("exam_forms").select("id,form_code,version,status,access_tier,is_frozen,published_at")
      .filter("manifest->>source_question_set_id", "eq", set.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const linkedForms = (linkedFormRows ?? []) as LinkedExamFormSummary[];
  const directAudio = ((directAudioRows ?? []) as DirectAudio[]).filter((asset) => asset.uploaded_by === user.id || role === "admin" || isReviewer);
  const directAudioSigned = directAudio.length ? await supabase.storage.from("jlpt-question-assets").createSignedUrls(directAudio.map((asset) => asset.storage_path), 600) : { data: [] };
  const directAudioUrlByPath = new Map((directAudioSigned.data ?? []).flatMap((row) => row.signedUrl ? [[row.path, row.signedUrl] as const] : []));
  const questionPreviewByPath = new Map((questionSignedResult.data ?? []).flatMap((row) => row.signedUrl ? [[row.path, row.signedUrl] as const] : []));
  const sourcePreviewByPath = new Map((sourceSignedResult.data ?? []).flatMap((row) => row.signedUrl ? [[row.path, row.signedUrl] as const] : []));
  const previewedQuestionAssets = questionAssets.map((asset) => ({ ...asset, preview_url: questionPreviewByPath.get(asset.storage_path) ?? null }));
  const previewedSourceFiles = sourceFiles.map((file) => ({ ...file, preview_url: sourcePreviewByPath.get(file.storage_path) ?? null }));
  const sourcePacket = detail.source_packet;
  const draftQuestions = items.filter((item) => item.status === "draft").map((item) => ({ id: item.id, level: item.level, section: item.test_section_code }));
  const canManageQuestionFiles = role === "content_editor" || role === "admin";
  const approvedCount = items.filter((item) => item.status === "approved" || item.status === "eligible_for_exam").length;
  const needsReviewCount = items.filter((item) => item.status === "needs_review").length;
  const unconfirmedCount = items.filter((item) => item.source_type === "unconfirmed_reference").length;
  const pendingSectionCodes = orderedGroups
    .filter(([sectionCode, sectionItems]) =>
      sectionItems.some((item) => item.status === "needs_review")
      || sectionItems.some((item) => item.assets.some((asset) => asset.status === "needs_review"))
      || (sectionCode.startsWith("listening") && directAudio.some((asset) => asset.status === "needs_review")))
    .map(([sectionCode]) => sectionCode);
  const fullyVerified = items.length > 0 && approvedCount === items.length;

  return (
    <ProductPage eyebrow={`Staff workspace · ${set.level}`} title={set.title} description="A complete question set with its original order, sections, attached media and review status." className="product-page--admin" navigation={<AdminNavigation activePath="/admin/questions" currentTitle="Question set" />}>
      <ProductSection title="Set overview" className="product-section--tint">
        <PaperPanel className="data-panel question-set-overview">
          <div id="set-overview" />
          <p><Link className="text-link" href="/admin/questions">← All question sets</Link></p>
          {error ? <p className="inline-notice" role="alert">The set details could not be loaded: {error.message}</p> : null}
          {set.is_legacy ? <p className="inline-notice">Legacy inventory group · these questions predate set-based uploads and this group is not a single exam paper.</p> : null}
          <div className="question-set-metadata">
            <div><span>Level</span><strong>{set.level}</strong></div>
            <div><span>Status</span><strong className={`status-chip status-chip--${setStatus === "needs_review" ? "review" : setStatus === "approved" ? "success" : "muted"}`}>{readable(setStatus)}</strong></div>
            <div><span>Questions</span><strong>{items.length}</strong></div>
            <div><span>Uploaded</span><strong><time dateTime={set.created_at} title={new Date(set.created_at).toISOString()}>{formatTime(set.created_at)}</time></strong></div>
            <div><span>Last updated</span><strong><time dateTime={set.updated_at}>{formatTime(set.updated_at)}</time></strong></div>
          </div>
          <details className="question-set-source">
            <summary><span>Original source folder (optional)</span><strong>{detail.source_packet ? `${detail.source_packet.title} · ${sourceFiles.length} files` : "Not linked"}</strong></summary>
            <p>Stores private originals such as the uploaded PDF or source audio for reference. It is separate from the editable questions and does not affect exam access.</p>
            {detail.source_packet ? <p className="field-hint">{detail.source_packet.release_label} · {readable(detail.source_packet.rights_status)} rights status</p> : null}
          </details>
          {set.authoring_notes ? <div className="question-set-notes"><strong>Import and review notes</strong><p>{set.authoring_notes}</p></div> : null}
          <QuestionSetPublishPanel
            setId={set.id}
            level={set.level}
            isLegacy={set.is_legacy}
            isArchived={Boolean(set.archived_at)}
            isAdmin={isAdmin}
            canManage={canEdit}
            questionCount={items.length}
            draftCount={draftQuestions.length}
            needsReviewCount={needsReviewCount}
            unconfirmedCount={unconfirmedCount}
            approvedCount={approvedCount}
            pendingSectionCodes={pendingSectionCodes}
            linkedForms={linkedForms}
          />
          <QuestionSetActions setId={set.id} title={set.title} notes={set.authoring_notes} sourcePacketId={set.source_packet_id} sourcePackets={(packetResult.data ?? []).filter((packet) => packet.level === set.level) as SourcePacketOption[]} canManage={canEdit} isArchived={Boolean(set.archived_at)} isLegacy={set.is_legacy} questionCount={items.length} status={setStatus} />
          {set.archived_at ? <p className="inline-notice">This set is archived. Its questions remain in the audit history.</p> : null}
        </PaperPanel>
      </ProductSection>

      <ProductSection title="Full listening recordings">
        <PaperPanel className="data-panel">
          <p className="section-note">One complete recording per listening section. Uploaded recordings stay private and require independent review before exam assembly.</p>
          <ExamSetListeningUpload setId={set.id} userId={user.id} canManage={canEdit} isAdmin={isAdmin} sourceFiles={sourceFiles.filter((file) => file.media_type.startsWith("audio/")).map((file) => ({ id: file.id, name: file.file_name, storagePath: file.storage_path, size: file.file_size_bytes, createdAt: file.created_at, source: "source" as const }))} directAssets={directAudio.map((asset) => ({ id: asset.id, name: asset.file_name ?? "Full listening recording", storagePath: asset.storage_path, size: asset.file_size_bytes ?? 0, duration: asset.duration_seconds, createdAt: asset.created_at, status: asset.status, uploaded_by: asset.uploaded_by, url: directAudioUrlByPath.get(asset.storage_path) ?? null, source: "exam" as const }))} />
        </PaperPanel>
      </ProductSection>

      {sourcePacket && previewedSourceFiles.length ? <ProductSection title={`Original source folder · ${previewedSourceFiles.length} files`} className="product-section--tint">
        <PaperPanel className="data-panel">
        <details className="question-set-file-folder">
            <summary><span>{sourcePacket.title}</span><strong>{previewedSourceFiles.length} files · private originals</strong></summary>
            <div className="question-set-file-folder__list">
              {previewedSourceFiles.map((file) => <article className="question-set-file" key={file.id}>
                <div className="question-set-file__details">
                  <div>{file.preview_url ? <a className="text-link" href={file.preview_url} target="_blank" rel="noreferrer">{file.file_name}</a> : <strong>{file.file_name}</strong>}<small>{readable(file.document_role)}{file.section_code ? ` · ${readable(file.section_code)}` : ""} · {(file.file_size_bytes / 1024 / 1024).toFixed(1)} MB · {formatTime(file.created_at)}</small></div>
                  {file.preview_url && file.media_type.startsWith("image/") ? <a href={file.preview_url} target="_blank" rel="noreferrer"><img className="question-set-file__image" src={file.preview_url} alt={file.file_name} /></a> : null}
                  {file.preview_url && file.media_type.startsWith("audio/") ? <audio controls preload="metadata" src={file.preview_url}>Audio preview is unavailable in this browser.</audio> : null}
                  {file.preview_url && !file.media_type.startsWith("audio/") && !file.media_type.startsWith("image/") ? <a className="text-link" href={file.preview_url} download={file.file_name}>Open or download original</a> : null}
                </div>
                {canEdit ? <SourcePacketFileActions packetId={sourcePacket.id} fileId={file.id} fileName={file.file_name} mediaType={file.media_type} fileSize={file.file_size_bytes} documentRole={file.document_role} sectionCode={file.section_code} userId={user.id} /> : <span className="status-chip status-chip--muted">Read only</span>}
              </article>)}
            </div>
          </details>
        </PaperPanel>
      </ProductSection> : null}

      <ProductSection title={`Question files · ${previewedQuestionAssets.length}`}>
        <PaperPanel className="data-panel">
          {previewedQuestionAssets.length ? <details className="question-set-file-folder">
            <summary><span>Imported images and audio</span><strong>{previewedQuestionAssets.length} linked files{previewedQuestionAssets.some((asset) => asset.status === "draft" || asset.status === "needs_review") ? ` · ${previewedQuestionAssets.filter((asset) => asset.status === "draft" || asset.status === "needs_review").length} pending` : " · all approved"}</strong></summary>
            <AssetLibrary rows={previewedQuestionAssets} userId={user.id} isAdmin={role === "admin"} canManage={canManageQuestionFiles} canReview={isReviewer} setId={set.id} hidePerFileReview={true} draftQuestions={draftQuestions} />
          </details> : <div className="empty-state"><p>No image or audio files were attached to this set.</p>{canEdit ? <Link className="text-link" href="/admin/questions/new">Upload or replace files through Question Sets</Link> : null}</div>}
        </PaperPanel>
      </ProductSection>

      <ProductSection title={`Paper contents · ${items.length} questions`}>
        {isReviewer && !set.is_legacy ? <p className="section-note">Review each section in order. A section can pass on its own; the full paper verifies after every section is approved.</p> : null}
        {orderedGroups.length ? <div className="question-set-sections">
          {orderedGroups.map(([section, sectionItems]) => {
            const parts = new Map<string, SetQuestion[]>();
            for (const item of sectionItems) {
              const part = item.part_label || readable(item.item_type_code);
              const partItems = parts.get(part) ?? [];
              partItems.push(item);
              parts.set(part, partItems);
            }
            return <details className="question-set-section" key={section}>
              <summary><span>{readable(section)}</span><strong>{sectionItems.length} questions · {sectionItems.filter((item) => item.status === "needs_review").length} awaiting review</strong></summary>
              {[...parts].map(([part, partItems]) => <section className="question-set-part" key={`${section}-${part}`}>
                <h3>{part}<span>{partItems.length}</span></h3>
                <div className="question-set-part__items">
                  {partItems.map((item) => <article className="question-set-question" key={item.id}>
                    <header><div><span className="question-set-question__number">{String(item.position).padStart(2, "0")}</span><strong>{readable(item.item_type_code)}</strong><code>{item.id.slice(0, 8)}</code></div><span className={`status-chip status-chip--${item.status === "needs_review" ? "review" : item.status === "approved" || item.status === "eligible_for_exam" ? "success" : "muted"}`}>{readable(item.status)}</span></header>
                    <div className="question-set-question__prompt" lang="ja"><p>{contentText(item.prompt)}</p></div>
                    <ol type="A" className="question-set-question__options">{(Array.isArray(item.options) ? item.options : []).map((option, index) => {
                      const choice = option as Record<string, unknown>;
                      const optionText = contentText(choice.content ?? choice.text);
                      const correct = String(choice.id ?? "") === item.answer_key?.correct_option_id;
                      return <li key={`${item.id}-${index}`}><span>{optionText}</span>{correct ? <em>Answer key</em> : null}</li>;
                    })}</ol>
                    <details className="question-set-question__review"><summary>Answer, explanation and source</summary>
                      <p><strong>Correct choice:</strong> {item.answer_key?.correct_option_id || "Missing"}</p>
                      <p><strong>Explanation:</strong> {contentText(item.answer_key?.explanation) || "No explanation"}</p>
                      <p><strong>Source:</strong> {readable(item.source_type)} · {item.source_reference || "No reference"}</p>
                      {item.rights_notes ? <p><strong>Notes:</strong> {item.rights_notes}</p> : null}
                      {item.tags.length ? <p><strong>Skills:</strong> {item.tags.map(readable).join(", ")}</p> : null}
                    </details>
                    {item.assets.length ? <ul className="question-set-question__assets">{item.assets.map((asset) => <li key={asset.id}>{asset.file_name ?? asset.media_type} · {readable(asset.purpose)} · {readable(asset.status)}</li>)}</ul> : null}
                    <QuestionBankRowActions questionId={item.id} status={item.status} canManage={canEdit && item.authored_by === user.id || role === "admin"} />
                  </article>)}
                </div>
              </section>)}
              {!set.is_legacy && (isReviewer || canEdit) ? (() => {
                const pendingCount = sectionItems.filter((item) => item.status === "needs_review").length;
                const pendingAssetIds = new Set(sectionItems.flatMap((item) => item.assets.filter((asset) => asset.status === "needs_review").map((asset) => asset.id)));
                const pendingAssetCount = pendingAssetIds.size + (section.startsWith("listening") ? directAudio.filter((asset) => asset.status === "needs_review").length : 0);
                const draftItems = sectionItems.filter((item) => item.status === "draft");
                const sectionVerified = sectionItems.every((item) => item.status === "approved" || item.status === "eligible_for_exam");
                if ((pendingCount || pendingAssetCount) && isReviewer) return <QuestionSetSectionReviewActions setId={set.id} sectionCode={section} pendingQuestionCount={pendingCount} pendingAssetCount={pendingAssetCount} isAdmin={role === "admin"} />;
                if (pendingCount) return <p className="question-set-section-review__complete"><strong>{readable(section)}:</strong> {pendingCount} questions are awaiting review.</p>;
                if (sectionVerified) return <p className="question-set-section-review__complete"><strong>{readable(section)}:</strong> section verified</p>;
                if (draftItems.length && canEdit && draftItems.every((item) => item.authored_by === user.id)) {
                  return <QuestionSetSectionSubmitActions setId={set.id} sectionCode={section} draftCount={draftItems.length} />;
                }
                return <p className="question-set-section-review__complete"><strong>{readable(section)}:</strong> this section still has questions to revise or resubmit.</p>;
              })() : null}
            </details>;
          })}
        </div> : <PaperPanel><p>This set has no questions yet.</p></PaperPanel>}
      </ProductSection>

      {fullyVerified ? <ProductSection title="Paper verification complete" className="product-section--tint"><PaperPanel><p className="question-set-verified" role="status">{linkedForms.some((form) => form.status === "published" && form.is_frozen) ? "Every section is approved and a published exam form is live for students." : "Every section is approved. Use Student visibility & exam publishing in Set overview above (or Exam Forms) to publish this set to student accounts."}</p></PaperPanel></ProductSection> : null}
      {isReviewer && set.is_legacy && reviewRows.length ? <ProductSection title="Legacy question review" className="product-section--tint"><PaperPanel className="data-panel"><p>Legacy groups are not complete papers; review their individual questions here.</p><ReviewQueue rows={reviewRows} /></PaperPanel></ProductSection> : null}
    </ProductPage>
  );
}
