"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { jlptFormats, normalizeItemTypeCode, officialItemTypes, type JlptLevel } from "@/lib/jlpt-format";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createClientUuid } from "@/lib/client-uuid";
import { QuestionAssetUploader } from "@/components/admin/question-asset-uploader";

const levels: JlptLevel[] = ["N1", "N2", "N3", "N4", "N5"];
const optionIds = ["A", "B", "C", "D"];

function itemAreasForSection(sectionCode: string) {
  if (sectionCode === "vocabulary") return ["Vocabulary"];
  if (sectionCode === "listening") return ["Listening"];
  if (sectionCode === "grammar-reading") return ["Grammar", "Reading"];
  return ["Vocabulary", "Grammar", "Reading"];
}

function parseSkillTags(value: string) {
  return [...new Set(value.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
}

export function QuestionAuthoringForm() {
  const router = useRouter();
  const [level, setLevel] = useState<JlptLevel>("N5");
  const [familyId, setFamilyId] = useState("");
  const [revision, setRevision] = useState("1");
  const [sectionCode, setSectionCode] = useState("vocabulary");
  const [categoryCode, setCategoryCode] = useState("language-knowledge-reading");
  const [itemTypeCode, setItemTypeCode] = useState("kanji-reading");
  const [stimulusText, setStimulusText] = useState("");
  const [prompt, setPrompt] = useState("");
  const [grammarPoint, setGrammarPoint] = useState("");
  const [transcriptJa, setTranscriptJa] = useState("");
  const [transcriptEn, setTranscriptEn] = useState("");
  const [transcriptBn, setTranscriptBn] = useState("");
  const [skillTags, setSkillTags] = useState("");
  const [options, setOptions] = useState(["", "", "", ""]);
  const [correctOption, setCorrectOption] = useState("A");
  const [explanationEn, setExplanationEn] = useState("");
  const [explanationBn, setExplanationBn] = useState("");
  const [explanationJa, setExplanationJa] = useState("");
  const [rationales, setRationales] = useState<Record<"en" | "bn" | "ja", Record<string, string>>>({ en: {}, bn: {}, ja: {} });
  const [difficulty, setDifficulty] = useState("1");
  const [sourceType, setSourceType] = useState("original");
  const [sourceReference, setSourceReference] = useState("");
  const [rightsNotes, setRightsNotes] = useState("");
  const [questionId, setQuestionId] = useState("");
  const [hasUnsubmittedAsset, setHasUnsubmittedAsset] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const sectionOptions = jlptFormats[level].sections;
  const activeSection = sectionOptions.find((section) => section.code === sectionCode) ?? sectionOptions[0];
  const categoryOptions = useMemo(() => [...new Set(activeSection.scoreCategories)], [activeSection]);
  const itemTypeOptions = useMemo(() => {
    const areas = itemAreasForSection(activeSection.code);
    return officialItemTypes.filter((type) => type.levels.some((supportedLevel) => supportedLevel === level) && areas.includes(type.area));
  }, [activeSection.code, level]);

  function changeLevel(value: JlptLevel) {
    const nextSection = jlptFormats[value].sections[0];
    const nextAreas = itemAreasForSection(nextSection.code);
    const nextItem = officialItemTypes.find((type) => type.levels.some((supportedLevel) => supportedLevel === value) && nextAreas.includes(type.area));
    setLevel(value);
    setSectionCode(nextSection.code);
    setCategoryCode(nextSection.scoreCategories[0]);
    setItemTypeCode(nextItem?.code ?? "");
  }

  function changeSection(value: string) {
    const nextSection = sectionOptions.find((section) => section.code === value);
    if (!nextSection) return;
    const nextAreas = itemAreasForSection(nextSection.code);
    const nextItem = officialItemTypes.find((type) => type.levels.some((supportedLevel) => supportedLevel === level) && nextAreas.includes(type.area));
    setSectionCode(value);
    setCategoryCode(nextSection.scoreCategories[0]);
    setItemTypeCode(nextItem?.code ?? "");
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError("Supabase is not configured in this browser session.");
      return;
    }
    if (questionId && hasUnsubmittedAsset) {
      setError("Submit the attached media for review before submitting the question.");
      return;
    }
    if (questionId && sourceType === "unconfirmed_reference") {
      setError("Source rights are unconfirmed. Keep this as a private draft until the owner confirms permission or a licensed/public-domain basis.");
      return;
    }
    const tags = parseSkillTags(skillTags);
    if (!tags.length || tags.length > 8 || tags.some((tag) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) {
      setError("Add one to eight unique skill tags using lowercase letters, numbers and hyphens (for example, vocabulary, kanji-reading).");
      return;
    }
    if (!questionId && !explanationEn.trim() && !explanationJa.trim() && !explanationBn.trim()) {
      setError("Add an explanation in at least one language.");
      return;
    }

    setBusy(true);
    try {
    if (!questionId) {
      const metadata: Record<string, unknown> = { schema_version: 3 };
      if (grammarPoint.trim()) metadata.grammar_point = grammarPoint.trim();
      const transcript = {
        ...(transcriptEn.trim() ? { en: transcriptEn.trim() } : {}),
        ...(transcriptBn.trim() ? { bn: transcriptBn.trim() } : {}),
        ...(transcriptJa.trim() ? { ja: transcriptJa.trim() } : {}),
      };
      if (Object.keys(transcript).length) metadata.transcript = transcript;

      const { data, error: saveError } = await supabase.rpc("create_question_draft", {
        p_content_key: familyId.trim() || createClientUuid(),
        p_revision: Number(revision),
        p_level: level,
        p_test_section_code: sectionCode,
        p_score_category_code: categoryCode,
        p_item_type_code: normalizeItemTypeCode(itemTypeCode),
        p_prompt: [{ type: "text", text: prompt.trim() }],
        p_options: options.map((text, index) => ({
          id: optionIds[index],
          content: [{ type: "text", text: text.trim() }],
        })),
        p_correct_option_id: correctOption,
        p_explanation: {
          ...(explanationEn.trim() ? { en: explanationEn.trim() } : {}),
          ...(explanationBn.trim() ? { bn: explanationBn.trim() } : {}),
          ...(explanationJa.trim() ? { ja: explanationJa.trim() } : {}),
        },
        p_distractor_rationales: Object.fromEntries(Object.entries(rationales).map(([language, items]) => [language, Object.fromEntries(Object.entries(items).filter(([, value]) => value.trim()).map(([optionId, value]) => [optionId, value.trim()]))]).filter(([, items]) => Object.keys(items as Record<string, string>).length)),
        p_difficulty_estimate: Number(difficulty),
        p_source_type: sourceType,
        p_source_reference: sourceReference.trim() || null,
        p_rights_notes: rightsNotes.trim() || null,
        p_stimulus: stimulusText.trim() ? [{ type: "text", text: stimulusText.trim() }] : null,
        p_metadata: metadata,
      });
      if (saveError || !data) {
        setError(saveError?.message ?? "The draft could not be saved.");
        return;
      }
      setQuestionId(String(data));
      const { error: tagError } = await supabase.rpc("set_question_draft_skill_tags", {
        p_question_id: String(data),
        p_tag_slugs: tags,
      });
      if (tagError) {
        setError(`Draft saved, but its skill tags were not saved: ${tagError.message}`);
        return;
      }
      setMessage("Draft saved with its answer key. Review the content, then submit it for a separate review.");
      router.refresh();
      return;
    }

    const { error: tagError } = await supabase.rpc("set_question_draft_skill_tags", {
      p_question_id: questionId,
      p_tag_slugs: tags,
    });
    if (tagError) {
      setError(tagError.message);
      return;
    }
    const { error: submitError } = await supabase.rpc("submit_question_for_review", { p_question_id: questionId });
    if (submitError) {
      setError(submitError.message);
      return;
    }
    setSubmitted(true);
    setMessage("Question submitted. A different reviewer must approve it before it can enter an exam form.");
    router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The question draft could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function startAnotherDraft() {
    setQuestionId("");
    setFamilyId("");
    setRevision("1");
    setLevel("N5");
    setSectionCode("vocabulary");
    setCategoryCode("language-knowledge-reading");
    setItemTypeCode("kanji-reading");
    setStimulusText("");
    setPrompt("");
    setGrammarPoint("");
    setTranscriptEn("");
    setTranscriptBn("");
    setTranscriptJa("");
    setSkillTags("");
    setOptions(["", "", "", ""]);
    setCorrectOption("A");
    setExplanationEn("");
    setExplanationJa("");
    setExplanationBn("");
    setRationales({ en: {}, bn: {}, ja: {} });
    setDifficulty("1");
    setSourceType("original");
    setSourceReference("");
    setRightsNotes("");
    setHasUnsubmittedAsset(false);
    setSubmitted(false);
    setMessage("");
    setError("");
  }

  return (
    <form className="question-authoring-form" onSubmit={(event) => void saveDraft(event)}>
      <div className="question-authoring-form__intro">
        <span className="status-chip status-chip--muted">Draft only</span>
        <p>Start with the paper content and choices. Saving creates a draft and answer key; it does not publish an exam question.</p>
      </div>
      <div className="question-authoring-form__grid">
        <label>JLPT level<select value={level} disabled={Boolean(questionId) || submitted} onChange={(event) => changeLevel(event.target.value as JlptLevel)}>{levels.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Test section<select value={activeSection.code} disabled={Boolean(questionId) || submitted} onChange={(event) => changeSection(event.target.value)}>{sectionOptions.map((section) => <option key={section.code} value={section.code}>{section.label}</option>)}</select></label>
        <label>Score category<select value={categoryCode} disabled={Boolean(questionId) || submitted} onChange={(event) => setCategoryCode(event.target.value)}>{categoryOptions.map((code) => <option key={code} value={code}>{code}</option>)}</select></label>
        <label>Question type<select value={itemTypeCode} disabled={Boolean(questionId) || submitted} onChange={(event) => setItemTypeCode(event.target.value)}>{itemTypeOptions.map((type) => <option key={type.code} value={type.code}>{type.label}</option>)}</select></label>
      </div>

      <label>Passage, dialogue, or scenario <span className="field-optional">Optional</span><textarea maxLength={4000} disabled={Boolean(questionId) || submitted} placeholder="Optional shared reading passage or scenario shown above the question." value={stimulusText} onChange={(event) => setStimulusText(event.target.value)} /></label>

      <label>Question prompt<textarea required maxLength={4000} disabled={Boolean(questionId) || submitted} placeholder="Enter the complete question as it should appear in the paper." value={prompt} onChange={(event) => setPrompt(event.target.value)} /><span className="field-hint">For a paper blank, type （　　　）. For ruby, shared passages, images, or structured formatting, use the manifest importer.</span></label>

      <label>Skill tags <span className="field-optional">Required · 1–8 tags</span><input required maxLength={240} disabled={submitted} value={skillTags} onChange={(event) => setSkillTags(event.target.value)} /><span className="field-hint">Comma-separated lowercase tags for practice and review filters, such as vocabulary, kanji-reading.</span></label>

      <fieldset className="question-authoring-form__options" disabled={Boolean(questionId) || submitted}>
        <legend>Answer options</legend>
        <p className="field-hint">Enter all four choices as they should appear on the answer sheet.</p>
        {options.map((value, index) => <label key={optionIds[index]}><span aria-hidden="true">{optionIds[index]}</span><input required aria-label={`Answer option ${optionIds[index]}`} maxLength={1000} value={value} onChange={(event) => setOptions((current) => current.map((option, optionIndex) => optionIndex === index ? event.target.value : option))} /></label>)}
        <label className="question-authoring-form__correct">Correct option<select value={correctOption} onChange={(event) => setCorrectOption(event.target.value)}>{optionIds.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>
      </fieldset>

      <section className="question-authoring-form__preview" aria-label="Live exam question preview">
        <header><span>Paper preview</span><small>Student view · answer key hidden</small></header>
        {stimulusText.trim() ? <p lang="ja" className="question-draft-preview__stimulus">{stimulusText.trim()}</p> : null}
        <p lang="ja">{prompt.trim() || "Your complete question prompt will appear here."}</p>
        <ol type="A">{options.map((value, index) => <li key={optionIds[index]}><span aria-hidden="true">{optionIds[index]}</span>{value.trim() || `Enter answer option ${optionIds[index]}`}</li>)}</ol>
      </section>

      <div className="question-authoring-form__grid">
        <label>Overall explanation · English<textarea maxLength={3000} disabled={Boolean(questionId) || submitted} placeholder="Why is this the correct answer?" value={explanationEn} onChange={(event) => setExplanationEn(event.target.value)} /></label>
        <label>Overall explanation · Bangla<textarea maxLength={3000} disabled={Boolean(questionId) || submitted} lang="bn" placeholder="কেন এই উত্তরটি সঠিক?" value={explanationBn} onChange={(event) => setExplanationBn(event.target.value)} /></label>
        <label>Overall explanation · Japanese<textarea maxLength={3000} disabled={Boolean(questionId) || submitted} lang="ja" placeholder="なぜこれが正解か" value={explanationJa} onChange={(event) => setExplanationJa(event.target.value)} /></label>
      </div>
      <span className="field-hint">Add explanations in English, Bangla, and Japanese for the best student review experience (at least one language required).</span>

      <details className="question-authoring-form__advanced" open>
        <summary>Explain every option (A–D) in English, Bangla &amp; Japanese <span>Shown when students inspect each choice in review</span></summary>
        <div className="question-authoring-form__grid question-authoring-form__advanced-grid">
          {optionIds.map((optionId) => {
            const isCorrectOption = optionId === correctOption;
            return (
              <fieldset className="question-authoring-form__rights" key={optionId}>
                <legend>Option {optionId} · {isCorrectOption ? "Correct answer" : "Wrong option"}</legend>
                <label>{isCorrectOption ? "Why it is correct · English" : "Why it is wrong · English"}<textarea maxLength={1000} disabled={Boolean(questionId) || submitted} value={rationales.en[optionId] ?? ""} onChange={(event) => setRationales((current) => ({ ...current, en: { ...current.en, [optionId]: event.target.value } }))} /></label>
                <label>{isCorrectOption ? "Why it is correct · Bangla" : "Why it is wrong · Bangla"}<textarea maxLength={1000} disabled={Boolean(questionId) || submitted} lang="bn" value={rationales.bn[optionId] ?? ""} onChange={(event) => setRationales((current) => ({ ...current, bn: { ...current.bn, [optionId]: event.target.value } }))} /></label>
                <label>{isCorrectOption ? "Why it is correct · Japanese" : "Why it is wrong · Japanese"}<textarea maxLength={1000} disabled={Boolean(questionId) || submitted} lang="ja" value={rationales.ja[optionId] ?? ""} onChange={(event) => setRationales((current) => ({ ...current, ja: { ...current.ja, [optionId]: event.target.value } }))} /></label>
              </fieldset>
            );
          })}
        </div>
      </details>
      <details className="question-authoring-form__advanced">
        <summary>More authoring details <span>Revision, transcript, grammar notes and rights</span></summary>
        <div className="question-authoring-form__grid question-authoring-form__advanced-grid">
          <label>Question family UUID <span className="field-optional">Leave blank for a new question</span><input maxLength={36} disabled={Boolean(questionId) || submitted} placeholder="Existing family UUID for a new revision" value={familyId} onChange={(event) => setFamilyId(event.target.value)} /></label>
          <label>Revision<input required type="number" min="1" max="9999" disabled={Boolean(questionId) || submitted} value={revision} onChange={(event) => setRevision(event.target.value)} /></label>
          <label>Difficulty<select value={difficulty} disabled={Boolean(questionId) || submitted} onChange={(event) => setDifficulty(event.target.value)}>{[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Grammar / study point <span className="field-optional">Optional</span><input maxLength={240} disabled={Boolean(questionId) || submitted} value={grammarPoint} onChange={(event) => setGrammarPoint(event.target.value)} placeholder="e.g. ～てみます / particle に" /></label>
          <label>Audio / listening transcript · Japanese <span className="field-optional">Optional</span><textarea rows={2} maxLength={3000} disabled={Boolean(questionId) || submitted} lang="ja" value={transcriptJa} onChange={(event) => setTranscriptJa(event.target.value)} /></label>
          <label>Audio transcript · English <span className="field-optional">Optional</span><textarea rows={2} maxLength={3000} disabled={Boolean(questionId) || submitted} value={transcriptEn} onChange={(event) => setTranscriptEn(event.target.value)} /></label>
          <label>Audio transcript · Bangla <span className="field-optional">Optional</span><textarea rows={2} maxLength={3000} disabled={Boolean(questionId) || submitted} lang="bn" value={transcriptBn} onChange={(event) => setTranscriptBn(event.target.value)} /></label>
          <fieldset className="question-authoring-form__rights" disabled={Boolean(questionId) || submitted}>
            <legend>Source and usage rights</legend>
            <label>Source type<select value={sourceType} onChange={(event) => setSourceType(event.target.value)}><option value="original">Original</option><option value="licensed">Licensed</option><option value="public_domain">Public domain</option><option value="permission_granted">Permission granted</option><option value="unconfirmed_reference">Unconfirmed reference · draft only</option></select><span className="field-hint">Unconfirmed source material can be saved privately, but cannot enter review or be published.</span></label>
            {sourceType !== "original" ? <><label>Source reference<input required maxLength={500} value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} /></label><label>Rights notes<input required maxLength={2000} value={rightsNotes} onChange={(event) => setRightsNotes(event.target.value)} /></label></> : <p className="section-note">Use Original only for content authored by the platform team. Third-party material needs a source reference and rights notes.</p>}
          </fieldset>
        </div>
      </details>

      {questionId ? <p className="question-authoring-form__id">Draft ID <code>{questionId}</code></p> : null}
      {questionId && !submitted ? <QuestionAssetUploader questionId={questionId} onPendingChange={setHasUnsubmittedAsset} /> : null}
      {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
      <div className="product-cta-row">
        {!submitted ? <button className="btn btn--primary" type="submit" disabled={busy || hasUnsubmittedAsset}>{busy ? "Saving…" : questionId ? "Submit for review" : "Save draft"}</button> : null}
        {questionId ? <button className="btn btn--secondary" type="button" disabled={busy} onClick={startAnotherDraft}>Prepare another draft</button> : null}
      </div>
    </form>
  );
}
