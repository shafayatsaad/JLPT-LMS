"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ArrowUpRight, LayoutGrid, Layers, RotateCcw, Shuffle } from "lucide-react";
import { LocalizedText } from "@/components/i18n/localized-text";
import type { MistakeQuizItem } from "@/lib/mistake-quiz-helpers";
import type { ExplanationLanguage } from "@/lib/question-review";

export type { MistakeQuizItem };

function richContent(value: unknown): ReactNode {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((part, partIndex) => <span key={partIndex}>{richContent(part)}</span>);
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.type === "text") return String(row.text ?? row.value ?? "");
  if (row.type === "line_break") return <br />;
  if (row.type === "ruby") return <ruby>{richContent(row.base ?? row.text)}<rt>{richContent(row.reading ?? row.rt)}</rt></ruby>;
  if (row.type === "image" && typeof row.url === "string" && /^https?:\/\//.test(row.url)) {
    return <img className="exam-content-image" src={row.url} alt={String(row.alt ?? "Question image")} />;
  }
  if ("content" in row) return richContent(row.content);
  if ("text" in row) return richContent(row.text);
  return null;
}

export function MistakeQuiz({
  items,
  language,
  notebookHref,
}: {
  items: MistakeQuizItem[];
  language: ExplanationLanguage;
  notebookHref?: string;
}) {
  const [deckItems, setDeckItems] = useState<MistakeQuizItem[]>(items);
  const [viewMode, setViewMode] = useState<"deck" | "all">("deck");
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [finished, setFinished] = useState(false);

  const item = deckItems[index];
  if (!item) return null;

  const answeredCount = deckItems.filter((card) => Boolean(answers[card.questionId])).length;
  const correctCount = deckItems.filter((card) => answers[card.questionId] === card.correctOptionId).length;

  function chooseAnswer(questionId: string, optionId: string) {
    setAnswers((prev) => (prev[questionId] ? prev : { ...prev, [questionId]: optionId }));
  }

  function resetQuiz() {
    setIndex(0);
    setAnswers({});
    setFinished(false);
  }

  function shuffleDeck() {
    const next = [...deckItems];
    for (let i = next.length - 1; i > 0; i -= 1) {
      const swapIndex = Math.floor(Math.random() * (i + 1));
      [next[i], next[swapIndex]] = [next[swapIndex], next[i]];
    }
    setDeckItems(next);
    setIndex(0);
    setFinished(false);
  }

  function renderCard(card: MistakeQuizItem, cardPosition: number) {
    const selected = answers[card.questionId] ?? null;
    const answered = selected !== null;
    const correct = selected === card.correctOptionId;
    const explanation = card.explanation || card.rationales[card.correctOptionId] || "";
    const metaParts = [
      card.level ? `JLPT ${card.level}` : null,
      card.itemTypeCode ? card.itemTypeCode.replaceAll("-", " ") : null,
    ].filter(Boolean);

    return (
      <article className="mistake-quiz__card" key={card.questionId}>
        <header className="mistake-quiz__card-head">
          <p className="product-small-label">
            <LocalizedText messageKey="mistakes.quizProgress" values={{ current: cardPosition + 1, total: deckItems.length }} />
            {metaParts.length ? ` · ${metaParts.join(" · ")}` : ""}
            {" · "}
            <LocalizedText messageKey="mistakes.timesMissed" values={{ count: card.timesWrong }} />
          </p>
          {card.tagLabels?.length ? (
            <div className="mistake-quiz__tags">
              {card.tagLabels.map((label) => <span className="origami-tag" key={label}>{label}</span>)}
            </div>
          ) : null}
        </header>
        <h2 lang="ja">{richContent(card.prompt)}</h2>
        {card.images.map((image) => <img className="exam-question-asset-image" src={image.url} alt="Question image" key={image.url} />)}
        <div className="mistake-quiz__choices">
          {card.options.map((option) => {
            const isRight = option.id === card.correctOptionId;
            const isSelectedWrong = selected === option.id && !isRight;
            return (
              <button
                key={option.id}
                type="button"
                disabled={answered}
                className={answered && isRight ? "is-correct" : isSelectedWrong ? "is-wrong" : ""}
                onClick={() => chooseAnswer(card.questionId, option.id)}
              >
                <strong>{option.id}</strong>
                <span>{richContent(option.content ?? option.text)}</span>
              </button>
            );
          })}
        </div>
        {answered ? (
          <div className="mistake-quiz__feedback" role="status">
            <strong><LocalizedText messageKey={correct ? "mistakes.quizCorrect" : "mistakes.quizIncorrect"} /></strong>
            {card.options.map((option) => (
              <p key={option.id}>
                <strong>
                  {option.id}
                  {option.id === card.correctOptionId ? <> · <LocalizedText messageKey="review.correctAnswer" /></> : option.id === selected ? <> · <LocalizedText messageKey="review.yourResponse" /></> : null}
                </strong>{" "}
                {option.id === card.correctOptionId
                  ? explanation || <LocalizedText messageKey="review.noOptionExplanation" />
                  : card.rationales[option.id] || <LocalizedText messageKey="review.noOptionExplanation" />}
              </p>
            ))}
          </div>
        ) : (
          <p className="mistake-quiz__hint"><LocalizedText messageKey="mistakes.quizChoose" /></p>
        )}
      </article>
    );
  }

  if (finished) {
    return (
      <section className="mistake-quiz mistake-quiz--finished" lang={language} aria-label="Mistake quiz">
        <p className="product-small-label"><LocalizedText messageKey="mistakes.quizFinished" /></p>
        <h2><LocalizedText messageKey="mistakes.quizScore" values={{ correct: correctCount, total: deckItems.length }} /></h2>
        <div className="mistake-quiz__actions">
          <button className="btn btn--primary" type="button" onClick={resetQuiz}>
            <RotateCcw size={15} aria-hidden="true" /> <LocalizedText messageKey="mistakes.quizAgain" />
          </button>
          <button className="btn btn--secondary" type="button" onClick={() => setFinished(false)}>
            <LocalizedText messageKey="mistakes.quizReviewCards" />
          </button>
          {notebookHref ? (
            <Link className="text-link" href={notebookHref}>
              <LocalizedText messageKey="practice.openNotebook" /> <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </section>
    );
  }

  const currentAnswered = Boolean(answers[item.questionId]);

  return (
    <section className="mistake-quiz" lang={language} aria-label="Mistake quiz">
      <div className="mistake-quiz__toolbar">
        <div className="mistake-quiz__progress">
          <span><LocalizedText messageKey="mistakes.quizAnswered" values={{ answered: answeredCount, total: deckItems.length }} /></span>
          <span><LocalizedText messageKey="mistakes.quizCompleted" values={{ count: correctCount }} /></span>
        </div>
        <div className="mistake-quiz__controls">
          <div className="mistake-quiz__view-switch" role="group" aria-label="Quiz card arrangement">
            <button
              type="button"
              className={`btn btn--secondary${viewMode === "deck" ? " is-active" : ""}`}
              aria-pressed={viewMode === "deck"}
              onClick={() => setViewMode("deck")}
            >
              <Layers size={15} aria-hidden="true" /> <LocalizedText messageKey="mistakes.quizViewDeck" />
            </button>
            <button
              type="button"
              className={`btn btn--secondary${viewMode === "all" ? " is-active" : ""}`}
              aria-pressed={viewMode === "all"}
              onClick={() => setViewMode("all")}
            >
              <LayoutGrid size={15} aria-hidden="true" /> <LocalizedText messageKey="mistakes.quizViewAll" values={{ count: deckItems.length }} />
            </button>
          </div>
          {deckItems.length > 1 ? (
            <button className="btn btn--secondary" type="button" onClick={shuffleDeck}>
              <Shuffle size={15} aria-hidden="true" /> <LocalizedText messageKey="mistakes.quizShuffle" />
            </button>
          ) : null}
          {answeredCount > 0 ? (
            <button className="btn btn--secondary" type="button" onClick={resetQuiz}>
              <RotateCcw size={15} aria-hidden="true" /> <LocalizedText messageKey="mistakes.quizAgain" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="practice-progress" role="progressbar" aria-valuemin={0} aria-valuemax={deckItems.length} aria-valuenow={answeredCount}>
        <span style={{ width: `${deckItems.length ? (answeredCount / deckItems.length) * 100 : 0}%` }} />
      </div>

      {viewMode === "deck" ? (
        <>
          {deckItems.length > 1 ? (
            <nav className="practice-question-nav" aria-label="Mistake quiz cards">
              {deckItems.map((card, cardIndex) => {
                const chosen = answers[card.questionId];
                const isRight = chosen && chosen === card.correctOptionId;
                const isWrong = chosen && chosen !== card.correctOptionId;
                return (
                  <button
                    key={card.questionId}
                    type="button"
                    className={[
                      index === cardIndex ? "is-active" : "",
                      isRight ? "is-correct" : "",
                      isWrong ? "is-wrong" : "",
                    ].filter(Boolean).join(" ")}
                    aria-current={index === cardIndex ? "step" : undefined}
                    onClick={() => setIndex(cardIndex)}
                  >
                    {cardIndex + 1}
                    {isRight ? <span aria-hidden="true">✓</span> : isWrong ? <span aria-hidden="true">×</span> : null}
                  </button>
                );
              })}
            </nav>
          ) : null}

          {renderCard(item, index)}

          <div className="mistake-quiz__actions">
            <button
              className="btn btn--secondary"
              type="button"
              disabled={index === 0}
              onClick={() => setIndex((value) => Math.max(0, value - 1))}
            >
              <ArrowLeft size={15} aria-hidden="true" /> <LocalizedText messageKey="practice.previous" />
            </button>
            {index + 1 < deckItems.length ? (
              <button
                className="btn btn--primary"
                type="button"
                disabled={!currentAnswered}
                onClick={() => setIndex((value) => Math.min(deckItems.length - 1, value + 1))}
              >
                <LocalizedText messageKey="mistakes.quizNext" /> <ArrowRight size={15} aria-hidden="true" />
              </button>
            ) : (
              <button
                className="btn btn--primary"
                type="button"
                disabled={!currentAnswered}
                onClick={() => setFinished(true)}
              >
                <LocalizedText messageKey="mistakes.quizFinish" />
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="mistake-quiz__all-cards">
          {deckItems.map((card, cardIndex) => renderCard(card, cardIndex))}
          {answeredCount === deckItems.length ? (
            <div className="practice-result-summary">
              <p className="product-small-label"><LocalizedText messageKey="mistakes.quizFinished" /></p>
              <h2><LocalizedText messageKey="mistakes.quizScore" values={{ correct: correctCount, total: deckItems.length }} /></h2>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
