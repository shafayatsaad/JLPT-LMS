import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowUpRight, Check, CircleHelp } from "lucide-react";
import { BookmarkButton } from "@/components/bookmark-button";
import { LocalizedText } from "@/components/i18n/localized-text";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireSignedInUser } from "@/lib/auth";
import type { TargetedPracticePayload } from "@/components/targeted-practice-session";
import {
  normalizeExplanationLanguage,
  optionExplanationDetail,
  optionText,
  transcriptFromMetadata,
} from "@/lib/question-review";

export const dynamic = "force-dynamic";

type PracticeReviewRow = {
  question_id: string;
  item_position: number;
  item_type_code: string;
  stimulus?: unknown;
  metadata?: Record<string, unknown> | null;
  prompt: unknown;
  options: unknown;
  selected_option_id: string | null;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  is_correct: boolean;
};

function content(value: unknown): React.ReactNode {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((part, index) => <span key={index}>{content(part)}</span>);
  if (!value || typeof value !== "object") return null;
  const block = value as Record<string, unknown>;
  if (block.type === "text") return String(block.text ?? block.value ?? "");
  if (block.type === "ruby") return <ruby>{content(block.base ?? block.text)}<rt>{content(block.reading ?? block.rt)}</rt></ruby>;
  if (block.type === "line_break") return <br />;
  if (block.type === "blank") return <span className="review-blank" aria-label="blank space for answer">（　　　）</span>;
  if (block.type === "emphasis") return <strong>{content(block.content ?? block.text)}</strong>;
  if (block.type === "image") return <span>{String(block.alt ?? "Image material")}</span>;
  if ("content" in block) return content(block.content);
  if ("text" in block) return content(block.text);
  return null;
}

