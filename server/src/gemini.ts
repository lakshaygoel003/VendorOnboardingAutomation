// Gemini wrapper.
//  - Documents are sent inline as base64 (PDF or image), so scanned files work with no OCR library.
//  - Structured output: responseMimeType=application/json + a JSON schema.
//  - Free tier safety: at most 3 concurrent calls, 3 tries with exponential backoff on 429/5xx,
//    then one more try on GEMINI_FALLBACK_MODEL. Callers always get a result or a thrown error
//    that they turn into a graceful fallback; nothing here can crash the pipeline.
import { GoogleGenAI, ApiError, ThinkingLevel } from "@google/genai";
import { config } from "./config.js";
import type { Classification, DocType } from "./types.js";

const ai = config.geminiApiKey ? new GoogleGenAI({ apiKey: config.geminiApiKey }) : null;

// ---- concurrency limiter (simple semaphore) ------------------------------------------------
const MAX_CONCURRENT = 3;
let active = 0;
const queue: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => queue.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

// ---- retry + fallback model ----------------------------------------------------------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isRetryable(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 429 || err.status >= 500;
  // Network errors / timeouts are worth retrying too.
  return err instanceof Error && /fetch failed|ECONNRESET|ETIMEDOUT|timeout|socket/i.test(err.message);
}

interface GenerateArgs {
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  schema: object;
  temperature?: number;
  // Gemini 3 models "think" before answering. Lower levels are much faster; reading documents gets
  // LOW, the email gets MINIMAL.
  thinkingLevel?: ThinkingLevel;
}

/** Calls one model with up to 3 tries. Returns parsed JSON. */
async function callModel(model: string, args: GenerateArgs): Promise<unknown> {
  if (!ai) throw new Error("GEMINI_API_KEY is not set");
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await withSlot(() =>
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: args.parts }],
          config: {
            responseMimeType: "application/json",
            responseJsonSchema: args.schema,
            temperature: args.temperature ?? 0,
            thinkingConfig: { thinkingLevel: args.thinkingLevel ?? ThinkingLevel.LOW },
          },
        }),
      );
      const text = response.text;
      if (!text) throw new Error("Empty response from Gemini");
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === 3) break;
      await sleep(1000 * 2 ** (attempt - 1)); // 1s, 2s
    }
  }
  throw lastErr;
}

/** Tries GEMINI_MODEL, then GEMINI_FALLBACK_MODEL once if the first failed with a retryable error. */
export async function generateJson<T>(args: GenerateArgs): Promise<{ data: T; model: string }> {
  try {
    const result = await generateJsonInner<T>(args);
    recordStatus("ok", result.model, "Last call succeeded.");
    return result;
  } catch (err) {
    if (isConfigError(err)) recordStatus("error", config.geminiModel, configErrorHint(err));
    throw err;
  }
}

async function generateJsonInner<T>(args: GenerateArgs): Promise<{ data: T; model: string }> {
  try {
    return { data: (await callModel(config.geminiModel, args)) as T, model: config.geminiModel };
  } catch (err) {
    const fallback = config.geminiFallbackModel;
    if (!fallback || fallback === config.geminiModel || !isRetryable(err)) throw err;
    console.warn(`Gemini ${config.geminiModel} failed (${errorMessage(err)}); trying ${fallback}`);
    return { data: (await callModel(fallback, args)) as T, model: fallback };
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `Gemini API error ${err.status}: ${extractApiMessage(err.message).slice(0, 200)}`;
  return err instanceof Error ? err.message : String(err);
}

/** Gemini errors arrive as a JSON string; pull out the human-readable "message" field. */
function extractApiMessage(raw: string): string {
  const m = raw.match(/"message"\s*:\s*"([^"]+)"/);
  return m ? m[1] : raw;
}

/**
 * Configuration errors are not about the document and will not go away by retrying:
 * missing/invalid API key, unknown model, or the server's region not being allowed
 * ("User location is not supported for the API use").
 */
export function isConfigError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if ([401, 403, 404].includes(err.status)) return true;
    // A 400 is usually about the request (e.g. a corrupt file); only these 400s are configuration.
    return err.status === 400 && /FAILED_PRECONDITION|location is not supported|API key not valid|API_KEY_INVALID/i.test(err.message);
  }
  return err instanceof Error && /GEMINI_API_KEY is not set/.test(err.message);
}

export function configErrorHint(err: unknown): string {
  const msg = errorMessage(err);
  if (/location is not supported/i.test(msg)) {
    return `${msg}. Gemini blocks API calls from this server's region; host the server in a supported region (e.g. a US Render region).`;
  }
  if (/API key|PERMISSION_DENIED|401|403/i.test(msg)) return `${msg}. Check GEMINI_API_KEY.`;
  if (/404|not found/i.test(msg)) return `${msg}. Check GEMINI_MODEL / GEMINI_FALLBACK_MODEL.`;
  return msg;
}

// ---- service status (shown in /health and as a banner in the UI) -----------------------------
export interface GeminiStatus {
  status: "unchecked" | "ok" | "error";
  model: string;
  message: string;
  checked_at: string | null;
}

let status: GeminiStatus = { status: "unchecked", model: config.geminiModel, message: "Not checked yet.", checked_at: null };

