# Question set manifest schema

Upload question content from **Admin → Question Sets → Upload set**. JSON is the canonical format for a paper because it retains structured prompts, answer choices, keys, explanations, ordering, and relative image/media paths. One upload creates a single grouped question set; the set's sections/parts, source packet, upload time, and review state stay together. Uploading confirms that you have permission to use the material; there is no separate rights approval step. Questions remain editable drafts and do not become approved or published by import.

ZIP/folder uploads are unpacked to create the set and store its referenced media privately; the original ZIP is not retained. Use the set's **Delete draft set** action to remove an incorrect unused upload. Set/question details support edits, and individual draft media can be removed and re-uploaded from the question editor. Original PDFs and complete source recordings are managed as separate source-packet files.

The importer accepts one question object, an array of question objects, or an object with a top-level `questions` array. A root object can specify `title` (or the alias `set_title`); it does not read `source_packet_id` or `authoring_notes`. Link a private source packet later from the set details when needed. Put the manifest and referenced question media together in a folder or ZIP. Complete listening recordings are the supported audio files in the package that are not referenced from a question's `assets`; they stay whole and are registered as set-level recordings for review and later assignment to an exam form.

## JSON example

```json
{
  "schema_version": 2,
  "title": "N5 Mock Exam 001",
  "questions": [
    {
      "part_label": "Vocabulary · Kanji reading",
      "content_key": "801f5b2f-c95e-4f2e-83d8-d42107d0f891",
      "revision": 1,
      "level": "N5",
      "test_section_code": "vocabulary",
      "score_category_code": "language-knowledge-reading",
      "item_type_code": "kanji-reading",
      "difficulty_estimate": 2,
      "prompt": [
        { "type": "text", "text": "この漢字の読み方はどれですか。" },
        { "type": "line_break" },
        { "type": "text", "text": "山に登ります。" }
      ],
      "options": [
        { "id": "A", "content": [{ "type": "text", "text": "やま" }] },
        { "id": "B", "content": [{ "type": "text", "text": "かわ" }] },
        { "id": "C", "content": [{ "type": "text", "text": "そら" }] },
        { "id": "D", "content": [{ "type": "text", "text": "もり" }] }
      ],
      "tags": ["kanji-reading", "n5-vocabulary"],
      "answer_key": {
        "correct_option_id": "A",
        "explanation": {
          "en": "山 is read やま in this sentence.",
          "bn": "এই বাক্যে 山-এর পাঠ やま (ইয়ামা)।",
          "ja": "この文の「山」は「やま」と読みます。"
        },
        "option_explanations": {
          "en": {
            "A": "Correct: 山 means mountain and is read やま here.",
            "B": "Wrong: 川 means river and is read かわ.",
            "C": "Wrong: 空 means sky and is read そら.",
            "D": "Wrong: 森 means forest and is read もり."
          },
          "bn": {
            "A": "সঠিক: 山 অর্থ পাহাড়, এখানে পাঠ やま।",
            "B": "ভুল: 川 অর্থ নদী; এর পাঠ かわ।",
            "C": "ভুল: 空 অর্থ আকাশ; এর পাঠ そら।",
            "D": "ভুল: 森 অর্থ বন; এর পাঠ もり।"
          },
          "ja": {
            "A": "正解：「山」は「やま」と読みます。",
            "B": "不正解：「川」は「かわ」と読みます。",
            "C": "不正解：「空」は「そら」と読みます。",
            "D": "不正解：「森」は「もり」と読みます。"
          }
        }
      },
      "source_type": "original",
      "source_reference": null,
      "rights_notes": "Original item written for this platform.",
      "assets": [
        { "file": "images/question-01.png", "purpose": "question_image", "media_type": "image/png" }
      ]
    }
  ]
}
```

`part_label` is optional. It groups question rows under the named part while preserving their manifest order. The `questions` array order is the set order. The example includes explanations in all three supported languages (`en`, `bn`, `ja`) and a per-option explanation (`option_explanations`, or legacy `distractor_rationales`) for **every** option (`A`, `B`, `C`, `D` — both why the correct option is right and why each wrong option is wrong). After submitting an exam, students can click any option (`A`–`D`) on a question card to inspect why that option is correct or wrong. If a language entry is missing, review screens fall back to an available explanation. Explanations can be up to 3,000 characters each in the authoring editor.

