// The onboarding pipeline: 8 stages, each run through runStage() (live events + never crashes).
//
//   1 intake        required form fields + at least one document
//   2 classify      Gemini: what is each document, is it legible, what does it say
//   3 completeness  are the required document types present and readable
//   4 tax_id        tax ID format per country (regex) + form vs certificate
//   5 consistency   company name / account holder / account number across form and documents
//   6 risk          bank account collision (fraud), duplicate tax ID, bank country
//   7 decision      rules -> approved / pending / rejected   (decision.ts)
//   8 email         vendor email draft (Gemini, template fallback)
import { supabase, must, downloadFile } from "./db.js";
import { RunEmitter } from "./events.js";
import { runStage, type StageResult } from "./stage.js";
import { classifyDocument, emptyExtracted, errorMessage, isServiceError, serviceErrorHint } from "./gemini.js";
import {
  DEFAULT_REQUIRED_DOCS,
  DOC_TYPE_LABELS,
  MIN_DOC_CONFIDENCE,
  REQUIRED_FIELDS,
  findCountry,
  normaliseAccount,
  normaliseTaxId,
  type DocRequirement,
} from "./rules.js";
import { compareNames, nameSimilarity } from "./names.js";
import { decide } from "./decision.js";
import { draftVendorEmail, templateEmail, type EmailDraft } from "./email.js";
import type { DocumentRow, Reason, Submission } from "./types.js";
import { NAME_MATCH } from "./rules.js";

/** Creates a run row and starts the pipeline in the background. Returns the run id immediately. */
export async function startRun(submissionId: string): Promise<string> {
  const run = must(await supabase.from("runs").insert({ submission_id: submissionId, status: "running" }).select("id").single(), "create run") as { id: string };
  const runId = run.id;
  runPipeline(runId, submissionId).catch(async (err) => {
    // Last line of defence: the run must always finish.
    console.error("Pipeline crashed:", err);
    await supabase
      .from("runs")
      .update({ status: "pending", decision_summary: `Pipeline error: ${errorMessage(err)}. Manual review needed.`, finished_at: new Date().toISOString() })
      .eq("id", runId);
    new RunEmitter(runId).done("pending");
  });
  return runId;
}

const isUsable = (d: DocumentRow) =>
  d.classified_type !== "unreadable" && d.legible === true && Number(d.confidence ?? 0) >= MIN_DOC_CONFIDENCE;

