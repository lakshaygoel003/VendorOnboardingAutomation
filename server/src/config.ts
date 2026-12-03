// All configuration is read from environment variables (.env locally, Render env vars in production).
// Nothing here is ever sent to the browser.
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT) || 3000,
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? "",
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  supabaseServiceKey: process.env.SUPABASE_SERVICE_KEY ?? "",
  // The built React app lives in server/public (both from src/ via tsx and from dist/ via node).
  publicDir: path.resolve(here, "..", "public"),
};
