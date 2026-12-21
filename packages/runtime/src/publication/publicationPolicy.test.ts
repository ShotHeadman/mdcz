import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultConfiguration } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveLibraryDirectWrite } from "../library/mediaLibraryService";
import { FileOrganizer } from "../scrape/FileOrganizer";
import { resolvePublicationAssetLayout } from "./assetLayout";
import { createStagingDirectory, removeStagingDirectory } from "./publicationJournal";
import { matchCloudMount, parseLinuxMountInfo, publicationPolicy, resolveNameSpelling } from "./publicationPolicy";

const mac = vi.hoisted(() => ({ release: "", mounts: "" }));
vi.mock("node:os", async (original) => ({ ...(await original<object>()), release: () => mac.release }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<object>()),
  execFile: (_file: string, done: (error: null, output: { stdout: string }) => void) =>
    done(null, { stdout: mac.mounts }),
}));

const SAMPLE_MOUNTINFO = [
  "22 1 0:21 / / rw,relatime shared:1 - ext4 /dev/sda1 rw",
  "48 22 0:42 / /mnt/cloud rw,nosuid,nodev shared:18 - fuse.clouddrive2 CloudFS rw",
  "49 22 0:43 / /mnt/cloud/local rw,relatime shared:19 - ext4 /dev/sdb1 rw",
  "50 22 0:44 / /mnt/my\\040drive rw,nosuid shared:20 - fuse.rclone gdrive: rw",
  "51 22 0:45 / /mnt/generic rw,nosuid shared:21 - fuse clouddrive2 rw",
  "52 22 0:46 / /mnt/ntfs rw,nosuid shared:22 - fuseblk /dev/sdc1 rw",
].join("\n");

