export type MasteryTopicReport = {
  code: string;
  area: string;
  label: string;
  sectionCode: string;
  total: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  missedCount: number;
  accuracy: number;
  status: "priority" | "focus" | "mastered";
};

export type MasterySkillReport = {
  slug: string;
  label: string;
  total: number;
  correct: number;
  missedCount: number;
  accuracy: number;
  status: "priority" | "focus" | "mastered";
};

export type MistakeMasteryReport = {
  totalQuestions: number;
  totalMissed: number;
  hasMistakes: boolean;
  weakTopics: MasteryTopicReport[];
  allTopics: MasteryTopicReport[];
  weakSkills: MasterySkillReport[];
};

export type ItemTypeCatalogEntry = { area: string; code: string; label: string };

function itemTypeMeta(
  itemTypeCode: string,
  sectionCode: string,
  catalog: readonly ItemTypeCatalogEntry[],
): { area: string; label: string } {
  const kebab = itemTypeCode.trim().toLowerCase().replaceAll("_", "-");
  const matched = catalog.find((item) => item.code === kebab);
  if (matched) return { area: matched.area, label: matched.label };
  const area = sectionCode === "listening" ? "Listening" : sectionCode === "vocabulary" ? "Vocabulary" : "Grammar & Reading";
  const label = kebab.replaceAll("-", " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
  return { area, label: label || area };
}

function masteryStatus(missedCount: number, accuracy: number): "priority" | "focus" | "mastered" {
  if (missedCount === 0) return "mastered";
  if (accuracy < 60 || missedCount >= 2) return "priority";
  return "focus";
}

export function buildMistakeMasteryReport(
  reviewItems: {
    question_id: string;
    test_section_code: string;
    item_type_code: string;
    selected_option_id: string | null;
    correct_option_id: string;
  }[],
  tagsByQuestion: Map<string, { slug: string; label: string }[]> = new Map(),
  catalog: readonly ItemTypeCatalogEntry[] = [],
): MistakeMasteryReport {
  const topicBuckets = new Map<string, {
    code: string;
    area: string;
    label: string;
    sectionCode: string;
    total: number;
    correct: number;
    incorrect: number;
    unanswered: number;
  }>();
  const skillBuckets = new Map<string, { slug: string; label: string; total: number; correct: number; missedCount: number }>();

  let totalMissed = 0;

  for (const item of reviewItems) {
    const isCorrect = item.selected_option_id === item.correct_option_id;
    const isUnanswered = !item.selected_option_id;
    const isMissed = !isCorrect;
    if (isMissed) totalMissed += 1;

    const normalizedType = item.item_type_code.trim().toLowerCase().replaceAll("_", "-");
    const meta = itemTypeMeta(item.item_type_code, item.test_section_code, catalog);
    const existing = topicBuckets.get(normalizedType) ?? {
      code: normalizedType,
      area: meta.area,
      label: meta.label,
      sectionCode: item.test_section_code,
      total: 0,
      correct: 0,
      incorrect: 0,
      unanswered: 0,
    };
    existing.total += 1;
    if (isCorrect) existing.correct += 1;
    else if (isUnanswered) existing.unanswered += 1;
    else existing.incorrect += 1;
    topicBuckets.set(normalizedType, existing);

    for (const tag of tagsByQuestion.get(item.question_id) ?? []) {
      const skill = skillBuckets.get(tag.slug) ?? { slug: tag.slug, label: tag.label, total: 0, correct: 0, missedCount: 0 };
      skill.total += 1;
      if (isCorrect) skill.correct += 1;
      else skill.missedCount += 1;
      skillBuckets.set(tag.slug, skill);
    }
  }

  const allTopics: MasteryTopicReport[] = [...topicBuckets.values()]
    .map((bucket) => {
      const missedCount = bucket.incorrect + bucket.unanswered;
      const accuracy = bucket.total ? Math.round((bucket.correct / bucket.total) * 100) : 0;
      return {
        ...bucket,
        missedCount,
        accuracy,
        status: masteryStatus(missedCount, accuracy),
      };
    })
    .sort((a, b) => b.missedCount - a.missedCount || a.accuracy - b.accuracy || b.total - a.total);

  const weakTopics = allTopics.filter((topic) => topic.missedCount > 0);
  const weakSkills: MasterySkillReport[] = [...skillBuckets.values()]
    .filter((skill) => skill.missedCount > 0)
    .map((skill) => {
      const accuracy = skill.total ? Math.round((skill.correct / skill.total) * 100) : 0;
      return {
        ...skill,
        accuracy,
        status: masteryStatus(skill.missedCount, accuracy),
      };
    })
    .sort((a, b) => b.missedCount - a.missedCount || a.accuracy - b.accuracy || b.total - a.total);

  return {
    totalQuestions: reviewItems.length,
    totalMissed,
    hasMistakes: totalMissed > 0,
    weakTopics,
    allTopics,
    weakSkills,
  };
}
