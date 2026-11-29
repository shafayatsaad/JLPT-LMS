# Implementation status

## Question set workspace · 2026-11-29

- Replaced the primary individual-question inventory with grouped Question Sets. The set list shows level, status, sections, upload time and linked source packet; older loose records are grouped and clearly labeled as legacy inventory, not exam papers.
- Upload now accepts a structured manifest, ZIP/folder, or the existing sectioned N5 JSON files with answer/explanation sidecars. One transaction creates the set, ordered question rows, skill tags and private asset metadata/links. PDFs remain private reference material; optional OCR is assisted authoring, not question or answer-key extraction.
- Set details group every item by exam section and part. Draft question edit/archive actions remain available in the set. Set metadata can be edited, and the set can be safely archived without deleting its audit trail.
- Review navigation lists submitted sets. Set detail opens each paper section independently for approve, return, or reject; returned questions can be resubmitted within that section without reopening approved sections. An admin may review owner-authored questions, with the exception recorded in the audit log. Older loose review records remain accessible as individually reviewed items.
- The supplied `N5_Mock_001` package is now imported locally as **N5 Mock 001 QA**, a 91-question draft (35 vocabulary, 32 grammar/reading, 24 listening). All 91 answer keys are present. Its QA report flags generated Japanese and missing source checks; listening files are placeholders, and no audio assets were attached. It is intentionally unapproved and cannot be used in an exam until human review and a complete recording are added.
- The corrected July 2013 manifest in the extracted-images folder is a source-media package with 18 listed assets and zero structured questions. Its original PDF, complete audio, and extracted pages are already grouped in the local **JLPT N5 July 2013 · permission-cleared tester source** packet (29 files). It needs structured question/answer JSON before it can become a question set; it is not linked to the generated QA set.
- Added migration `202611290069_question_sets.sql` and local database workflow coverage. It has been applied to the Docker Supabase database.

**Updated:** 29 November 2026
**Project status:** local payment/admin workflows are testable; the built-in premium demo exam still needs a complete approved listening recording before students can start it. Not ready for public paid launch.

## Completed and verified in the local environment

- Public Origami/Sakura site and reduced-motion still-image behavior; exam screens remain paper-oriented.
- Student account/profile, dashboard, exam discovery, practice/review destinations, results, bookmarks, notifications, settings, support, progress and privacy-safe leaderboard.
- Student Google and email account creation are not blocked on entering a phone number. Staff sign-in requires TOTP. Live Google OAuth provider configuration remains unverified.
- Local test profiles now separate the subscribed demo learner from a free learner with no entitlements, allowing realistic premium-lock and free-exam testing without changing existing payment history.
- Staff navigation reduced to six clear workspaces: Dashboard, Question Bank, Exam Manager, Students, Payments, and Settings. Contextual tabs are role-filtered and old content/source URLs remain compatible.
- Question Bank provides database-backed search, filters, stable sorting, 20-row pagination, safe draft actions, and a local-only toggle for QA fixtures.
- Files & Media combines a paginated private asset inventory, source packets, and the separate asset review queue. It shows file metadata and question/form relationships and supports guarded draft replacement, linking, unlinking, and unused-file deletion.
- Exam Manager provides saved-form preview from the selected manifest, question content, section directions, approved images/audio, and a separate local answer sheet.
- Content authoring/editing, JSON/CSV/XLSX/ZIP/folder import, private media storage, multi-document source packets, browser PDF page inspection/cropping, optional Docker-local Tesseract Japanese/English OCR, and provenance-aware question ZIP generation. OCR/import creates drafts only; staff confirm questions, answers and rights before separate review.
- Exam form assembly, blueprint validation, preview, frozen publication and server-managed attempt records.
- Candidate cover followed by an immediate timed section, scrollable paper section, separate answer sheet, answer persistence/retry, early non-listening finish, two-minute server-timed breaks with one optional three-minute extension, and results flow. Listening still requires complete playback before advancing.
- Results do not claim JLPT pass/fail or celebrate a raw percentage; celebration is deferred until a reviewed scaled-scoring model exists.
- Full-section listening recordings are uploaded whole and unchanged to private storage, reviewed independently, and assigned to each listening section on a draft exam form. Optional cues are metadata; they do not split audio. Staff preview and the student runner use the same no-native-controls player and playback configuration.
- Listening playback requires an explicit start after preload/metadata validation. Server-side guards cover duplicate starts, approved-file assignment, one configured recovery play at most, answer lock on completion, and transition only after completion. Start, completion, buffering, interruption, recovery, visibility and timeout events are audited. Exam clocks do not pause.
- Active attempts confirm browser Back, sign-out, early section finish and final submission with styled dialogs; refresh/tab close use a browser-native beforeunload warning while keeping the server attempt and answers intact.
- Local simulated payment request and admin verification. The sandbox is labeled and does not call a real provider.
- Docker-local Supabase plus production Next.js app container. `npm run demo:local:docker` starts the app without resetting local database volumes; current container health passes on port 3002.
- Local schema migrations are synced through `202611290077`; all 12 SQL test files pass 245 assertions.
- The focused Docker browser workflow passes, including multi-role admin question-set review access, section organization, leave dialogs, early section finish, answer persistence, scheduled breaks, full listening playback, and final submission. Unit tests pass 27/27, typecheck and production Docker build pass, and ESLint reports 0 errors (existing image/layout warnings remain).

