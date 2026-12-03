import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

// Render health check.
app.get("/health", (_req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

// API routes are added in later milestones under /api.
app.get("/api/ping", (_req, res) => {
  res.json({ message: "pong" });
});

// Unknown /api routes return JSON 404 instead of the SPA.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Serve the built React app, with a fallback to index.html for client-side routes.
const indexHtml = path.join(config.publicDir, "index.html");
app.use(express.static(config.publicDir));
app.use((req, res, next) => {
  if (req.method !== "GET") return next();
  if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
  res.status(503).send("Client not built. Run `npm run build` first.");
});

app.listen(config.port, () => {
  console.log(`Server listening on port ${config.port}`);
});
