/**
 * Rolling latency samples for the pipeline stages.
 *
 * Every sample is a real millisecond delta measured in the worker. Percentiles
 * are computed from the last 500 samples per stage; when there are no samples
 * the value is null rather than zero.
 */

export const LATENCY_STAGES = [
  "blockToReceive",
  "receiveToFetch",
  "fetchToDecode",
  "decodeToPublish",
  "blockToPublish",
  "receiveToPublish",
] as const;

export type LatencyStage = (typeof LATENCY_STAGES)[number];

const MAX_SAMPLES = 500;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export class LatencyTracker {
  private readonly samples = new Map<LatencyStage, number[]>();

  record(stage: LatencyStage, ms: number | null | undefined): void {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return;
    let list = this.samples.get(stage);
    if (!list) {
      list = [];
      this.samples.set(stage, list);
    }
    list.push(Math.round(ms));
    if (list.length > MAX_SAMPLES) list.shift();
  }

  snapshot(): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    for (const stage of LATENCY_STAGES) {
      const list = this.samples.get(stage) ?? [];
      if (list.length === 0) {
        out[`${stage}P50`] = null;
        out[`${stage}P95`] = null;
        out[`${stage}P99`] = null;
        out[`${stage}Avg`] = null;
        continue;
      }
      const sorted = [...list].sort((a, b) => a - b);
      out[`${stage}P50`] = percentile(sorted, 50);
      out[`${stage}P95`] = percentile(sorted, 95);
      out[`${stage}P99`] = percentile(sorted, 99);
      out[`${stage}Avg`] = Math.round(list.reduce((sum, value) => sum + value, 0) / list.length);
    }
    out.samples = Math.max(...LATENCY_STAGES.map((stage) => (this.samples.get(stage) ?? []).length), 0);
    return out;
  }
}
