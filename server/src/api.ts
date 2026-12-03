// HTTP API. All database access happens here on the server with the service role key.
import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import path from "node:path";
import { config } from "./config.js";
import { parse } from "csv-parse/sync";
import { supabase, must, signedUrl } from "./db.js";
import { bus, type BusMessage, type RunEvent } from "./events.js";
import { cleanForm, createSubmissionAndRun, listSamples, runSample, type IncomingFile } from "./submissions.js";

export const api = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 6 } });
const ALLOWED_MIME = /^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/;

// Wraps async handlers so errors become JSON 500s instead of unhandled rejections.
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res).catch(next);

// ---- POST /api/submissions -------------------------------------------------------------------
api.post(
  "/submissions",
  upload.fields([
    { name: "tax_certificate", maxCount: 1 },
    { name: "bank_proof", maxCount: 1 },
    { name: "extra", maxCount: 3 },
  ]),
  h(async (req, res) => {
    const uploaded = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const files: IncomingFile[] = [];
    for (const [field, list] of Object.entries(uploaded)) {
      for (const f of list) {
        if (!ALLOWED_MIME.test(f.mimetype)) {
          return res.status(400).json({ error: `"${f.originalname}" is not a PDF or image (got ${f.mimetype}).` });
        }
        files.push({ role: field === "extra" ? "other" : (field as IncomingFile["role"]), filename: f.originalname, mimeType: f.mimetype, buffer: f.buffer });
      }
    }
    const result = await createSubmissionAndRun({
      form: cleanForm(req.body),
      files,
      parentSubmissionId: typeof req.body.parent_submission_id === "string" && req.body.parent_submission_id ? req.body.parent_submission_id : null,
    });
    res.status(201).json(result);
  }),
);

// ---- POST /api/submissions/bulk (CSV, max 5 rows, data-only checks) ---------------------------
api.post(
  "/submissions/bulk",
  upload.single("file"),
  h(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "Upload a CSV file in the 'file' field." });
    let rows: Record<string, string>[];
    try {
      rows = parse(req.file.buffer, { columns: (h: string[]) => h.map((c) => c.trim().toLowerCase()), skip_empty_lines: true, trim: true, bom: true });
    } catch (err) {
      return res.status(400).json({ error: `Could not parse CSV: ${(err as Error).message}` });
    }
    if (rows.length === 0) return res.status(400).json({ error: "The CSV has no data rows." });
    if (rows.length > 5) return res.status(400).json({ error: `Max 5 rows per upload (got ${rows.length}).` });
    const runs = [];
    for (const row of rows) {
      const { runId } = await createSubmissionAndRun({ form: cleanForm(row), files: [], source: "csv" });
      runs.push({ runId, company_name: row.company_name ?? null });
    }
    res.status(201).json({ runs });
  }),
);

// ---- GET /api/runs ---------------------------------------------------------------------------
api.get(
  "/runs",
  h(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    let query = supabase
      .from("runs")
      .select("id, status, decision_summary, reasons, started_at, finished_at, email_sent, submission:submissions(id, company_name, country, tax_id, source, parent_submission_id)")
      .order("started_at", { ascending: false })
      .limit(200);
    if (["running", "approved", "pending", "rejected"].includes(status)) query = query.eq("status", status);
    const rows = must(await query, "list runs") as unknown as Array<Record<string, any>>;
    const runs = rows
      .filter((r) => !q || `${r.submission?.company_name ?? ""} ${r.submission?.tax_id ?? ""} ${r.submission?.country ?? ""}`.toLowerCase().includes(q))
      .map((r) => ({
        id: r.id,
        status: r.status,
        decision_summary: r.decision_summary,
        started_at: r.started_at,
        finished_at: r.finished_at,
        duration_ms: r.finished_at ? new Date(r.finished_at).getTime() - new Date(r.started_at).getTime() : null,
        flags: Array.isArray(r.reasons) ? r.reasons.length : 0,
        email_sent: r.email_sent,
        company_name: r.submission?.company_name ?? null,
        country: r.submission?.country ?? null,
        source: r.submission?.source ?? "form",
        is_resubmission: Boolean(r.submission?.parent_submission_id),
      }));
    res.json({ runs });
  }),
);

