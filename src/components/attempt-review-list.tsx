"use client";

import { useMemo, useState } from "react";
import { BookmarkButton } from "@/components/bookmark-button";
import { LocalizedText } from "@/components/i18n/localized-text";
import { localizedExplanation, optionText, rationaleForOption, type ExplanationLanguage } from "@/lib/question-review";

export type AttemptReviewItem = {
  question_id: string;
  level: string;
  test_section_code: string;
  score_category_code: string;
  item_type_code: string;
  prompt: unknown;
  options: unknown;
  selected_option_id: string | null;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  assets: { url: string; media_type: string; purpose: string }[];
};

const PAGE_SIZE = 10;

function RichContent({ value }: { value: unknown }) {
  if (typeof value === "string" || typeof value === "number") return <>{String(value)}</>;
  if (Array.isArray(value)) return <>{value.map((part, index) => <span key={index}><RichContent value={part} /></span>)}</>;
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.type === "text") return <>{String(row.text ?? row.value ?? "")}</>;
  if (row.type === "line_break") return <br />;
  if (row.type === "ruby") return <ruby><RichContent value={row.base ?? row.text} /><rt><RichContent value={row.reading ?? row.rt} /></rt></ruby>;
  if (row.type === "image" && typeof row.url === "string" && /^https?:\/\//.test(row.url)) return <img className="exam-content-image" src={row.url} alt={String(row.alt ?? "Question image")} />;
  if ("content" in row) return <RichContent value={row.content} />;
  if ("text" in row) return <RichContent value={row.text} />;
  return null;
}

export function AttemptReviewList({ rows, bookmarkedIds, language }: { rows: AttemptReviewItem[]; bookmarkedIds: string[]; language: ExplanationLanguage }) {
  const [page, setPage] = useState(0);
  const bookmarks = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return <>
    <div className="review-language-control">
      <p><LocalizedText messageKey="review.explanationLanguage" /></p>
      <form action="" method="get">
        <label className="sr-only" htmlFor="review-explanation-language"><LocalizedText messageKey="review.explanationLanguage" /></label>
        <select id="review-explanation-language" name="lang" defaultValue={language} onChange={(event) => event.currentTarget.form?.requestSubmit()}>
          <option value="en">English</option>
          <option value="bn">বাংলা</option>
          <option value="ja">日本語</option>
        </select>
      </form>
    </div>
    <div className="answer-review-list">
      {visible.map((row, index) => {
        const options = optionText(row.options);
        const correct = options.find((option) => option.id === row.correct_option_id);
        const selected = options.find((option) => option.id === row.selected_option_id);
        const explanation = localizedExplanation(row.explanation, language);
        const questionNumber = page * PAGE_SIZE + index + 1;
        return <article className="answer-review-card origami-answer-card" id={`question-${row.question_id}`} key={row.question_id}>
          <div className="answer-review-card__head">
            <span>{String(questionNumber).padStart(2, "0")} · {row.level} · {row.test_section_code.replaceAll("_", " ")}</span>
            <span className={row.selected_option_id === row.correct_option_id ? "review-status review-status--correct" : row.selected_option_id ? "review-status review-status--wrong" : "review-status review-status--empty"}>
              <LocalizedText messageKey={row.selected_option_id === row.correct_option_id ? "review.correct" : row.selected_option_id ? "review.reviewThis" : "review.unanswered"} />
            </span>
          </div>
          <h2 lang="ja"><RichContent value={row.prompt} /></h2>
          {row.assets?.filter((asset) => asset.media_type.startsWith("image/")).map((asset) => <img className="exam-question-asset-image" src={asset.url} alt="Question image" key={asset.url} />)}
          <div className="answer-review-card__answers">
            <p><span><LocalizedText messageKey="review.yourResponse" /></span><strong>{selected ? <>{selected.id} · <RichContent value={selected.content} /></> : <LocalizedText messageKey="review.noResponse" />}</strong></p>
            <p><span><LocalizedText messageKey="review.correctAnswer" /></span><strong>{correct ? <>{correct.id} · <RichContent value={correct.content} /></> : row.correct_option_id}</strong></p>
          </div>
          <fieldset className="review-option-list">
            <legend><LocalizedText messageKey="review.optionExplanations" /></legend>
            {options.map((option) => {
              const isCorrect = option.id === row.correct_option_id;
              const isSelected = option.id === row.selected_option_id;
              const reason = isCorrect ? explanation : rationaleForOption(row.distractor_rationales, option.id, language, row.explanation);
              return <details className={`review-option${isCorrect ? " review-option--correct" : ""}${isSelected && !isCorrect ? " review-option--selected-wrong" : ""}`} key={option.id} open={isCorrect || isSelected}>
                <summary><span className="review-option__id">{option.id}</span><span><RichContent value={option.content} /></span><span className="review-option__labels">{isCorrect ? <LocalizedText messageKey="review.correctAnswer" /> : isSelected ? <LocalizedText messageKey="review.yourResponse" /> : null}</span></summary>
                <p>{reason || <LocalizedText messageKey="review.noOptionExplanation" />}</p>
              </details>;
            })}
          </fieldset>
          <BookmarkButton questionId={row.question_id} initiallyBookmarked={bookmarks.has(row.question_id)} />
        </article>;
      })}
    </div>
    {pageCount > 1 ? <nav className="review-pagination" aria-label="Question review pages">
      <button className="btn btn--secondary" type="button" disabled={page === 0} onClick={() => { setPage((current) => Math.max(0, current - 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}><LocalizedText messageKey="review.previousQuestions" /></button>
      <span><LocalizedText messageKey="review.pageCount" values={{ page: page + 1, pages: pageCount, start: page * PAGE_SIZE + 1, end: Math.min(rows.length, (page + 1) * PAGE_SIZE), total: rows.length }} /></span>
      <button className="btn btn--secondary" type="button" disabled={page + 1 >= pageCount} onClick={() => { setPage((current) => Math.min(pageCount - 1, current + 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}><LocalizedText messageKey="review.nextQuestions" /></button>
    </nav> : null}
  </>;
}
