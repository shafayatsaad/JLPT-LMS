# Exam engine behavior and limits

## Current student flow

Dashboard → Mock Exams → select level/form → exam details and access check → Start Mock Exam → candidate cover → timed paper section(s) → server-timed section breaks → separate answer sheet → final review and submission → result/review.

Premium forms require an active entitlement. The exam page shows the premium-required message and a link to the plan flow. Local checkout is simulated and labeled. The free N5 preview is an original five-item UI sample, not a complete JLPT section.

## Attempt lifecycle

- Attempt start, current section, server deadlines, answer writes and final scoring are managed through database RPCs. The browser cannot extend section deadlines by changing its local clock.
- Candidate name is confirmed before questions appear. Pressing Start exam opens the first timed section immediately; there is no five-minute preparation period.
- Active paper content is one top-to-bottom scrollable section. Answer choices map to a separate answer sheet.
- Candidates may finish a non-listening section early after saved answers clear the save queue. A styled confirmation explains that the remaining time ends and cannot be restored. Listening cannot be skipped; its full recording must complete. Early finish or timeout starts the same server-timed two-minute break; one three-minute extension can be added. Refresh/reconnect does not reset the break, and the next section opens automatically at its deadline.
- Attempts enter browser full screen from a user gesture and keep only the exam interface visible. Browser policy may reject or exit full screen; a re-entry action is available and the attempt can continue if the browser does not support it.
- A successful answer save is confirmed from the server. Failed writes remain in the current tab's `sessionStorage` as “Not saved” and can be retried after refresh.
- Each configured listening section uses one complete, independently reviewed private recording. Staff upload the full file once, associate it with the form section, and may add question/instruction cues without splitting the source. Staff preview and learner playback use the same player settings.
- Listening playback starts automatically when its timed section opens after the browser reports metadata and enough buffered data to play (`canplay`). The player hides native pause/seek/speed controls, prevents seeking and forces normal speed. If browser autoplay policy blocks it, one explicit start action is shown. `preload="auto"` is a browser hint; it cannot guarantee that all bytes of a long recording are already downloaded before playback.
- Playback continues as one recording. Answers save independently while it plays. Completion is recorded by the server, locks that section’s answers and triggers the guarded section transition. Recovery is per-form: either no replay or one explicit replay of the entire recording from its beginning; the exam clock keeps running.
- Playback start, completion, recovery, buffering, interruption, failure, visibility and timeout events are recorded. Refresh/reconnect does not silently restart or resume from an invented position.
- Published form snapshots are frozen and database mutations are rejected.
- Browser Back is intercepted and opens the in-app leave dialog. Sign-out also asks first. Refresh and tab close trigger the browser-native `beforeunload` warning; browsers control whether and how that warning is shown.

## Incomplete integrity/fidelity work

1. Listening preflight checks browser metadata and `canplay`, but the browser controls how much `preload="auto"` fetches. Full-file download and codec validation on every device are not guaranteed before the learner starts.
2. Deadlines finalize on an attempt RPC or an open-page deadline refresh. No scheduled worker closes and grades attempts while all clients are disconnected.
3. Browser Back is intercepted and opens the in-app leave confirmation. Refresh/tab-close use the browser warning. Browser behavior varies, and a browser or process can still close without confirmation.
4. Full screen is browser-controlled and requires a user gesture. Browser chrome and tabs are hidden while it is active, but the app cannot prevent a learner from pressing Escape or switching devices.
5. The staff preview at `/admin/exam-preview?form=<id>` reads the selected saved form and presents a read-only paper rendering with its approved media. It does not start or persist an exam attempt; the public N5 demo preview remains separate.
6. No launch-quality, rights-cleared full mock inventory exists for N1–N4. Current local counts include synthetic QA-coded N5 forms; they are not production content.
7. Do not label a raw practice percentage as an official JLPT pass. Pass celebration remains deferred until an approved scaled-score model is available.

## Before launching paid exams

- Confirm section order, durations, listening failure/recovery policy, candidate number format and finalization policy. The current implementation uses the requested two-minute between-section break with one optional three-minute extension.
- Compare complete forms against rights-cleared paper references and answer sheets.
- Independently review every question, answer key, explanation, audio/script/image mapping and scoring rule.
- Test refresh, offline writes, timeout, duplicate submit, missing media, browser/device limitations and result release.
- Confirm result privacy and leaderboard opt-out behavior against product policy.

## Full-section listening implementation

The learner and selected-form staff preview share `ContinuousAudioPlayer`. Local staff upload the unmodified complete source audio from its question-set page, where the private file is submitted for independent review. A reviewer approves it in that same set; staff can then attach the approved recording to each listening section of a draft form. A form with a listening blueprint slot cannot be validated or published without an approved full recording whose duration fits that slot. New attempts snapshot the approved asset, cue map and recovery policy. Existing published forms and attempts are not rewritten by these changes.

The Docker/Chromium workflow has coverage for synthetic WAV upload, independent approval, assignment, required-audio validation, publication, attempt snapshot, playback, event persistence, answer locking, transition and submission. The local section-flow test also checks early completion, confirmation/cancellation, and the standard break. These checks prove the app workflow in the local browser/database; they do not prove identical behavior through device sleep, operating-system interruptions, long-file network loss, or every mobile/browser decoder.
