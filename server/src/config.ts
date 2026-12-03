// All configuration is read from environment variables (.env locally, Render env vars in production).
// Nothing here is ever sent to the browser.
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)); // server/src or server/dist
const repoRoot = path.resolve(here, "..", "..");

// Local dev: load the repo-root .env (works whether we run from src/ via tsx or dist/ via node).
// On Render there is no .env file and the real env vars are used.
dotenv.config({ path: path.join(repoRoot, ".env"), quiet: true });

export const config = {
  port: Number(process.env.PORT) || 3000,
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? "",
  supabaseUrl: normaliseSupabaseUrl(process.env.SUPABASE_URL ?? ""),
  supabaseServiceKey: process.env.SUPABASE_SERVICE_KEY ?? "",
  repoRoot,
  samplesDir: path.join(repoRoot, "samples"),
  // The built React app lives in server/public.
  publicDir: path.resolve(here, "..", "public"),
};

/**
 * Accepts either the API URL (https://<ref>.supabase.co) or a pasted dashboard link
 * (https://supabase.com/dashboard/project/<ref>) and returns the API URL.
 */
function normaliseSupabaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  const dashboard = url.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashboard) {
    console.warn("SUPABASE_URL is a dashboard link; using the API URL https://<ref>.supabase.co instead.");
    return `https://${dashboard[1]}.supabase.co`;
  }
  return url;
}