export default async function TargetedPracticeReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ sessionId }, query] = await Promise.all([params, searchParams]);
  const requestedLanguage = Array.isArray(query.lang) ? query.lang[0] : query.lang;
  const { supabase, user } = await requireSignedInUser(`/practice/${sessionId}/review`);
  if (!supabase || !user) {
    return (
      <ProductPage
        eyebrow="Targeted practice"
        eyebrowKey="practice.eyebrow"
        title="Practice review"
        titleKey="practice.reviewTitle"
        description="Sign in to see feedback from your submitted practice set."
        descriptionKey="practice.sessionDescription"
        className="product-page--dashboard"
      >
        <ProductSection title="Practice access" titleKey="practice.completedSet">
          <PaperPanel>
            <Link className="btn btn--primary" href={`/auth/login?next=${encodeURIComponent(`/practice/${sessionId}/review`)}`}>
              <LocalizedText messageKey="common.signIn" />
            </Link>
          </PaperPanel>
        </ProductSection>
      </ProductPage>
    );
  }

  const { data: sessionData, error: sessionError } = await supabase.rpc("get_targeted_practice_session", {
    p_session_id: sessionId,
  });
  const payload = sessionData as TargetedPracticePayload | null;
  if (!payload && !sessionError) notFound();
  if (payload?.session.status === "in_progress") redirect(`/practice/${sessionId}`);

  const [{ data, error }, { data: profile }] = await Promise.all([
    supabase.rpc("get_targeted_practice_review", { p_session_id: sessionId }),
    supabase.from("profiles").select("explanation_language,ui_language").eq("user_id", user.id).maybeSingle(),
  ]);
  const rows = (data ?? []) as PracticeReviewRow[];
  const bookmarkResult = rows.length
    ? await supabase
        .from("user_bookmarks")
        .select("question_id")
        .eq("user_id", user.id)
        .in("question_id", rows.map((row) => row.question_id))
    : { data: [], error: null };
  const bookmarked = new Set((bookmarkResult.data ?? []).map((item) => item.question_id));
  const language = normalizeExplanationLanguage(
    requestedLanguage ?? profile?.explanation_language ?? profile?.ui_language ?? "en",
  );

  return (
    <ProductPage
      eyebrow="Targeted practice"
      eyebrowKey="practice.eyebrow"
      title="Practice review"
      titleKey="practice.reviewTitle"
      description="Review your responses and the prewritten explanations for this submitted practice set."
      descriptionKey="practice.sessionDescription"
      className="product-page--dashboard"
    >
      <ProductSection title="Completed practice set" titleKey="practice.completedSet" className="product-section--tint">
        <PaperPanel className="data-panel">
          {sessionError || error || !payload ? (
            <p className="inline-notice"><LocalizedText messageKey="practice.migration" /></p>
          ) : rows.length ? (
            <>
              <div className="review-toolbar">
                <div className="practice-result-summary">
                  <p className="product-small-label">JLPT {payload.session.level} · {payload.session.tag_slug.replaceAll("-", " ")}</p>
                  <h2><LocalizedText messageKey="practice.score" values={{ correct: payload.session.raw_correct ?? 0, total: payload.session.question_count }} /></h2>
                </div>
                <div className="review-language-control">
                  <p><LocalizedText messageKey="review.explanationLanguage" /></p>
                  <div className="review-language-pills" role="group" aria-label="Explanation language">
                    {(
                      [
                        { code: "en", label: "English" },
                        { code: "bn", label: "বাংলা" },
                        { code: "ja", label: "日本語" },
                      ] as const
                    ).map((entry) => (
                      <Link
                        key={entry.code}
                        href={`/practice/${sessionId}/review?lang=${entry.code}`}
                        className={`review-section-filter${language === entry.code ? " is-active" : ""}`}
                        aria-current={language === entry.code ? "true" : undefined}
                      >
                        {entry.label}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>

              <div className="answer-review-list">
                {rows.map((row) => {
                  const options = optionText(row.options);
                  const chosen = options.find((option) => option.id === row.selected_option_id);
                  const correct = options.find((option) => option.id === row.correct_option_id);
                  const correctDetail = optionExplanationDetail(
                    row.correct_option_id,
                    row.correct_option_id,
                    row.explanation,
                    row.distractor_rationales,
                    language,
                  );
                  const transcript = transcriptFromMetadata(row.metadata, language);
                  return (
                    <article className="answer-review-card origami-answer-card" key={row.question_id}>
                      <div className="answer-review-card__head">
                        <span>{String(row.item_position).padStart(2, "0")} · {row.item_type_code.replaceAll(/[-_]/g, " ")}</span>
                        <span className={row.is_correct ? "review-status review-status--correct" : row.selected_option_id ? "review-status review-status--wrong" : "review-status review-status--empty"}>
                          <LocalizedText messageKey={row.is_correct ? "practice.correct" : row.selected_option_id ? "practice.incorrect" : "practice.unanswered"} />
                        </span>
                      </div>
                      {row.stimulus ? <div className="exam-question-stimulus" lang="ja">{content(row.stimulus)}</div> : null}
                      <h2 lang="ja">{content(row.prompt)}</h2>
                      {transcript ? (
                        <details className="review-question-transcript">
                          <summary><LocalizedText messageKey="review.listeningScript" /></summary>
                          <p>{transcript}</p>
                        </details>
                      ) : null}
                      <div className="answer-review-card__answers">
                        <p>
                          <span><LocalizedText messageKey="practice.yourAnswer" /></span>
                          <strong>{chosen ? <>{chosen.id} · {content(chosen.content ?? chosen.text)}</> : <LocalizedText messageKey="practice.noAnswer" />}</strong>
                        </p>
                        <p>
                          <span><LocalizedText messageKey="practice.correctAnswer" /></span>
                          <strong><Check size={15} aria-hidden="true" /> {correct ? <>{correct.id} · {content(correct.content ?? correct.text)}</> : row.correct_option_id}</strong>
                        </p>
                      </div>
                      {correctDetail.summaryExplanation ? (
                        <div className="answer-review-card__explanation">
                          <CircleHelp size={17} aria-hidden="true" />
                          <p><strong><LocalizedText messageKey="practice.explanation" />:</strong> {correctDetail.summaryExplanation}</p>
                        </div>
                      ) : null}
                      {options.length ? (
                        <ul className="review-rationales">
                          {options.map((option) => {
                            const detail = optionExplanationDetail(
                              option.id,
                              row.correct_option_id,
                              row.explanation,
                              row.distractor_rationales,
                              language,
                            );
                            return (
                              <li key={option.id}>
                                <strong>
                                  {option.id}
                                  {detail.isCorrect ? (
                                    <> · <LocalizedText messageKey="review.correctAnswer" /></>
                                  ) : option.id === row.selected_option_id ? (
                                    <> · <LocalizedText messageKey="review.yourResponse" /></>
                                  ) : (
                                    <> · <LocalizedText messageKey="review.wrongOptionLabel" /></>
                                  )}
                                </strong>
                                <span>{detail.reason || <LocalizedText messageKey="review.noOptionExplanation" />}</span>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                      <BookmarkButton questionId={row.question_id} initiallyBookmarked={bookmarked.has(row.question_id)} />
                    </article>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="inline-notice"><LocalizedText messageKey="practice.migration" /></p>
          )}
          <p className="product-cta-row">
            <Link className="text-link" href="/practice"><LocalizedText messageKey="practice.backToPractice" /> <ArrowUpRight size={15} aria-hidden="true" /></Link>
          </p>
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