## Implemented but not fully verified

- Source packet ingestion accepts multiple private source documents with explicit document roles and rights metadata. PDF viewing/cropping occurs in the staff browser; OCR uses Docker-local Tesseract only. Generated ZIP packages are human-reviewed and create drafts. Adversarial upload, PDF and spreadsheet cases still need security tests.
- All student and admin destinations exist, but current E2E coverage does not exercise every action, role, error, empty state, API denial, or mobile workflow.
- Selected-form staff preview is implemented; only the existing local N5 demo inventory has been exercised, so verify other levels as rights-cleared content is added.
- The local source library contains private owner references and synthetic QA packets; the supplied N5 papers/audio have not been transcribed into approved launch question content. Current local published inventory is 80 N5 forms, 79 QA-coded; those synthetic forms are not production content.
- The full-recording workflow has been exercised in Chromium against the Docker app. Device sleep, physical audio interruption, browser-specific decoding, and real cross-network media behavior still need broader hardware/browser testing.
- Docker app health is checked; database backup/restore has not been drilled.

## Launch blockers and external inputs

- Rights-cleared complete mock inventory and independent content reviewers. The current read-only local content audit reports 0 published forms for N1–N4 and 94 for N5; counts do not establish content completeness, quality, rights, or review status. The audit exits nonzero because N1–N4 are below the three-form target.
- Owner-approved break schedule, listening failure policy and candidate-number policy.
- Live Google OAuth credentials and redirect configuration; email delivery; SMS provider when enabled; real payment provider and recipient/prices; Google Sheets account/destination; monitoring and support/legal owner decisions.
- Production migration review, RLS and storage authorization audit, rate-limit review, data-retention rules, backup/restore procedure and staging acceptance.

## Phase 4 delivery — 27 November 2026

- Reorganized staff navigation into six workspaces with contextual, role-filtered tabs; preserved legacy routes through compatibility redirects.
- Added the paginated Question Bank RPC and database tests for search, filtering, count, sort, role denial, and result pages.
- Added the unified private Files & Media inventory with source packets, relationship browsing, metadata, signed preview/download, and audited, guarded media actions.
- Replaced the fixed staff N5 preview with a selected saved-form preview. Exam Manager cards and form detail pages link to that exact preview.
- Applied migrations 055–058 to the local Docker database without resetting volumes. The production app is healthy on port 3002 and the public Quick Tunnel remains running.
- The final Playwright suite passes 34/34, including import, independent question/media review, media linking, exam validation/publication, frozen-form protection, learner exam flow, sign-in and simulated payments.
- The read-only published-content audit reports 0 N1–N4 forms and 72 N5 forms, 71 with QA codes. It exits 1 because N1–N4 are below the target; the N5 count also does not establish content quality or rights.

## Phase 5 delivery — 28 November 2026

