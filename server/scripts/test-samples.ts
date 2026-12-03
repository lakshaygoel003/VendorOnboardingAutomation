// Runs every sample case through the real pipeline (Supabase + Gemini) and checks the outcome.
// Run: npm run test:samples
process.env.MIN_STAGE_MS ??= "0"; // no artificial delay in tests
const { bus } = await import("../src/events.js");
const { supabase } = await import("../src/db.js");
const { ensureBucket } = await import("../src/db.js");
const { runSample, loadSample } = await import("../src/submissions.js");

const ORDER = ["happy_path", "wrong_document", "poor_scan", "bank_collision", "resubmission", "resubmission_fixed"];

function waitForRun(runId: string): Promise<string> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), 180_000);
    bus.on(runId, (msg: { type: string; status?: string }) => {
      if (msg.type === "done") {
        clearTimeout(timer);
        resolve(msg.status!);
      }
    });
  });
}

await ensureBucket();
const submissionsBySample: Record<string, string> = {};
let failures = 0;

for (const name of ORDER) {
  const sample = loadSample(name)!;
  const started = Date.now();
  const parent = sample.parent_sample ? submissionsBySample[sample.parent_sample] : null;
  const { runId, submissionId } = await runSample(name, parent);
  submissionsBySample[name] = submissionId;
  const status = await waitForRun(runId);
  const { data: run } = await supabase.from("runs").select("reasons, email_subject").eq("id", runId).single();
  const ok = status === sample.expected_status;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(20)} expected=${sample.expected_status.padEnd(8)} got=${status.padEnd(8)} ${((Date.now() - started) / 1000).toFixed(1)}s  run=${runId}`);
  for (const r of (run?.reasons ?? []) as Array<{ severity: string; code: string; message: string }>) {
    console.log(`        [${r.severity}] ${r.code}: ${r.message}`);
  }
  console.log(`        email: ${run?.email_subject}`);
}

console.log(failures ? `\n${failures} sample(s) failed` : "\nAll samples passed");
process.exit(failures ? 1 : 0);
