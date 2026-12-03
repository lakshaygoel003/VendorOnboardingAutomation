// Run events: every stage start/finish is written to run_events AND pushed to live SSE listeners.
import { EventEmitter } from "node:events";
import { supabase } from "./db.js";
import type { StageStatus } from "./types.js";

export interface RunEvent {
  run_id: string;
  seq: number;
  stage: string;
  status: StageStatus;
  message: string;
  details: unknown;
  created_at: string;
}

/** In-process pub/sub. Channel = run id. A "done" message is emitted when the run finishes. */
export const bus = new EventEmitter();
bus.setMaxListeners(100);

export type BusMessage = { type: "event"; event: RunEvent } | { type: "done"; status: string };

/** Emits events for one run with an increasing sequence number. */
export class RunEmitter {
  private seq = 0;
  constructor(public readonly runId: string) {}

  async emit(stage: string, status: StageStatus, message: string, details: unknown = null): Promise<void> {
    const event: RunEvent = {
      run_id: this.runId,
      seq: ++this.seq,
      stage,
      status,
      message,
      details,
      created_at: new Date().toISOString(),
    };
    // Persist first so a client that connects later can replay; never let a DB hiccup kill the run.
    const { error } = await supabase.from("run_events").insert({
      run_id: event.run_id,
      seq: event.seq,
      stage,
      status,
      message,
      details,
    });
    if (error) console.error("run_events insert failed:", error.message);
    bus.emit(this.runId, { type: "event", event } satisfies BusMessage);
  }

  done(status: string): void {
    bus.emit(this.runId, { type: "done", status } satisfies BusMessage);
  }
}
