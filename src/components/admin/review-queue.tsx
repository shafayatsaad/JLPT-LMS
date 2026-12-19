"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { localizedExplanation, optionText, rationaleForOption } from "@/lib/question-review";

export type ReviewQueueItem = {
  id: string;
  level: string;
  test_section_code: string;
  score_category_code: string;
  item_type_code: string;
  created_at: string;
  stimulus?: unknown;
  metadata?: Record<string, unknown> | null;
  prompt: unknown;
  options: unknown;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  source_type: string;
  source_reference: string | null;
  rights_notes: string | null;
  authored_by: string;
};

function renderContent(value: unknown, keyPrefix: string): ReactNode {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((part, index) => <span key={`${keyPrefix}-${index}`}>{renderContent(part, `${keyPrefix}-${index}`)}</span>);
  if (!value || typeof value !== "object") return null;
  const block = value as Record<string, unknown>;
  if (block.type === "text") return String(block.text ?? block.value ?? "");
  if (block.type === "ruby") return <ruby>{renderContent(block.base ?? block.text, `${keyPrefix}-base`)}<rt>{renderContent(block.reading ?? block.rt, `${keyPrefix}-reading`)}</rt></ruby>;
  if (block.type === "line_break") return <br />;
  if (block.type === "blank") return <span aria-label="blank">（　　　）</span>;
  if ("content" in block) return renderContent(block.content, `${keyPrefix}-content`);
  if ("text" in block) return renderContent(block.text, `${keyPrefix}-text`);
  return null;
}

export function ReviewQueue({ rows }: { rows: ReviewQueueItem[] }) {
  const router = useRouter();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  async function decide(id: string, decision: "approved" | "rejected" | "needs_changes") {
    setError("");
    if (decision !== "approved" && (notes[id]?.trim().length ?? 0) < 5) {
      setError("Add a short review reason before returning or rejecting this question.");
      return;
    }
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError("Supabase is not configured in this browser session.");
      return;
    }
    setBusyId(id);
    const { error: rpcError } = await supabase.rpc("review_question", {
      p_question_id: id,
      p_decision: decision,
      p_notes: notes[id]?.trim() || null,
    });
    setBusyId("");
    if (rpcError) setError(rpcError.message);
    else router.refresh();
  }

  if (!rows.length) return <div className="empty-state"><p>No questions are waiting for review.</p></div>;

  return (
    <div className="review-queue">
      {error && <p className="form-message form-message--error" role="alert">{error}</p>}
      {rows.map((row) => {
        const parsedOptions = optionText(row.options);
        const enExp = localizedExplanation(row.explanation, "en");
        const bnExp = localizedExplanation(row.explanation, "bn");
        const jaExp = localizedExplanation(row.explanation, "ja");
        const hasDistinctLanguage = (candidate: string, primary: string) => Boolean(candidate && candidate !== primary);

        return (
          <article className="review-queue__item" key={row.id}>
            <div className="review-queue__meta"><span>{row.level}</span><span>{row.test_section_code}</span><span>{row.score_category_code}</span><span>{row.item_type_code}</span><code>{row.id.slice(0, 8)}</code></div>
            <div className="review-queue__content" lang="ja">
              {row.stimulus ? <><strong>Stimulus / Passage</strong><div className="question-draft-preview__stimulus">{renderContent(row.stimulus, `${row.id}-stimulus`)}</div></> : null}
              <strong>Prompt</strong>
              <div>{renderContent(row.prompt, `${row.id}-prompt`)}</div>
              <strong>Options</strong>
              <ol type="A">
                {parsedOptions.map((option, index) => (
                  <li key={`${row.id}-option-${index}`}>
                    <span>{renderContent(option.content ?? option.text, `${row.id}-option-${index}`)}</span>
                    {option.id === row.correct_option_id ? <em>Correct answer ({option.id})</em> : null}
                  </li>
                ))}
              </ol>
            </div>
            <div className="review-queue__answer-key">
              <strong>Overall explanations (EN / BN / JA)</strong>
              <p><strong>EN:</strong> {enExp || "—"}</p>
              <p lang="bn"><strong>BN:</strong> {hasDistinctLanguage(bnExp, enExp) || bnExp ? bnExp : "—"}</p>
              <p lang="ja"><strong>JA:</strong> {hasDistinctLanguage(jaExp, enExp) || jaExp ? jaExp : "—"}</p>
              <strong>Per-option explanations</strong>
              <ul>
                {parsedOptions.map((option) => {
                  const enOpt = rationaleForOption(row.distractor_rationales, option.id, "en", row.explanation);
                  const bnOpt = rationaleForOption(row.distractor_rationales, option.id, "bn", row.explanation);
                  const jaOpt = rationaleForOption(row.distractor_rationales, option.id, "ja", row.explanation);
                  return (
                    <li key={option.id}>
                      <strong>{option.id}{option.id === row.correct_option_id ? " (Correct)" : ""}:</strong>{" "}
                      <span>EN: {enOpt || "—"}</span> · <span lang="bn">BN: {bnOpt || "—"}</span> · <span lang="ja">JA: {jaOpt || "—"}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="review-queue__provenance"><strong>Source: {row.source_type.replaceAll("_", " ")}</strong><p>Reference: {row.source_reference || "Original content"}</p><p>Rights notes: {row.rights_notes || "Authored as original platform content"}</p><p>Author account: <code>{row.authored_by}</code></p></div>
            <label className="review-queue__notes">Review note <span className="field-optional">Required to return or reject · optional to approve</span><textarea maxLength={2000} minLength={5} value={notes[row.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))} /></label>
            <div className="review-queue__actions">
              <button className="btn btn--primary" type="button" disabled={busyId === row.id} onClick={() => decide(row.id, "approved")}>{busyId === row.id ? "Saving…" : "Approve"}</button>
              <button className="btn btn--secondary" type="button" disabled={busyId === row.id || (notes[row.id]?.trim().length ?? 0) < 5} onClick={() => decide(row.id, "needs_changes")}>Return for changes</button>
              <button className="btn btn--secondary" type="button" disabled={busyId === row.id || (notes[row.id]?.trim().length ?? 0) < 5} onClick={() => decide(row.id, "rejected")}>Reject</button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
