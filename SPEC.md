# Vendor Onboarding Automation (Zamp PS-2): Build Spec

## Goal
Build a LIVE, RUNNABLE automated process (not a mockup). Input: a vendor submission (web form + uploaded documents, which may be text PDFs, scanned PDFs, or photos/images, and may be the WRONG document). Output: a status of approved / pending / rejected with visible reasoning, plus a drafted email back to the vendor for anything not approved. A reviewer will use a live run view (each stage visible as it executes) and a dashboard (history, status, outputs across runs). I have about 2 hours total, so prioritise a working end-to-end flow over polish. Keep the code simple and readable, because I must explain every decision live in an interview.

## Hard constraints
- Zero cost: free tiers only.
- Single deployable service on Render free tier (Express serves the API and the built React app). Must read PORT from env. Expose GET /health.
- Database + file storage: Supabase (cloud project) via @supabase/supabase-js using the service role key, backend only.
- LLM: Google Gemini API free tier via the official @google/genai SDK (check the current SDK docs before writing the code). Model name from env GEMINI_MODEL. Documents are sent inline as base64 (PDF or image) so scanned files work with no OCR library. Use JSON output with a response schema.
- Free-tier rate limits: max ~3 concurrent Gemini calls, retry with exponential backoff on 429/5xx (3 tries), and ALWAYS degrade gracefully (see Fallbacks). The pipeline must never crash because the LLM failed.
- Never expose secrets to the frontend. Provide .env.example. Git-ignore .env.

## Stack
- Backend: Node 20 + TypeScript + Express, multer (memory storage, 10MB limit), SSE for live run events.
- Frontend: React + Vite + Tailwind. Build output copied to server/public and served by Express. A single "npm run build" builds everything, "npm start" runs the compiled server. Make sure build-time dependencies work on Render (build command is: npm install --include=dev && npm run build).
- Single repo, structure: /server, /client, /samples, /supabase/schema.sql, README.md.

## Data model (generate supabase/schema.sql; I will run it in the Supabase SQL editor)
- vendors_existing: id, company_name, country, tax_id, bank_account_number, bank_account_holder, created_at. (Master data of already-approved vendors, used for duplicate/fraud checks. Seed ~6 rows via the same SQL file.)
- submissions: id, created_at, company_name, country, tax_id, contact_email, bank_name, bank_account_holder, bank_account_number, parent_submission_id (nullable, for resubmissions), source ('form' | 'csv').
- documents: id, submission_id, storage_path, original_filename, mime_type, doc_role ('tax_certificate' | 'bank_proof' | 'other'), classified_type, legible (bool), confidence (numeric), extracted (jsonb).
- runs: id, submission_id, status ('running'|'approved'|'pending'|'rejected'), decision_summary, reasons (jsonb), email_subject, email_body, started_at, finished_at.
- run_events: id, run_id, seq, stage, status ('running'|'pass'|'warn'|'fail'|'skipped'), message, details (jsonb), created_at.
All access goes through the backend with the service role key.

## Pipeline (each stage emits run_events, persisted to the DB AND streamed over SSE as it starts and finishes; add a ~400ms minimum visible delay per stage so the live view is watchable)
1. INTAKE: validate required form fields (company name, country, tax ID, contact email, bank holder, account number, and at least one uploaded document). Missing fields -> pending with a specific list.
2. DOCUMENT CLASSIFY + EXTRACT (Gemini, one call per document): returns JSON {doc_type: 'tax_certificate'|'bank_letter'|'cancelled_cheque'|'incorporation_certificate'|'invoice'|'id_document'|'other', legible: boolean, confidence: 0-1, extracted: {company_name, tax_id, tax_id_type, account_holder, account_number, bank_name, country, issue_date}, notes}. The prompt must say: only extract what is visibly present, use null when unsure, never guess or invent digits.
3. DOCUMENT COMPLETENESS: per-country required docs from rules.ts (tax certificate + bank proof for all). If a required type is missing or the uploaded doc type is wrong (for example an invoice uploaded as a tax certificate) -> pending, and say exactly which document type was received vs needed. If legible=false or confidence < 0.5 -> pending, asking for a clearer copy.
4. TAX ID VALIDATION (deterministic): regex per country in rules.ts. India GSTIN: ^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$ (also accept PAN ^[A-Z]{5}[0-9]{4}[A-Z]$ as a separate type); US EIN: ^\d{2}-\d{7}$; UK VAT: ^GB(\d{9}|\d{12})$; Germany VAT: ^DE\d{9}$. Unknown country -> warn, manual review. Also compare the form tax ID with the tax ID extracted from the document (normalised: uppercase, strip spaces/hyphens); mismatch -> pending.
5. CROSS-FIELD CONSISTENCY (deterministic, explainable): compare company name across form vs tax certificate vs bank account holder. Normalise (lowercase, strip punctuation, map legal suffixes: pvt/private, ltd/limited, llc, inc/incorporated, corp/corporation, co/company, gmbh) then compute token-set similarity (Dice or Jaro-Winkler). Thresholds in rules.ts: >=0.92 pass, 0.75-0.92 warn (soft flag, still allowed), <0.75 fail (pending, ask vendor to explain or provide proof). Show the similarity score and both normalised strings in the details. Also check bank account number: form vs bank document.
6. RISK CHECKS (deterministic): (a) the bank account number already exists in vendors_existing under a DIFFERENT company name -> REJECTED (potential payment fraud) with reason; (b) tax ID already exists in vendors_existing -> duplicate, flag; (c) bank country inconsistent with company country -> warn.
7. DECISION: rejected if any rejection-class rule fired (bank account collision with a different entity); else pending if any fail/missing item; else approved (include warnings in the notes). Produce a reasons list: each reason has {code, severity, message, stage}. The rules live in ONE readable file server/rules.ts and the decision logic in ONE file server/decision.ts with comments.
8. VENDOR EMAIL (Gemini text call, with a deterministic template fallback): for pending/rejected, draft a short, polite email listing exactly what is wrong/missing and what to send. For approved, a short confirmation. Store subject/body on the run. Do NOT actually send email; display it with a "Copy" button and a "Mark as sent" button that sets a flag.

