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
    const draft = await draftEmailWithGemini(buildPrompt(status, form, reasons));
    return { subject: draft.subject, body: draft.body, source: "gemini", model: draft.model };
  } catch (err) {
    return { ...templateEmail(status, form, reasons), source: "template", error: errorMessage(err) };
  }
}

/** Only issues the vendor can act on go into the email (warnings are internal notes). */
function actionable(status: string, reasons: Reason[]): Reason[] {
  if (status === "rejected") return reasons.filter((r) => r.severity === "reject");
  return reasons.filter((r) => r.severity === "fail");
}

function buildPrompt(status: string, form: SubmissionForm, reasons: Reason[]): string {
  const items = actionable(status, reasons);
  return `Write a short, polite email from the Vendor Onboarding team to a vendor about their onboarding application.
Return JSON with "subject" and "body" (plain text, no markdown, sign off as "Vendor Onboarding Team").

Company: ${form.company_name ?? "(not provided)"}
Outcome: ${status.toUpperCase()}
${
  status === "approved"
    ? "Confirm that onboarding is approved and they will receive payments to the bank account on file. Keep it to 3-4 sentences."
    : status === "rejected"
      ? `Explain that the application cannot be approved because of the issue(s) below. Be factual and neutral, do not accuse them of fraud, and invite them to contact the team if they believe this is an error. Do not reveal other vendors' names or details.
Issues:
${items.map((r) => `- ${r.message}`).join("\n")}`
      : `List exactly what is wrong or missing and what they should send, as a short bulleted list (use "- "), one bullet per item below, in plain language.
Then ask them to reply with the corrected information/documents so we can continue.
Items:
${items.map((r) => `- ${r.message}`).join("\n")}`
}
Do not invent any requirement that is not listed above.`;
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
