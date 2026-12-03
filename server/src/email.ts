// Vendor email: drafted by Gemini, with a deterministic template as the fallback.
// The email is never actually sent; the UI shows it with Copy / Mark as sent.
import { draftEmailWithGemini, errorMessage } from "./gemini.js";
import type { Reason, RunStatus, SubmissionForm } from "./types.js";

export interface EmailDraft {
  subject: string;
  body: string;
  source: "gemini" | "template";
  model?: string;
  error?: string;
}

export async function draftVendorEmail(
  status: Exclude<RunStatus, "running">,
  form: SubmissionForm,
  reasons: Reason[],
): Promise<EmailDraft> {
  try {
    const items = actionable(status, reasons);
    const draft = await draftEmailWithGemini(buildPrompt(status, form, items));
    // Gemini writes the wording; the layout (greeting, bullets, sign-off) is assembled here so it is
    // always consistent. We keep one bullet per actionable reason, even if the model returns fewer.
    const bullets = items.map((r, i) => draft.items[i]?.trim() || r.message);
    const body = [
      `Hello ${form.company_name || "there"} team,`,
      draft.intro.trim(),
      bullets.length ? bullets.map((b) => `- ${b}`).join("\n") : null,
      draft.outro.trim(),
      SIGN_OFF,
    ]
      .filter(Boolean)
      .join("\n\n");
    return { subject: draft.subject.trim(), body, source: "gemini", model: draft.model };
  } catch (err) {
    return { ...templateEmail(status, form, reasons), source: "template", error: errorMessage(err) };
  }
}

const SIGN_OFF = "Kind regards,\nVendor Onboarding Team";

/** Only issues the vendor can act on go into the email (warnings are internal notes). */
function actionable(status: string, reasons: Reason[]): Reason[] {
  if (status === "rejected") return reasons.filter((r) => r.severity === "reject");
  if (status === "approved") return [];
  return reasons.filter((r) => r.severity === "fail" && !isInternal(r));
}

/** Problems on our side (service down, internal error) are for the reviewer, never for the vendor. */
const isInternal = (r: Reason) => r.code.startsWith("DOC_CHECK_UNAVAILABLE") || r.code.startsWith("STAGE_ERROR");

function buildPrompt(status: string, form: SubmissionForm, items: Reason[]): string {
  const guidance =
    status === "pending" && items.length === 0
      ? `intro: 1-2 sentences saying their application is being reviewed manually by our team and they do not need to do anything right now. items: empty array. outro: say we will be in touch soon.`
      : status === "approved"
      ? `intro: 1-2 sentences confirming their vendor onboarding is approved and payments will go to the bank account they provided. items: empty array. outro: one short thank-you sentence.`
      : status === "rejected"
        ? `intro: 1-2 sentences saying we are unable to approve the application for the reason(s) below. Be factual and neutral; do not accuse them of fraud; never mention other vendors.
items: one plain-language sentence per issue below, same order.
outro: invite them to reply if they believe this is an error.`
        : `intro: 1 sentence thanking them and saying we need a few things before we can complete onboarding.
items: one plain-language sentence per item below, same order, saying exactly what is wrong and what to send. Keep specific values (IDs, file names, document types).
outro: ask them to reply with the corrected details or documents so we can continue.`;
  return `You write emails for the Vendor Onboarding team of a company that pays its vendors.
The recipient is the vendor company "${form.company_name ?? "(name not provided)"}", which applied to become our vendor.
Outcome of their application: ${status.toUpperCase()}.

Return JSON: subject (short, include the company name), intro, items (array of strings), outro.
Plain text only, no markdown, no greeting and no sign-off (we add those).
${guidance}
${items.length ? `Issues:\n${items.map((r) => `- ${r.message}`).join("\n")}` : ""}
Do not invent any requirement or fact that is not listed above.`;
}

export function templateEmail(status: string, form: SubmissionForm, reasons: Reason[]): { subject: string; body: string } {
  const name = form.company_name || "there";
  const sign = "\n\nKind regards,\nVendor Onboarding Team";
  if (status === "approved") {
    return {
      subject: `Vendor onboarding approved: ${form.company_name ?? ""}`.trim(),
      body: `Hello ${name},\n\nGood news: your vendor onboarding has been approved. Payments will be made to the bank account you provided.${sign}`,
    };
  }
  const items = actionable(status, reasons).map((r) => `- ${r.message}`).join("\n");
  if (status === "pending" && !items) {
    return {
      subject: `Your vendor onboarding is under review: ${form.company_name ?? ""}`.trim(),
      body: `Hello ${name},\n\nThank you for your submission. Our team is reviewing your application and documents manually; you don't need to do anything right now. We will be in touch soon.${sign}`,
    };
  }
  if (status === "rejected") {
    return {
      subject: `Vendor onboarding application: ${form.company_name ?? ""}`.trim(),
      body: `Hello ${name},\n\nThank you for your application. Unfortunately we are unable to approve it at this time for the following reason(s):\n\n${items}\n\nIf you believe this is an error, please reply to this email and our team will review it.${sign}`,
    };
  }
  return {
    subject: `Action needed for your vendor onboarding: ${form.company_name ?? ""}`.trim(),
    body: `Hello ${name},\n\nThank you for your submission. Before we can complete your onboarding we need the following:\n\n${items}\n\nPlease reply with the corrected details or documents and we will continue right away.${sign}`,
  };
}