const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  publicationPolicy.reset();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("publicationPolicy", () => {
  it("reads mount tables for cloud mounts and for macOS 27 SMB shares, which take decomposed names", async () => {
    const entries = parseLinuxMountInfo(SAMPLE_MOUNTINFO);
    expect(matchCloudMount("/mnt/cloud/movies/ABC-123", entries)).toEqual({
      mountPoint: "/mnt/cloud",
      fsType: "fuse.clouddrive2",
    });
    expect(matchCloudMount("/mnt/cloud/local/movies", entries)).toBeUndefined();
    expect(matchCloudMount("/mnt/my drive/videos", entries)).toEqual({
      mountPoint: "/mnt/my drive",
      fsType: "fuse.rclone",
    });
    expect(matchCloudMount("/mnt/generic/sub", entries)).toEqual({
      mountPoint: "/mnt/generic",
      fsType: "fuse",
    });
    expect(matchCloudMount("/mnt/ntfs/sub", entries)).toBeUndefined();
    expect(matchCloudMount("/var/media/sub", entries)).toBeUndefined();

    mac.mounts = [
      "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
      `//user@nas._smb._tcp.local/Media on ${"/Volumes/ビデオ (Bak)".normalize("NFD")} (smbfs, nodev, nosuid, mounted by user)`,
      "/dev/disk5s1 on /Volumes/ビデオ (Bak)/usb (exfat, local, nodev, nosuid, noowners)",
    ].join("\n");
    const share = "/Volumes/ビデオ (Bak)/Fin";
    const composed = "可愛すずか";
    const decomposed = composed.normalize("NFD");
    for (const [platform, release, directory, expected] of [
      ["darwin", "27.0.0", share, decomposed],
      ["darwin", "27.0.0", "/Volumes/ビデオ (Bak)/usb/Fin", composed],
      ["darwin", "27.0.0", "/Users/user/Movies", composed],
      ["darwin", "25.6.0", share, composed],
      ["linux", "27.0.0", share, composed],
    ] as const) {
      vi.spyOn(process, "platform", "get").mockReturnValue(platform);
      mac.release = release;
      expect((await resolveNameSpelling(directory))(composed)).toBe(expected);
    }

    vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    mac.release = "27.0.0";
    const source = await mkdtemp(path.join(tmpdir(), "mdcz-fc2-"));
    directories.push(source);
    const bonus = "FC2-123456 メイキング2.mp4".normalize("NFD");
    await writeFile(path.join(source, bonus), "bonus");
    const layout = await new FileOrganizer().resolveOutputPlan(
      {
        mode: "move",
        outputDir: share,
        metadataDir: share,
        targetVideoPath: path.join(share, "FC2-123456-CD1.mp4"),
        nfoPath: path.join(share, "FC2-123456 Title.nfo"),
        renameSubtitles: true,
      },
      path.join(source, "FC2-123456.mp4"),
    );
    expect(layout.sidecars).toEqual([
      {
        kind: "feature",
        sourcePath: path.join(source, bonus),
        targetPath: path.join(share, "FC2-123456 Title メイキング2.mp4".normalize("NFD")),
      },
    ]);

    const video = path.join(share, `${decomposed}.mp4`);
    const { staged } = await resolvePublicationAssetLayout({
      layout: {
        mode: "preserve",
        sourceVideoPath: video,
        targetVideoPath: video,
        outputDir: share,
        metadataDir: share,
        existingMetadataDir: share,
        nfoPath: path.join(share, `${decomposed}.nfo`),
        sidecars: [],
      },
      config: {
        ...defaultConfiguration,
        personSync: { ...defaultConfiguration.personSync, downloadActorPhotos: true, personImageSources: ["local"] },
      },
      crawlerData: {
        title: composed,
        number: "ABC-123",
        actors: [composed],
        genres: [],
        scene_images: [],
        website: Website.DMM,
      },
      naming: { sharedFolder: false, assetNaming: "followVideo", nfoNaming: "both", sceneImages: false },
    });
    for (const name of [`${composed}-poster.jpg`, `.actors/${composed}.jpg`])
      expect(staged.get(name)).toBe(path.join(share, name.normalize("NFD")));
  });

  it("redirects staging to local storage only for direct-write libraries and learned EIO roots", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "mdcz-pub-policy-"));
    directories.push(root);
    const localStaging = path.join(root, "data", "staging");
    const cloudOut = path.join(root, "cloud-out");
    const localOut = path.join(root, "local-out");
    const libraries = [
      { placement: "move", sourcePath: path.join(root, "cloud-in"), outputPath: cloudOut, directWrite: true },
      { placement: "move", sourcePath: path.join(root, "cloud-src"), outputPath: localOut, directWrite: false },
      { placement: "inPlace", sourcePath: path.join(root, "inplace-cloud"), outputPath: "", directWrite: true },
    ];

    expect(resolveLibraryDirectWrite(libraries, path.join(cloudOut, "ABC-123"))).toEqual({
      directWrite: true,
      root: cloudOut,
    });
    expect(resolveLibraryDirectWrite(libraries, path.join(localOut, "ABC-123"))).toEqual({
      directWrite: false,
      root: localOut,
    });
    expect(resolveLibraryDirectWrite(libraries, path.join(root, "inplace-cloud", "ABC-123"))).toEqual({
      directWrite: true,
      root: path.join(root, "inplace-cloud"),
    });

    publicationPolicy.configure({
      stagingRoot: () => localStaging,
      resolveTarget: (targetPath) => resolveLibraryDirectWrite(libraries, targetPath),
    });

    const cloudStaging = await createStagingDirectory(path.join(cloudOut, "ABC-123"));
    expect(path.dirname(cloudStaging)).toBe(localStaging);
    expect(existsSync(cloudOut)).toBe(false);
    await removeStagingDirectory(cloudStaging);

    const localMovieDir = path.join(localOut, "ABC-123");
    const localStagingDir = await createStagingDirectory(localMovieDir);
    expect(path.dirname(localStagingDir)).toBe(localMovieDir);
    await removeStagingDirectory(localStagingDir);

    // Learning EIO on one movie inside a library latches the owning library root for subsequent movies.
    await publicationPolicy.markDirectWrite(path.join(localOut, "MovieA", "movie.nfo"), () => undefined);
    expect(await publicationPolicy.isDirectWrite(path.join(localOut, "MovieB", "poster.jpg"))).toBe(true);
    const learnedStaging = await createStagingDirectory(path.join(localOut, "MovieB"));
    expect(path.dirname(learnedStaging)).toBe(localStaging);
    await removeStagingDirectory(learnedStaging);
  });
});
