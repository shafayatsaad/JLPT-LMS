# JLPT LMS product audit

**Snapshot:** 25 November 2026  
**Environment:** Windows workspace, Docker-local Supabase, Next.js production container on port 3002  
**Scope:** all 82 files under `src/app`, route and navigation components, server/client Supabase access, 43 public tables, migrations, demo content, test scripts, and local Docker configuration.

## Summary

The repository is a working Next.js 16.4.6 App Router application with a Docker-local Supabase backend, role-gated staff areas, learner flows, a server-managed exam attempt model, content review, simulated manual payments, and an Origami/Sakura public/account design. The exam interface uses a restrained paper layout. A production Docker image now builds and serves locally.

This is not a launch-ready exam catalog. At the 25 November snapshot, local inventory had no published forms for N1–N4, and its 36 N5 published forms included 35 QA-generated records. Counts do not establish item quotas, rights, answer-key quality, audio completeness, or independent review. Supplied past-paper PDFs and recordings remain private references.

## Route and workflow inventory

The route source contains 82 page and handler files. Dynamic admin routing maps additional admin destinations through `/admin/[[...section]]/page.tsx`; the 22 admin route files therefore cover more than 22 destinations. Core routes below are grouped by journey. The full file-level route list is available from `rg --files src/app`.

| Area | Routes | Current behavior and verification | Gaps / disposition |
|---|---|---|---|
| Public | `/`, `/about`, `/contact`, `/faq`, `/how-it-works`, `/levels`, `/levels/[level]`, `/pricing`, `/legal/[policy]` | Origami/Sakura marketing and information pages; homepage has one loopable hero video with still/reduced-motion fallback. Desktop/mobile accessibility checks cover key public pages. | Pricing outside local demo remains a planning preview pending owner-approved prices and payment provider. Legal pages are draft text. Keep and refine. |
| Authentication | `/auth/login`, `/auth/register`, `/auth/callback`, `/auth/confirm`, `/auth/continue`, `/auth/forgot-password`, `/auth/update-password`, `/auth/phone`, `/auth/mfa`, `/auth/step-up-unavailable`, `/admin/sign-in`, `/admin/mfa` | Local student sign-in/sign-out, Google option visibility, no phone requirement for Google/email account creation, and mandatory staff TOTP challenge are covered in browser tests. Server-side role and staff MFA checks exist. | Live Google OAuth, SMTP and SMS are not verified against hosted provider settings. Phone delivery is a local demo simulation. |
| Learner | `/dashboard`, `/account`, `/settings`, `/settings/notifications`, `/settings/privacy`, `/settings/privacy/export`, `/settings/security`, `/notifications`, `/exams`, `/exams/[formId]`, `/subscription`, `/payments`, `/upgrade`, `/upgrade/bkash`, `/support`, `/support/[ticketId]` | Dashboard, profile, sign-out, student nav, support/payment destinations, and main exam discovery are implemented. Local checkout is explicitly marked simulated. | Not every control, empty state, denial, support transition, export, and payment state has a browser action test. The old `/payments` route redirects to `/subscription`; retain as a compatibility route. |
| Practice and results | `/practice`, `/practice/[sessionId]`, `/practice/[sessionId]/review`, `/bookmarks`, `/mistakes`, `/progress`, `/leaderboard`, `/results/[attemptId]`, `/review/[attemptId]` | Practice, saved questions, mistake review, result/review views, progress, and pseudonymous leaderboard are database-backed. Learner navigation consolidates these destinations. | Full result/review correctness and privacy preference branches need a wider acceptance pass with varied completed attempts. |
| Free sample | `/exams/n5/preview`, `/exams/n5/preview/instructions`, `/exams/n5/preview/session`, `/exams/n5/preview/results`, `/exams/n5/preview/review` | Five original sample items in a scrollable paper section, a separate answer sheet, browser persistence, and mobile layout. The sample is clearly labeled as a demonstration. | Not a complete JLPT section and has no listening recording. Do not market it as a complete mock. |
| Staff content | `/admin`, `/admin/content`, `/admin/questions`, `/admin/questions/new`, `/admin/question-sets/[setId]`, `/admin/questions/[questionId]`, `/admin/reviews`, `/admin/assets`, `/admin/sources` | Role-filtered staff overview; grouped Question Sets with upload timestamp, organized sections/parts, source packet link, question edit/archive actions, atomic JSON/ZIP/folder import, and whole-set review. Legacy question records are grouped and labeled as legacy rather than shown as the primary inventory. PDFs remain private reference-only. | The local Docker check now covers grouped import, submit, independent whole-set review and safe archive. Broader file-safety, spreadsheet-edge and role permutations still need regression coverage. |
| Staff exams | `/admin/blueprints`, `/admin/exam-forms`, `/admin/exam-forms/[formId]`, `/admin/exam-preview`, `/admin/attempts` | Blueprint-based assembly, role-separated validation, selected-form preview, frozen publication and attempt monitor. The selected form preview renders its actual manifest, sections, questions and approved media. Published forms reject mutation. | Complete-form inventory and authoring volume remain launch blockers. |
| Staff students/support | `/admin/users`, `/admin/staff`, `/admin/support`, `/admin/support/[ticketId]`, `/admin/privacy` | Admin role checks, learner/staff directory, support requests, privacy requests and staff-management destinations exist. | Role changes, every support status transition, deletion-request lifecycle and attachment-denial cases are not fully tested. |
| Staff payments/reporting/settings | `/admin/payments`, `/admin/payments/[paymentId]`, `/admin/plans`, `/admin/entitlements`, `/admin/reports`, `/admin/reports/export`, `/admin/audit`, `/admin/announcements`, `/admin/settings`, `/admin/settings/email`, `/admin/settings/general`, `/admin/settings/maintenance`, `/admin/settings/notifications`, `/admin/settings/security`, `/admin/settings/integrations`, `/admin/settings/payments` | A Docker E2E submits a local simulated checkout, approves it in the staff UI, and verifies the payment plus active entitlement in local Supabase. Payment and entitlement tables/RPCs are present. The six top-level areas are Dashboard, Question Sets, Exam Manager, Students, Payments and Settings. | This validates the local simulation only. Some settings are status/integration surfaces and need a clear action-by-action acceptance pass. Live bKash, Sheets, SMTP, monitoring, and production secrets are not configured. |
| API and jobs | `/api/admin/google-sheets/payment-sync`, `/api/auth/step-up`, `/api/auth/trusted-device`, `/api/jobs/entitlement-notifications`, `/api/jobs/google-sheets/payment-sync`, `/api/payment-requests`, `/api/payment-requests/[paymentId]/receipt`, `/api/support/messages/[messageId]/attachment` | Server routes use Supabase-backed authorization and local job settings; payments, private receipts/attachments, step-up and integration endpoints are implemented. | Scheduled delivery and external integrations are not live. Test API role denial, rate limits, upload spoofing and provider failures before launch. |

