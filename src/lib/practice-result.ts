import { officialItemTypes } from "./jlpt-format";
import {
  buildMistakeMasteryReport as buildReport,
  type MasterySkillReport,
  type MasteryTopicReport,
  type MistakeMasteryReport,
} from "./mastery-report";

export type { MasterySkillReport, MasteryTopicReport, MistakeMasteryReport };
export {
  evaluatePracticeVerdict,
  getWeakestTimedSections,
  makePracticeScore,
  type PracticeScoreRow,
  type PracticeScoreSummary,
  type PracticeVerdict,
  type PracticeVerdictStatus,
  type RawCount,
} from "./practice-verdict";

export function buildMistakeMasteryReport(
  reviewItems: {
    question_id: string;
    test_section_code: string;
    item_type_code: string;
    selected_option_id: string | null;
    correct_option_id: string;
  }[],
  tagsByQuestion: Map<string, { slug: string; label: string }[]> = new Map(),
): MistakeMasteryReport {
  return buildReport(reviewItems, tagsByQuestion, officialItemTypes);
}
