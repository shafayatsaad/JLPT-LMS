"use client";

import { useState } from "react";
import { LocalizedText } from "@/components/i18n/localized-text";
import type { ExplanationLanguage } from "@/lib/question-review";
import type { ReactNode } from "react";

export type MistakeQuizItem = {
  questionId: string;
  prompt: unknown;
  options: { id: string; text: string; content?: unknown }[];
  correctOptionId: string;
  explanation: string;
  rationales: Record<string, string>;
  timesWrong: number;
  images: { url: string; media_type: string }[];
};

export function MistakeQuiz({ items, language }: { items: MistakeQuizItem[]; language: ExplanationLanguage }) {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);
  const item = items[index];
  if (!item) return null;
  const answered = selected !== null;
  const correct = selected === item.correctOptionId;
  const explanation = item.explanation || item.rationales[item.correctOptionId] || "";

  function richContent(value: unknown): ReactNode {
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (Array.isArray(value)) return value.map((part, partIndex) => <span key={partIndex}>{richContent(part)}</span>);
    if (!value || typeof value !== "object") return null;
    const row = value as Record<string, unknown>;
    if (row.type === "text") return String(row.text ?? row.value ?? "");
    if (row.type === "line_break") return <br />;
    if (row.type === "ruby") return <ruby>{richContent(row.base ?? row.text)}<rt>{richContent(row.reading ?? row.rt)}</rt></ruby>;
    if (row.type === "image" && typeof row.url === "string" && /^https?:\/\//.test(row.url)) return <img className="exam-content-image" src={row.url} alt={String(row.alt ?? "Question image")} />;
    if ("content" in row) return richContent(row.content);
    if ("text" in row) return richContent(row.text);
    return null;
  }

  function advance() {
    if (index + 1 >= items.length) {
      setFinished(true);
      return;
    }
    setIndex((value) => value + 1);
    setSelected(null);
  }

  if (finished) return <section className="mistake-quiz mistake-quiz--finished" lang={language} aria-label="Mistake quiz">
    <p className="product-small-label"><LocalizedText messageKey="mistakes.quizFinished" /></p>
    <h2><LocalizedText messageKey="mistakes.quizScore" values={{ correct: correctCount, total: items.length }} /></h2>
    <button className="btn btn--primary" type="button" onClick={() => { setIndex(0); setSelected(null); setCorrectCount(0); setFinished(false); }}><LocalizedText messageKey="mistakes.quizAgain" /></button>
  </section>;

  return <section className="mistake-quiz" lang={language} aria-label="Mistake quiz">
    <div className="mistake-quiz__progress"><span><LocalizedText messageKey="mistakes.quizProgress" values={{ current: index + 1, total: items.length }} /></span><span><LocalizedText messageKey="mistakes.quizCompleted" values={{ count: correctCount }} /></span></div>
    <article className="mistake-quiz__card">
      <p className="product-small-label"><LocalizedText messageKey="mistakes.quizCard" /> · <LocalizedText messageKey="mistakes.timesMissed" values={{ count: item.timesWrong }} /></p>
      <h2 lang="ja">{richContent(item.prompt)}</h2>
      {item.images.map((image) => <img className="exam-question-asset-image" src={image.url} alt="Question image" key={image.url} />)}
      <div className="mistake-quiz__choices">
        {item.options.map((option) => {
          const isRight = option.id === item.correctOptionId;
          const isSelectedWrong = selected === option.id && !isRight;
          return <button key={option.id} type="button" disabled={answered} className={answered && isRight ? "is-correct" : isSelectedWrong ? "is-wrong" : ""} onClick={() => { setSelected(option.id); if (option.id === item.correctOptionId) setCorrectCount((value) => value + 1); }}>
          <strong>{option.id}</strong><span>{richContent(option.content ?? option.text)}</span>
          </button>;
        })}
      </div>
      {answered ? <div className="mistake-quiz__feedback" role="status">
        <strong><LocalizedText messageKey={correct ? "mistakes.quizCorrect" : "mistakes.quizIncorrect"} /></strong>
        {item.options.map((option) => <p key={option.id}><strong>{option.id} · {option.id === item.correctOptionId ? <LocalizedText messageKey="review.correctAnswer" /> : option.id === selected ? <LocalizedText messageKey="review.yourResponse" /> : null}</strong> {option.id === item.correctOptionId ? explanation || <LocalizedText messageKey="review.noOptionExplanation" /> : item.rationales[option.id] || <LocalizedText messageKey="review.noOptionExplanation" />}</p>)}
      </div> : null}
      <div className="mistake-quiz__actions">
        <span><LocalizedText messageKey="mistakes.quizChoose" /></span>
        <button className="btn btn--primary" type="button" disabled={!answered} onClick={advance}>{index + 1 === items.length ? <LocalizedText messageKey="mistakes.quizAgain" /> : <LocalizedText messageKey="mistakes.quizNext" />}</button>
      </div>
    </article>
  </section>;
}
