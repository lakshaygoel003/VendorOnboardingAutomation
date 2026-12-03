# Vendor Onboarding Automation (Zamp PS-2)

A live, runnable pipeline that takes a vendor submission (web form + documents: text PDFs, scanned
PDFs or phone photos, possibly the wrong document) and decides **approved / pending / rejected** with
visible reasoning, plus a drafted email back to the vendor.

- **Live run view**: every stage streams in as it executes (SSE), with expandable evidence.
- **Dashboard**: history, status, outputs across runs, with click-through to a replay of any run.
- **One-click demo samples** for every edge case, and `npm run test:samples` asserting their outcomes.

## Architecture

```
Browser (React + Vite + Tailwind)            one Render web service
        │  REST + SSE (/api/...)        ┌────────────────────────────────────┐
        └──────────────────────────────▶│ Express (Node 22, TypeScript)      │
                                        │  serves API + built React app      │
                                        │  pipeline: 8 stages → run_events   │──▶ Gemini API (classify/extract, email)
                                        └───────────────┬────────────────────┘
                                                        ▼
                                        Supabase: Postgres tables + private Storage bucket
```

| Path | What |
|---|---|
| `server/src/pipeline.ts` | The 8 stages, in order, each wrapped by `runStage()` |
| `server/src/rules.ts` | **All policy**: countries, tax ID regexes, required docs, thresholds, legal suffixes |
| `server/src/decision.ts` | **The decision**: reasons → approved / pending / rejected |
| `server/src/names.ts` | Company-name normalisation + token-set Dice similarity |
| `server/src/gemini.ts` | Gemini calls: inline base64 docs, JSON schema output, 3-call limit, retries, fallback model |
| `server/src/email.ts` | Vendor email: Gemini draft, template fallback |
| `server/src/stage.ts` / `events.ts` | Stage framework: events persisted to `run_events` and pushed to SSE listeners |
| `server/src/api.ts` | HTTP API |
| `client/src/pages/*` | New submission, Live run / run detail, Dashboard |
| `samples/` | Generator + generated demo documents and form data |
| `supabase/schema.sql` | Tables, seed of existing vendors, storage bucket |

## The pipeline

| # | Stage | How | Outcome |
|---|---|---|---|
| 1 | Intake | Required fields + at least one document | missing → pending with the exact list |
| 2 | Classify + extract | Gemini, one call per document, file sent inline as base64 | doc type, legible, confidence, extracted fields |
| 3 | Completeness | Tax certificate + bank proof required (per country in `rules.ts`) | wrong type → pending ("received an invoice where a tax certificate is required"); illegible / confidence < 0.5 → pending, "send a clearer copy" |
| 4 | Tax ID | Country regex (GSTIN/PAN, EIN, UK VAT, DE VAT) + form vs certificate (normalised) | bad format or mismatch → pending; unknown country → warn |
| 5 | Consistency | Company name: form vs certificate vs bank holder; account number: form vs bank doc | similarity ≥ 0.92 pass, 0.75–0.92 warn, < 0.75 pending |
| 6 | Risk | Against `vendors_existing` | bank account owned by a **different** company → **rejected**; tax ID already registered → pending (duplicate); bank country ≠ company country → warn |
| 7 | Decision | `decision.ts` | any reject → rejected; else any fail → pending; else approved (warnings shown as notes) |
| 8 | Email | Gemini, template fallback | polite email listing exactly what to fix; confirmation if approved |

Every stage emits a `running` event and a final `pass / warn / fail / skipped` event with `details`
(evidence shown in the UI). Each stage is held on screen for at least 400 ms so the live view is watchable.

### Failure handling (never crash the run)
- Gemini: max 3 concurrent calls; 3 tries with exponential backoff on 429/5xx/network errors; then one try on `GEMINI_FALLBACK_MODEL`.
- Retry policy: 5xx / network errors retry the same model (1s, 2s backoff). A **429 on the primary model switches straight to the fallback model** (separate quota) instead of hammering the same full per-minute window; a 429 on the last model waits once for Gemini's suggested `retryDelay` (max 20 s). An exhausted daily quota fails fast.
- If Gemini answers but the document is illegible or low-confidence → pending, "please send a clearer copy" (the vendor can fix that).
- **Service failures are reported as such, never blamed on the document**: an invalid key, an unknown model, Gemini refusing the server's region ("User location is not supported"), or a rate limit / outage that survives the retries and fallback marks the documents `DOC_CHECK_UNAVAILABLE` → pending for **manual review**. (The spec suggested "send a clearer copy" for Gemini failures; asking a vendor to re-send a good document because *our* quota ran out would be wrong, so that wording is kept only for genuinely illegible documents.) The vendor email says the application is under review (no action needed), and the UI shows a banner with the exact cause.
- `GET /health` reports `gemini: {status, model, message}`: checked once at startup and updated by every Gemini call.
- If the email draft fails, a template built from the reasons is used.
- Every stage is wrapped in try/catch and emits a `fail` event with the error instead of throwing. A run left `running` by a server restart is marked pending on startup.