// ---- GET /api/runs/:id -----------------------------------------------------------------------
api.get(
  "/runs/:id",
  h(async (req, res) => {
    const { data: run } = await supabase.from("runs").select("*").eq("id", req.params.id).maybeSingle();
    if (!run) return res.status(404).json({ error: "Run not found" });

    const submission = must(await supabase.from("submissions").select("*").eq("id", run.submission_id).single(), "load submission") as Record<string, any>;
    const docs = must(await supabase.from("documents").select("*").eq("submission_id", submission.id), "load documents") as Array<Record<string, any>>;
    const documents = await Promise.all(docs.map(async (d) => ({ ...d, url: await signedUrl(d.storage_path) })));
    const events = must(await supabase.from("run_events").select("*").eq("run_id", run.id).order("seq"), "load events");

    // Resubmission chain: walk up to the root, then list every run for each submission in the chain.
    const chainSubmissions: Array<Record<string, any>> = [submission];
    let cursor = submission;
    for (let i = 0; i < 20 && cursor.parent_submission_id; i++) {
      const { data: parent } = await supabase.from("submissions").select("*").eq("id", cursor.parent_submission_id).maybeSingle();
      if (!parent) break;
      chainSubmissions.unshift(parent);
      cursor = parent;
    }
    // ...and down: children of the current submission (and their children).
    let frontier = [submission.id];
    for (let i = 0; i < 20 && frontier.length; i++) {
      const { data: kids } = await supabase.from("submissions").select("*").in("parent_submission_id", frontier);
      if (!kids?.length) break;
      chainSubmissions.push(...kids);
      frontier = kids.map((k) => k.id);
    }
    const chainRuns = must(
      await supabase
        .from("runs")
        .select("id, submission_id, status, reasons, started_at, finished_at")
        .in("submission_id", chainSubmissions.map((s) => s.id))
        .order("started_at"),
      "load chain runs",
    ) as Array<Record<string, any>>;
    const chain = chainRuns.map((r) => ({ ...r, current: r.id === run.id, company_name: chainSubmissions.find((s) => s.id === r.submission_id)?.company_name }));

    // The parent run (latest run of the parent submission) is what the diff compares against.
    const parentRun = submission.parent_submission_id
      ? [...chainRuns].reverse().find((r) => r.submission_id === submission.parent_submission_id) ?? null
      : null;

    res.json({ run, submission, documents, events, chain, parentRun });
  }),
);

// ---- GET /api/runs/:id/stream (SSE) ------------------------------------------------------------
// Replays stored events, then streams live ones until the run finishes.
api.get(
  "/runs/:id/stream",
  h(async (req, res) => {
    const runId = String(req.params.id);
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    let lastSeq = 0;
    let closed = false;
    const buffered: BusMessage[] = [];
    let replaying = true;

    const finish = (status: string) => {
      if (closed) return;
      closed = true;
      send("done", { status });
      cleanup();
      res.end();
    };
    const onMessage = (msg: BusMessage) => {
      if (replaying) return void buffered.push(msg);
      if (msg.type === "event" && msg.event.seq > lastSeq) {
        lastSeq = msg.event.seq;
        send("stage", msg.event);
      } else if (msg.type === "done") finish(msg.status);
    };
    // Subscribe BEFORE reading the DB so no event is lost between replay and live.
    bus.on(runId, onMessage);
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
    const cleanup = () => {
      clearInterval(heartbeat);
      bus.off(runId, onMessage);
    };
    req.on("close", () => {
      closed = true;
      cleanup();
    });

    const { data: run } = await supabase.from("runs").select("status").eq("id", runId).maybeSingle();
    if (!run) {
      send("error", { error: "Run not found" });
      cleanup();
      return res.end();
    }
    const { data: events } = await supabase.from("run_events").select("*").eq("run_id", runId).order("seq");
    for (const e of (events ?? []) as RunEvent[]) {
      lastSeq = e.seq;
      send("stage", e);
    }
    replaying = false;
    for (const msg of buffered) onMessage(msg);
    if (run.status !== "running") finish(run.status);
  }),
);

// ---- GET /api/stats --------------------------------------------------------------------------
api.get(
  "/stats",
  h(async (_req, res) => {
    const rows = must(await supabase.from("runs").select("status, started_at, finished_at"), "load stats") as Array<{ status: string; started_at: string; finished_at: string | null }>;
    const counts = { total: rows.length, approved: 0, pending: 0, rejected: 0, running: 0 };
    let durationSum = 0;
    let finished = 0;
    for (const r of rows) {
      counts[r.status as keyof typeof counts]++;
      if (r.finished_at) {
        durationSum += new Date(r.finished_at).getTime() - new Date(r.started_at).getTime();
        finished++;
      }
    }
    res.json({ ...counts, avg_duration_ms: finished ? Math.round(durationSum / finished) : null });
  }),
);

// ---- POST /api/runs/:id/email-sent ------------------------------------------------------------
api.post(
  "/runs/:id/email-sent",
  h(async (req, res) => {
    const sent = req.body?.sent !== false;
    const { data } = await supabase
      .from("runs")
      .update({ email_sent: sent, email_sent_at: sent ? new Date().toISOString() : null })
      .eq("id", req.params.id)
      .select("id, email_sent, email_sent_at")
      .maybeSingle();
    if (!data) return res.status(404).json({ error: "Run not found" });
    res.json(data);
  }),
);

// ---- Samples ---------------------------------------------------------------------------------
api.get("/samples", (_req, res) => {
  res.json({ samples: listSamples().map(({ name, title, description, expected_status, parent_sample }) => ({ name, title, description, expected_status, parent_sample: parent_sample ?? null })) });
});

api.get("/samples/bulk.csv", (_req, res) => {
  res.download(path.join(config.samplesDir, "bulk_example.csv"), "bulk_example.csv");
});

api.post(
  "/samples/:name/run",
  h(async (req, res) => {
    try {
      const result = await runSample(String(req.params.name), req.body?.parent_submission_id ?? null);
      res.status(201).json(result);
    } catch (err) {
      if (/Unknown sample/.test((err as Error).message)) return res.status(404).json({ error: (err as Error).message });
      throw err;
    }
  }),
);

// ---- errors ----------------------------------------------------------------------------------
api.use((_req, res) => res.status(404).json({ error: "Not found" }));
api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error("API error:", err);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Each file must be 10 MB or smaller." : message });
  res.status(500).json({ error: message });
});
