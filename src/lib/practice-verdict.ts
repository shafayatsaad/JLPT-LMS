import type { JlptLevel } from "./jlpt-format";

export type RawCount = { correct: number; incorrect: number; unanswered: number };
export type PracticeScoreRow = {
  code: string;
  correct: number;
  incorrect: number;
  unanswered: number;
  attempted: number;
  total: number;
  maxScore: number;
  estimatedScore: number;
  passMark: number;
  accuracy: number;
};

export type PracticeVerdictStatus = "pass" | "fail" | "incomplete" | "no_data";

export type PracticeVerdict = {
  status: PracticeVerdictStatus;
  badgeKey:
    | "results.verdictPass"
    | "results.verdictFail"
    | "results.verdictIncomplete"
    | "results.readinessNoData";
  headlineKey:
    | "results.verdictHeadlinePass"
    | "results.verdictHeadlineFail"
    | "results.verdictHeadlineIncomplete"
    | "results.verdictHeadlineNoData";
  encouragementKey:
    | "results.encouragementPass"
    | "results.encouragementClose"
    | "results.encouragementFail"
    | "results.encouragementIncomplete"
    | "results.encouragementNoData";
  pointsNeeded: number;
  weakestSectionCode: string | null;
  failedSectionCodes: string[];
};

const LEVEL_TIMED_SECTIONS: Record<JlptLevel, { code: string; label: string }[]> = {
  N1: [
    { code: "language-knowledge-reading", label: "Language Knowledge + Reading" },
    { code: "listening", label: "Listening" },
  ],
  N2: [
    { code: "language-knowledge-reading", label: "Language Knowledge + Reading" },
    { code: "listening", label: "Listening" },
  ],
  N3: [
    { code: "vocabulary", label: "Vocabulary" },
    { code: "grammar-reading", label: "Grammar + Reading" },
    { code: "listening", label: "Listening" },
  ],
  N4: [
    { code: "vocabulary", label: "Vocabulary" },
    { code: "grammar-reading", label: "Grammar + Reading" },
    { code: "listening", label: "Listening" },
  ],
  N5: [
    { code: "vocabulary", label: "Language Knowledge (Vocabulary)" },
    { code: "grammar-reading", label: "Grammar + Reading" },
    { code: "listening", label: "Listening" },
  ],
};

const PASS_MARKS: Record<JlptLevel, { total: number; sections: Record<string, number> }> = {
  N1: { total: 100, sections: { "language-knowledge": 19, reading: 19, listening: 19 } },
  N2: { total: 90, sections: { "language-knowledge": 19, reading: 19, listening: 19 } },
  N3: { total: 95, sections: { "language-knowledge": 19, reading: 19, listening: 19 } },
  N4: { total: 90, sections: { "language-knowledge-reading": 38, listening: 19 } },
  N5: { total: 80, sections: { "language-knowledge-reading": 38, listening: 19 } },
};

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function countOf(value: unknown): RawCount {
  const row = objectOf(value);
  const number = (key: string) => Math.max(0, Number(row[key] ?? 0) || 0);
  return { correct: number("correct"), incorrect: number("incorrect"), unanswered: number("unanswered") };
}

function countForCode(value: Record<string, unknown>, code: string): RawCount {
  const normalized = code.toLowerCase().replaceAll("-", "_");
  return Object.entries(value)
    .filter(([key]) => key.toLowerCase().replaceAll("-", "_") === normalized)
    .map(([, count]) => countOf(count))
    .reduce((sum, count) => ({
      correct: sum.correct + count.correct,
      incorrect: sum.incorrect + count.incorrect,
      unanswered: sum.unanswered + count.unanswered,
    }), { correct: 0, incorrect: 0, unanswered: 0 });
}

export function getWeakestTimedSections(level: JlptLevel, breakdown: unknown) {
  const raw = objectOf(breakdown);
  return LEVEL_TIMED_SECTIONS[level]
    .map((section) => {
      const count = countForCode(raw, section.code);
      const total = count.correct + count.incorrect + count.unanswered;
      return {
        code: section.code,
        label: section.label,
        ...count,
        attempted: count.correct + count.incorrect,
        total,
        accuracy: total ? Math.round((count.correct / total) * 100) : 0,
      };
    })
    .filter((section) => section.total > 0)
    .sort((a, b) => a.accuracy - b.accuracy);
}

