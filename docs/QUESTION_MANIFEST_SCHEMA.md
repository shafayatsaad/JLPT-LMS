# Question manifest schema

The content importer accepts one JSON question object, an array of question objects, or an object with a top-level `questions` array. Put the manifest and referenced question images/audio together in a folder or ZIP. Imports create editable drafts and privately attach referenced media. They do not submit either questions or files to review. Authors explicitly submit corrected questions and media to separate review queues. The manifest is never a publication command.

## JSON example

```json
{
  "questions": [
    {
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
          "ja": "この文の「山」は「やま」と読みます。"
        },
        "distractor_rationales": {
          "B": { "en": "川 is read かわ." },
          "C": { "en": "空 is read そら." },
          "D": { "en": "森 is read もり." }
        }
      },
      "source_type": "original",
      "source_reference": null,
      "rights_notes": "Authored for this platform; verify before publication.",
      "assets": [
        { "file": "images/question-01.png", "purpose": "question_image", "media_type": "image/png" }
      ]
    }
  ]
}
```

## Fields

| Field | Required | Import behavior |
|---|---:|---|
| `content_key` | no | UUID that groups revisions. A new UUID is generated if missing/invalid. |
| `revision` | no | Defaults to `1`. |
| `level` | yes | `N1`, `N2`, `N3`, `N4` or `N5`. |
| `test_section_code` | yes | JLPT section identifier, such as `vocabulary`, `grammar_reading` or `listening`. |
| `score_category_code` | yes | Blueprint score category identifier. |
| `item_type_code` | yes | Item identifier; readable kebab case is normalized to the stored code. |
| `difficulty_estimate` | no | Whole number from 1 to 5, or `null`. |
| `prompt` | yes | Non-empty rich-content array. Supported display blocks include text, line breaks, ruby, blanks and emphasis. |
| `options` | yes | At least two options, each with a unique string `id` and `content` or `text`. |
| `tags` | yes | 1–8 unique lowercase hyphenated slugs. |
| `answer_key` | yes | `correct_option_id` must match an option; `explanation` is an object. Distractor rationales are optional. |
| `source_type` | no | `original`, `licensed`, `public_domain` or `permission_granted`; defaults to `original`. PDF-assisted packages may use `unconfirmed_reference`, which blocks submission until rights are documented and corrected. |
| `source_reference` | no | Citation, source-packet name or license reference. |
| `rights_notes` | no | Rights or reviewer context. |
| `assets` | no | Up to 20 relative file paths with purpose `question_audio`, `question_image`, `stimulus_audio` or `stimulus_image`. |

Keep asset files inside the selected folder or ZIP. Absolute paths, `..` traversal, duplicate filename matches and unsupported media types are rejected. Importer limits are 100 questions per batch, 10 MB per structured file, 150 MB per ZIP, 250 MB expanded ZIP size and 50 MB per question asset.

## Complete listening recordings

A question manifest is for question-specific media. Do not split a full listening paper into files and attach one recording per question. Upload the complete original recording on the draft form’s **Listening recordings** panel. It is stored privately, checked for a readable duration, and submitted to the independent asset-review queue. After approval, assign it to its listening section. Each listening section can have its own complete source recording.

Optional section cues are form-level metadata, not question assets. Cues use millisecond timestamps and may point to an instruction, question, passage group or image. The audio still plays as one continuous recording. New form attempts snapshot the exact approved file, cue map and interruption policy; published forms and existing attempts are not rewritten.

## PDF-assisted authoring packages

The private source library retains the unchanged PDF. Its staff page workbench renders all pages and thumbnails in the browser. Optional local Docker Tesseract OCR recognizes text into an editable field; it does not infer answer choices or keys. The author checks the recognized text, draws a crop, records page references, and enters/confirms each question and answer. The generated ZIP contains `manifest.json`, a `source-record.json`, and only the selected crop images; it does not contain the source PDF or a full listening recording. Each package question records its source-packet reference and rights status. Inspect the import preview, edit OCR mistakes, verify answer and rights, and submit the draft and media for independent review. Upload a complete listening recording separately to the exam form.