The correct-answer `explanation` explains the overall reasoning for the key. `option_explanations` (and `distractor_rationales`) is keyed first by language (`en`, `bn`, `ja`), then by the exact option IDs in `options` (`A`, `B`, `C`, `D`). For example, `option_explanations.en.A` explains why `A` is correct, and `option_explanations.en.B` explains why `B` is wrong. Both `option_explanations` and `distractor_rationales` are accepted on import and merged seamlessly. Explanations are shown after a completed attempt, not during a live exam. Language keys select the explanation text; prompt and option text should remain in the language used by the question paper.

Prompt and option `content` values are arrays of rich-content blocks. Common blocks are `{ "type": "text", "text": "..." }`, `{ "type": "line_break" }`, `{ "type": "ruby", "base": "漢字", "reading": "かんじ" }`, and `{ "type": "blank" }`. `emphasis` blocks use a `content` or `text` value. Image or audio files should normally be attached using `assets`, rather than embedding a local path in a prompt block. Options may use `text` instead of `content` for plain text.

The canonical single-manifest form is flat as shown. The importer also accepts each entry wrapped as `{ "question": { ...question fields... }, "answer_key": { ... }, "tags": [...], "assets": [...] }`.

## Section-based source package

The importer can combine a folder or ZIP containing at least two of the named section JSON files below. For a full N5 set, include all four. Questions are ordered Vocabulary → Grammar → Reading → Listening. It matches `Question ID` from optional answer and explanation sidecars to each section item's `question_id`.

```text
N5_Mock_001/
  N5_Mock_001_Vocabulary.json
  N5_Mock_001_Grammar.json
  N5_Mock_001_Reading.json
  N5_Mock_001_Listening.json
  N5_Mock_001_Answer_Key.json
  N5_Mock_001_Explanations_EN_BN.json
  images/...
```

Section source JSON uses the export's `mock_id` and `items` fields. `options` may be an object keyed by A, B, C, D; `correct_choice` is matched to those keys; `question_type` becomes the part label/item type. Reading `passage_text` is preserved before its prompt. The explanation sidecar fields `Explanation_EN`, `Explanation_BN`, and `Why_distractors_wrong` become a localized answer explanation and a single summary note. This legacy conversion does not create per-option or Japanese rationales; use the canonical manifest above for full multilingual explanations. Missing answers or choices fail validation. An `audio_filename` field by itself is only a reference and does not attach a per-question file. Supported audio files selected with the package that are not linked by manifest assets are preserved whole as listening recordings in the set; inspect their names and durations before assigning one to an exam section.

## Fields

| Field | Required | Import behavior |
|---|---:|---|
| `content_key` | no | UUID that groups revisions. A new UUID is generated if missing/invalid. If the supplied key/revision already exists, import picks the next available revision. |
| `revision` | no | Defaults to `1`; duplicate revisions are advanced automatically on import. |
| `level` | yes | `N1`, `N2`, `N3`, `N4` or `N5`. |
| `test_section_code` | yes | Must match the selected level's timed section code (see the table below). Use `grammar-reading` with a hyphen, not `grammar_reading`. |
| `score_category_code` | yes | Must be a score category valid for the level and section (see the table below). |
| `item_type_code` | yes | Item identifier; readable kebab case is normalized to the stored code. |
| `difficulty_estimate` | no | Whole number from 1 to 5, or `null`. |
| `prompt` | yes | Non-empty rich-content array. Supported display blocks include text, line breaks, ruby, blanks and emphasis. |
| `options` | yes | At least two options, each with a unique string `id` and `content` or `text`. |
| `tags` | yes | 1–8 unique lowercase hyphenated slugs. |
| `answer_key` | yes | `correct_option_id` must exactly match an option ID; `explanation` is an object keyed by `en`, `bn`, and/or `ja`; optional `distractor_rationales` maps each language to wrong-option-ID explanations. |
| `source_type` | no | `original`, `licensed`, `public_domain` or `permission_granted`; defaults to `original`. A legacy `unconfirmed_reference` value is imported as `permission_granted` because uploading confirms that the uploader has permission to use the material. |
| `source_reference` | no | Citation, source-packet name or license reference. |
| `rights_notes` | no | Rights or reviewer context. |
| `assets` | no | Up to 20 relative file paths with purpose `question_audio`, `question_image`, `stimulus_audio` or `stimulus_image`. Question media is limited to 50 MB per file. |
| `part_label` | no | Human-readable grouping inside a section, e.g. `Vocabulary · Kanji reading`. |

