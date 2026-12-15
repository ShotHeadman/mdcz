import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { nfoGenerator } from "@mdcz/runtime/scrape/nfo";
import { Website } from "@mdcz/shared/enums";

// usage: tsx scripts/site/build-library.ts <site-assets checkout> <library dir>
// Writes the sample library in the in-place layout MDCz itself produces, with MDCz's own NFO writer.

interface SampleFilm {
  number: string;
  title: string;
  plot: string;
  genres: string[];
  actors: string[];
  director: string;
  series: string;
  studio: string;
  publisher: string;
  releaseDate: string;
  minutes: number;
  /** Five-point, as DMM rates. */
  rating: number;
  bytes: number;
}

const [assets, library] = process.argv.slice(2).map((arg) => path.resolve(arg));
if (!assets || !library) throw new Error("usage: build-library.ts <site-assets checkout> <library dir>");

const films: SampleFilm[] = JSON.parse(readFileSync(path.join(assets, "films.json"), "utf8"));
const sampleVideo = new URL("../../tests/fixtures/mock-media/sample.mp4", import.meta.url);

rmSync(library, { recursive: true, force: true });
for (const film of films) {
  const source = path.join(assets, film.number);
  const dir = path.join(library, film.number);
  mkdirSync(path.join(dir, "extrafanart"), { recursive: true });

  const video = path.join(dir, `${film.number}.mp4`);
  copyFileSync(sampleVideo, video);
  // Sparse: the library shows real film sizes while the disk holds the 2 KB sample.
  truncateSync(video, film.bytes);

  const stills = readdirSync(path.join(source, "stills")).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const poster = path.join(dir, "poster.jpg");
  const thumb = path.join(dir, "thumb.jpg");
  const fanart = path.join(dir, "fanart.jpg");
  const trailer = path.join(dir, "trailer.mp4");
  copyFileSync(path.join(source, "poster.jpg"), poster);
  copyFileSync(path.join(source, "trailer.mp4"), trailer);
  copyFileSync(path.join(source, "stills", stills[0]), thumb);
  copyFileSync(thumb, fanart);
  const sceneImages = stills.map((file, index) => {
    const target = path.join(dir, "extrafanart", `fanart${index + 1}.jpg`);
    copyFileSync(path.join(source, "stills", file), target);
    return target;
  });

  const nfo = nfoGenerator.buildXml(
    {
      number: film.number,
      title: film.title,
      plot: film.plot,
      genres: film.genres,
      actors: film.actors,
      director: film.director,
      series: film.series,
      studio: film.studio,
      publisher: film.publisher,
      release_date: film.releaseDate,
      durationSeconds: film.minutes * 60,
      rating: film.rating,
      scene_images: [],
      website: Website.OFFICIAL,
    },
    { assets: { poster, thumb, fanart, trailer, sceneImages, downloaded: [] } },
  );
  writeFileSync(path.join(dir, `${film.number}.nfo`), nfo);
}
console.log(`${films.length} films in ${library}`);
