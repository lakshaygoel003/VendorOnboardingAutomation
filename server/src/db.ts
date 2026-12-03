// Supabase client (service role key, backend only) + small storage helpers.
import { createClient } from "@supabase/supabase-js";
import { config } from "./config.js";

export const BUCKET = "documents";

if (!config.supabaseUrl || !config.supabaseServiceKey) {
  console.warn("SUPABASE_URL / SUPABASE_SERVICE_KEY not set: database calls will fail.");
}

export const supabase = createClient(config.supabaseUrl || "http://localhost", config.supabaseServiceKey || "missing", {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Throws a readable error if a Supabase call failed, otherwise returns its data. */
export function must<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data as T;
}

/** Creates the private documents bucket if it does not exist yet. */
export async function ensureBucket(): Promise<void> {
  const { data } = await supabase.storage.getBucket(BUCKET);
  if (data) return;
  const { error } = await supabase.storage.createBucket(BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) console.warn("Could not create bucket:", error.message);
}

export async function uploadFile(path: string, body: Buffer, contentType: string): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, upsert: true });
  if (error) throw new Error(`Upload failed for ${path}: ${error.message}`);
}

export async function downloadFile(path: string): Promise<Buffer> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error(`Download failed for ${path}: ${error?.message}`);
  return Buffer.from(await data.arrayBuffer());
}

export async function signedUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}
