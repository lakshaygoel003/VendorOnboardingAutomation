import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { api } from "./api.js";
import { ensureBucket, supabase } from "./db.js";
import { checkGemini, geminiStatus } from "./gemini.js";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

// Render health check. Always 200 while the process is up; `gemini` reports whether document
// reading works (it is checked once at startup and updated by every Gemini call).
app.get("/health", (_req, res) => {
  res.json({ ok: true, uptime: process.uptime(), gemini: geminiStatus() });
});

app.use("/api", api);

// Serve the built React app, with a fallback to index.html for client-side routes.
const indexHtml = path.join(config.publicDir, "index.html");
app.use(express.static(config.publicDir));
app.use((req, res, next) => {
  if (req.method !== "GET") return next();
  if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
  res.status(503).send("Client not built. Run `npm run build` first.");
});

app.listen(config.port, async () => {
  console.log(`Server listening on port ${config.port}`);
  try {
    await ensureBucket();
    // Runs left "running" by a previous process (e.g. a restart mid-run) can never finish now.
    await supabase
      .from("runs")
      .update({ status: "pending", decision_summary: "Interrupted by a server restart. Please re-run.", finished_at: new Date().toISOString() })
      .eq("status", "running");
  } catch (err) {
    console.warn("Startup housekeeping failed:", (err as Error).message);
  }
  const gemini = await checkGemini();
  if (gemini.status === "ok") console.log(`Gemini OK (${gemini.model})`);
  else console.error(`Gemini check FAILED: ${gemini.message}`);
});