## Data, roles, and local environment

- Docker-local migration history is fully applied through `202611270058`; a read-only catalog query found 43 public tables, and the local expected-table audit reports 43/43.
- Local Supabase SQL tests pass 150 assertions across seven files. This is not a full security audit of all RLS and storage policies.
- At the 25 November snapshot, local content inventory reported 0 published forms for N1–N4 and 36 for N5, of which 35 had synthetic `N5-PHASE*` QA codes. See the dated Phase 4 addendum below for the latest local counts.
- Local demo accounts include a subscribed learner and a separate no-entitlement learner for checking premium gates; these are local-only accounts.
- Five private source packets are registered in the local database. The locally supplied paper folders and PDFs/audio are not automatically learner content.
- Local checkout and payment verification are simulations. No real money is accepted or sent.
- Docker has a production Next.js app container on `127.0.0.1:3002` and the Supabase CLI manages its own local service containers. This uses the persistent local Supabase volumes; the app launcher does not reset them.
- At audit time Supabase DB, Auth, Storage, Studio, Realtime, and Analytics reported healthy. The Vector log collector had recently restarted because it could not reach Docker's optional host log endpoint; this does not currently block database/auth/storage requests.

## Prioritized issues

### P0 — security, data integrity, exam integrity

- No P0 issue was confirmed by the current checks. This does not certify production security: hosted OAuth, production RLS/storage behavior, external provider secrets, backup/restore, monitoring, and full route authorization have not been audited end to end.

