export const ASSET_NAMING_MODES = ["fixed", "followVideo"] as const;
export const NFO_NAMING_MODES = ["both", "movie", "filename"] as const;
export const MOVIE_NFO_BASE_NAME = "movie";

export type AssetNamingMode = (typeof ASSET_NAMING_MODES)[number];
export type NfoNamingMode = (typeof NFO_NAMING_MODES)[number];

/** The kinds a movie has one file of. */
export const MOVIE_ASSET_KINDS = ["thumb", "poster", "landscape", "fanart", "trailer"] as const;
export type MovieAssetKind = (typeof MOVIE_ASSET_KINDS)[number];
export type MovieAssetFileNames = Record<MovieAssetKind, string>;

export const isMovieAssetKind = (kind: string): kind is MovieAssetKind =>
  (MOVIE_ASSET_KINDS as readonly string[]).includes(kind);

const FIXED_MOVIE_ASSET_FILE_NAMES: MovieAssetFileNames = {
  thumb: "thumb.jpg",
  poster: "poster.jpg",
  landscape: "landscape.jpg",
  fanart: "fanart.jpg",
  trailer: "trailer.mp4",
};

export const isMovieNfoBaseName = (value: string): boolean => value.trim().toLowerCase() === MOVIE_NFO_BASE_NAME;

export const buildMovieAssetFileNames = (
  movieBaseName: string,
  assetNamingMode: AssetNamingMode = "fixed",
): MovieAssetFileNames => {
  const trimmedBaseName = movieBaseName.trim();
  if (assetNamingMode !== "followVideo" || trimmedBaseName.length === 0) {
    return { ...FIXED_MOVIE_ASSET_FILE_NAMES };
  }

  return {
    thumb: `${trimmedBaseName}-thumb.jpg`,
    poster: `${trimmedBaseName}-poster.jpg`,
    landscape: `${trimmedBaseName}-landscape.jpg`,
    fanart: `${trimmedBaseName}-fanart.jpg`,
    trailer: `${trimmedBaseName}-trailer.mp4`,
  };
};
