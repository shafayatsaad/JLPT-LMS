# JLPT LMS Phase 5 workflow audit

**Audit date:** 28 November 2026  
**Environment:** Next.js production container and Docker-local Supabase  
**Scope:** question authoring/import/review, source files, media library, exam assembly/preview/publication, learner attempt/player and answer persistence.  
**Data safety:** no database reset or deletion; existing attempts and frozen forms must remain unchanged.

## Concise audit

### What works

- Question creation, draft editing, answer-key storage, tagged search, private per-question media, and separate question/media review use authenticated RPCs and server-side role checks.
- Folder/ZIP, JSON, CSV and XLSX import can create draft questions and attach referenced image/audio files. Imported content is not published automatically.
- Source PDFs/audio are kept private; the separate source-packet workflow records basic provenance and rights notes.
- Exam forms are assembled against an approved blueprint. Validation checks question quotas, answer keys and required media. Published forms are frozen.
- Learner attempts use server-managed section clocks, candidate preparation, separate answers, answer persistence, and private signed media URLs.
- The learner audio element has no native visible controls; the server allows a first play and one recovery claim per storage path.

### What is incomplete or misleading

- **No full-section audio model:** audio exists only as a question asset. The same recording attached to several questions creates several start buttons, while the playback claim is keyed by storage path. That cannot represent one continuous recording owned by a listening section.
- **Preview and learner behavior differ:** the admin preview uses native audio controls (pause/seek), while the learner sees a hidden element and per-question button. Preview does not prove the student experience.
- **No audio preflight:** the learner can start before metadata/decoding/buffering is validated. A failed `play()` consumes the initial claim. The current error/recovery state is client-local.
- **No playback event history:** `attempt_media_playbacks` stores a count, recovery flag and completion time, but no event log for interruption, recovery reason, or playback failure. Completion can be displayed before its server write succeeds.
- **No listening-only server guard:** the claim RPC checks that media belongs to the active section, but does not require that section to be `listening`.
- **No automatic listening transition:** the learner must press Finish section; natural recording completion does not apply a listening-specific transition.
- **Question creation is a long technical form:** metadata, answer key, explanations, rights and media are shown together, defaults look like sample content, and an exam-shaped live preview is absent. Editing, revision history, duplicate, archive and delete actions are not one clear workflow.
- **Import is structured data intake, not PDF ingestion:** PDFs remain source references. There is no page viewer, page map, human-confirmed transcription/crop flow, generated manifest, or downloadable package builder.
- **Review notes are optional for return/reject.** Media/question review is separated across pages and source context is not consistently carried to each asset.
- **Test coverage gap:** the prior 34-test suite covers a small attached audio sample, not a full recording, readiness failure, interruption, recovery, refresh during playback, reconnect, device sleep, or section-end behavior.

### Layout and workflow friction

Staff must navigate from source packet to question form, save a question before attaching its media, submit question and media separately, assemble a form, then use a separate preview route. This exposes implementation details before the task is clear. The simplified path should be: **choose source or create manually → preview and correct question → save draft → independent review → assemble form → map one approved recording to each listening section → validate → preview with the learner player → publish**.

### Database and permission foundation

Question/review mutations use privileged RPCs and existing roles; content files are private and signed; form publication is independently reviewed and frozen. New work must preserve RLS, staff MFA, source privacy, existing snapshots, historical attempts and payment data. A new section-recording association needs a draft-only audited RPC, must require an approved audio asset and must be copied into the attempt snapshot before learners start.

## Phase 5 implementation target

1. Add one approved full-recording asset per listening section to a form draft, optional validated cue intervals, and a database snapshot at publication/attempt start.
2. Use one shared Start Listening player in the listening section: preflight before enablement, continuous playback with no visible seek/pause/rate/replay controls, honest interruption/recovery state, server event history, answer saving during playback, and a server-checked section transition when playback ends.
3. Use that same player/configuration in selected-form admin preview without creating attempts or persisting answers.
4. Make form/question/media relationships visible in the guided workflow and make authoring/import choices progressive and preview-first.
5. Add a real private PDF inspection step if locally available libraries support it; keep human answer-key confirmation mandatory. Do not pretend OCR, rights review, or automatic extraction is complete when it is not.
6. Test migration safety and the complete Docker path with synthetic data; retain all existing data.

## Known launch limits

“Exactly like a real exam hall” depends on rights-cleared complete papers, recordings, official timing/instructions, a tested browser/device policy and owner-approved recovery rules. The application can simulate the configured sequence and remove ordinary playback controls, but browsers cannot guarantee uninterrupted audio through power loss, device sleep, OS audio interruption or network failure. These events must be recorded and handled under an explicit recovery policy; they must not silently restart or invent extra listening time.

## Post-implementation status — 28 November 2026

- **Full section audio is implemented.** Migrations `202611280059` and `202611280061` add a private recording association per form/listening section and per-attempt playback/event records. Staff upload the complete original once, preview it, submit it to the independent media review queue, and assign the approved asset. The file is not split or re-encoded by this workflow.
- **A missing recording blocks form validation/publication.** A recording must be approved, present in private storage, have a readable duration, and fit inside the blueprint's section duration. Existing published forms and attempts are not rewritten.
- **Preview and learner playback share one player.** Before starting, it preloads and checks media metadata. In an attempt it requires an explicit Start Listening action, hides native controls, forces normal playback rate, blocks seeking, records playback and interruption events, saves answers independently during playback, locks listening answers on completion, and advances the section. Recovery is an explicit form policy (`no_replay` or one full recovery play); the section clock does not pause.
- **Recovery is bounded by browser and network behavior.** A browser may interrupt or fail to decode/play audio; the interface records the event and exposes only the configured recovery option. The server rejects duplicate starts and replay after completion. It does not claim to recover lost playback position.
- **Verification added:** SQL workflow coverage includes full-file review, approval, assignment, missing-audio validation rejection, attempt snapshotting, start/replay guards, answer saving/locking, interruption/recovery events, and section completion. All nine SQL test files pass 186 assertions. The final 34-test Docker/Chromium browser suite passes, including a five-second complete recording where a learner answer saves while playback continues and then auto-transitions. See `docs/TESTING_AND_QA.md` for the run details and remaining device coverage.
- **Still incomplete:** source-PDF page viewing, crop/asset extraction, OCR or structured transcription, answer-key confirmation tooling, and generated ZIP/manifest packages are not implemented. Staff must author and review structured question data; PDFs remain private references. Browser sleep, device power loss, cross-browser behavior, and physical exam hall timing/device equivalence need explicit product policy and broader device testing.