- Added complete section-level listening audio, an independent audio review queue, optional validated cue timestamps, per-attempt playback snapshots and audit events, bounded recovery policy, and server-enforced listening completion/answer locks. Additive migrations `202611280059`–`202611280061` are applied to local Docker Supabase; no database reset was used.
- Refined manual question authoring to start blank, reveal technical metadata progressively, identify required answer fields, and preview paper content without exposing the answer key. Full recording upload stays separate from per-question assets so staff do not need to cut the source audio.
- Fixed the last-section state so completed attempts show the review/submission step. The test fixture now recovers retained synthetic attempts through the real flow and does not reset/delete local records.
- Full production-container Playwright suite: **34/34 passed**, including full upload → separate reviewer approval → form assignment → validation/publication → continuous student playback → auto-transition → submission. Unit tests: **27/27**. Supabase SQL tests: **186 assertions across nine files**. `npm run typecheck` passed; targeted ESLint: 0 errors, four image-optimization warnings. Docker app is healthy on `127.0.0.1:3002`; the current temporary tester tunnel also responds.
- Source-PDF workbench, optional local OCR, crop/package generation, question revision/duplicate/retire controls and reasoned review return/rejection are implemented in the following content-studio delivery. These tools assist staff; they do not extract answer keys, establish rights or auto-submit/publish content.

## Content studio and revision workflow — 28 November 2026

- Added migrations `202611280062`–`202611280065` without resetting local data: multi-document source packet metadata, explicit `unconfirmed_reference` drafts, audited question revision/duplicate/retire actions and database-enforced reviewer reasons.
- Source packets retain original private PDFs, full audio, images and support files with roles. Staff can inspect pages, optionally OCR Japanese/English locally in Docker, select ranges/crops, enter and confirm questions/answers, then build a ZIP containing a manifest and provenance record. The original PDF stays private and outside that ZIP.
- Imported packages create editable drafts and private media. Unknown source rights block question submission to review. Staff must correct text/answers and document rights before independent review; only approved items can enter a validated frozen exam.
- Exam Manager assembles forms through a short guided sequence. Returned/rejected question or asset reviews require a reason. Question detail supports audited revision, duplicate and safe retirement; published exam references remain protected.
- The production Docker image includes local Tesseract `jpn+eng`; no cloud OCR or paid AI provider is called.
- Local SQL suite: 10 files, 202 assertions. Unit: 27/27. TypeScript, ESLint and production Docker build pass. The full local Docker browser suite passes 34 checks with the remote-only admin check skipped; that remote check passes separately. The source-packet archive action now removes the archived card immediately while retaining its private files and audit record.

## Docker acceptance and remote tester verification — 28 November 2026

- Rebuilt and started the optimized Docker app on port 3002 without resetting the local Supabase volumes. The database remains local; no hosted Supabase project was contacted.
- Full browser suite: **34 passed, 1 remote-only check skipped**. The skipped shared-demo-admin check passes **1/1** when run against the HTTPS tunnel. Accessibility, learner sign-in, simulated checkout, admin review, source PDF/OCR/crop/import, section-audio assignment, exam submission, and responsive paper flows are covered.
- Local Supabase schema audit: **43/43 expected tables**. SQL tests: **10 files / 202 assertions**. Unit tests: **27/27**. TypeScript, production build, and ESLint complete with no errors.
- A temporary Quick Tunnel is running for cross-network testers. `npm run demo:local:docker:remote` prints the current URL and demo accounts; the hostname is temporary and changes on restart. Keep Docker Desktop and this computer online during testing.
- The public tester admin is a shared fake account (`public-admin@n5.test`, `admin123`) with a local-only MFA exception. The normal admin/reviewer profiles retain TOTP; simulated payments send no money.
- This is still not ready for paid public launch: the local catalog has no N1–N4 forms, and 83 of 84 published N5 forms are QA fixtures. Content rights/review, legal copy, owner/provider configuration, backup recovery, monitoring, and device/browser audio checks remain open.

## Current tester blocker found — 28 November 2026

