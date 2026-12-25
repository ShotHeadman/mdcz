import { createAbortError } from "./utils/abort";

const sleepWithAbort = (durationMs: number, signal?: AbortSignal): Promise<void> => {
  return new Promise((resolve, reject) => {
    if (!signal) {
      setTimeout(resolve, durationMs);
      return;
    }

    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, durationMs);

    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(createAbortError());
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
};

export class ScrapeRestGate {
  private startedCount = 0;

  private gate: Promise<void> = Promise.resolve();

  constructor(
    private readonly restAfterCount: number,
    private readonly restSeconds: number,
    private readonly onRest: (message: string) => void,
  ) {}

  async waitBeforeStart(signal?: AbortSignal): Promise<void> {
    let release: ((value?: void | PromiseLike<void>) => void) | undefined;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.gate;
    this.gate = next;

    await previous;

    try {
      this.startedCount += 1;
      const completedCount = this.startedCount - 1;
      const shouldRest = completedCount > 0 && completedCount % this.restAfterCount === 0;
      if (!shouldRest) {
        return;
      }

      this.onRest(`Reached ${completedCount} files; resting for ${this.restSeconds}s`);
      await sleepWithAbort(this.restSeconds * 1000, signal);
    } finally {
      release?.();
    }
  }
}
