import { type ActorSyncFollowUp, notifyMediaServersOfPublish } from "@mdcz/runtime/mediaserver";
import type { NetworkClient } from "@mdcz/runtime/network";
import { runtimeLoggerService } from "@mdcz/runtime/shared";
import type { Configuration } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import type { StageNameChecker } from "./stageNameChecker";

/**
 * What follows any change to the files media servers read. Every writer reports here, so scrapes, maintenance, tools and
 * edits all reach the media servers the same way.
 */
export class PublicationFollowUp {
  constructor(
    private readonly deps: {
      networkClient: NetworkClient;
      actorSync?: Pick<ActorSyncFollowUp, "collect" | "finish">;
      stageNames?: Pick<StageNameChecker, "checkPublished">;
    },
  ) {}

  /** Settles once the media servers have been told; a failure is logged and never thrown. */
  async published(input: {
    directories: readonly string[];
    configuration: Configuration;
    /** Set by runs that end with `finished`, which then syncs the actors they published. */
    runId?: string;
    actors?: readonly string[];
    /** The paths media servers play the published movies through. */
    videos?: readonly string[];
  }): Promise<void> {
    const { directories, configuration, runId, actors = [], videos = [] } = input;
    if (runId) this.deps.actorSync?.collect(runId, { actors, directories, videos }, configuration);
    // A new name may be a performer's new stage name, so its check runs while the run goes on.
    if (actors.length)
      this.deps.stageNames
        ?.checkPublished(actors)
        .catch((error) =>
          runtimeLoggerService
            .getLogger("StageNames")
            .warn(`Could not queue stage name checks: ${toErrorMessage(error)}`),
        );
    await notifyMediaServersOfPublish(
      this.deps.networkClient,
      configuration,
      directories,
      runtimeLoggerService.getLogger("MediaServerNotify"),
    );
  }

  finished(runId: string): void {
    void this.deps.actorSync
      ?.finish(runId)
      .catch((error) =>
        runtimeLoggerService
          .getLogger("ActorSync")
          .error(`Actor sync after publishing failed: ${toErrorMessage(error)}`),
      );
  }
}
