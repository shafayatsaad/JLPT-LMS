# Question set upload guide

## Use structured question data for the paper

Open **Admin → Question Sets** and choose **Upload a set**. Give the set a title, then choose a JSON manifest, ZIP, or folder. The upload creates one grouped set with ordered questions, section/part labels, answers, explanations, tags, and referenced question media. Uploading confirms that you have permission to use the material; there is no separate source-rights approval step. Questions still require content review before exam use. Supported audio files in the package that are not referenced by individual questions are uploaded whole as listening recordings, linked to the set, and submitted for media review. Administrators may approve their own question media and recordings; other reviewers cannot review their own uploads. PDFs and other source documents stay in the source library; link a source packet from **Edit set details** when useful. ZIP/folder packages are unpacked; the original archive itself is not stored. The set detail groups paper sections, source packet originals, question media, and complete listening recordings. Review question sections and each media file from that set page.

The importer supports:

- A structured JSON manifest with a top-level `questions` array.
- CSV or Excel (`.xlsx`) with one question per row and nested JSON columns.
- A ZIP or folder containing one manifest plus referenced assets.
- A sectioned JSON package with `Vocabulary.json`, `Grammar.json`, `Reading.json`, and `Listening.json`, plus optional `Answer_Key.json` and `Explanations_*.json` sidecars. The section files are combined in that order; question IDs are matched to answer/explanation sidecars.

For a custom exam package, JSON is the right input format: it keeps prompt structure, blanks/ruby, answer choices, answer keys, explanations, order, and media paths explicit. A source PDF is not turned directly into questions. The private PDF workbench can render pages and provide optional OCR text for an editor to verify; it does not reliably build all questions, choices, and answer keys automatically. Use the PDF as the source reference, then upload structured questions and extracted images. Keep the original PDF and complete listening audio in a private source packet linked to the set.

The importer previews totals by section before saving, including the count of complete listening recordings. It validates each level, prompt, option ID, answer mapping, tag, asset reference, and supported media file. If an imported `content_key` and revision already exist, the question is saved as the next available revision instead of failing the set. The database saves set membership, ordered questions, tags, and question-media links in one transaction. Uploaded file bytes are sent to private storage first and removed if the set transaction fails. Imports do not approve or publish content. If a recording upload fails after the question set is saved, the set stays available and the page reports which recording needs attention.

Use **Delete set** on the set detail page to remove an incorrect upload. Draft sets and their unshared question media are permanently deleted. Reviewed sets are retired from the active inventory with their review/audit history preserved. A set cannot be removed while it is awaiting review or has questions in a published/frozen exam; resolve review first or create a new form version. To replace a single image/audio file, open its draft question, remove the attached media, then upload the replacement. Original source files are managed separately under **Media & sources**; each source packet file can be replaced or removed while keeping at least one PDF in the packet. The source packet remains separate when its linked question set is deleted.

The supplied `N5_Mock_001` package has 91 generated questions: vocabulary (35), grammar (26), reading (6), and listening (24). Its QA report states that Japanese content/references need human verification and the audio manifest has placeholders only. If a ZIP/folder includes a separate complete recording, it is kept whole with the set; otherwise upload it from the set's **Full listening recordings** section. Do not split it into one file per question.

The local sandbox may contain an older **N5 Mock 001 QA** copy. Archived and legacy fixtures are hidden from the default active-set list; they are not evidence that a new upload was saved. The corrected July 2013 manifest is a different source-media package: it lists source assets and has no structured question rows. Use its packet for authoring; import structured question and answer JSON before creating a question set from it. Keep source material separate from generated QA content.

See [QUESTION_MANIFEST_SCHEMA.md](QUESTION_MANIFEST_SCHEMA.md) for the manifest fields and folder structure.

## Full listening section recordings

Do not split a supplied listening recording into one file per question. Upload the complete original file from the question set's **Full listening recordings** section, either in the initial ZIP/folder import or from the set detail page. The file stays private and is submitted for independent review. A different reviewer can approve, return, or reject it from that set page. After approval, select the recording in the exam form's **Listening recordings** section. The file must fit within the blueprint section time. A form cannot be validated or published while any listening section lacks an approved, available full recording.

The approved section recording appears in both the staff exam preview and learner exam player. It is preloaded and the learner starts it with one explicit Start Listening action. Once started, the learner has no ordinary pause, seek, replay, or speed control. Answers continue to save during playback; completion locks that section's answers and begins the configured break/transition. The default recovery policy is **no replay after interruption**; a reviewer can select one explicit full recovery play if the source exam/policy allows it. The exam clock never pauses for recovery.

