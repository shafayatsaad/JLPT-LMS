import assert from "node:assert/strict";
import test from "node:test";
import { buildMistakeQuizItems, planGrantsMistakeQuiz } from "../../src/lib/mistake-quiz-helpers.ts";
import { localizedExplanation, optionText, rationaleForOption } from "../../src/lib/question-review.ts";

test("planGrantsMistakeQuiz enforces premium mistake_quiz feature gating", () => {
  assert.equal(planGrantsMistakeQuiz(null), false);
  assert.equal(planGrantsMistakeQuiz({}), false);
  assert.equal(planGrantsMistakeQuiz({ full_practice: true }), false);
  assert.equal(planGrantsMistakeQuiz({ mistake_quiz: true }), true);
  assert.equal(planGrantsMistakeQuiz({ mistake_quiz: false, demo_only: true, full_mistake_notebook: true }), false);
  assert.equal(planGrantsMistakeQuiz({ demo_only: true, full_mistake_notebook: true }), true);
});

test("buildMistakeQuizItems maps exam mistakes into localized quiz cards", () => {
  const images = new Map([["q-1", [{ url: "https://example.test/img.png", media_type: "image/png" }]]]);
  const tagLabels = new Map([["kanji-reading", "Kanji reading"]]);
  const items = buildMistakeQuizItems(
    [
      {
        question_id: "q-1",
        attempt_id: "a-1",
        level: "N5",
        test_section_code: "language-knowledge",
        item_type_code: "kanji-reading",
        prompt: "食べる",
        options: [
          { id: "A", text: "たべる" },
          { id: "B", text: "のむ" },
        ],
        selected_option_id: "B",
        correct_option_id: "A",
        explanation: { en: "Taberu means to eat.", bn: "তাবেরু অর্থ খাওয়া।" },
        distractor_rationales: {
          en: { A: "Correct reading.", B: "Nomu means to drink." },
          bn: { A: "সঠিক পাঠ।", B: "নোমু অর্থ পান করা।" },
        },
        wrong_at: "2026-12-01T10:00:00Z",
        times_wrong: 2,
        tag_slugs: ["kanji-reading"],
        reviewed_at: null,
      },
    ],
    "en",
    images,
    tagLabels,
    { optionText, localizedExplanation, rationaleForOption },
  );

  assert.equal(items.length, 1);
  assert.equal(items[0].level, "N5");
  assert.equal(items[0].sectionCode, "language-knowledge");
  assert.equal(items[0].itemTypeCode, "kanji-reading");
  assert.deepEqual(items[0].tagLabels, ["Kanji reading"]);
  assert.equal(items[0].correctOptionId, "A");
  assert.equal(items[0].explanation, "Taberu means to eat.");
  assert.equal(items[0].rationales.B, "Nomu means to drink.");
  assert.equal(items[0].timesWrong, 2);
  assert.equal(items[0].images.length, 1);
});
