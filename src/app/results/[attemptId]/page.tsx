import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, CheckCircle2, HeartHandshake, Sparkles, Target } from "lucide-react";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { LocalizedText } from "@/components/i18n/localized-text";
import type { MessageKey } from "@/lib/i18n";
import { requireSignedInUser } from "@/lib/auth";
import { AttemptReviewList } from "@/components/attempt-review-list";
import { prepareAttemptReviewProps, type RawAttemptReviewRow } from "@/lib/attempt-review-loader";
import { buildMistakeMasteryReport, evaluatePracticeVerdict, makePracticeScore } from "@/lib/practice-result";
import { type JlptLevel } from "@/lib/jlpt-format";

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

type AttemptReviewSummaryRow = {
  question_id: string;
  test_section_code: string;
  item_type_code: string;
  selected_option_id: string | null;
  correct_option_id: string;
};

export default async function AttemptResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ attemptId }, query] = await Promise.all([params, searchParams]);
  const requestedLanguage = Array.isArray(query.lang) ? query.lang[0] : query.lang;
  const { supabase, user } = await requireSignedInUser(`/results/${attemptId}`);
  if (!supabase || !user) {
    return <ProductPage eyebrow="Mock exam results" eyebrowKey="results.eyebrow" title="Your result" titleKey="results.title" description="Connect Supabase and sign in to view a saved attempt result." descriptionKey="results.description"><ProductSection title="Supabase setup required" titleKey="results.setupTitle"><PaperPanel><p><LocalizedText messageKey="results.setupMessage" /></p><Link className="btn btn--primary" href="/auth/login"><LocalizedText messageKey="results.signIn" /></Link></PaperPanel></ProductSection></ProductPage>;
  }

  const { data: attempt, error: attemptError } = await supabase.from("exam_attempts").select("id,level,status,started_at,submitted_at").eq("id", attemptId).eq("user_id", user.id).maybeSingle();
  if (!attempt && !attemptError) notFound();
  const isCompleted = Boolean(attempt && ["submitted", "expired"].includes(attempt.status));

  const [{ data: result, error: resultError }, reviewResponse] = await Promise.all([
    attempt
      ? supabase.from("exam_results").select("raw_correct,raw_incorrect,raw_unanswered,section_breakdown,score_category_breakdown,published_at").eq("attempt_id", attemptId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isCompleted
      ? supabase.rpc("get_attempt_review", { p_attempt_id: attemptId })
      : Promise.resolve({ data: null, error: null }),
  ]);

  const rawReviewItems = (reviewResponse.data ?? []) as RawAttemptReviewRow[];
  const reviewItems = rawReviewItems as AttemptReviewSummaryRow[];
  const questionIds = reviewItems.map((item) => item.question_id);
  const tagsByQuestion = new Map<string, { slug: string; label: string }[]>();
  const [preparedReview] = await Promise.all([
    isCompleted && result && rawReviewItems.length
      ? prepareAttemptReviewProps({ supabase, attemptId, userId: user.id, rawRows: rawReviewItems, requestedLanguage })
      : Promise.resolve({ rows: [], sectionAudio: [], bookmarkedIds: [], language: "en" as const }),
    (async () => {
      if (!questionIds.length) return;
      const { data: tagRows } = await supabase
        .from("question_tags")
        .select("question_id, tags(slug, label)")
        .in("question_id", questionIds);
      for (const row of (tagRows ?? []) as unknown as { question_id: string; tags: { slug: string; label: string } | { slug: string; label: string }[] | null }[]) {
        const tag = Array.isArray(row.tags) ? row.tags[0] : row.tags;
        if (!tag) continue;
        tagsByQuestion.set(row.question_id, [...(tagsByQuestion.get(row.question_id) ?? []), tag]);
      }
    })(),
  ]);

  const masteryReport = reviewItems.length ? buildMistakeMasteryReport(reviewItems, tagsByQuestion) : null;
  const score = attempt && result ? makePracticeScore(attempt.level as JlptLevel, result.score_category_breakdown, result.section_breakdown) : null;
  const verdict = attempt ? evaluatePracticeVerdict(attempt.level as JlptLevel, score) : evaluatePracticeVerdict("N5", null);
  const verdictTarget = attempt ? score?.overallPassMark ?? 80 : 80;

  return (
    <ProductPage eyebrow="JLPT practice · exam report" eyebrowKey="results.eyebrow" title="Practice result" titleKey="results.title" description="A branded practice estimate from your answers, with score-section readiness and recommended next steps." descriptionKey="results.description" className="product-page--dashboard">
      <ProductSection title="Result summary" titleKey="results.summary" className="product-section--tint">
        {attemptError ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="results.attemptError" /></p></PaperPanel> : !isCompleted || !attempt ? <PaperPanel><p><LocalizedText messageKey="results.notComplete" /></p><Link className="text-link" href="/dashboard"><LocalizedText messageKey="results.returnDashboard" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></PaperPanel> : resultError ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="results.loadError" /></p></PaperPanel> : !result ? <PaperPanel><p><LocalizedText messageKey="results.noRecord" /></p></PaperPanel> : (
          <>
            <PaperPanel className="jlpt-practice-report">
              <div className="jlpt-practice-report__heading">
                <div>
                  <span className="product-small-label"><LocalizedText messageKey="results.reportBrand" /></span>
                  <h2>{attempt.level} · <LocalizedText messageKey="results.reportTitle" /></h2>
                </div>
                <span className={`jlpt-practice-report__status jlpt-practice-report__status--${verdict.status}`}>
                  <LocalizedText messageKey={verdict.badgeKey} values={{ level: attempt.level }} />
                </span>
              </div>

              <div className={`jlpt-practice-verdict jlpt-practice-verdict--${verdict.status}`} role="status">
                <div className="jlpt-practice-verdict__icon" aria-hidden="true">
                  {verdict.status === "pass" ? <Sparkles size={20} /> : <HeartHandshake size={20} />}
                </div>
                <div className="jlpt-practice-verdict__body">
                  <strong>
                    <LocalizedText
                      messageKey={verdict.headlineKey}
                      values={{ level: attempt.level, score: score?.totalScore ?? 0, target: verdictTarget }}
                    />
                  </strong>
                  <p>
                    <LocalizedText
                      messageKey={verdict.encouragementKey}
                      values={{
                        level: attempt.level,
                        points: verdict.pointsNeeded,
                        score: score?.totalScore ?? 0,
                        target: verdictTarget,
                      }}
                    />
                  </p>
                </div>
              </div>

              <div className="jlpt-practice-report__score"><span><LocalizedText messageKey="results.estimatedTotal" /></span><strong>{score?.totalScore ?? 0}<small> / 180</small></strong><span><LocalizedText messageKey="results.practiceEstimate" /> · <LocalizedText messageKey="results.overallTarget" values={{ score: verdictTarget }} /></span></div>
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

            {masteryReport ? (
              <PaperPanel className="result-mastery-report">
                <div className="result-mastery-report__head">
                  <div>
                    <span className="product-small-label"><LocalizedText messageKey="results.masteryEyebrow" /></span>
                    <h3><LocalizedText messageKey="results.masteryTitle" /></h3>
                  </div>
                  <span className={`result-mastery-report__badge${masteryReport.hasMistakes ? "" : " is-clear"}`}>
                    {masteryReport.hasMistakes ? <Target size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                    {masteryReport.hasMistakes
                      ? <LocalizedText messageKey="results.masteryItemsCount" values={{ count: masteryReport.totalMissed }} />
                      : <LocalizedText messageKey="results.masteryAllClear" />}
                  </span>
                </div>

                {masteryReport.hasMistakes ? (
                  <>
                    <p className="result-mastery-report__intro">
                      <LocalizedText messageKey="results.masteryIntro" />
                    </p>
                    <div className="result-mastery-grid">
                      {masteryReport.weakTopics.map((topic) => (
                        <article className={`result-mastery-card is-${topic.status}`} key={topic.code}>
                          <header className="result-mastery-card__head">
                            <span className="product-small-label">{topic.area}</span>
                            <span className={`result-mastery-card__status is-${topic.status}`}>
                              <LocalizedText messageKey={topic.status === "priority" ? "results.masteryPriority" : "results.masteryFocus"} />
                            </span>
                          </header>
                          <h4>{topic.label}</h4>
                          <div className="result-mastery-card__bar" role="img" aria-label={`${topic.accuracy}% accuracy`}>
                            <span style={{ width: `${topic.accuracy}%` }} />
                          </div>
                          <p className="result-mastery-card__stats">
                            <LocalizedText
                              messageKey="results.masteryTopicStats"
                              values={{ missed: topic.missedCount, correct: topic.correct, total: topic.total, accuracy: topic.accuracy }}
                            />
                          </p>
                        </article>
                      ))}
                    </div>

                    {masteryReport.weakSkills.length ? (
                      <div className="result-mastery-skills">
                        <span className="product-small-label"><LocalizedText messageKey="results.masterySkillsHeading" /></span>
                        <div className="result-mastery-skills__list">
                          {masteryReport.weakSkills.map((skill) => (
                            <span className="origami-tag" key={skill.slug}>
                              {skill.label} · <LocalizedText messageKey="results.masterySkillMissed" values={{ count: skill.missedCount }} />
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="result-mastery-report__intro"><LocalizedText messageKey="results.masteryNoMistakesBody" /></p>
                )}

                <div className="product-cta-row">
                  <Link className="btn btn--primary" href={`/review/${attemptId}`}>
                    <LocalizedText messageKey="results.reviewAnswers" /> <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                  <Link className="btn btn--secondary" href={`/practice?level=${attempt.level}`}>
                    <LocalizedText messageKey="results.practiceMistakeQuiz" /> <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                  <Link className="text-link" href={`/mistakes?level=${attempt.level}`}>
                    <LocalizedText messageKey="results.openMistakes" /> <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </div>
              </PaperPanel>
            ) : null}

            <PaperPanel className="result-study-plan">
              <div><span className="product-small-label"><LocalizedText messageKey="results.studyPlanEyebrow" /></span><h3><LocalizedText messageKey="results.studyPlanTitle" /></h3></div>
              {score?.weakest[0] ? <p><LocalizedText messageKey="results.studyPriority" values={{ section: score.weakest[0].label, accuracy: score.weakest[0].accuracy, correct: score.weakest[0].correct, total: score.weakest[0].total }} /></p> : <p><LocalizedText messageKey="results.studyNoData" /></p>}
              <ol><li><LocalizedText messageKey="results.studyStepMistakes" /></li><li><LocalizedText messageKey="results.studyStepPractice" values={{ level: attempt.level }} /></li></ol>
              <div className="product-cta-row"><Link className="btn btn--primary" href={`/mistakes?level=${attempt.level}`}><LocalizedText messageKey="results.openMistakes" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className="btn btn--secondary" href={`/practice?level=${attempt.level}`}><LocalizedText messageKey="results.startPractice" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className="text-link" href={`/review/${attemptId}`}><LocalizedText messageKey="results.reviewAnswers" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></div>
            </PaperPanel>
          </>
        )}
      </ProductSection>
      {isCompleted && result && preparedReview.rows.length ? (
        <ProductSection title="Question-by-question explanations" titleKey="review.completedTitle" className="product-section--tint">
          <AttemptReviewList rows={preparedReview.rows} sectionAudio={preparedReview.sectionAudio} bookmarkedIds={preparedReview.bookmarkedIds} language={preparedReview.language} />
        </ProductSection>
      ) : null}
      <ProductSection title="Attempt details" titleKey="results.attemptDetails" className="product-section--compact"><PaperPanel className="data-panel"><ul className="record-list"><li><span><LocalizedText messageKey="results.status" /></span><strong>{attempt ? <LocalizedText messageKey={attempt.status === "submitted" ? "common.submitted" : attempt.status === "expired" ? "common.expired" : "common.inProgress"} /> : <LocalizedText messageKey="results.unavailable" />}</strong></li><li><span><LocalizedText messageKey="results.level" /></span><strong>{attempt?.level ?? "—"}</strong></li><li><span><LocalizedText messageKey="results.submitted" /></span><strong>{attempt?.submitted_at ? new Date(attempt.submitted_at).toLocaleString("en", { timeZone: "UTC" }) : "—"}</strong></li></ul></PaperPanel></ProductSection>
    </ProductPage>
  );
}
