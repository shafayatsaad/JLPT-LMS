import assert from "node:assert/strict";
import test from "node:test";
import { jlptFormats, jlptLevels, sectionDurationSecondsFor } from "../../src/lib/jlpt-format.ts";

test("JLPT format data covers N1 through N5 with valid timed sections", () => {
  assert.deepEqual(jlptLevels, ["N1", "N2", "N3", "N4", "N5"]);

  for (const level of jlptLevels) {
    const format = jlptFormats[level];
    const categories = new Set(format.scoreCategories.map((category) => category.code));

    assert.equal(format.level, level);
    assert.ok(format.sections.length > 0, `${level} has timed sections`);
    assert.ok(format.scoreCategories.length > 0, `${level} has score categories`);
    for (const section of format.sections) {
      assert.ok(Number.isInteger(section.minutes) && section.minutes > 0, `${level}/${section.code} has positive minutes`);
      assert.ok(section.scoreCategories.length > 0, `${level}/${section.code} maps to a score category`);
      for (const category of section.scoreCategories) {
        assert.ok(categories.has(category), `${level}/${section.code} maps to a category reported at this level`);
      }
    }
  }
});

test("verified section-time totals remain aligned to the current JLPT matrix", () => {
  const totals = Object.fromEntries(
    jlptLevels.map((level) => [level, jlptFormats[level].sections.reduce((sum, section) => sum + section.minutes, 0)]),
  );

  assert.deepEqual(totals, { N1: 165, N2: 155, N3: 140, N4: 115, N5: 90 });

  assert.deepEqual(
    jlptFormats.N5.sections.map((section) => [section.code, section.minutes]),
    [["vocabulary", 20], ["grammar-reading", 40], ["listening", 30]],
  );
  assert.deepEqual(
    jlptFormats.N4.sections.map((section) => [section.code, section.minutes]),
    [["vocabulary", 25], ["grammar-reading", 55], ["listening", 35]],
  );
  assert.deepEqual(
    jlptFormats.N3.sections.map((section) => [section.code, section.minutes]),
    [["vocabulary", 30], ["grammar-reading", 70], ["listening", 40]],
  );
  assert.deepEqual(
    jlptFormats.N2.sections.map((section) => [section.code, section.minutes]),
    [["language-knowledge-reading", 105], ["listening", 50]],
  );
  assert.deepEqual(
    jlptFormats.N1.sections.map((section) => [section.code, section.minutes]),
    [["language-knowledge-reading", 110], ["listening", 55]],
  );

  assert.equal(sectionDurationSecondsFor("N5", "language_knowledge_vocabulary"), 1200);
  assert.equal(sectionDurationSecondsFor("N5", "grammar_reading"), 2400);
  assert.equal(sectionDurationSecondsFor("N5", "listening"), 1800);
  assert.equal(sectionDurationSecondsFor("N4", "language-knowledge-vocabulary"), 1500);
  assert.equal(sectionDurationSecondsFor("N3", "grammar-reading"), 4200);
  assert.equal(sectionDurationSecondsFor("N2", "language-knowledge-reading"), 6300);
  assert.equal(sectionDurationSecondsFor("N1", "listening"), 3300);
});
