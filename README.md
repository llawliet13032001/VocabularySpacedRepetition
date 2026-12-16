# Learn IELTS — V4 Multi-user PoC

Fullstack source (Phase 3 Apps Script + Phase 4 GitHub Pages). V4 replaces V3 authentication schema; deploy backend and frontend together. It preserves the existing review token, optimistic locking, atomic review updates, five study modes, topic views and spaced repetition.

## Architecture

The existing `Vocabulary Everyday` workbook is the admin workbook and authentication registry. Its `Users` tab contains:

| A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|
| Username | Password | Role | Spreadsheet ID | Spreadsheet URL | Status | Provisioning Key | Password Set |

Admin row: `admin`, password entered by owner, `ADMIN`, existing workbook ID, existing workbook URL ending `/edit`, `READY`, `ADMIN`, computed YES/NO. Normal users: enter A and B only; the provisioning job populates C:G, and H computes whether B is populated. Use unique usernames matching `[A-Za-z0-9_.-]{1,64}`, case-insensitive. Passwords are exact, case-sensitive text, 1–256 characters. Use a unique strong password that is not used on any other website. Keep registry and all workbooks private. Do not type a formula as a password. Do not share this registry with learners. This is intentionally plaintext password storage per owner preference: anyone who can read the admin workbook or its revisions can see passwords. This is not production authentication.

## Provisioning and Phase 2

The ChatGPT task **IELTS User Provisioning** runs hourly and reads Users A and C:H only, not the passwords. It claims a new user with a unique Provisioning Key and CREATING status, creates a new blank native workbook, records the workbook ID and canonical URL immediately, installs the same 38-column Extent schema, 12 topic views, formulas and Settings (email disabled, no recipients). It verifies the result before marking READY. It never copies Users, existing admin vocabulary, review history or email recipients. No access permissions are granted to learners; access is via the application. The new workbook title is `Vocabulary Everyday - <username> [<Provisioning Key>]` and must not be renamed independently. Existing user mappings must not be reassigned, duplicated or reused. Admin password must be entered before logging in. Disable access by setting Status to DISABLED; leave the mapping intact. Never clear D:G to retry an ambiguous create; CREATING/ERROR need owner inspection. The task is configured remotely, not included as an Apps Script trigger.

The existing vocabulary enrichment task can process the admin workbook and verified READY provisioned workbooks separately. Daily Gmail reminder remains admin-only; new workbooks have email disabled. No additional API subscription is required for this source, but Google/ChatGPT limits apply. First actual provisioning run and live integration still require verification; no test user was created in Drive.

## Deploy backend

1. Open the existing admin Google Sheets → Extensions → Apps Script. Replace the old `Code.gs` and `Auth.gs` with these V4 versions. Remove any obsolete duplicate source files that declare the same functions. Do not run the V3 `setupUsersSheet` or old user generator. The Users tab has already been prepared in the real workbook; do not recreate it.
2. Enable Google Sheets advanced service `Sheets` v4 in Services, and set timezone Asia/Bangkok. `appsscript.json` contains these settings if you choose to edit the manifest. No APP_TOKEN, AUTH_SECRET or PBKDF2 configuration is needed for V4. The old properties may be removed manually if no other deployment depends on them.
3. Deploy → New deployment (or Manage deployments → Edit → New version for the existing Web App). Execute as Me, access Anyone, if allowed by the Google account. Authorize spreadsheet access. The OAuth scope is spreadsheets, not technically restricted to one workbook; application code only accesses the fixed registry and workbook selected from it. Do not expose the spreadsheet to public access. **Disable/archive obsolete public V1–V3 deployments** after verifying V4, as those versions should not remain callable.
4. Copy the Web App URL ending `/exec`. A GET on it returns version 4 and no vocabulary.
5. Test login and list with a unique PoC account. Never put actual credentials in a repository, log, terminal history or screenshot. A session token lasts up to 2 hours (cache may expire earlier); it is held only in browser memory. Changing the registry password, role, status or mapping revokes the session. Screen Code lasts up to 15 minutes, bound to session, workbook, word, mode and snapshot. A submit consumes the code, checks the version, and writes all fields with a batch to the workbook selected server-side. Browser input cannot override the workbook. The code refuses duplicate mappings and checks the provisioned workbook title before reading vocabulary.

## Deploy frontend

1. Edit `docs/config.js`: set `API_ENDPOINT` to your V4 Apps Script `/exec` URL. It is public configuration, not a secret. Leave passwords and session tokens out of source. The login page only requests username/password; learners do not enter an API URL or spreadsheet ID.
2. Push `docs/` to a GitHub repository and enable GitHub Pages from the chosen branch `/docs`. Open the Pages HTTPS URL. There is no user-facing demo bypass button in V4. The local demo can be invoked by automated browser tests but never accesses or updates real data.
3. Verify CORS, deployed permissions, successful login, add word, enrichment, review update and double submit. Test both admin and a normal account; each must only see its own word list and dashboard. To test isolation, attempt to override `_bookId` and `spreadsheetId` in a request and verify the data is still from the authenticated user's workbook. Disable the test user when finished.

## Limits and security

Plaintext credentials are insecure if the admin sheet is shared, exported, compromised or logged. Use a dedicated password, HTTPS, private Drive permissions and restrict admin editor access. The service executes with the owner's Sheets privileges, so the server-side mapping and registry integrity are essential. Regular users cannot use the app to edit Users or create new accounts. Global login rate limit is 30 attempts/5 minutes; malicious requests can exhaust it. Session state is cache-backed and can be evicted. LockService coordinates the Apps Script backend only, not direct edits to Google Sheets or Scheduled Tasks. Review history remains aggregated per word. This package has no live deployment yet.

## Local checks

```bash
node --test tests/backend.test.cjs tests/auth.test.cjs
# Optional, requires Playwright and Chromium
python tests/browser_smoke.py
```

24/24 Node tests passed; mobile demo smoke test passed. These tests use local mocks and do not read/write Google Drive. They do not certify production security, live CORS, Apps Script permissions, or the future provisioning run.

## V5 study sessions (staged change)
Deploy V5 backend and frontend together; retire old public deployments. On first study load, backend lazily adds AM (`Study Session ID`) to the authenticated workbook, without moving A:AL. A daily batch replaces claims for selected words only; single-word practice claims one row. Review uses the stored claim plus review count, atomically clears AM and updates progress. UI advances immediately and serializes pending writes, waits before reload/logout, and displays failures without automatic replay. Closing the page can lose unsent reviews; browser warns while pending. Direct spreadsheet editors and external jobs are outside Apps Script locks; they must preserve AM and avoid changing row positions during claims/reviews. Existing provisioning can create 38 columns; V5 adds AM on first study. Do not deploy the frontend against V4. Local V4 test results above do not certify V5.

### CEFR vocabulary difficulty
Extent AN (40) `CEFR Level` is separate from mastery L0–L5; accepted labels A2/B1/B2/C1/C2, blank when unclassified. Topic views use K (11) derived from Extent AN, never manually duplicate data. API returns `cefrLevel` and FE displays it without a separate request. Keep A:AN positional contract intact; schema sync must not remove/reorder required columns without a coordinated API migration. Legacy 38/39-column workbooks remain readable with null CEFR until migrated.