## Setup

### 1. Supabase
1. Create a free Supabase project.
2. Open **SQL editor**, paste all of `supabase/schema.sql`, run it. This creates the tables, seeds 6 existing vendors and creates the private `documents` storage bucket. Re-running it resets everything.
3. From **Project Settings → API** copy the project URL (`https://<ref>.supabase.co`) and the **service role / secret** key.

### 2. Gemini
Get a free API key at Google AI Studio.

### 3. Environment variables (`.env` at the repo root, never committed)

| Variable | Example | Notes |
|---|---|---|
| `GEMINI_API_KEY` | | backend only |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | tried first |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.1-flash-lite` | used once after the primary fails |
| `SUPABASE_URL` | `https://<ref>.supabase.co` | a pasted dashboard link is also accepted and converted |
| `SUPABASE_SERVICE_KEY` | | service role key, backend only |
| `PORT` | `3000` | Render sets this automatically |

See `.env.example`. No secret is ever sent to the browser: the frontend only talks to our own `/api`.

### 4. Run locally
```bash
npm install
npm run dev          # Express on :3000 (tsx watch) + Vite on :5173 (proxies /api)
```
Open http://localhost:5173. Production-style: `npm run build && npm start` → http://localhost:3000.

### Useful scripts
| Command | What |
|---|---|
| `npm run gemini:smoke` | Sends a scanned JPG and a PDF to Gemini and prints the JSON |
| `npm run test:samples` | Runs all six sample cases through the real pipeline and asserts their statuses (~2 min: pauses 8 s between samples to stay under the free-tier per-minute limit; `SAMPLE_PAUSE_MS` overrides) |
| `npm run samples:generate` | Regenerates the sample documents (`samples/generate.mjs`) |

## Deploy (Render, free tier)
- Build command: `npm install --include=dev && npm run build`
- Start command: `npm start`
- Health check path: `/health`
- Environment: the variables above (or use `render.yaml`).

## API
| Method | Path | |
|---|---|---|
| POST | `/api/submissions` | multipart: form fields + `tax_certificate`, `bank_proof`, optional `extra`; optional `parent_submission_id` → `{ runId }` |
| POST | `/api/submissions/bulk` | CSV in `file` (≤ 5 rows, columns = form fields), data-only checks → `{ runs }` |
| GET | `/api/runs?status=&q=` | list |
| GET | `/api/runs/:id` | submission, documents (signed URLs), events, reasons, email, resubmission chain |
| GET | `/api/runs/:id/stream` | SSE: replays stored events, then live ones, ends with `done` |
| GET | `/api/stats` | counts by status, average duration |
| POST | `/api/runs/:id/email-sent` | marks the drafted email as sent (it is never actually sent) |
| GET | `/api/samples` · POST `/api/samples/:name/run` | demo samples |
| GET | `/health` | Render health check; includes Gemini status |

## 5-minute demo script

Start on **New submission**. The right-hand panel has the one-click samples.

