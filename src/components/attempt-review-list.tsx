"use client";

import { useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Headphones, RotateCcw, RotateCw } from "lucide-react";
import { BookmarkButton } from "@/components/bookmark-button";
import { LocalizedText } from "@/components/i18n/localized-text";
import { useLocale } from "@/components/i18n/locale-provider";
import type { MessageKey } from "@/lib/i18n";
import { optionExplanationDetail, optionText, transcriptFromMetadata, type ExplanationLanguage } from "@/lib/question-review";

export type ReviewListeningCue = {
  start_ms: number;
  end_ms?: number;
  label?: string;
  target_type?: string;
  form_item_id?: string;
  question_id?: string;
};

export type ReviewSectionAudio = {
  section_code: string;
  url: string;
  media_type: string;
  file_name: string | null;
  duration_seconds: number | null;
  cue_map: ReviewListeningCue[];
};

export type AttemptReviewItem = {
  question_id: string;
  level: string;
  test_section_code: string;
  score_category_code: string;
  item_type_code: string;
  stimulus?: unknown;
  metadata?: Record<string, unknown> | null;
  prompt: unknown;
  options: unknown;
  selected_option_id: string | null;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  assets: { url: string; media_type: string; purpose: string }[];
};

const PAGE_SIZE = 10;

function formatClockMs(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return hours ? `${hours.toString().padStart(2, "0")}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

function sectionTitleKey(sectionCode: string, level?: string): MessageKey | null {
  const normalized = sectionCode.toLowerCase().replaceAll("-", "_");
  if (normalized === "vocabulary" && (level === "N4" || level === "N5")) {
    return "exam.section.language_knowledge_vocabulary";
  }
  if (normalized === "grammar_reading" && (level === "N4" || level === "N5")) {
    return "exam.section.language_knowledge_grammar_reading";
  }
  const map: Record<string, MessageKey> = {
    language_knowledge_vocabulary: "exam.section.language_knowledge_vocabulary",
    language_knowledge_grammar_reading: "exam.section.language_knowledge_grammar_reading",
    language_knowledge_reading: "exam.section.language_knowledge_reading",
    grammar_reading: "exam.section.grammar_reading",
    listening: "exam.section.listening",
    vocabulary: "exam.section.vocabulary",
    grammar: "exam.section.grammar",
    reading: "exam.section.reading",
  };
  return map[normalized] ?? null;
}

function RichContent({ value }: { value: unknown }) {
  if (typeof value === "string" || typeof value === "number") return <>{String(value)}</>;
  if (Array.isArray(value)) return <>{value.map((part, index) => <span key={index}><RichContent value={part} /></span>)}</>;
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.type === "text") return <>{String(row.text ?? row.value ?? "")}</>;
  if (row.type === "line_break") return <br />;
  if (row.type === "blank") return <span className="review-blank" aria-label="blank space for answer">（　　　）</span>;
  if (row.type === "emphasis") return <strong><RichContent value={row.content ?? row.text} /></strong>;
  if (row.type === "ruby") return <ruby><RichContent value={row.base ?? row.text} /><rt><RichContent value={row.reading ?? row.rt} /></rt></ruby>;
  if (row.type === "image" && typeof row.url === "string" && /^https?:\/\//.test(row.url)) return <img className="exam-content-image" src={row.url} alt={String(row.alt ?? "Question image")} />;
  if ("content" in row) return <RichContent value={row.content} />;
  if ("text" in row) return <RichContent value={row.text} />;
  return null;
}

function ReviewQuestionCard({
  row,
  questionNumber,
  initiallyBookmarked,
  language,
  cue,
  onJumpToCue,
}: {
  row: AttemptReviewItem;
  questionNumber: number;
  initiallyBookmarked: boolean;
  language: ExplanationLanguage;
  cue: { sectionCode: string; startMs: number } | null;
  onJumpToCue: ((sectionCode: string, startMs: number) => void) | null;
}) {
  const options = useMemo(() => optionText(row.options), [row.options]);
  const defaultOptionId =
    (row.selected_option_id && options.some((option) => option.id === row.selected_option_id)
      ? row.selected_option_id
      : null) ??
    (options.some((option) => option.id === row.correct_option_id) ? row.correct_option_id : options[0]?.id ?? "");

  const [inspectedOptionId, setInspectedOptionId] = useState<string>(defaultOptionId);
  const correct = options.find((option) => option.id === row.correct_option_id);
  const selected = options.find((option) => option.id === row.selected_option_id);
  const activeOption = options.find((option) => option.id === inspectedOptionId) ?? options[0];
  const detail = activeOption
    ? optionExplanationDetail(
        activeOption.id,
        row.correct_option_id,
        row.explanation,
        row.distractor_rationales,
        language,
      )
    : null;
  const imageAssets = row.assets?.filter((asset) => asset.media_type.startsWith("image/")) ?? [];
  const audioAssets = row.assets?.filter((asset) => asset.media_type.startsWith("audio/")) ?? [];
  const transcript = transcriptFromMetadata(row.metadata, language);

  return (
    <article className="answer-review-card origami-answer-card" id={`question-${row.question_id}`}>
      <div className="answer-review-card__head">
        <span>{String(questionNumber).padStart(2, "0")} · {row.level} · {row.test_section_code.replaceAll(/[-_]/g, " ")} · {row.item_type_code.replaceAll(/[-_]/g, " ")}</span>
        <span className={row.selected_option_id === row.correct_option_id ? "review-status review-status--correct" : row.selected_option_id ? "review-status review-status--wrong" : "review-status review-status--empty"}>
          <LocalizedText messageKey={row.selected_option_id === row.correct_option_id ? "review.correct" : row.selected_option_id ? "review.reviewThis" : "review.unanswered"} />
        </span>
      </div>

      {row.stimulus ? <div className="exam-question-stimulus notranslate" lang="ja" translate="no"><RichContent value={row.stimulus} /></div> : null}
      <h2 className="notranslate" lang="ja" translate="no"><RichContent value={row.prompt} /></h2>
      {imageAssets.map((asset) => (
        <img className="exam-question-asset-image" src={asset.url} alt="Question image" key={asset.url} />
      ))}
      {audioAssets.map((asset) => (
        <div className="review-question-audio" key={asset.url}>
          <span><Headphones size={15} aria-hidden="true" /> <LocalizedText messageKey="review.listeningItem" /></span>
          <audio controls preload="metadata" src={asset.url} />
        </div>
      ))}
      {cue && onJumpToCue ? (
        <div className="review-question-audio-cue">
          <button className="btn btn--secondary review-audio-jump" type="button" onClick={() => onJumpToCue(cue.sectionCode, cue.startMs)}>
            <Headphones size={14} aria-hidden="true" />
            <LocalizedText messageKey="review.jumpToQuestionAudio" values={{ time: formatClockMs(cue.startMs) }} />
          </button>
        </div>
      ) : null}
      {transcript ? (
        <details className="review-question-transcript">
          <summary><LocalizedText messageKey="review.listeningScript" /></summary>
          <p>{transcript}</p>
        </details>
      ) : null}

      <div className="answer-review-card__answers">
        <p><span><LocalizedText messageKey="review.yourResponse" /></span><strong className="notranslate" translate="no">{selected ? <>{selected.id} · <RichContent value={selected.content} /></> : <LocalizedText messageKey="review.noResponse" />}</strong></p>
        <p><span><LocalizedText messageKey="review.correctAnswer" /></span><strong className="notranslate" translate="no">{correct ? <>{correct.id} · <RichContent value={correct.content} /></> : row.correct_option_id}</strong></p>
      </div>

      <fieldset className="review-option-list">
        <legend><LocalizedText messageKey="review.optionExplanations" /></legend>
        <p className="review-option-list__hint"><LocalizedText messageKey="review.clickOptionHint" /></p>
        <div className="review-option-buttons" role="group" aria-label="Inspect option explanations">
          {options.map((option) => {
            const isCorrect = option.id === row.correct_option_id;
            const isSelected = option.id === row.selected_option_id;
            const isActive = activeOption?.id === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={isActive}
                className={[
                  "review-option-button",
                  isCorrect ? "review-option-button--correct" : "review-option-button--wrong",
                  isSelected && !isCorrect ? "review-option-button--selected-wrong" : "",
                  isActive ? "is-active" : "",
                ].filter(Boolean).join(" ")}
                onClick={() => setInspectedOptionId(option.id)}
              >
                <span className="review-option__id">{option.id}</span>
                <span className="review-option-button__text notranslate" lang="ja" translate="no"><RichContent value={option.content} /></span>
                <span className="review-option__labels">
                  {isCorrect ? (
                    <LocalizedText messageKey="review.correctAnswer" />
                  ) : isSelected ? (
                    <LocalizedText messageKey="review.yourResponse" />
                  ) : (
                    <LocalizedText messageKey="review.wrongOptionLabel" />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {activeOption && detail ? (
          <div className={`review-option-inspector${detail.isCorrect ? " is-correct" : " is-wrong"}`} role="status" aria-live="polite">
            <div className="review-option-inspector__head">
              {detail.isCorrect ? <CheckCircle2 size={17} aria-hidden="true" /> : <AlertCircle size={17} aria-hidden="true" />}
              <strong>
                {activeOption.id} ·{" "}
                <LocalizedText messageKey={detail.isCorrect ? "review.whyOptionCorrect" : "review.whyOptionWrong"} />
              </strong>
              {activeOption.id === row.selected_option_id ? (
                <span className="review-option-inspector__badge"><LocalizedText messageKey="review.yourResponse" /></span>
              ) : null}
            </div>
            <p className="review-option-inspector__body">
              {detail.reason || <LocalizedText messageKey="review.noOptionExplanation" />}
            </p>
            {!detail.isCorrect && detail.summaryExplanation ? (
              <p className="review-option-inspector__correct-note">
                <strong><LocalizedText messageKey="review.correctAnswer" /> ({row.correct_option_id}):</strong>{" "}
                {detail.summaryExplanation}
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>

      <BookmarkButton questionId={row.question_id} initiallyBookmarked={initiallyBookmarked} />
    </article>
  );
}

export function AttemptReviewList({
  rows,
  sectionAudio = [],
  bookmarkedIds,
  language,
}: {
  rows: AttemptReviewItem[];
  sectionAudio?: ReviewSectionAudio[];
  bookmarkedIds: string[];
  language: ExplanationLanguage;
}) {
  const { t } = useLocale();
  const [page, setPage] = useState(0);
  const [selectedSection, setSelectedSection] = useState<string>("all");
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const bookmarks = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);

  const sections = useMemo(() => {
    const seen = new Map<string, number>();
    for (const row of rows) {
      seen.set(row.test_section_code, (seen.get(row.test_section_code) ?? 0) + 1);
    }
    return Array.from(seen.entries()).map(([code, count]) => ({ code, count }));
  }, [rows]);

  const questionNumbers = useMemo(
    () => new Map(rows.map((row, index) => [row.question_id, index + 1])),
    [rows],
  );

  const cueByQuestionId = useMemo(() => {
    const map = new Map<string, { sectionCode: string; startMs: number }>();
    for (const track of sectionAudio) {
      for (const cue of track.cue_map ?? []) {
        if (cue.question_id && Number.isFinite(cue.start_ms) && !map.has(cue.question_id)) {
          map.set(cue.question_id, { sectionCode: track.section_code, startMs: cue.start_ms });
        }
      }
    }
    return map;
  }, [sectionAudio]);

  const filteredRows = useMemo(
    () => (selectedSection === "all" ? rows : rows.filter((row) => row.test_section_code === selectedSection)),
    [rows, selectedSection],
  );
  const visibleAudio = useMemo(() => {
    if (selectedSection === "all") return sectionAudio;
    return sectionAudio.filter(
      (track) =>
        track.section_code === selectedSection ||
        (selectedSection.startsWith("listening") && track.section_code.startsWith("listening")),
    );
  }, [sectionAudio, selectedSection]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const level = rows[0]?.level;

  function labelForSection(code: string) {
    const key = sectionTitleKey(code, level);
    return key ? t(key) : code.replaceAll(/[-_]/g, " ");
  }

  function scrubAudio(sectionCode: string, deltaSeconds: number) {
    const element = audioRefs.current[sectionCode];
    if (!element) return;
    const target = Math.max(0, Math.min(element.duration || Number.MAX_SAFE_INTEGER, element.currentTime + deltaSeconds));
    element.currentTime = target;
  }

  function jumpToCue(sectionCode: string, startMs: number) {
    const element = audioRefs.current[sectionCode];
    if (!element) return;
    element.currentTime = Math.max(0, startMs / 1000);
    void element.play().catch(() => undefined);
    element.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  return (
    <>
      <div className="review-toolbar">
        {sections.length > 1 ? (
          <div className="review-section-filters" role="group" aria-label={t("exam.sections")}>
            <button
              type="button"
              className={`review-section-filter${selectedSection === "all" ? " is-active" : ""}`}
              aria-pressed={selectedSection === "all"}
              onClick={() => { setSelectedSection("all"); setPage(0); }}
            >
              <LocalizedText messageKey="review.filterAll" values={{ count: rows.length }} />
            </button>
            {sections.map((section) => (
              <button
                key={section.code}
                type="button"
                className={`review-section-filter${selectedSection === section.code ? " is-active" : ""}`}
                aria-pressed={selectedSection === section.code}
                onClick={() => { setSelectedSection(section.code); setPage(0); }}
              >
                {labelForSection(section.code)} ({section.count})
              </button>
            ))}
          </div>
        ) : <div />}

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
      </div>

      {visibleAudio.length > 0 ? (
        <div className="review-audio-panel" aria-label={t("review.listeningAudioHeading")}>
          <div className="review-audio-panel__head">
            <div>
              <strong><Headphones size={16} aria-hidden="true" /> <LocalizedText messageKey="review.listeningAudioHeading" /></strong>
              <p><LocalizedText messageKey="review.listeningAudioHint" /></p>
            </div>
          </div>
          {visibleAudio.map((track) => (
            <div className="review-audio-card" key={`${track.section_code}:${track.url}`}>
              <div className="review-audio-card__meta">
                <strong>{labelForSection(track.section_code)}</strong>
                <span>
                  {track.file_name ?? t("exam.listeningAudio")}
                  {track.duration_seconds ? ` · ${formatClockMs(track.duration_seconds * 1000)}` : ""}
                </span>
              </div>
              <audio
                ref={(node) => { audioRefs.current[track.section_code] = node; }}
                className="review-audio-player"
                controls
                preload="metadata"
                src={track.url}
              />
              <div className="review-audio-card__controls">
                <button className="btn btn--secondary review-audio-scrub" type="button" onClick={() => scrubAudio(track.section_code, -10)}>
                  <RotateCcw size={14} aria-hidden="true" /> <LocalizedText messageKey="review.audioRewind10" />
                </button>
                <button className="btn btn--secondary review-audio-scrub" type="button" onClick={() => scrubAudio(track.section_code, 10)}>
                  <RotateCw size={14} aria-hidden="true" /> <LocalizedText messageKey="review.audioForward10" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="answer-review-list">
        {visible.map((row) => (
          <ReviewQuestionCard
            key={row.question_id}
            row={row}
            questionNumber={questionNumbers.get(row.question_id) ?? 1}
            initiallyBookmarked={bookmarks.has(row.question_id)}
            language={language}
            cue={cueByQuestionId.get(row.question_id) ?? null}
            onJumpToCue={visibleAudio.length ? jumpToCue : null}
          />
        ))}
      </div>
      {pageCount > 1 ? (
        <nav className="review-pagination" aria-label="Question review pages">
          <button className="btn btn--secondary" type="button" disabled={safePage === 0} onClick={() => { setPage((current) => Math.max(0, current - 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}><LocalizedText messageKey="review.previousQuestions" /></button>
          <span><LocalizedText messageKey="review.pageCount" values={{ page: safePage + 1, pages: pageCount, start: safePage * PAGE_SIZE + 1, end: Math.min(filteredRows.length, (safePage + 1) * PAGE_SIZE), total: filteredRows.length }} /></span>
          <button className="btn btn--secondary" type="button" disabled={safePage + 1 >= pageCount} onClick={() => { setPage((current) => Math.min(pageCount - 1, current + 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}><LocalizedText messageKey="review.nextQuestions" /></button>
        </nav>
      ) : null}
    </>
  );
}