### P1 — required before launch

1. **Exam inventory:** create complete, independently reviewed and rights-cleared exam forms for the intended launch levels. No N1–N4 forms currently exist; N5's local count is polluted by QA fixtures.
2. **Exam fidelity gaps:** per-form section breaks are not modeled; listening is not preflighted before the section; a disconnected browser is not finalized by a scheduled worker. Browser Back now opens a confirmation and refresh/tab-close use the native warning, but behavior remains browser-controlled.
3. **Content approval:** confirm source licenses/permissions, replace the corrupted N5G reference page 2, complete question/audio/answer-sheet review, and keep PDFs private until rights are clear.
4. **Production integrations:** live OAuth, email/SMS delivery, payment provider, Google Sheets, operations monitoring, and restore drills need credentials/configuration and owner acceptance.
5. **Testing breadth:** the current browser suite verifies key journeys rather than every route/action/role/error branch. Build a route/action acceptance matrix and close the remaining branches.

### P2 — important workflow improvements

- Review the more than 80 route files against empty/error/loading states, keyboard flow, device sizes and translated content.
- Test the new import parsers against malformed spreadsheets, duplicate IDs, malformed/hostile ZIPs, large files, missing audio and storage failure.
- Add durable attempt finalization, audio readiness checks, and approved break behavior once policy decisions are confirmed.

### P3 — polish

- Continue Origami/Sakura visual refinement, animation tuning, and responsive spacing outside the active paper-style exam. No cosmetic change should alter save behavior or paper readability.

## Scope note and audit correction

The earlier `supabase:audit` script read `.env.local`, which pointed at the hosted Supabase URL. During baseline discovery it issued read-only table-presence requests with `limit=0`; it fetched no rows and performed no writes. Both schema and content audit scripts have been changed to read the Docker-local API URL/key from `supabase status` and to reject non-loopback URLs. Subsequent audits and tests used local Docker only.

## Existing detailed records

- [Phase 2 workflow audit](../PHASE2_WORKFLOW_AUDIT.md)
- [Phase 3 workflow audit](../PHASE3_WORKFLOW_AUDIT.md)
- [Launch readiness audit](../LAUNCH_READINESS_AUDIT.md)

## Phase 4 workspace addendum — 27 November 2026

The Phase 4 baseline gaps above were addressed in this delivery:

- Staff navigation now presents six workspaces with role-filtered contextual tabs; legacy admin URLs remain available and the old Content and Sources destinations redirect into Question Bank and Files & Media.
- Question Bank searches in the database with bounded pagination, filters, status counts and stable sort options. Editors can bulk-submit only their own draft questions through the existing review RPC.
- Files & Media combines a paginated private asset inventory with source packets and the separate reviewer queue. It shows filenames, sizes, uploaders and question/form relationships; replacement, linking, unlinking and deletion remain guarded by role, review state and storage references.
- Exam Manager links directly to the selected form preview. The preview uses that saved form’s content and media in a read-only paper layout with a separate answer sheet.
- Docker-local migrations 055–058 were applied without resetting the database. Added SQL tests cover question search and safe asset library workflows.

See [Phase 4 workflow audit](../PHASE4_WORKFLOW_AUDIT.md) for the implementation and final verification record. The historical baseline rows remain above so earlier observations are not confused with the current state.

