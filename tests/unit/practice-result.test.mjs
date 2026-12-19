import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePracticeVerdict, makePracticeScore } from "../../src/lib/practice-verdict.ts";

test("evaluatePracticeVerdict awards a pass verdict when total and all sections meet N5 marks", () => {
  const score = makePracticeScore(
    "N5",
    {
      "language-knowledge-reading": { correct: 30, incorrect: 10, unanswered: 0 }, // 90 / 120
      listening: { correct: 15, incorrect: 5, unanswered: 0 }, // 45 / 60
    },
    {
      vocabulary: { correct: 15, incorrect: 5, unanswered: 0 },
      "grammar-reading": { correct: 15, incorrect: 5, unanswered: 0 },
      listening: { correct: 15, incorrect: 5, unanswered: 0 },
    },
  );
  const verdict = evaluatePracticeVerdict("N5", score);
  assert.equal(verdict.status, "pass");
  assert.equal(verdict.pointsNeeded, 0);
  assert.deepEqual(verdict.failedSectionCodes, []);
});

test("evaluatePracticeVerdict reports fail with encouragement when listening or total is below pass mark", () => {
  const score = makePracticeScore(
    "N5",
    {
      "language-knowledge-reading": { correct: 35, incorrect: 5, unanswered: 0 }, // 105 / 120
      listening: { correct: 0, incorrect: 0, unanswered: 20 }, // 0 / 60 (missed entire listening)
    },
    {
      vocabulary: { correct: 18, incorrect: 2, unanswered: 0 },
      "grammar-reading": { correct: 17, incorrect: 3, unanswered: 0 },
      listening: { correct: 0, incorrect: 0, unanswered: 20 },
    },
  );
  const verdict = evaluatePracticeVerdict("N5", score);
  assert.equal(verdict.status, "fail");
  assert.deepEqual(verdict.failedSectionCodes, ["listening"]);
  assert.equal(verdict.encouragementKey, "results.encouragementFail");
});

test("evaluatePracticeVerdict recognizes close attempts just below overall pass mark", () => {
  const score = makePracticeScore(
    "N5",
    {
      "language-knowledge-reading": { correct: 17, incorrect: 23, unanswered: 0 }, // 51 / 120 (>= 38)
      listening: { correct: 7, incorrect: 13, unanswered: 0 }, // 21 / 60 (>= 19) -> total 72 (< 80, within 15)
    },
    {
      vocabulary: { correct: 9, incorrect: 11, unanswered: 0 },
      "grammar-reading": { correct: 8, incorrect: 12, unanswered: 0 },
      listening: { correct: 7, incorrect: 13, unanswered: 0 },
    },
  );
  const verdict = evaluatePracticeVerdict("N5", score);
  assert.equal(verdict.status, "fail");
  assert.equal(verdict.pointsNeeded, 8);
  assert.equal(verdict.encouragementKey, "results.encouragementClose");
});

test("makePracticeScore maps N2 combined language-knowledge-reading fallback cleanly", () => {
  const score = makePracticeScore(
    "N2",
    {
      "language-knowledge-reading": { correct: 30, incorrect: 10, unanswered: 0 },
      listening: { correct: 15, incorrect: 5, unanswered: 0 },
    },
    {
      "language-knowledge-reading": { correct: 30, incorrect: 10, unanswered: 0 },
      listening: { correct: 15, incorrect: 5, unanswered: 0 },
    },
  );
  assert.equal(score.rows.find((row) => row.code === "language-knowledge")?.estimatedScore, 45);
  assert.equal(score.rows.find((row) => row.code === "listening")?.estimatedScore, 45);
});
