# Testing and QA record

**Environment:** Docker-local Supabase; optimized Next.js app container on port 3002. No database reset performed.

## Current checks

| Check | Result |
|---|---|
| `npm run typecheck` | Passed; production Docker build also completed TypeScript |
| `npm run test:unit` | 27 passed |
| `npm run supabase:test` | 186 assertions passed across 9 SQL test files |
| `npm run supabase:audit` | 43/43 expected tables present in local Docker schema; table presence only |
| `npx supabase migration list` | Local migration history matches through `202611280061` |
| `npm run supabase:content-audit` | 0 published forms for N1–N4; 72 N5 including 71 QA-coded forms; expected exit 1 because N1–N4 are below target |
| Targeted ESLint on changed source/test files | 0 errors; 4 native-image warnings |
| Docker production build and health check | Passed; app healthy at `127.0.0.1:3002` |
| Full Playwright suite, one worker, against production container | 34 passed |

The Docker production build compiled Next.js 16.4.6, completed TypeScript, generated all application routes and reported no build error. A Docker clean `npm ci` reported 0 dependency vulnerabilities; npm emitted peer/deprecation warnings.

## Browser coverage

The 34-test Playwright suite covers public page accessibility in English/Bangla at desktop/mobile, homepage/hero, public level guides, free sample booklet and answer sheet, Google/email account form behavior, local student sign-in/sign-out, admin TOTP, staff navigation, content authoring/import/review/publication, paginated Question Bank search, private asset inventory and preview, safe media linking/unlinking, selected-form paper preview, premium access lock, candidate preparation, answer persistence/retry, listening and results. The listening scenario uploads a whole WAV, reviews it in a separate staff account, assigns the approved file, rejects validation without a recording, publishes the configured forms, preloads and starts the student player, checks the hidden native controls and continuous playback, and confirms the automatic post-listening transition and submission. During an active attempt it also verifies browser Back confirmation, the browser `beforeunload` event, and confirmed sign-out. The payment journey submits a local simulated checkout, approves it through the staff UI, and checks the verified payment and active entitlement in local Supabase. It does not cover every action, form field, permission branch, failure mode or route.

The content workflow E2E creates QA records and frozen N5 forms in the local database. These records are intentionally retained; the suite does not reset the database. A read-only local query found 72 published N5 forms, 71 with `N5-PHASE*` QA codes. They must not be counted as reviewed production content. `/dev/test-accounts` lists both the subscribed demo learner and a separate no-entitlement learner used for free-versus-premium checks. Payment verification adds a simulated payment/entitlement to the subscribed demo learner; no real provider or money is involved.

The full E2E output includes a PostgreSQL rejection stating that published/frozen forms are immutable. This is the expected result of the immutability guard assertion; the test passed and the frozen record was not changed.

## Commands

```powershell
npm run typecheck
npm run test:unit
npm run supabase:test
npm run supabase:audit
npm run supabase:content-audit
npm run lint
$env:LOCAL_DEMO_ACCOUNTS_ENABLED='true'
$env:LOCAL_DEMO_PUBLIC_TUNNEL_ENABLED='true'
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:3002'
npx playwright test --workers=1
```

## Remaining QA

- Add malformed/oversize/duplicate CSV/XLSX and ZIP traversal/zip-bomb cases; test asset upload rollback and storage failures.
- Exercise admin and reviewer route/action matrices, role mutation, support states, payments/entitlements, audit logs, reports and privacy export/deletion.
- Test attempt timers, breaks, disconnected finalization, listening failure recovery, lost connection, duplicate submit, beforeunload/history behavior across browsers, fullscreen denial, Japanese/furigana and screen readers.
- Listening hardware coverage still needs at least Chromium/Firefox/Safari on desktop/mobile, browser autoplay policy variation, device sleep/resume, OS audio interruption and network loss/reconnect. Current continuous-playback E2E uses Chromium with a five-second synthetic WAV and verifies a listening answer saves while playback advances; it does not prove an uninterrupted real hall experience on every device or with long source recordings.
- Perform a real backup/restore drill against disposable local data, then test the public launch build using staging credentials and owner-approved rights-cleared forms.