Optional timestamp cues can point to instructions, questions, passage groups, or images. Enter timestamps in seconds in the form's advanced cue editor. Cues identify the current context; they do not create or split audio files. They are snapshotted with the form for new attempts.

## Source packets and PDF-assisted authoring

In **Question Sets → Media & sources → Original papers and source audio**, create a source packet and select multiple files or the complete source folder. Add the paper PDF, full-section audio, answer-key/script files, extracted page images, and supporting notes. Set the release/year, JLPT level, rights status, and each file's role. Audio recordings stay whole. Originals remain private in storage with role metadata and authorized staff previews/downloads.

The PDF is a private source and visual reference; it is not learner-facing exam content. The page workbench renders each page and can optionally run Japanese/English OCR in local Docker. OCR copies recognized text into an editable field; it does not infer choices or the answer key. The author checks text against the page, selects crops, and enters or confirms each prompt, choice, correct answer, explanation, and tag.

Use **Build question ZIP** to produce a structured JSON manifest, selected crop images, and provenance. The ZIP does not copy the source PDF or the complete listening recording. Upload that ZIP from **Question Sets**, then inspect the paper in its organized set detail. Sections open independently so reviewers can inspect one section's prompts, choices, answer keys, provenance, and linked media at a time. Reviewers may approve, return, or reject each section and each media file from the same set page. Editors resubmit returned questions from that section without changing sections that have already passed. A set verifies only after every section passes. Administrators may submit and review any set, including their own authored content; these overrides are recorded in the audit history. Once approved, assemble only approved questions in a blueprint-compliant form and assign an approved complete listening recording in **Listening recordings**.

## CSV and XLSX columns

Use these headers; column names are case-insensitive. Nested fields are JSON strings:

| Column | Required | Example |
|---|---:|---|
| `content_key` | no | UUID; a new UUID is generated if omitted or invalid |
| `revision` | no | `1` |
| `level` | yes | `N5` |
| `test_section_code` | yes | `vocabulary` |
| `score_category_code` | yes | `language-knowledge-reading` |
| `item_type_code` | yes | `kanji-reading` |
| `difficulty_estimate` | no | integer 1–5 |
| `prompt_json` | yes | `[ {"type":"text","text":"…"} ]` |
| `options_json` | yes | `[ {"id":"A","content":[…]}, … ]` |
| `tags_json` | yes | `["vocabulary","kanji-reading"]` |
| `correct_option_id` | yes | `A` |
| `explanation_json` | yes | `{"en":"…","ja":"…"}` |
| `distractor_rationales_json` | no | `{}` |
| `assets_json` | no | `[ {"file":"images/question-01.png","purpose":"question_image"} ]` |
| `source_type` | no | `original`, `licensed`, `public_domain`, or `permission_granted` |
| `source_reference` | no | source packet or licensed work reference |
| `rights_notes` | no | rights/license record or reviewer note |

The workbook uses its first sheet. CSV/XLSX alone cannot attach local files; use a ZIP or folder so each referenced path resolves.

## Package layout

```text
N5-set/
  manifest.json
  images/question-01.png
```

For an existing section-based export, the folder or ZIP can instead contain:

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

The asset paths in a manifest are relative to its folder/package. Question-level image purposes include `question_image` and `stimulus_image`. Keep whole listening recordings outside question rows; unreferenced supported audio files in the same package are imported as full recordings linked to the set.

## Safety and limits

- Up to 100 questions per set.
- JSON/CSV/XLSX data file: up to 10 MB.
- ZIP archive: up to 150 MB; extracted content: up to 250 MB; up to 200 media files.
- Each question-level media file: up to 50 MB. Full form-level listening recordings: up to 100 MB in local storage. Supported image/audio types include JPEG, PNG, WebP, MP3, M4A/MP4, AAC, OGG, WAV, and WebM.
- ZIP absolute paths, parent traversal, symlinks, unsupported file types, and PDFs are rejected by the question importer. Upload PDFs through Media & sources.
- PDFs remain source documents. OCR and the page workbench are assisted authoring tools; they do not auto-extract a publishable paper.

## Review and launch preparation

1. Confirm you have rights to use the material when uploading it. This confirmation is stored with the imported questions; there is no separate rights approval queue.
2. Verify every prompt, option, correct answer, explanation, and question order.
3. Check image/crop associations and the full listening recording's duration and codec.
4. Submit the set, open each section, and approve, return, or reject it. Administrators can use the audited owner-review exception; normal reviewers cannot review their own questions or media.
5. Assemble approved questions into a form, validate quotas and answer-sheet mapping, and compare staff/learner previews.
6. Have a second reviewer publish the frozen form after the audio and all exam rules are ready.