export function makePracticeScore(level: JlptLevel, categoryBreakdown: unknown, timedSectionBreakdown: unknown) {
  const raw = objectOf(categoryBreakdown);
  const timedRaw = objectOf(timedSectionBreakdown);
  const marks = PASS_MARKS[level];

  const rows: PracticeScoreRow[] = Object.entries(marks.sections).map(([code, passMark]) => {
    let count = countForCode(raw, code);

    // Fallback for older N1-N3 imports that tagged vocabulary+grammar+reading together
    // under language-knowledge-reading instead of separate language-knowledge / reading.
    if (
      (level === "N1" || level === "N2" || level === "N3")
      && count.correct + count.incorrect + count.unanswered === 0
      && (code === "language-knowledge" || code === "reading")
    ) {
      const combined = countForCode(raw, "language-knowledge-reading");
      if (combined.correct + combined.incorrect + combined.unanswered > 0) {
        count = code === "language-knowledge" ? combined : { correct: 0, incorrect: 0, unanswered: 0 };
      } else {
        const timedFallback = countForCode(timedRaw, code === "language-knowledge" ? "vocabulary" : "reading");
        if (timedFallback.correct + timedFallback.incorrect + timedFallback.unanswered > 0) {
          count = timedFallback;
        }
      }
    }

    const total = count.correct + count.incorrect + count.unanswered;
    const maxScore = level === "N4" || level === "N5"
      ? code === "listening" ? 60 : 120
      : 60;
    return {
      code,
      ...count,
      attempted: count.correct + count.incorrect,
      total,
      maxScore,
      estimatedScore: total ? Math.round((count.correct / total) * maxScore) : 0,
      passMark,
      accuracy: total ? Math.round((count.correct / total) * 100) : 0,
    };
  });
  const totalScore = rows.reduce((sum, row) => sum + row.estimatedScore, 0);
  const totalQuestions = rows.reduce((sum, row) => sum + row.total, 0);
  const totalCorrect = rows.reduce((sum, row) => sum + row.correct, 0);
  const weakest = getWeakestTimedSections(level, timedSectionBreakdown);
  return {
    rows,
    totalScore,
    totalQuestions,
    totalCorrect,
    overallPassMark: marks.total,
    hasScoreData: rows.some((row) => row.total > 0),
    belowAnySectionMark: rows.some((row) => row.total > 0 && row.estimatedScore < row.passMark),
    weakest,
  };
}

export type PracticeScoreSummary = ReturnType<typeof makePracticeScore>;

/**
 * Evaluates an unofficial pass / needs-practice verdict with a gentle encouragement
 * message based on official JLPT section and total benchmarks.
 */
export function evaluatePracticeVerdict(
  level: JlptLevel,
  score: PracticeScoreSummary | null,
): PracticeVerdict {
  if (!score || !score.hasScoreData) {
    return {
      status: "no_data",
      badgeKey: "results.readinessNoData",
      headlineKey: "results.verdictHeadlineNoData",
      encouragementKey: "results.encouragementNoData",
      pointsNeeded: 0,
      weakestSectionCode: null,
      failedSectionCodes: [],
    };
  }

  const expectedSections = LEVEL_TIMED_SECTIONS[level].length;
  const hasAllTimedSections = score.weakest.length === expectedSections;
  const hasAllCategories = score.rows.every((row) => row.total > 0);

  if (!hasAllTimedSections || !hasAllCategories) {
    return {
      status: "incomplete",
      badgeKey: "results.verdictIncomplete",
      headlineKey: "results.verdictHeadlineIncomplete",
      encouragementKey: "results.encouragementIncomplete",
      pointsNeeded: Math.max(0, score.overallPassMark - score.totalScore),
      weakestSectionCode: score.weakest[0]?.code ?? null,
      failedSectionCodes: score.rows
        .filter((row) => row.total > 0 && row.estimatedScore < row.passMark)
        .map((row) => row.code),
    };
  }

  const failedSectionCodes = score.rows
    .filter((row) => row.estimatedScore < row.passMark)
    .map((row) => row.code);
  const pointsNeeded = Math.max(0, score.overallPassMark - score.totalScore);
  const passed = pointsNeeded === 0 && failedSectionCodes.length === 0;

  if (passed) {
    return {
      status: "pass",
      badgeKey: "results.verdictPass",
      headlineKey: "results.verdictHeadlinePass",
      encouragementKey: "results.encouragementPass",
      pointsNeeded: 0,
      weakestSectionCode: score.weakest[0]?.code ?? null,
      failedSectionCodes: [],
    };
  }

  const isClose = pointsNeeded > 0 && pointsNeeded <= 15 && failedSectionCodes.length === 0;
  return {
    status: "fail",
    badgeKey: "results.verdictFail",
    headlineKey: "results.verdictHeadlineFail",
    encouragementKey: isClose ? "results.encouragementClose" : "results.encouragementFail",
    pointsNeeded,
    weakestSectionCode: score.weakest[0]?.code ?? failedSectionCodes[0] ?? null,
    failedSectionCodes,
  };
}
