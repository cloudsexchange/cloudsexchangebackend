import type { HeliusTransaction } from "@clouds/core/solana";
import { getTransaction, RpcError } from "./rpc";

/**
 * Bounded, concurrency-limited queue between `logsSubscribe` notifications and
 * `getTransaction` fetches.
 *
 * Notifications arrive far faster than transactions can be fetched, so the
 * queue caps memory, retries transient RPC failures with jittered backoff, and
 * drops the oldest signatures under sustained overload rather than growing
 * without bound. Dropped work is counted and logged; nothing is invented.
 */

export interface QueueJob {
  signature: string;
  slot: number | null;
  /** `Date.now()` when the logs notification arrived. */
  receivedAt: number;
  /**
   * Higher values are fetched first. Launchpad/pump.fun traffic is prioritized
   * because new-token discovery is the product's core feed; blue-chip DEX
   * flow still flows through the normal queue.
   */
  priority?: number;
}

export interface QueueOptions {
  url: string;
  /** Optional ordered fallback list; `url` is used when omitted. */
  urls?: string[];
  concurrency: number;
  maxSize: number;
  maxAttempts: number;
  /** Hard ceiling on getTransaction calls started per second. */
  maxPerSecond: number;
  onTransaction: (tx: HeliusTransaction, job: QueueJob) => void | Promise<void>;
  onDrop?: (job: QueueJob, reason: string) => void;
  log?: (level: "warn" | "error", message: string, fields?: Record<string, unknown>) => void;
}

export interface QueueStats {
  queued: number;
  active: number;
  completed: number;
  dropped: number;
  rateDropped: number;
  failed: number;
  retries: number;
  maxSize: number;
  concurrency: number;
  maxPerSecond: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TransactionQueue {
  private readonly queue: QueueJob[] = [];
  private readonly priorityQueue: QueueJob[] = [];
  private readonly pending = new Set<string>();
  private active = 0;
  private completed = 0;
  private dropped = 0;
  private rateDropped = 0;
  private failed = 0;
  private retries = 0;
  private rpcIndex = 0;
  private stopped = false;
  /** Timestamps of getTransaction calls started in the last second. */
  private readonly requestTimes: number[] = [];

  constructor(private readonly options: QueueOptions) {}

  enqueue(job: QueueJob): boolean {
    if (this.stopped) return false;
    if (this.pending.has(job.signature)) return false;

    const total = this.queue.length + this.priorityQueue.length;
    if (total >= this.options.maxSize) {
      // Shed load from the normal queue first so prioritized launches survive.
      const oldest = this.queue.shift() ?? this.priorityQueue.shift();
      if (oldest) this.pending.delete(oldest.signature);
      this.dropped += 1;
      if (oldest) this.options.onDrop?.(oldest, "queue_overflow");
    }
    this.pending.add(job.signature);
    if ((job.priority ?? 0) > 0) this.priorityQueue.push(job);
    else this.queue.push(job);
    this.pump();
    return true;
  }

  stats(): QueueStats {
    return {
      queued: this.queue.length + this.priorityQueue.length,
      active: this.active,
      completed: this.completed,
      dropped: this.dropped,
      rateDropped: this.rateDropped,
      failed: this.failed,
      retries: this.retries,
      maxSize: this.options.maxSize,
      concurrency: this.options.concurrency,
      maxPerSecond: this.options.maxPerSecond,
    };
  }

  stop(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.priorityQueue.length = 0;
    this.pending.clear();
  }

  private pump(): void {
    if (this.stopped) return;
    while (this.active < this.options.concurrency) {
      const job = this.priorityQueue.shift() ?? this.queue.shift();
      if (!job) return;
      this.active += 1;
      void this.run(job).finally(() => {
        this.pending.delete(job.signature);
        this.active -= 1;
        this.pump();
      });
    }
  }

  /**
   * Hard ceiling on getTransaction calls *started* per second, enforced at
   * fetch time — not enqueue time. Gating at enqueue used to shed signatures
   * even when the queue had capacity, while retries bypassed the cap entirely
   * and produced rate-limit storms. Jobs now wait for a slot instead.
   */
  private async waitForRateSlot(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const now = Date.now();
      while (this.requestTimes.length > 0 && now - this.requestTimes[0] > 1_000) {
        this.requestTimes.shift();
      }
      if (this.requestTimes.length < this.options.maxPerSecond) {
        this.requestTimes.push(now);
        return;
      }
      const oldest = this.requestTimes[0];
      await sleep(Math.max(20, Math.min(1_000, 1_000 - (now - oldest))));
    }
  }

  private async run(job: QueueJob): Promise<void> {
    const urls = this.options.urls?.length ? this.options.urls : [this.options.url];
    let step = 0;
    let rotations = 0;
    while (step < this.options.maxAttempts) {
      if (this.stopped) return;
      step += 1;
      await this.waitForRateSlot();
      if (this.stopped) return;
      const url = urls[this.rpcIndex % urls.length];
      try {
        const tx = await getTransaction(job.signature, { url });
        if (!tx) throw new RpcError("not_found", true);
        this.completed += 1;
        await this.options.onTransaction(tx, job);
        return;
      } catch (error) {
        const status = error instanceof RpcError ? error.status : null;
        // An endpoint-level auth rejection is not a property of the
        // transaction: rotate to the next configured RPC endpoint instead of
        // abandoning every signature in the queue against a dead host.
        if ((status === 401 || status === 403) && urls.length > 1 && rotations < urls.length - 1) {
          rotations += 1;
          this.rpcIndex = (this.rpcIndex + 1) % urls.length;
          this.retries += 1;
          step -= 1; // rotation is not a transaction retry
          this.options.log?.("warn", "RPC endpoint rejected request; rotating", {
            status,
            endpoint: this.rpcIndex,
            endpoints: urls.length,
          });
          continue;
        }
        const retryable = error instanceof RpcError ? error.retryable : true;
        const message = error instanceof Error ? error.message : String(error);
        if (!retryable || step >= this.options.maxAttempts) {
          this.failed += 1;
          this.options.onDrop?.(job, message);
          if (this.failed <= 5 || this.failed % 100 === 0) {
            this.options.log?.("warn", "transaction fetch abandoned", {
              signature: job.signature,
              attempts: step,
              reason: message,
              failed: this.failed,
            });
          }
          return;
        }
        this.retries += 1;
        const backoff = Math.min(4_000, 250 * 2 ** (step - 1)) + Math.floor(Math.random() * 250);
        await sleep(backoff);
      }
    }
  }
}
