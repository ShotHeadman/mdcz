export interface RefreshCoordinator<T> {
  dispose(): void;
  request(): Promise<void>;
  receive(response: T): void;
}

export const createRefreshCoordinator = <T>(input: {
  apply(response: T): void;
  onError?(error: unknown): void;
  onSuccess?(): void;
  read(): Promise<T>;
}): RefreshCoordinator<T> => {
  let disposed = false;
  let dirty = false;
  let inFlight = false;
  let activeRequest: Promise<void> | null = null;
  let received = 0;

  const drain = async (): Promise<void> => {
    try {
      while (dirty && !disposed) {
        dirty = false;
        const receivedBefore = received;
        try {
          const response = await input.read();
          if (disposed) return;
          // Only a pushed snapshot outdates a read. A newer request reads again after it, and discarding this one would
          // leave the screen unchanged for as long as requests arrive faster than reads finish.
          if (received !== receivedBefore) continue;
          input.apply(response);
          input.onSuccess?.();
        } catch (error) {
          if (disposed || dirty || received !== receivedBefore) continue;
          input.onError?.(error);
          return;
        }
      }
    } finally {
      inFlight = false;
      activeRequest = null;
    }
  };

  return {
    receive: (response) => {
      if (disposed) return;
      received += 1;
      dirty = false;
      input.apply(response);
      input.onSuccess?.();
    },
    request: async () => {
      dirty = true;
      if (!inFlight) {
        inFlight = true;
        activeRequest = drain();
      }
      await activeRequest;
    },
    dispose: () => {
      disposed = true;
    },
  };
};