async function runPipeline(runId: string, submissionId: string): Promise<void> {
  const emitter = new RunEmitter(runId);
  const reasons: Reason[] = [];
  const submission = must(await supabase.from("submissions").select("*").eq("id", submissionId).single(), "load submission") as Submission;
  let docs = must(await supabase.from("documents").select("*").eq("submission_id", submissionId), "load documents") as DocumentRow[];
  const dataOnly = submission.source === "csv";

  // ---- 1. INTAKE --------------------------------------------------------------------------
  await runStage(emitter, "intake", "Checking required fields and uploads", reasons, async () => {
    const fields = REQUIRED_FIELDS.map((f) => {
      const value = (submission as unknown as Record<string, string | null>)[f.key];
      return { key: f.key, label: f.label, value: value ?? null, ok: Boolean(value && String(value).trim()) };
    });
    const missing = fields.filter((f) => !f.ok);
    const stageReasons: Reason[] = missing.map((f) => ({
      code: `FIELD_MISSING_${f.key.toUpperCase()}`,
      severity: "fail",
      message: `${f.label} is missing from the form.`,
      stage: "intake",
    }));
    const emailOk = !submission.contact_email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submission.contact_email);
    if (!emailOk) stageReasons.push({ code: "FIELD_INVALID_CONTACT_EMAIL", severity: "fail", message: "The contact email address is not valid.", stage: "intake" });
    if (docs.length === 0) {
      stageReasons.push({
        code: "DOCS_MISSING",
        severity: "fail",
        message: "No documents were provided: please send your tax registration certificate and a bank proof (bank letter or cancelled cheque).",
        stage: "intake",
      });
    }
    const documents = docs.map((d) => ({ role: d.doc_role, filename: d.original_filename, mime: d.mime_type }));
    return {
      status: stageReasons.length ? "fail" : "pass",
      message: stageReasons.length
        ? `${stageReasons.length} problem${stageReasons.length > 1 ? "s" : ""} with the submission: ${stageReasons.map((r) => r.message).join(" ")}`
        : `All ${fields.length} required fields present, ${docs.length} document${docs.length > 1 ? "s" : ""} uploaded.`,
      details: { fields, documents, source: submission.source },
      reasons: stageReasons,
    };
  });

  // ---- 2. CLASSIFY + EXTRACT (Gemini, one call per document, max 3 in parallel) ---------------
  await runStage(emitter, "classify", dataOnly || docs.length === 0 ? "No documents to read" : `Reading ${docs.length} document(s) with Gemini`, reasons, async () => {
    if (docs.length === 0) return { status: "skipped", message: dataOnly ? "Bulk CSV row: data-only checks, no documents." : "No documents uploaded." };
    docs = await Promise.all(docs.map(classifyOne));
    const unreadable = docs.filter((d) => d.classified_type === "unreadable");
    const summary = docs
      .map((d) => `${d.original_filename}: ${DOC_TYPE_LABELS[d.classified_type ?? "other"]} (${Math.round(Number(d.confidence ?? 0) * 100)}%)`)
      .join("; ");
    const serviceError = docs.find((d) => d.extracted?.service_error);
    return {
      status: serviceError ? "fail" : unreadable.length ? "warn" : "pass",
      message: serviceError
        ? `Gemini is unavailable, so documents could not be read automatically. ${serviceError.extracted?.notes?.replace(/^Document service unavailable: /, "")}`
        : unreadable.length
          ? `Could not read ${unreadable.length} document(s). ${summary}`
          : summary,
      details: {
        documents: docs.map((d) => ({
          id: d.id,
          role: d.doc_role,
          filename: d.original_filename,
          doc_type: d.classified_type,
          legible: d.legible,
          confidence: d.confidence,
          extracted: d.extracted,
        })),
      },
    };
  });

  const usable = docs.filter(isUsable);
  const taxDoc = pickDoc(usable, "tax_certificate", ["tax_certificate"]);
  const bankDoc = pickDoc(usable, "bank_proof", ["bank_letter", "cancelled_cheque"]);
  const country = findCountry(submission.country);

  // ---- 3. DOCUMENT COMPLETENESS -------------------------------------------------------------
  await runStage(emitter, "completeness", "Checking required document types", reasons, async () => {
    if (docs.length === 0) return { status: "skipped", message: "No documents to check (already flagged at intake)." };
    const required = country?.requiredDocs ?? DEFAULT_REQUIRED_DOCS;
    const checks = required.map((req) => checkRequirement(req, docs));
    const stageReasons = checks.flatMap((c) => (c.reason ? [c.reason] : []));
    return {
      status: stageReasons.length ? "fail" : "pass",
      message: stageReasons.length ? stageReasons.map((r) => r.message).join(" ") : `All required documents received: ${required.map((r) => r.label).join(", ")}.`,
      details: { country: country?.name ?? submission.country, requirements: checks.map(({ reason: _r, ...c }) => c) },
      reasons: stageReasons,
    };
  });

  // ---- 4. TAX ID VALIDATION -----------------------------------------------------------------
  await runStage(emitter, "tax_id", "Validating tax ID format and matching certificate", reasons, async () => {
    const input = submission.tax_id ?? "";
    const normalised = normaliseTaxId(input);
    if (!normalised) return { status: "skipped", message: "No tax ID provided (already flagged at intake)." };
    const stageReasons: Reason[] = [];
    let matchedType: string | null = null;
    const patterns = (country?.taxIdPatterns ?? []).map((p) => {
      const matched = p.regex.test(normalised) || p.regex.test(input.trim().toUpperCase());
      if (matched && !matchedType) matchedType = p.type;
      return { type: p.type, regex: p.regex.source, example: p.example, matched };
    });

    if (!country) {
      stageReasons.push({
        code: "TAX_ID_COUNTRY_UNKNOWN",
        severity: "warn",
        message: `No tax ID rules for country "${submission.country}"; tax ID needs manual review.`,
        stage: "tax_id",
      });
    } else if (!matchedType) {
      stageReasons.push({
        code: "TAX_ID_FORMAT",
        severity: "fail",
        message: `The tax ID "${input}" is not a valid ${country.taxIdPatterns.map((p) => p.type).join(" or ")} for ${country.name} (expected a format like ${country.taxIdPatterns[0].example}).`,
        stage: "tax_id",
      });
    }

    // Form tax ID vs the one printed on the tax certificate.
    const docTaxId = taxDoc?.extracted?.tax_id ?? null;
    const docNormalised = normaliseTaxId(docTaxId);
    let documentMatch: "match" | "mismatch" | "not_found" | "no_document" = "no_document";
    if (taxDoc) {
      if (!docNormalised) {
        documentMatch = "not_found";
        stageReasons.push({ code: "TAX_ID_NOT_ON_DOC", severity: "warn", message: "Could not find a tax ID on the tax certificate to compare with.", stage: "tax_id" });
      } else if (docNormalised === normalised || panInsideGstin(normalised, docNormalised)) {
        documentMatch = "match";
      } else {
        documentMatch = "mismatch";
        stageReasons.push({
          code: "TAX_ID_MISMATCH",
          severity: "fail",
          message: `The tax ID on the form (${input}) does not match the tax certificate (${docTaxId}).`,
          stage: "tax_id",
        });
      }
    }

    const worst = worstSeverity(stageReasons);
    return {
      status: worst === "fail" ? "fail" : worst === "warn" ? "warn" : "pass",
      message: stageReasons.length
        ? stageReasons.map((r) => r.message).join(" ")
        : `Valid ${matchedType} for ${country?.name}${documentMatch === "match" ? ", matches the tax certificate" : ""}.`,
      details: { country: country?.name ?? submission.country, input, normalised, patterns, matchedType, document: { tax_id: docTaxId, normalised: docNormalised || null, result: documentMatch } },
      reasons: stageReasons,
    };
  });

  // ---- 5. CROSS-FIELD CONSISTENCY -----------------------------------------------------------
  await runStage(emitter, "consistency", "Comparing names and account numbers across form and documents", reasons, async () => {
    const stageReasons: Reason[] = [];
    const comparisons: Array<ReturnType<typeof compareNames> & { label: string; aLabel: string; bLabel: string }> = [];

    const addName = (label: string, aLabel: string, a: string | null | undefined, bLabel: string, b: string | null | undefined, code: string, what: string) => {
      if (!a || !b) return;
      const c = compareNames(a, b);
      comparisons.push({ ...c, label, aLabel, bLabel });
      if (c.level === "fail") {
        stageReasons.push({ code: `NAME_MISMATCH_${code}`, severity: "fail", message: `${what} ("${b}") does not match the company name "${a}". Please explain the difference or provide proof that they are the same entity.`, stage: "consistency" });
      } else if (c.level === "warn") {
        stageReasons.push({ code: `NAME_NEAR_MATCH_${code}`, severity: "warn", message: `${what} ("${b}") is a near match to "${a}" (similarity ${c.score.toFixed(2)}).`, stage: "consistency" });
      }
    };

    addName("Company name: form vs tax certificate", "Form", submission.company_name, "Tax certificate", taxDoc?.extracted?.company_name, "TAX_CERT", "The company name on the tax certificate");
    addName("Company name vs bank account holder (form)", "Company name", submission.company_name, "Account holder", submission.bank_account_holder, "BANK_HOLDER", "The bank account holder on the form");
    addName("Account holder: form vs bank document", "Form", submission.bank_account_holder, "Bank document", bankDoc?.extracted?.account_holder, "BANK_DOC", "The account holder on the bank document");

    // Account number: form vs bank document.
    const formAcc = normaliseAccount(submission.bank_account_number);
    const docAcc = normaliseAccount(bankDoc?.extracted?.account_number);
    let account: { form: string | null; document: string | null; result: string } = { form: submission.bank_account_number ?? null, document: bankDoc?.extracted?.account_number ?? null, result: "no_document" };
    if (bankDoc && formAcc) {
      if (!docAcc) {
        account.result = "not_found";
        stageReasons.push({ code: "ACCOUNT_NOT_ON_DOC", severity: "warn", message: "Could not read an account number on the bank document to compare with.", stage: "consistency" });
      } else if (docAcc === formAcc) {
        account.result = "match";
      } else {
        account.result = "mismatch";
        stageReasons.push({ code: "ACCOUNT_MISMATCH", severity: "fail", message: `The bank account number on the form (${submission.bank_account_number}) does not match the bank document (${bankDoc.extracted?.account_number}).`, stage: "consistency" });
      }
    }

    // Side-by-side table for the UI.
    const fields = [
      { field: "Company name", form: submission.company_name, taxCertificate: taxDoc?.extracted?.company_name ?? null, bankDocument: null },
      { field: "Tax ID", form: submission.tax_id, taxCertificate: taxDoc?.extracted?.tax_id ?? null, bankDocument: null },
      { field: "Account holder", form: submission.bank_account_holder, taxCertificate: null, bankDocument: bankDoc?.extracted?.account_holder ?? null },
      { field: "Account number", form: submission.bank_account_number, taxCertificate: null, bankDocument: bankDoc?.extracted?.account_number ?? null },
      { field: "Bank name", form: submission.bank_name, taxCertificate: null, bankDocument: bankDoc?.extracted?.bank_name ?? null },
      { field: "Country", form: submission.country, taxCertificate: taxDoc?.extracted?.country ?? null, bankDocument: bankDoc?.extracted?.country ?? null },
    ];

    if (comparisons.length === 0 && account.result === "no_document") {
      return { status: "skipped", message: "Nothing to compare.", details: { fields, comparisons, account } };
    }
    const worst = worstSeverity(stageReasons);
    const scoreText = comparisons.map((c) => `${c.label}: ${c.score.toFixed(2)}`).join("; ");
    return {
      status: worst === "fail" ? "fail" : worst === "warn" ? "warn" : "pass",
      message: stageReasons.length ? stageReasons.map((r) => r.message).join(" ") : `Names and account number are consistent. ${scoreText}`,
      details: { fields, comparisons, account, thresholds: NAME_MATCH },
      reasons: stageReasons,
    };
  });

  // ---- 6. RISK CHECKS -----------------------------------------------------------------------
  await runStage(emitter, "risk", "Checking against existing vendor master data", reasons, async () => {
    const existing = must(await supabase.from("vendors_existing").select("*"), "load vendors_existing") as Array<{
      id: number;
      company_name: string;
      country: string;
      tax_id: string;
      bank_account_number: string;
    }>;
    const stageReasons: Reason[] = [];
    const checks: Array<{ name: string; result: "pass" | "warn" | "fail" | "skipped"; message: string; existingVendor?: string }> = [];

    // (a) Bank account already used by a DIFFERENT company -> reject (payment fraud risk).
    const acc = normaliseAccount(submission.bank_account_number);
    const accHit = acc ? existing.find((v) => normaliseAccount(v.bank_account_number) === acc) : undefined;
    if (!acc) checks.push({ name: "Bank account collision", result: "skipped", message: "No account number." });
    else if (accHit && nameSimilarity(accHit.company_name, submission.company_name) < NAME_MATCH.warn) {
      stageReasons.push({
        code: "BANK_ACCOUNT_COLLISION",
        severity: "reject",
        message: "The bank account provided is already registered to a different vendor on our records (potential payment fraud risk).",
        stage: "risk",
      });
      checks.push({ name: "Bank account collision", result: "fail", message: `Account already belongs to existing vendor "${accHit.company_name}".`, existingVendor: accHit.company_name });
    } else if (accHit) {
      checks.push({ name: "Bank account collision", result: "pass", message: `Account belongs to the same company already on file ("${accHit.company_name}").`, existingVendor: accHit.company_name });
    } else checks.push({ name: "Bank account collision", result: "pass", message: "Account not used by any existing vendor." });

    // (b) Tax ID already registered -> duplicate vendor, flag for review (pending).
    const tax = normaliseTaxId(submission.tax_id);
    const taxHit = tax ? existing.find((v) => normaliseTaxId(v.tax_id) === tax) : undefined;
    if (!tax) checks.push({ name: "Duplicate tax ID", result: "skipped", message: "No tax ID." });
    else if (taxHit) {
      stageReasons.push({ code: "DUPLICATE_TAX_ID", severity: "fail", message: "A vendor with this tax ID is already registered with us; this looks like a duplicate onboarding and needs review.", stage: "risk" });
      checks.push({ name: "Duplicate tax ID", result: "fail", message: `Tax ID already registered to "${taxHit.company_name}".`, existingVendor: taxHit.company_name });
    } else checks.push({ name: "Duplicate tax ID", result: "pass", message: "Tax ID not found among existing vendors." });

    // (c) Bank country (from the bank document) vs company country -> warn only.
    const bankCountry = findCountry(bankDoc?.extracted?.country);
    if (!bankDoc || !bankCountry || !country) {
      checks.push({ name: "Bank country", result: "skipped", message: "Bank country not available from documents." });
    } else if (bankCountry.name !== country.name) {
      stageReasons.push({ code: "BANK_COUNTRY_MISMATCH", severity: "warn", message: `The bank account is in ${bankCountry.name} but the company is registered in ${country.name}.`, stage: "risk" });
      checks.push({ name: "Bank country", result: "warn", message: `Bank in ${bankCountry.name}, company in ${country.name}.` });
    } else checks.push({ name: "Bank country", result: "pass", message: `Bank and company both in ${country.name}.` });

    const worst = worstSeverity(stageReasons);
    return {
      status: worst === "reject" || worst === "fail" ? "fail" : worst === "warn" ? "warn" : "pass",
      message: checks.map((c) => `${c.name}: ${c.message}`).join(" "),
      details: { checks },
      reasons: stageReasons,
    };
  });

  // ---- 7. DECISION --------------------------------------------------------------------------
  let decision = decide(reasons);
  await runStage(emitter, "decision", "Applying decision rules", [], async () => {
    decision = decide(reasons);
    return {
      status: decision.status === "approved" ? (reasons.length ? "warn" : "pass") : "fail",
      message: decision.summary,
      details: { status: decision.status, summary: decision.summary, allReasons: reasons },
    };
  });

  // ---- 8. VENDOR EMAIL ----------------------------------------------------------------------
  let email: EmailDraft = { ...templateEmail(decision.status, submission, reasons), source: "template" };
  await runStage(emitter, "email", "Drafting email to the vendor", [], async () => {
    email = await draftVendorEmail(decision.status, submission, reasons);
    return {
      status: email.source === "gemini" ? "pass" : "warn",
      message: email.source === "gemini" ? `Drafted with ${email.model}.` : `Gemini unavailable, used the template (${email.error}).`,
      details: { subject: email.subject, source: email.source, model: email.model ?? null },
    };
  });

  await supabase
    .from("runs")
    .update({
      status: decision.status,
      decision_summary: decision.summary,
      reasons,
      email_subject: email.subject,
      email_body: email.body,
      finished_at: new Date().toISOString(),
    })
    .eq("id", runId);
  emitter.done(decision.status);
}

