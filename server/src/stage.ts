// The stage framework: every pipeline stage runs through runStage().
//  - emits a "running" event, then the final pass/warn/fail/skipped event
//  - waits at least MIN_STAGE_MS so a human can watch the live view
//  - catches any error and turns it into a "fail" event, so the pipeline never crashes
import type { RunEmitter } from "./events.js";
import type { Reason, StageStatus } from "./types.js";

export const MIN_STAGE_MS = Number(process.env.MIN_STAGE_MS ?? 400);

export interface StageResult {
  status: Exclude<StageStatus, "running">;
  message: string;
  details?: unknown;
  reasons?: Reason[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runStage(
  emitter: RunEmitter,
  stage: string,
  startMessage: string,
  reasons: Reason[],
  fn: () => Promise<StageResult>,
): Promise<StageResult> {
  const started = Date.now();
  await emitter.emit(stage, "running", startMessage);

  let result: StageResult;
  try {
    result = await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Stage ${stage} crashed:`, err);
    result = {
      status: "fail",
      message: `Stage error: ${message}`,
      details: { error: message },
      reasons: [{ code: `STAGE_ERROR_${stage.toUpperCase()}`, severity: "fail", message: `Internal check "${stage}" could not complete; manual review needed.`, stage }],
    };
  }

  const elapsed = Date.now() - started;
  if (elapsed < MIN_STAGE_MS) await sleep(MIN_STAGE_MS - elapsed);

  reasons.push(...(result.reasons ?? []));
  await emitter.emit(stage, result.status, result.message, { ...(asObject(result.details)), reasons: result.reasons ?? [] });
  return result;
}

function asObject(details: unknown): Record<string, unknown> {
  if (details && typeof details === "object" && !Array.isArray(details)) return details as Record<string, unknown>;
  return details === undefined || details === null ? {} : { value: details };
}
