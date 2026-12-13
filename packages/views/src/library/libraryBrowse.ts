import {
  DEFAULT_LIBRARY_SORT,
  LIBRARY_SORT_FIELDS,
  LIBRARY_SORT_ORDERS,
  type LibrarySort,
  type LibrarySortField,
  type LibrarySortOrder,
} from "@mdcz/shared/libraryPagination";
import {
  LIBRARY_HEALTH_ISSUES,
  type LibraryEntryDto,
  type LibraryHealthIssue,
  type LibrarySummaryResponse,
  libraryEntrySchema,
} from "@mdcz/shared/serverDtos";
import { useState } from "react";
import type { LibraryFacetSelection } from "./healthIssues";
import type { LibraryBrowseControls } from "./LibraryBrowsePanel";

/**
 * The library page's filters live in the URL, so the libraries page can link straight to a filtered view and going
 * back from a movie returns to the list as it was left.
 */
export interface LibraryBrowseSearch {
  libraryId?: string;
  multiVersion?: true;
  health?: LibraryHealthIssue;
  /** The ignored movies, in place of one issue. */
  ignored?: true;
  actor?: string;
  studio?: string;
  tag?: string;
  /** The text typed into the search box. */
  q?: string;
  available?: LibraryEntryDto["available"];
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

export const parseLibraryBrowseSearch = (search: Record<string, unknown>): LibraryBrowseSearch => ({
  libraryId: text(search.libraryId),
  multiVersion: search.multiVersion === true ? true : undefined,
  health: search.ignored === true ? undefined : LIBRARY_HEALTH_ISSUES.find((issue) => issue === search.health),
  ignored: search.ignored === true ? true : undefined,
  actor: text(search.actor),
  studio: text(search.studio),
  tag: text(search.tag),
  q: text(search.q),
  available: libraryEntrySchema.shape.available.options.find((value) => value === search.available),
});

export const toLibraryListScope = ({
  libraryId,
  multiVersion,
  health,
  ignored,
  actor,
  studio,
  tag,
}: LibraryBrowseSearch) => ({
  libraryId,
  multiVersion,
  health,
  ignored,
  actor,
  studio,
  tag,
});

const facetFromSearch = (search: LibraryBrowseSearch): LibraryFacetSelection | undefined =>
  search.actor
    ? { kind: "actor", name: search.actor }
    : search.studio
      ? { kind: "studio", name: search.studio }
      : search.tag
        ? { kind: "tag", name: search.tag }
        : undefined;

type LibraryView = LibraryBrowseControls["view"];

const VIEW_STORAGE_KEY = "mdcz.library.view";
const SORT_STORAGE_KEY = "mdcz.library.sort";

/** The list or wall is the viewer's preference, not a filter, so it is remembered here rather than in the URL. */
export const useLibraryView = () => {
  const [view, setViewState] = useState<LibraryView>(() =>
    typeof localStorage !== "undefined" && localStorage.getItem(VIEW_STORAGE_KEY) === "wall" ? "wall" : "list",
  );
  const setView = (next: LibraryView) => {
    setViewState(next);
    localStorage.setItem(VIEW_STORAGE_KEY, next);
  };
  return { view, onViewChange: setView };
};

const readStoredLibrarySort = (): LibrarySort => {
  if (typeof localStorage === "undefined") return DEFAULT_LIBRARY_SORT;
  try {
    const parsed = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) ?? "") as Partial<LibrarySort>;
    const sortBy = LIBRARY_SORT_FIELDS.find((field) => field === parsed.sortBy);
    const sortOrder = LIBRARY_SORT_ORDERS.find((order) => order === parsed.sortOrder);
    return sortBy && sortOrder ? { sortBy, sortOrder } : DEFAULT_LIBRARY_SORT;
  } catch {
    return DEFAULT_LIBRARY_SORT;
  }
};

export const useLibrarySort = () => {
  const [sort, setSortState] = useState<LibrarySort>(readStoredLibrarySort);
  const persist = (next: LibrarySort) => {
    setSortState(next);
    if (typeof localStorage !== "undefined") localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(next));
  };
  return {
    sortBy: sort.sortBy,
    sortOrder: sort.sortOrder,
    // Switching to date defaults to newest first; switching to number or title defaults to A→Z.
    onSortByChange: (sortBy: LibrarySortField) =>
      persist({ sortBy, sortOrder: sortBy === "createdAt" ? "desc" : "asc" }),
    onSortOrderChange: (sortOrder: LibrarySortOrder) => persist({ ...sort, sortOrder }),
  };
};

export const createLibraryBrowseControls = (input: {
  search: LibraryBrowseSearch;
  libraries: LibraryBrowseControls["libraries"];
  summary: LibrarySummaryResponse | undefined;
  update: (search: LibraryBrowseSearch) => void;
  view: LibraryView;
  onViewChange: (view: LibraryView) => void;
  sortBy: LibrarySortField;
  sortOrder: LibrarySortOrder;
  onSortByChange: (sortBy: LibrarySortField) => void;
  onSortOrderChange: (sortOrder: LibrarySortOrder) => void;
  fixBlockedReason?: string;
  onFix: LibraryBrowseControls["onFix"];
  onIgnore: LibraryBrowseControls["onIgnore"];
  onRestore: LibraryBrowseControls["onRestore"];
}): LibraryBrowseControls => {
  const { search, update } = input;
  return {
    libraries: input.libraries,
    libraryId: search.libraryId,
    multiVersion: search.multiVersion,
    summary: input.summary,
    health: search.health,
    ignored: search.ignored === true,
    facet: facetFromSearch(search),
    view: input.view,
    sortBy: input.sortBy,
    sortOrder: input.sortOrder,
    // Another library has other actors and issues, so its filters start over.
    onLibraryChange: (libraryId) => update({ libraryId }),
    onMultiVersionChange: (active) => update({ ...search, multiVersion: active || undefined }),
    onHealthChange: (health) => update({ ...search, health, ignored: undefined }),
    onIgnoredChange: (ignored) => update({ ...search, health: undefined, ignored: ignored || undefined }),
    onFacetChange: (facet) =>
      update({
        libraryId: search.libraryId,
        multiVersion: search.multiVersion,
        health: search.health,
        ignored: search.ignored,
        ...(facet ? { [facet.kind]: facet.name } : {}),
      }),
    onClear: () => update({ libraryId: search.libraryId }),
    onViewChange: input.onViewChange,
    onSortByChange: input.onSortByChange,
    onSortOrderChange: input.onSortOrderChange,
    fixBlockedReason: input.fixBlockedReason,
    onFix: input.onFix,
    onIgnore: input.onIgnore,
    onRestore: input.onRestore,
  };
};