// ---- helpers --------------------------------------------------------------------------------

/** Classifies one document with Gemini; on any failure marks it "unreadable" instead of throwing. */
async function classifyOne(doc: DocumentRow): Promise<DocumentRow> {
  let update: Partial<DocumentRow>;
  try {
    const file = await downloadFile(doc.storage_path);
    const c = await classifyDocument(file, doc.mime_type ?? "application/octet-stream");
    update = { classified_type: c.doc_type, legible: c.legible, confidence: c.confidence, extracted: { ...c.extracted, notes: c.notes, model: c.model } };
  } catch (err) {
    update = {
      classified_type: "unreadable",
      legible: false,
      confidence: 0,
      // service_error: the failure was on our side (key / model / server region / rate limit), not the
      // file. Such documents go to manual review instead of asking the vendor for a "clearer copy".
      extracted: isServiceError(err)
        ? { ...emptyExtracted(), notes: `Document service unavailable: ${serviceErrorHint(err)}`, service_error: true }
        : { ...emptyExtracted(), notes: `Could not process the document: ${errorMessage(err)}` },
    };
  }
  await supabase.from("documents").update(update).eq("id", doc.id);
  return { ...doc, ...update };
}

/** Prefer a usable document uploaded in the expected slot; otherwise any usable doc of the right type. */
function pickDoc(usable: DocumentRow[], role: DocumentRow["doc_role"], types: string[]): DocumentRow | undefined {
  const ofType = usable.filter((d) => types.includes(d.classified_type ?? ""));
  return ofType.find((d) => d.doc_role === role) ?? ofType[0];
}

