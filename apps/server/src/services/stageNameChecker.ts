import { readFile } from "node:fs/promises";
import { atomicWriteFile } from "@mdcz/media-store";
import type { ActorSourceProvider } from "@mdcz/runtime/actorSource";
import { isUnrecoverableNetworkError } from "@mdcz/runtime/network";
import { type RuntimeLogger, toErrorMessage } from "@mdcz/runtime/shared";
import { toUniqueActorNames } from "@mdcz/shared/actorNames";
import type { Configuration } from "@mdcz/shared/config";
import { nameMappingKey, type StageNamesResponse } from "@mdcz/shared/nameMappings";

// A link between two names stays true; checking again after this long finds the links a site added since.
const RECHECK_AFTER_MS = 90 * 24 * 60 * 60 * 1000;

interface StageNameCheck {
  /** Every name the performer used, the checked one first. */
  names: string[];
  checkedAt: string;
}

interface StageNameState {
  /** Set by the user's first library check; scrapes check new actors only from then on. */
  enabled: boolean;
  /** By name key, every name of a checked performer. */
  checks: Map<string, StageNameCheck>;
}

const isFresh = (check: StageNameCheck | undefined): boolean =>
  check !== undefined && Date.now() - Date.parse(check.checkedAt) < RECHECK_AFTER_MS;

export interface StageNameCheckerDependencies {
  filePath: string;
  actorSources: Pick<ActorSourceProvider, "lookupStageNames">;
  configuration: () => Promise<Configuration>;
  logger: RuntimeLogger;
  /** Called whenever the saved checks or the run change. */
  onChange: () => void;
}

/** Checks actors' stage names one at a time in the background and keeps what it finds in the data folder. */
export class StageNameChecker {
  #state?: Promise<StageNameState>;
  readonly #pending = new Map<string, string>();
  #worker: Promise<void> | null = null;
  #run: Omit<StageNamesResponse["run"], "running" | "pending"> = { checked: 0, failed: 0, error: null };

  constructor(private readonly deps: StageNameCheckerDependencies) {}

  /** Queues the library's names not checked recently, and from then on the actors scrapes publish. */
  async checkLibrary(names: readonly string[]): Promise<void> {
    const state = await this.load();
    if (!state.enabled) {
      state.enabled = true;
      await this.save(state);
    }
    this.queue(state, names);
  }

  /** Queues a published movie's actors once the user has had the library checked. */
  async checkPublished(names: readonly string[]): Promise<void> {
    const state = await this.load();
    if (state.enabled) this.queue(state, names);
  }

  /** Drops the queued names; the one being checked finishes. */
  cancel(): void {
    this.#pending.clear();
    this.deps.onChange();
  }

  async close(): Promise<void> {
    this.#pending.clear();
    await this.#worker;
  }

  /** The performers the library files under two or more names, and how far checking the library's actors got. */
  async summary(library: readonly { name: string }[]): Promise<StageNamesResponse> {
    const { checks } = await this.load();
    const parent = new Map<string, string>();
    const root = (key: string): string => {
      const up = parent.get(key);
      if (up === undefined || up === key) return key;
      const top = root(up);
      parent.set(key, top);
      return top;
    };
    for (const check of checks.values()) {
      const [first, ...rest] = check.names.map(nameMappingKey);
      for (const key of rest) parent.set(root(key), root(first));
    }
    const libraryByRoot = new Map<string, string[]>();
    for (const { name } of library) {
      const key = nameMappingKey(name);
      if (!checks.has(key)) continue;
      libraryByRoot.set(root(key), [...(libraryByRoot.get(root(key)) ?? []), name]);
    }
    const splits = new Map([...libraryByRoot].filter(([, names]) => names.length > 1));
    for (const check of checks.values()) {
      for (const name of check.names) splits.get(root(nameMappingKey(name)))?.push(name);
    }
    return {
      checked: library.filter(({ name }) => isFresh(checks.get(nameMappingKey(name)))).length,
      total: library.length,
      splits: [...splits.values()].map((names) => toUniqueActorNames(names)),
      run: { ...this.#run, running: this.#worker !== null, pending: this.#pending.size },
    };
  }

  /** One check covers every name its performer used, so names already covered recently are skipped. */
  private queue(state: StageNameState, names: readonly string[]): void {
    for (const name of toUniqueActorNames(names)) {
      const key = nameMappingKey(name);
      if (!this.#pending.has(key) && !isFresh(state.checks.get(key))) this.#pending.set(key, name);
    }
    if (this.#worker || this.#pending.size === 0) return;
    this.#run = { checked: 0, failed: 0, error: null };
    this.#worker = this.work(state).finally(() => {
      this.#worker = null;
      this.deps.onChange();
    });
    this.deps.onChange();
  }

  private async work(state: StageNameState): Promise<void> {
    const { checks } = state;
    for (const [key, name] of this.#pending) {
      this.#pending.delete(key);
      // A check of another of the performer's names may have covered this one since it was queued.
      if (isFresh(checks.get(key))) continue;
      try {
        const names = await this.deps.actorSources.lookupStageNames(await this.deps.configuration(), name);
        const check = { names, checkedAt: new Date().toISOString() };
        for (const each of names) checks.set(nameMappingKey(each), check);
        await this.save(state);
        this.#run.checked += 1;
      } catch (error) {
        const message = toErrorMessage(error);
        this.deps.logger.warn(`Could not check the stage names of ${name}: ${message}`);
        if (isUnrecoverableNetworkError(error)) {
          // Every other name would meet the same refusal.
          this.#pending.clear();
          this.#run.error = message;
        } else {
          this.#run.failed += 1;
        }
      }
      this.deps.onChange();
    }
  }

  private async save(state: StageNameState): Promise<void> {
    await atomicWriteFile(
      this.deps.filePath,
      JSON.stringify({ enabled: state.enabled, checks: Object.fromEntries(state.checks) }),
    );
  }

  private load(): Promise<StageNameState> {
    this.#state ??= readFile(this.deps.filePath, "utf8").then(
      (text) => {
        const saved = JSON.parse(text) as { enabled: boolean; checks: Record<string, StageNameCheck> };
        return { enabled: saved.enabled, checks: new Map(Object.entries(saved.checks)) };
      },
      (error: NodeJS.ErrnoException): StageNameState => {
        if (error.code === "ENOENT") return { enabled: false, checks: new Map() };
        throw error;
      },
    );
    return this.#state;
  }
}
