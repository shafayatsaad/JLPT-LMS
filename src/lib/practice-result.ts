import { jlptFormats, type JlptLevel } from "@/lib/jlpt-format";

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

export function makePracticeScore(level: JlptLevel, categoryBreakdown: unknown, timedSectionBreakdown: unknown) {
  const raw = objectOf(categoryBreakdown);
  const marks = PASS_MARKS[level];
  const rows: PracticeScoreRow[] = Object.entries(marks.sections).map(([code, passMark]) => {
    const count = countForCode(raw, code);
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

export function getWeakestTimedSections(level: JlptLevel, breakdown: unknown) {
  const raw = objectOf(breakdown);
  return jlptFormats[level].sections
    .map((section) => {
      const count = countForCode(raw, section.code);
      const total = count.correct + count.incorrect + count.unanswered;
      return { code: section.code, label: section.label, ...count, attempted: count.correct + count.incorrect, total, accuracy: total ? Math.round((count.correct / total) * 100) : 0 };
    })
    .filter((section) => section.total > 0)
    .sort((a, b) => a.accuracy - b.accuracy);
}