function recordStatus(s: GeminiStatus["status"], model: string, message: string) {
  status = { status: s, model, message, checked_at: new Date().toISOString() };
}

export function geminiStatus(): GeminiStatus {
  return status;
}

/** Tiny call made at startup so a broken key / region shows up before the first demo run. */
export async function checkGemini(): Promise<GeminiStatus> {
  try {
    await generateJson<{ ok: boolean }>({
      parts: [{ text: 'Reply with {"ok": true}' }],
      schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
  } catch (err) {
    recordStatus("error", config.geminiModel, isConfigError(err) ? configErrorHint(err) : errorMessage(err));
  }
  return status;
}

// ---- document classification + extraction --------------------------------------------------
const DOC_TYPES: DocType[] = [
  "tax_certificate",
  "bank_letter",
  "cancelled_cheque",
  "incorporation_certificate",
  "invoice",
  "id_document",
  "other",
];

const nullableString = { type: ["string", "null"] };

const classificationSchema = {
  type: "object",
  properties: {
    doc_type: { type: "string", enum: DOC_TYPES },
    legible: { type: "boolean" },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    extracted: {
      type: "object",
      properties: {
        company_name: nullableString,
        tax_id: nullableString,
        tax_id_type: nullableString,
        account_holder: nullableString,
        account_number: nullableString,
        bank_name: nullableString,
        country: nullableString,
        issue_date: nullableString,
      },
      required: ["company_name", "tax_id", "tax_id_type", "account_holder", "account_number", "bank_name", "country", "issue_date"],
    },
    notes: { type: "string" },
  },
  required: ["doc_type", "legible", "confidence", "extracted", "notes"],
};

const CLASSIFY_PROMPT = `You are a document checker for a vendor onboarding team.
Look at the attached document (it may be a digital PDF, a scanned PDF, or a phone photo) and return JSON.

doc_type, one of:
- tax_certificate: a government tax registration certificate (e.g. India GST REG-06 / GSTIN or PAN card-style certificate, UK VAT registration certificate, US IRS EIN letter CP 575, German USt-IdNr confirmation).
- bank_letter: a letter or statement from a bank confirming an account and its holder.
- cancelled_cheque: a cheque marked cancelled, showing the account number.
- incorporation_certificate: a company incorporation / registration certificate (not a tax certificate).
- invoice: a commercial invoice or bill.
- id_document: a personal ID (passport, driving licence, national ID).
- other: anything else.

legible: false if the text needed to identify the document and its key fields cannot be read reliably (blurred, too dark, cropped, low resolution).
confidence: 0 to 1, how sure you are about doc_type AND the extracted values together. Use below 0.5 when the image is hard to read.

extracted: the fields below.
- company_name: the business / legal name shown on the document (for invoices, the issuing company).
- tax_id: the tax registration number exactly as printed (GSTIN, PAN, EIN, VAT number).
- tax_id_type: e.g. "GSTIN", "PAN", "EIN", "VAT".
- account_holder, account_number, bank_name: bank details if shown.
- country: country of the issuing authority or bank, as an English country name.
- issue_date: as printed.

STRICT RULES: only extract what is visibly present on the document. Use null when a field is absent or you are not sure.
Never guess, complete, or invent characters or digits. If a number is partly unreadable, return null for it.
notes: one or two short sentences about what the document is and any quality problems.`;

export async function classifyDocument(file: Buffer, mimeType: string): Promise<Classification> {
  const { data, model } = await generateJson<Classification>({
    parts: [{ text: CLASSIFY_PROMPT }, { inlineData: { mimeType, data: file.toString("base64") } }],
    schema: classificationSchema,
  });
  // Defensive clean-up in case the model returns something slightly off-schema.
  return {
    doc_type: DOC_TYPES.includes(data.doc_type) ? data.doc_type : "other",
    legible: Boolean(data.legible),
    confidence: clamp01(Number(data.confidence)),
    extracted: { ...emptyExtracted(), ...(data.extracted ?? {}) },
    notes: String(data.notes ?? ""),
    model,
  };
}

export function emptyExtracted(): Classification["extracted"] {
  return {
    company_name: null,
    tax_id: null,
    tax_id_type: null,
    account_holder: null,
    account_number: null,
    bank_name: null,
    country: null,
    issue_date: null,
  };
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

// ---- vendor email draft -------------------------------------------------------------------
const emailSchema = {
  type: "object",
  properties: {
    subject: { type: "string" },
    intro: { type: "string" },
    items: { type: "array", items: { type: "string" } },
    outro: { type: "string" },
  },
  required: ["subject", "intro", "items", "outro"],
};

export interface EmailParts {
  subject: string;
  intro: string;
  items: string[];
  outro: string;
}

/** Gemini writes the wording as parts; email.ts assembles the final layout. */
export async function draftEmailWithGemini(prompt: string): Promise<EmailParts & { model: string }> {
  const { data, model } = await generateJson<EmailParts>({
    parts: [{ text: prompt }],
    schema: emailSchema,
    temperature: 0.3,
    thinkingLevel: ThinkingLevel.MINIMAL,
  });
  if (!data.subject || !data.intro) throw new Error("Email draft missing subject/intro");
  return { subject: data.subject, intro: data.intro, items: Array.isArray(data.items) ? data.items : [], outro: data.outro ?? "", model };
}