- The test student's verified fake payment created an active `premium_30d` entitlement. Payment verification is working and is not why the mock failed to start.
- Seeded form `DEMO-N5-001` is frozen and published but has no row in `exam_form_section_audio`, even though it contains one listening question. The server correctly refuses to snapshot/start a published listening form without an approved complete recording. The learner page now explains this specific setup issue instead of showing a generic access error.
- The current database must be repaired through a new form version: author and independently review the source questions, upload the complete audio on its listening section, approve the audio separately, assign it, then validate and publish. Frozen published forms remain immutable.
- The supplied MP3 is 29:39 (1,779 seconds). The built-in seed form is only a six-question QA sample with five-minute sections, so that full source recording does not belong on `DEMO-N5-001`. The supplied grammar/reading paper indicates 50 minutes, consistent with the historical 2013 timing; the official current N5 schedule is 20 minutes vocabulary, 40 minutes grammar/reading, and 30 minutes listening. Build a separate historical 2013 blueprint/form using verified source-era timing rather than changing the seed form or shortening audio.
- User confirmed permission for external tester use. The private source library now has a 29-file packet with the `permission_granted` note: original PDF, full 28.47 MB MP3, 17 page images, corrected inventory manifest and nine nonempty OCR text files (35.65 MB total). The manifest is source metadata, not authored questions; its `questions` array remains empty. PDF workbench OCR is optional and human-verified; its export is a structured JSON question package with selected crops. Upload the full MP3 separately as one form-level listening recording. The Next.js remote proxy now accepts this 28 MB upload, and signed previews use the public same-origin URL.
- Question inventory defaults to active questions and exposes per-row Edit and Delete draft actions. Deletion uses the audited retirement/archive workflow so history and published snapshots remain intact. QA forms are hidden in the regular admin form inventory and preview selector, with a toggle to show them.
- After the learner-facing error mapping and persistent question-submission confirmation fixes, the Docker admin-to-student Playwright workflow passed **1/1**. It covered draft import, separate question/media review, form validation/publication, premium gating, candidate preparation, continuous audio playback, answer saves and submission. TypeScript passed; unit tests passed **27/27**; production Docker builds passed; ESLint reported **0 errors and 24 existing warnings**. Local and HTTPS tester routes returned HTTP 200.

## Earlier audit work (25 November 2026)

- Corrected the schema/content audit scripts so they always target the local Docker Supabase stack, not `.env.local`.
- Consolidated admin primary navigation into Overview, Content, Exams, Students, Payments, and Reports & Settings.
- Expanded question import to JSON, CSV, XLSX, ZIP, and folder packages; PDFs are rejected as question imports and remain source references.
- Added a no-entitlement local learner, preserving the existing learner’s simulated subscription and history; tested premium lock, free exam start, answer persistence, listening and result submission.
- Added browser Back/sign-out confirmation and native refresh/tab-close warning for active exam attempts; the production-container browser suite verifies all three paths.
- Added a Docker-local payment E2E: a learner submits a simulated checkout, staff approves it, and the linked entitlement becomes active. It sends no real payment.
- Rebuilt and started the optimized app in Docker on port 3002 without resetting Supabase data; the complete 32-test production-container browser suite passed. The free learner remains separate from the subscribed account used in payment testing.

## Premium workflow and launch cleanup — 29 November 2026

- Migration `202611290074_serialize_paid_entitlements.sql` serializes paid purchases per learner so concurrent approvals cannot overlap or shorten premium time. A second purchase starts after the latest active entitlement expires.
- Migration `202611290075_protect_active_plan_features.sql` prevents staff from changing a plan's feature map while purchases are pending or entitlements remain active. Staff can change future price/duration, or create a new plan code to change capabilities; existing purchase durations come from the immutable payment snapshot.
- The local checkout test covers request submission, pending status, reviewer approval, exact 30-day entitlement duration, idempotent retries, successful premium mock start, sequential renewal and feature-plan protection.
- Updated browser acceptance for candidate confirmation with immediate section timing, early section completion, persisted section breaks, one optional three-minute extension, and narrow-phone/tablet/desktop exam layouts. TypeScript, lint, unit tests, production build, SQL workflow suite, and focused local Docker browser workflow pass.
- `npm run demo:purge:local` is a guarded local-only command. After typed confirmation, it clears local Storage objects, resets only the Docker-local database without seeds, and reapplies migrations. `.gitignore` excludes local temp assets, demo secrets and generated build/test artifacts; user source files have not been deleted.
- Paid launch is still blocked on rights-cleared and independently reviewed complete exams (including approved listening audio), live provider credentials and payment configuration, owner-approved legal/policy copy, verified backup/restore, monitoring and cross-device audio testing. `DEMO-N5-001` has no approved listening recording and cannot start until its form has one.