function checkRequirement(req: DocRequirement, docs: DocumentRow[]) {
  const label = req.label;
  const base = { requirement: label, role: req.role, accepted: req.acceptedTypes };
  const good = docs.find((d) => isUsable(d) && req.acceptedTypes.includes(d.classified_type!));
  if (good) return { ...base, result: "pass" as const, received: DOC_TYPE_LABELS[good.classified_type!], file: good.original_filename, reason: null };

  const slot = docs.find((d) => d.doc_role === req.role);
  const sameTypeButBad = docs.find((d) => req.acceptedTypes.includes(d.classified_type!) && !isUsable(d));
  const unreadable = slot && !isUsable(slot) ? slot : sameTypeButBad;
  if (unreadable?.extracted?.service_error) {
    return {
      ...base,
      result: "fail" as const,
      received: "not checked (document service unavailable)",
      file: unreadable.original_filename,
      reason: {
        code: `DOC_CHECK_UNAVAILABLE_${req.role.toUpperCase()}`,
        severity: "fail",
        message: `The ${label} ("${unreadable.original_filename}") could not be checked automatically because the document-reading service is unavailable. A reviewer needs to check it manually.`,
        stage: "completeness",
      } as Reason,
    };
  }
  if (unreadable) {
    const conf = Math.round(Number(unreadable.confidence ?? 0) * 100);
    const message =
      unreadable.classified_type === "unreadable"
        ? `We couldn't read the ${label} you sent ("${unreadable.original_filename}"). Please send a clearer copy.`
        : `The ${label} you sent ("${unreadable.original_filename}") is not clear enough to read (confidence ${conf}%). Please send a clearer copy, e.g. a sharp, well-lit scan showing the whole page.`;
    return {
      ...base,
      result: "fail" as const,
      received: `${DOC_TYPE_LABELS[unreadable.classified_type ?? "other"]} (illegible, ${conf}%)`,
      file: unreadable.original_filename,
      reason: { code: `DOC_UNREADABLE_${req.role.toUpperCase()}`, severity: "fail", message, stage: "completeness" } as Reason,
    };
  }
  if (slot) {
    const received = DOC_TYPE_LABELS[slot.classified_type ?? "other"];
    return {
      ...base,
      result: "fail" as const,
      received,
      file: slot.original_filename,
      reason: {
        code: `DOC_WRONG_TYPE_${req.role.toUpperCase()}`,
        severity: "fail",
        message: `We received ${article(received)} ${received} ("${slot.original_filename}") where a ${label} is required. Please send your ${label}.`,
        stage: "completeness",
      } as Reason,
    };
  }
  return {
    ...base,
    result: "fail" as const,
    received: null,
    file: null,
    reason: { code: `DOC_MISSING_${req.role.toUpperCase()}`, severity: "fail", message: `The ${label} is missing. Please send it.`, stage: "completeness" } as Reason,
  };
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/** India: a GSTIN embeds the PAN in characters 3-12, so a PAN on the certificate can match a GSTIN on the form. */
function panInsideGstin(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length === 10 && long.length === 15 && long.slice(2, 12) === short;
}

function worstSeverity(reasons: Reason[]): Reason["severity"] | null {
  if (reasons.some((r) => r.severity === "reject")) return "reject";
  if (reasons.some((r) => r.severity === "fail")) return "fail";
  if (reasons.some((r) => r.severity === "warn")) return "warn";
  return null;
}

export type { StageResult };