1. **Happy path → approved (≈1 min).** Click *Happy path*. "The vendor is Indian, and the tax certificate is a *phone scan*: no OCR library, the image goes to Gemini inline." Watch the stages tick. Open **Document classification**: Gemini read the GSTIN off the scan, with the confidence. Open **Tax ID**: the GSTIN regex that matched, plus the form-vs-certificate check. Open **Consistency**: "Acme Pvt Ltd" and "ACME PRIVATE LIMITED" both normalise to `acme private limited` (score 1.00). The bank account is named "ACME PVT LTD - OPERATIONS", score 0.86, which falls in the warn band, so it's a soft flag and still approved. Show the decision card and the confirmation email.
2. **Wrong document → pending (≈45 s).** Click *Wrong document*. The vendor uploaded an invoice in the tax-certificate slot. Completeness shows *Required: tax registration certificate / Received: invoice*. The email names exactly what was received and what is needed.
3. **Poor scan → pending (≈45 s).** Click *Poor scan*. The bank proof is a blurred, dark, cropped photo. Gemini says `legible: false`, confidence ~10%, and *returns nulls instead of guessing digits* (the prompt forbids inventing characters). The pipeline asks for a clearer copy.
4. **Bank account collision → rejected (≈45 s).** Click *Bank account collision*. Documents are fine, but the account number already belongs to existing vendor *Northwind Supplies* (see **Risk checks**). That's a payment-fraud signal, the only rule class that rejects outright, because a better document can't fix it. The email is neutral and doesn't name the other vendor.
5. **Resubmission → pending, then approved (≈1 min).** Click *Resubmission (first attempt)*: the GSTIN has 14 characters, so the format check fails and it mismatches the certificate. Click **Resubmit with fixes**: the form is prefilled, previous reasons are listed, and documents are reused unless re-uploaded. Add the missing `9` (→ `27AAFCO5566R1Z9`) and submit. The new run is approved and shows the **resubmission chain** and a **diff** (reasons resolved / new / still open). The *Resubmission (corrected)* sample button does the same in one click.
6. **Dashboard (≈30 s).** Stat cards, filters, search, click any row to replay it from stored events. Optionally show **Bulk CSV** with `samples/bulk_example.csv` (data-only checks; one row reuses Northwind's bank account and gets rejected).

## Decisions and assumptions
- **Rejected is reserved for fraud-class signals** (bank account already owned by a different company). Everything a vendor can fix (missing/wrong/illegible document, format, mismatch) is *pending*, so they can resubmit.
- **Duplicate tax ID → pending** (flagged for review), not rejected: it may be the same vendor re-registering.
- **A bank account matching an existing vendor with the same company name** is not a collision (similarity ≥ 0.75); the duplicate-tax-ID check handles that case.
- **Name similarity** is token-set Dice after normalisation (lowercase, strip punctuation, `&`→`and`, legal suffixes mapped: pvt→private, ltd→limited, inc/incorporated, corp/corporation, co/company, llc, gmbh, plc). It's deterministic and easy to explain. Limitation: typos inside a word aren't tolerated, and the shared legal suffix contributes to the score.
- **Happy-path warn**: the spec's example ("Acme Pvt Ltd" vs "ACME PRIVATE LIMITED") scores 1.00 after suffix normalisation, so it *passes*. To still show a soft warn, the sample's bank account holder is "ACME PVT LTD - OPERATIONS" (0.86).
- **Tax ID vs certificate**: compared after uppercasing and stripping spaces/hyphens/dots. For India, a PAN on the certificate matches a GSTIN on the form if it's the embedded PAN (characters 3–12).
- **Documents are matched by classified type, not just upload slot**: if both files are swapped between slots, the requirement is still met. Wrong-type messages refer to what was uploaded in that slot.
- **Email layout is assembled in code**: Gemini returns `{subject, intro, items[], outro}` and the server adds the greeting, one bullet per issue and the sign-off. Asked for a free-text body, the model returned it with no line breaks.
- **Gemini thinking level**: LOW for reading documents, MINIMAL for the email. Gemini 3 models think by default; MINIMAL cut the email draft from ~9 s to ~2 s with no visible quality loss.
- **Warnings don't go into the vendor email**; only items the vendor must act on do. Warnings stay visible to the reviewer.
- **Bank country** comes from the bank document (Gemini's `country`). If unknown, the check is skipped.
- **Resubmission**: unchanged document slots reuse the parent's stored files. The diff compares reason `code`s between the new run and the parent submission's latest run.
- **Bulk CSV** rows have no documents, so they are always pending ("documents missing") unless rejected by a risk check; useful for screening master data quickly.
- **Extra columns**: `runs.email_sent` / `email_sent_at` back the "Mark as sent" flag.
- **SSE** uses an in-process event bus, which is fine for a single Render instance. Multiple instances would need Supabase Realtime or Redis pub/sub. Events are also persisted, so a reconnecting client always gets a full replay.
- **Node 22** (`.node-version`): the spec said Node 20, but Node 20 reached end-of-life in April 2026 and Vite 8 needs ≥ 20.19. Nothing here is Node-22-specific.
- **Sample documents** are generated in Node (pdfkit + sharp) instead of Python, to avoid a second toolchain. All names and numbers in them are fictional.
- Render's free tier sleeps after inactivity: open the app a minute before a demo.
- **Render region matters**: Gemini's API refuses requests from some regions with `400 User location is not supported for the API use`. Create the Render service in a US region (Oregon / Ohio / Virginia). Render can't move an existing service, so create a new one. `GET /health` shows `"gemini": {"status": "ok"}` when it works.