## Phase 5 listening and authoring addendum — 28 November 2026

This addendum supersedes the 25 November snapshot and Phase 4 counts for current local verification. It does not change the audit's launch-readiness conclusion.

- Docker-local Supabase is applied through migration `202611280061`; the existing volumes were preserved. SQL tests pass 186 assertions across nine files. The optimized app is healthy at `http://127.0.0.1:3002`.
- The full-section listening model is now represented explicitly. Staff upload one complete unchanged file per listening section, submit it to a separate independent media-review queue, and assign it to a draft form. Form validation/publication reject missing or invalid recording assignments.
- Staff preview and learner use the same player. Learners start explicitly after browser metadata/`canplay` preflight. The player has no native pause/seek/speed controls, records playback events, keeps answer saves active, locks listening answers at completion, and follows a server-checked transition. Each form chooses `no_replay` or one explicit full recovery playback; the exam clock continues.
- The final production-container browser suite passed 34/34, including upload, separate review, assignment, missing-audio guard, publication, student playback and submission. `npm run typecheck` and 27 unit tests passed. Targeted ESLint has zero errors and four `@next/no-img-element` optimization warnings.
- Current local content inventory is 0 published N1–N4 forms and 72 published N5 forms, 71 coded as `N5-PHASE*` QA fixtures. This is not reviewed production inventory. The supplied paper/audio remain private references pending rights and content review.
- The earlier “no section-level recording/preflight or listening-specific transition” issue is resolved for the application flow. Browser preload remains best-effort, and device sleep, operating-system audio interruption, long-file reconnection, and cross-browser/mobile playback still need hardware testing.
- Source-PDF workbench and package generation are covered by the Content Studio addendum below. OCR is optional, local-only and requires human correction; no answer key is inferred.

## Content Studio and question revision addendum — 28 November 2026

- Docker-local Supabase is now applied through `202611280065`; all ten SQL test files pass 202 assertions. The four new migrations are additive and were applied without resetting local volumes or deleting learner, attempt, payment, source or media records.
- Source packet intake now accepts multiple private documents and records each document's purpose and source rights metadata. The original PDF/audio is retained privately; full listening audio remains one unchanged recording per section.
- Authorized staff can inspect PDF pages and thumbnails, optionally run Japanese/English Tesseract OCR inside Docker, draw an image crop, enter/confirm questions, and generate a ZIP with manifest and source provenance. Original PDFs are not copied into generated packages. This is human-assisted authoring, not automatic extraction.
- Generated/imported packages create editable question drafts and private media only. `unconfirmed_reference` questions are blocked from review; there is no direct publication path. Question/asset return and rejection require reviewer reasons. Revision, duplicate and retirement actions are audited; content used by a frozen exam cannot be retired in place.
- Exam form assembly is guided through blueprint, content and review steps. Preview and publication still require independent content review and passing database validation.
- TypeScript, lint, the Docker production rebuild, and 27 unit tests pass. The latest full local Docker browser run passes 34 checks with the remote-only administrator check skipped; that check passes separately through the temporary tunnel. Upload/PDF adversarial testing, all role/error paths, device-level listening QA, full database restore, official rights-cleared content, and production integrations remain open.

## Docker acceptance and remote tester addendum — 28 November 2026

