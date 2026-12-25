export interface TaskExecutorContext {
  signal: AbortSignal;
}

export class TaskExecutor<TItem> {
  private pauseRequested = false;
  private stopRequested = false;
  private activeRun: Promise<void> | null = null;
  private controller: AbortController | null = null;

  constructor(
    private readonly deps: {
      concurrency: number;
      runItem: (item: TItem, context: TaskExecutorContext) => Promise<void>;
    },
  ) {
    if (!Number.isInteger(deps.concurrency) || deps.concurrency < 1) {
      throw new Error("TaskExecutor concurrency must be a positive integer");
    }
  }

  execute(items: readonly TItem[], signal?: AbortSignal): Promise<void> {
    if (this.activeRun) throw new Error("TaskExecutor is already active");

    this.pauseRequested = false;
    this.stopRequested = false;
    this.controller = new AbortController();
    const run = this.run(items, this.controller, signal);
    this.activeRun = run;
    const clear = () => {
      if (this.activeRun === run) {
        this.activeRun = null;
        this.controller = null;
      }
    };
    void run.then(clear, clear);
    return run;
  }

  pause(): void {
    if (this.activeRun) this.pauseRequested = true;
  }

  stop(): void {
    if (!this.activeRun || this.stopRequested) return;
    this.stopRequested = true;
    this.controller?.abort();
  }

  private async run(items: readonly TItem[], controller: AbortController, signal?: AbortSignal): Promise<void> {
    let nextIndex = 0;
    let fatalError: unknown;
    const context: TaskExecutorContext = {
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    };

    const worker = async (): Promise<void> => {
      while (!this.pauseRequested && !this.stopRequested && fatalError === undefined && nextIndex < items.length) {
        const item = items[nextIndex++];
        try {
          await this.deps.runItem(item, context);
        } catch (error) {
          if (fatalError === undefined) {
            fatalError = error;
            controller.abort(error);
          }
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(this.deps.concurrency, items.length) }, worker));
    if (fatalError !== undefined) throw fatalError;
  }
}
