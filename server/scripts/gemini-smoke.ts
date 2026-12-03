// Smoke test: sends one scanned image and one PDF to Gemini and prints the JSON it returns.
// Run: npm run gemini:smoke
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";
import { classifyDocument, errorMessage } from "../src/gemini.js";

const files = [
  { file: "happy_path/tax_certificate_scan.jpg", mime: "image/jpeg" },
  { file: "wrong_document/invoice.pdf", mime: "application/pdf" },
];

console.log(`Model: ${config.geminiModel} (fallback: ${config.geminiFallbackModel || "none"})\n`);
for (const { file, mime } of files) {
  const started = Date.now();
  try {
    const result = await classifyDocument(fs.readFileSync(path.join(config.samplesDir, file)), mime);
    console.log(`=== ${file} (${mime}) in ${Date.now() - started}ms ===`);
    console.log(JSON.stringify(result, null, 2), "\n");
  } catch (err) {
    console.log(`=== ${file} FAILED: ${errorMessage(err)}\n`);
    process.exitCode = 1;
  }
}