The root `title` (or `set_title`) names the question set. The upload screen's set-name field can replace it. Source packet links and review notes are edited on the saved set; they are not manifest fields.

### JLPT section and score codes

Use the exact codes below for each question's level. `item_type_code` is a readable item-type identifier such as `kanji-reading` or `short-passages`; it is stored in normalized snake case (`kanji_reading`, `short_passages`). Use a type appropriate to the question, or a clear project-specific code when no listed JLPT type fits.

| Level | `test_section_code` | Valid `score_category_code` values |
|---|---|---|
| N1, N2 | `language-knowledge-reading` | `language-knowledge` or `reading` |
| N1, N2 | `listening` | `listening` |
| N3 | `vocabulary` | `language-knowledge` |
| N3 | `grammar-reading` | `language-knowledge` or `reading` |
| N3 | `listening` | `listening` |
| N4, N5 | `vocabulary` or `grammar-reading` | `language-knowledge-reading` |
| N4, N5 | `listening` | `listening` |

Every question in one upload must use the same JLPT `level`. Each set can contain questions from multiple timed sections, but the form blueprint controls the exam timing and quotas.

### Question-specific media

Attach per-question image or audio using a relative path in `assets`. The file must be present in the selected folder or ZIP. The exact path, a unique suffix path, or a unique basename can match; if more than one file matches, use a more specific path. Supported files are JPEG, PNG, WebP, MP3, M4A/MP4, AAC, OGG, WAV, and WebM. For example:

```json
"assets": [
  { "file": "images/q-01.png", "purpose": "question_image", "media_type": "image/png" },
  { "file": "audio/q-02-prompt.mp3", "purpose": "question_audio", "media_type": "audio/mpeg" }
]
```

Use `question_image` / `question_audio` for media belonging to one question and `stimulus_image` / `stimulus_audio` for material shared as a question stimulus. `media_type` is optional and inferred from the file when omitted. Local paths cannot be embedded in prompt content to attach files.

### Complete listening recordings and cues

A full listening paper recording is not a question asset and must not be split into per-question audio files. Put a supported full recording in the folder or ZIP without listing it in any question's `assets`; for example, `audio/N5-listening-full.mp3`. The importer stores it as a complete listening recording associated with the question set. Complete recordings are limited to 100 MB each and need media review before they can be assigned to a timed listening section of an exam form. A section recording must fit within that section's blueprint time.

Section cues are not part of the question manifest. Configure them on the exam form after assigning the approved complete recording. Each cue has `start_ms`, `end_ms`, and `target_type` (`instruction`, `group`, `question`, or `image`). Non-instruction cues also need the exam-form item's `form_item_id`; instruction cues need a short `label`. Cues mark a location in the one continuous recording; they do not cut or change the audio. The recovery policy is set on the form (`no_replay` or `one_recovery`).

Keep asset files inside the selected folder or ZIP. Absolute paths, `..` traversal, duplicate filename matches, unsupported media types, and PDFs are rejected. Importer limits are 100 questions per batch, 10 MB per structured file, 150 MB per ZIP, 250 MB expanded ZIP size, 200 media files per ZIP, 50 MB per question asset, and 100 MB per complete listening recording. A ZIP package may contain up to 201 files total (one structured file plus 200 media files).

## Complete listening recordings

A question manifest is for question-specific media. Do not split a full listening paper into files and attach one recording per question. Upload the complete original recording on the draft form’s **Listening recordings** panel. It is stored privately, checked for a readable duration, and submitted to the independent asset-review queue. After approval, assign it to its listening section. Each listening section can have its own complete source recording.

Optional section cues are form-level metadata, not question assets. Cues use millisecond timestamps and may point to an instruction, question, passage group or image. The audio still plays as one continuous recording. New form attempts snapshot the exact approved file, cue map and interruption policy; published forms and existing attempts are not rewritten.

## PDF-assisted authoring packages

The private source library retains the unchanged PDF. Its staff page workbench renders all pages and thumbnails in the browser. Optional local Docker Tesseract OCR recognizes text into an editable field; it does not infer answer choices or keys. The author checks the recognized text, draws a crop, records page references, and enters/confirms each question and answer. The generated ZIP contains `manifest.json`, a `source-record.json`, and only the selected crop images; it does not contain the source PDF or a full listening recording. Each package question records its source-packet reference and rights status. Inspect the import preview and edit OCR mistakes; the uploader confirms usage rights at import. Submit the draft questions for content review and upload a complete listening recording with the set.
