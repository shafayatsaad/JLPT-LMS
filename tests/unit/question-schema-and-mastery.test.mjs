import assert from "node:assert/strict";
import test from "node:test";
import {
  getQuestionExplanationCoverage,
  mergeOptionExplanations,
  questionManifestDocumentSchema,
} from "../../src/features/content/question-schema.ts";
import { officialItemTypes } from "../../src/lib/jlpt-format.ts";
import { buildMistakeMasteryReport } from "../../src/lib/mastery-report.ts";
import {
  localizedExplanation,
  normalizeExplanationLanguage,
  optionExplanationDetail,
  transcriptFromMetadata,
} from "../../src/lib/question-review.ts";

test("questionManifestDocumentSchema validates per-option explanations for both correct and wrong options", () => {
  const valid = questionManifestDocumentSchema.safeParse({
    schema_version: 2,
    title: "N5 Sample",
    questions: [
      {
        level: "N5",
        test_section_code: "vocabulary",
        score_category_code: "language-knowledge-reading",
        item_type_code: "kanji-reading",
        prompt: [{ type: "text", text: "山に登ります。" }],
        options: [
          { id: "A", content: [{ type: "text", text: "やま" }] },
          { id: "B", content: [{ type: "text", text: "かわ" }] },
        ],
        tags: ["kanji-reading"],
        answer_key: {
          correct_option_id: "A",
          explanation: { en: "山 is read やま." },
          option_explanations: {
            en: {
              A: "Correct: 山 means mountain and is read やま.",
              B: "Wrong: 川 means river and is read かわ.",
            },
          },
        },
      },
    ],
  });
  assert.equal(valid.success, true);

  const unknownOption = questionManifestDocumentSchema.safeParse({
    questions: [
      {
        level: "N5",
        test_section_code: "vocabulary",
        score_category_code: "language-knowledge-reading",
        item_type_code: "kanji-reading",
        prompt: [{ type: "text", text: "山" }],
        options: [
          { id: "A", text: "やま" },
          { id: "B", text: "かわ" },
        ],
        tags: ["kanji-reading"],
        answer_key: {
          correct_option_id: "A",
          explanation: { en: "山 is read やま." },
          option_explanations: { en: { Z: "Invalid option" } },
        },
      },
    ],
  });
  assert.equal(unknownOption.success, false);
});

test("mergeOptionExplanations combines option_explanations and distractor_rationales cleanly", () => {
  const merged = mergeOptionExplanations(
    { en: { B: "Old B", C: "C wrong" } },
    { en: { A: "A right", B: "New B" }, ja: { A: "正解" } },
    ["A", "B", "C"],
  );
  assert.deepEqual(merged, {
    en: { A: "A right", B: "New B", C: "C wrong" },
    ja: { A: "正解" },
  });
});

test("optionExplanationDetail returns why each clicked option is correct or wrong", () => {
  const explanation = { en: "山 is read やま.", bn: "山-এর পাঠ やま।" };
  const rationales = {
    en: { A: "山 means mountain.", B: "かわ is 川 (river)." },
    bn: { A: "山 অর্থ পাহাড়।", B: "かわ অর্থ নদী।" },
  };
  const rightEn = optionExplanationDetail("A", "A", explanation, rationales, "en");
  assert.equal(rightEn.isCorrect, true);
  assert.equal(rightEn.reason, "山 means mountain. 山 is read やま.");

  const wrongBn = optionExplanationDetail("B", "A", explanation, rationales, "bn");
  assert.equal(wrongBn.isCorrect, false);
  assert.equal(wrongBn.reason, "かわ অর্থ নদী।");
  assert.equal(wrongBn.summaryExplanation, "山-এর পাঠ やま।");

  const summaryOnlyWrong = optionExplanationDetail("C", "A", explanation, { summary: "Legacy distractor note." }, "en");
  assert.equal(summaryOnlyWrong.isCorrect, false);
  assert.equal(summaryOnlyWrong.reason, "Legacy distractor note.");
});