RESUBMISSION: a "Resubmit" action on a pending run opens the form prefilled with parent_submission_id set. The new run links to the parent, and the run detail view shows a diff (which reasons were resolved or are new) and the chain of runs.

## Fallbacks (important for the live demo)
- Gemini failure/429 after retries on a document: mark that doc as 'unreadable', the stage becomes warn/fail, and the decision becomes pending with "we couldn't read the document, please send a clearer copy". The run still completes.
- Email draft failure: use a template built from the reasons.
- Each stage is wrapped in try/catch and emits a fail event with the error message rather than throwing.

## API
- POST /api/submissions (multipart: fields + files tax_certificate, bank_proof, optional extra) -> creates submission, starts a run asynchronously, returns {runId}.
- POST /api/submissions/bulk (CSV upload; columns = form fields; no documents; runs only the data-only stages and flags "documents missing"; limit 5 rows per upload).
- GET /api/runs/:id/stream (SSE: replays past events then streams new ones, ends when the run finishes).
- GET /api/runs (list with filters by status) and GET /api/runs/:id (full detail: submission, documents with signed URLs, events, reasons, email, parent/children).
- GET /api/stats (counts by status, average duration).
- POST /api/runs/:id/email-sent.
- POST /api/samples/:name/run (loads a preloaded sample submission from /samples and runs it, so the demo is one click each).
- GET /health.

## UI (clean, modern, intuitive; the UI is graded)
Layout: left sidebar or top nav with "New submission", "Live run", "Dashboard". Tailwind, consistent spacing, status badges (green approved, amber pending, red rejected), clear empty and loading states, fully responsive.
1. NEW SUBMISSION page: a form with file inputs (tax certificate, bank proof) with previews, plus a "Quick demo samples" panel of one-click buttons: Happy path, Wrong document, Poor scan, Bank account collision, Resubmission. Also a CSV bulk-upload tab.
2. LIVE RUN page (opens after submit): a vertical stage timeline where each stage shows a spinner -> pass/warn/fail icon, its message, and expandable details (for example extracted fields vs form values side by side with mismatches highlighted, similarity scores, regex used). Next to it, a document preview. At the end a prominent decision card (status + reasons list) and the drafted email with Copy / Mark as sent.
3. DASHBOARD: stat cards (total, approved, pending, rejected, avg time), a runs table (vendor, country, status badge, time, number of flags) with a status filter and search, and click-through to the run detail (same view as the live run, replayed from stored events, including the parent/child resubmission chain).

## Sample data (generate with scripts in /samples; I need real-looking files for the demo)
Write a script (Node or Python, whichever installs fastest) that generates fake but realistic documents as PDFs and images: tax certificates, bank letters/cancelled cheques, and one invoice. For "scanned" versions, rasterise a generated page and apply slight rotation, noise and blur so it looks like a phone scan, then save as both PDF and JPG. Create these sample cases, each with a form-data JSON and files:
- happy_path: India vendor, valid GSTIN, tax certificate says "ACME PRIVATE LIMITED" while the form says "Acme Pvt Ltd" (a near-match -> soft warn, still approved), a matching bank letter. The tax certificate is a scanned image.
- wrong_document: the vendor uploads an INVOICE in place of the tax certificate -> pending, email names the document received vs needed.
- poor_scan: a heavily blurred/dark/cropped bank proof -> low confidence -> pending, asks for a clearer copy.
- bank_collision: a new vendor "Zenith Traders" submits a bank account number that already belongs to existing vendor "Northwind Supplies" -> REJECTED with a fraud-risk reason.
- resubmission: first run is pending (the wrong tax ID format, for example a 14-character GSTIN), and a second sample resubmits it with the corrected ID and a parent link -> approved, with the diff view.
Also include a tests script (npm run test:samples) that runs all five through the pipeline and asserts the expected statuses.

## Build order (commit after each step)
1. Scaffold the repo, Express + Vite, /health, serving the built client, and the Render-compatible scripts. Tell me when it's ready to deploy, because I will deploy a hello-world to Render at this point.
2. schema.sql + Supabase client + the stage framework with run_events and SSE.
3. Gemini classify/extract + all deterministic stages + decision + email.
4. Sample generator + test:samples passing.
5. UI: new submission, live run, dashboard, run detail, resubmission.
6. README: setup, env vars, how to run locally, and a 5-minute demo script (happy path, then each edge case, with what to say).
Prefer boring, working code over clever code. If something is ambiguous, decide and note it in the README.


## Updates
- Try GEMINI_MODEL first. On 429/5xx after retries, retry once with GEMINI_FALLBACK_MODEL.
- The vendor email uses Gemini, with a template fallback.
- Max 3 concurrent Gemini calls.
- First, write a small script that sends one scanned image and one PDF to Gemini and prints the JSON, to confirm the model reads them.
- This repo is public. Never commit secrets. Read all config from .env.