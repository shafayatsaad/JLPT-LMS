import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { LocalizedText } from "@/components/i18n/localized-text";
import type { MessageKey } from "@/lib/i18n";
import { requireSignedInUser } from "@/lib/auth";
import { makePracticeScore } from "@/lib/practice-result";
import { jlptFormats, type JlptLevel } from "@/lib/jlpt-format";

export const dynamic = "force-dynamic";

function scoreSectionLabel(code: string): MessageKey | null {
  const labels: Record<string, MessageKey> = {
    "language-knowledge": "results.languageKnowledge",
    "language-knowledge-reading": "results.languageKnowledgeReading",
    reading: "results.reading",
    listening: "results.listening",
  };
  return labels[code] ?? null;
}

export default async function AttemptResultsPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = await params;
  const { supabase, user } = await requireSignedInUser(`/results/${attemptId}`);
  if (!supabase || !user) {
    return <ProductPage eyebrow="Mock exam results" eyebrowKey="results.eyebrow" title="Your result" titleKey="results.title" description="Connect Supabase and sign in to view a saved attempt result." descriptionKey="results.description"><ProductSection title="Supabase setup required" titleKey="results.setupTitle"><PaperPanel><p><LocalizedText messageKey="results.setupMessage" /></p><Link className="btn btn--primary" href="/auth/login"><LocalizedText messageKey="results.signIn" /></Link></PaperPanel></ProductSection></ProductPage>;
  }

  const { data: attempt, error: attemptError } = await supabase.from("exam_attempts").select("id,level,status,started_at,submitted_at").eq("id", attemptId).eq("user_id", user.id).maybeSingle();
  if (!attempt && !attemptError) notFound();
  const { data: result, error: resultError } = attempt
    ? await supabase.from("exam_results").select("raw_correct,raw_incorrect,raw_unanswered,section_breakdown,score_category_breakdown,published_at").eq("attempt_id", attemptId).maybeSingle()
    : { data: null, error: null };

  const score = attempt && result ? makePracticeScore(attempt.level as JlptLevel, result.score_category_breakdown, result.section_breakdown) : null;
  const expectedTimedSections = attempt ? jlptFormats[attempt.level as JlptLevel].sections.length : 0;
  const completeSections = Boolean(score && score.weakest.length === expectedTimedSections && score.weakest.every((section) => section.attempted > 0) && score.rows.every((row) => row.total > 0));
  const atPracticeThreshold = Boolean(score?.hasScoreData && completeSections && !score.belowAnySectionMark && score.totalScore >= score.overallPassMark);

  return (
    <ProductPage eyebrow="JLPT practice · exam report" eyebrowKey="results.eyebrow" title="Practice result" titleKey="results.title" description="A branded practice estimate from your answers, with score-section readiness and recommended next steps." descriptionKey="results.description" className="product-page--dashboard">
      <ProductSection title="Result summary" titleKey="results.summary" className="product-section--tint">
        {attemptError ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="results.attemptError" /></p></PaperPanel> : !attempt || !["submitted", "expired"].includes(attempt.status) ? <PaperPanel><p><LocalizedText messageKey="results.notComplete" /></p><Link className="text-link" href="/dashboard"><LocalizedText messageKey="results.returnDashboard" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></PaperPanel> : resultError ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="results.loadError" /></p></PaperPanel> : !result ? <PaperPanel><p><LocalizedText messageKey="results.noRecord" /></p></PaperPanel> : (
          <>
            <PaperPanel className="jlpt-practice-report">
              <div className="jlpt-practice-report__heading"><div><span className="product-small-label"><LocalizedText messageKey="results.reportBrand" /></span><h2>{attempt.level} · <LocalizedText messageKey="results.reportTitle" /></h2></div><span className={`jlpt-practice-report__status${atPracticeThreshold ? " jlpt-practice-report__status--ready" : ""}`}><LocalizedText messageKey={atPracticeThreshold ? "results.readinessAtThreshold" : !score?.hasScoreData ? "results.readinessNoData" : !completeSections ? "results.readinessIncomplete" : "results.readinessBelowThreshold"} /></span></div>
              <div className="jlpt-practice-report__score"><span><LocalizedText messageKey="results.estimatedTotal" /></span><strong>{score?.totalScore ?? 0}<small> / 180</small></strong><span><LocalizedText messageKey="results.practiceEstimate" /></span></div>
              <div className="jlpt-practice-report__sections">
                {score?.rows.map((row) => {
                  const labelKey = scoreSectionLabel(row.code);
                  const percent = row.maxScore ? Math.max(0, Math.min(100, (row.estimatedScore / row.maxScore) * 100)) : 0;
                  return <div className="jlpt-practice-report__section" key={row.code}>
                    <div><span>{labelKey ? <LocalizedText messageKey={labelKey} /> : row.code}</span><strong>{row.estimatedScore} / {row.maxScore}</strong></div>
                    <div className="jlpt-practice-report__track" role="img" aria-label={`${row.estimatedScore} of ${row.maxScore}, practice estimate`}><span style={{ width: `${percent}%` }} /><i style={{ left: `${(row.passMark / row.maxScore) * 100}%` }} /></div>
                    <small><LocalizedText messageKey="results.sectionThreshold" values={{ score: row.passMark }} /> · {row.correct}/{row.total} <LocalizedText messageKey="results.correct" /></small>
                  </div>;
                })}
              </div>
              <p className="jlpt-practice-report__notice"><LocalizedText messageKey="results.estimateCaveat" /></p>
            </PaperPanel>
            <div className="result-count-grid result-count-grid--compact">
              <PaperPanel><span><LocalizedText messageKey="results.correct" /></span><strong>{result.raw_correct}</strong></PaperPanel>
              <PaperPanel><span><LocalizedText messageKey="results.incorrect" /></span><strong>{result.raw_incorrect}</strong></PaperPanel>
              <PaperPanel><span><LocalizedText messageKey="results.unanswered" /></span><strong>{result.raw_unanswered}</strong></PaperPanel>
            </div>
            <PaperPanel className="result-study-plan"><div><span className="product-small-label"><LocalizedText messageKey="results.studyPlanEyebrow" /></span><h3><LocalizedText messageKey="results.studyPlanTitle" /></h3></div>
              {score?.weakest[0] ? <p><LocalizedText messageKey="results.studyPriority" values={{ section: score.weakest[0].label, accuracy: score.weakest[0].accuracy, correct: score.weakest[0].correct, total: score.weakest[0].total }} /></p> : <p><LocalizedText messageKey="results.studyNoData" /></p>}
              <ol><li><LocalizedText messageKey="results.studyStepMistakes" /></li><li><LocalizedText messageKey="results.studyStepPractice" values={{ level: attempt.level }} /></li></ol>
              <div className="product-cta-row"><Link className="btn btn--primary" href={`/mistakes?level=${attempt.level}`}><LocalizedText messageKey="results.openMistakes" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className="btn btn--secondary" href={`/practice?level=${attempt.level}`}><LocalizedText messageKey="results.startPractice" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className="text-link" href={`/review/${attemptId}`}><LocalizedText messageKey="results.reviewAnswers" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></div>
            </PaperPanel>
          </>
        )}
      </ProductSection>
      <ProductSection title="Attempt details" titleKey="results.attemptDetails" className="product-section--compact"><PaperPanel className="data-panel"><ul className="record-list"><li><span><LocalizedText messageKey="results.status" /></span><strong>{attempt ? <LocalizedText messageKey={attempt.status === "submitted" ? "common.submitted" : attempt.status === "expired" ? "common.expired" : "common.inProgress"} /> : <LocalizedText messageKey="results.unavailable" />}</strong></li><li><span><LocalizedText messageKey="results.level" /></span><strong>{attempt?.level ?? "—"}</strong></li><li><span><LocalizedText messageKey="results.submitted" /></span><strong>{attempt?.submitted_at ? new Date(attempt.submitted_at).toLocaleString("en", { timeZone: "UTC" }) : "—"}</strong></li></ul></PaperPanel></ProductSection>
    </ProductPage>
  );
}
