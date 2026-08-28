/**
 * A small async pool: N probe jobs run at once (decoders are expensive),
 * everything else waits its turn. Dropping 500 files enqueues 500 tasks;
 * the UI stays responsive and cards hydrate as results land.
 */
export interface QueueTask {
  run: () => Promise<void>;
}

export class IngestQueue {
  private readonly concurrency: number;
  private running = 0;
  private readonly waiting: QueueTask[] = [];
  /** called whenever pending count changes (waiting + running) */
  onPending?: (pending: number) => void;

  constructor(concurrency = 2) {
    this.concurrency = concurrency;
  }

  get pending(): number {
    return this.running + this.waiting.length;
  }

  enqueue(task: QueueTask): void {
    this.waiting.push(task);
    this.onPending?.(this.pending);
    this.pump();
  }

  private pump(): void {
    while (this.running < this.concurrency && this.waiting.length > 0) {
      const task = this.waiting.shift()!;
      this.running++;
      task
        .run()
        .catch(() => {
          /* task.run() is expected to handle its own errors */
        })
        .finally(() => {
          this.running--;
          this.onPending?.(this.pending);
          this.pump();
        });
    }
  }
}