test("buildMistakeMasteryReport identifies priority topics and skills from exam mistakes", () => {
  const tags = new Map([
    ["q1", [{ slug: "kanji-reading", label: "Kanji Reading" }]],
    ["q2", [{ slug: "kanji-reading", label: "Kanji Reading" }]],
    ["q3", [{ slug: "particles", label: "Particles" }]],
  ]);
  const report = buildMistakeMasteryReport(
    [
      { question_id: "q1", test_section_code: "vocabulary", item_type_code: "kanji_reading", selected_option_id: "B", correct_option_id: "A" },
      { question_id: "q2", test_section_code: "vocabulary", item_type_code: "kanji_reading", selected_option_id: null, correct_option_id: "A" },
      { question_id: "q3", test_section_code: "grammar-reading", item_type_code: "sentential_grammar_form", selected_option_id: "A", correct_option_id: "A" },
    ],
    tags,
    officialItemTypes,
  );
  assert.equal(report.totalMissed, 2);
  assert.equal(report.hasMistakes, true);
  assert.equal(report.weakTopics.length, 1);
  assert.equal(report.weakTopics[0].label, "Kanji reading");
  assert.equal(report.weakTopics[0].status, "priority");
  assert.equal(report.weakTopics[0].missedCount, 2);
  assert.equal(report.weakSkills[0].slug, "kanji-reading");
});

test("question schema normalizes eng/ban/jp explanation aliases, inline stimulus, and metadata", () => {
  const parsed = questionManifestDocumentSchema.safeParse({
    schema_version: 3,
    questions: [
      {
        level: "N2",
        test_section_code: "vocabulary",
        score_category_code: "language-knowledge-reading",
        item_type_code: "listening_task_comprehension",
        stimulus: [{ type: "text", text: "駅のアナウンスを聞いてください。" }],
        prompt: [{ type: "text", text: "男の人は次に何をしますか。" }],
        options: [
          {
            id: "A",
            content: [{ type: "text", text: "切符を買う" }],
            explanation: { eng: "Right answer.", ban: "সঠিক উত্তর।", jp: "正解です。" },
          },
          {
            id: "B",
            content: [{ type: "text", text: "家へ帰る" }],
            explanation: { eng: "Wrong answer.", ban: "ভুল উত্তর।", jp: "不正解です。" },
          },
        ],
        metadata: {
          grammar_point: "〜てみる",
          transcript: { eng: "Please buy a ticket.", ban: "টিকিট কিনুন।", jp: "切符を買ってください。" },
        },
        tags: ["listening"],
        answer_key: {
          correct_option_id: "A",
          explanation: { eng: "Ticket counter.", ban: "টিকিট কাউন্টার।", jp: "切符売り場です。" },
        },
      },
    ],
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  const item = parsed.data.questions[0];
  assert.equal(item.answer_key.explanation.en, "Ticket counter.");
  assert.equal(item.answer_key.explanation.bn, "টিকিট কাউন্টার।");
  assert.equal(item.answer_key.explanation.ja, "切符売り場です。");

  const merged = mergeOptionExplanations(undefined, undefined, ["A", "B"], item.options);
  const coverage = getQuestionExplanationCoverage({
    optionIds: ["A", "B"],
    explanation: item.answer_key.explanation,
    optionExplanations: merged,
  });
  assert.equal(coverage.hasAllLanguages, true);
  assert.equal(coverage.hasAllOptionsInAllLanguages, true);

  assert.equal(normalizeExplanationLanguage("jp"), "ja");
  assert.equal(localizedExplanation(item.answer_key.explanation, "ja"), "切符売り場です。");
  assert.equal(transcriptFromMetadata(item.metadata, "bn"), "টিকিট কিনুন।");
  assert.equal(optionExplanationDetail("B", "A", item.answer_key.explanation, merged, "ja").reason, "不正解です。");
});