- Latest local published inventory: 0 N1–N4 forms; 80 N5 forms, of which 79 have `N5-PHASE*` QA codes. This does not establish quality, licensing, or production readiness.
- Supabase schema audit sees 43/43 expected tables. Local SQL suite: 10 files / 202 assertions. Unit suite: 27/27. Production build, TypeScript, and ESLint pass with no errors.
- Playwright against the production Docker app: 34 checks pass; one remote-admin check is intentionally skipped in localhost mode and passes 1/1 against the temporary HTTPS tunnel. Covered journeys include responsive/accessibility checks, learner sign-in, simulated payment approval, admin content/media review, form publication, continuous listening, source-PDF OCR/crop/import, and exam completion/recovery.
- The source packet archive control now removes the archived card from the current view immediately after the database confirms the action. Original files remain private and retained.
- The Docker Quick Tunnel is temporary. It keeps the app and its Supabase API on the same HTTPS origin for testers on different networks; no hosted database or live payment provider is used.
- Paid launch remains blocked on rights-cleared, independently reviewed complete exams for N1–N5; owner decisions for exam policy; legal/privacy approval; production OAuth/email/SMS/payment/Sheets configuration; security and operational acceptance; verified backup/restore; and physical device/browser listening tests.

## Question sets and upload workflow addendum — 29 November 2026

- Migration `202611290069_question_sets.sql` is applied locally. Legacy rows are grouped from import audit batches or into labeled legacy buckets; those buckets are marked as inventory groups rather than exam papers.
- The Question Bank landing is now **Question Sets**. Its tabs are Question sets, Upload set, Media & sources, and Review sets. Upload has a single set-oriented workflow instead of a separate create-draft screen.
- JSON/ZIP/folder imports create the set, ordered questions, skill tags, and any referenced question media registrations atomically in the database. Existing complete-paper section JSON files can be combined with answer-key and explanation sidecars. Uploaded file bytes are removed from private storage if the set transaction fails.
- Set detail groups questions by section and part, displays source packet documents and Dhaka-local upload time, and puts question edit/safe-delete actions in the set. Source originals and linked media are previewable and manageable by file. Reviewers approve, return, or reject one section at a time; editors can resubmit returned sections without resetting approved sections. Admin owner self-review is audit-logged; legacy review items retain individual decisions.
- PDF text is not considered a reliable question import. The PDF workbench can render pages and produce optional OCR/crop source packages for a human editor; JSON remains the exam content data, and source PDFs/audio remain private in linked packets.
- The supplied `N5_Mock_001` folder has 91 questions. Its report flags generated Japanese/reference content for human review and the listening manifest contains placeholders only. The import preview records the missing complete recording; this package stays an editable draft and is not learner-ready until checked and approved.
- Supabase SQL tests cover set upload, organization, section review/return/resubmission, admin self-review, and archive. The local sandbox contains **N5 Mock 001 QA** as a 91-question draft with answer keys; no audio assets are attached, and the set is not approved or exam-ready.
- The corrected July 2013 manifest contains 18 listed source assets but an empty `questions` array. The original PDF, complete audio, and extracted pages are already in the local **JLPT N5 July 2013 · permission-cleared tester source** packet (29 files). Use it for authoring and review; it is not a question-set import until questions and keys are structured.

## Premium workflow and launch cleanup — 29 November 2026

- Paid entitlement windows are serialized per learner. A renewal approved early is queued after the existing premium expiry, and retries cannot issue duplicate entitlements. Plan capability edits are locked while a plan has a pending payment or active entitlement; use a new plan code for new features so existing buyers do not lose access.
- Checkout, reviewer approval, 30-day access, premium exam start, two-purchase renewal, feature protection, section review/resubmission and audited admin self-review pass local database workflow coverage (245 assertions across 12 SQL files).
- The new `demo:purge:local` command requires explicit typed confirmation, verifies loopback Supabase ports, empties local Storage buckets and resets the local schema without seeds. It does not touch hosted services or project source files.
- Timed exam behavior uses immediate section start after candidate details and server-enforced two-minute breaks with one optional three-minute extension. Browser acceptance checks phone, tablet and desktop widths; automated checks cannot certify device-specific audio decoding or all browser interruption cases.
- This is still a local test product, not ready for paid public launch: `DEMO-N5-001` lacks approved full-section listening audio; rights-cleared complete inventory and human review are needed; OAuth/email/SMS/payment/Sheets need live provider configuration; legal/privacy policies and backup/restore/monitoring need owner and operational sign-off.
