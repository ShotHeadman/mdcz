export type DesktopRouteId =
  | "overview"
  | "brief"
  | "workbench"
  | "pending"
  | "tools"
  | "library"
  | "libraries"
  | "settings"
  | "logs"
  | "about";

export interface DesktopRouteDefinition {
  id: DesktopRouteId;
  path: string;
  group: "primary" | "system";
}

export const DESKTOP_ROUTE_DEFINITIONS: DesktopRouteDefinition[] = [
  { id: "overview", path: "/overview", group: "primary" },
  { id: "brief", path: "/brief", group: "primary" },
  { id: "workbench", path: "/workbench", group: "primary" },
  { id: "pending", path: "/pending", group: "primary" },
  { id: "library", path: "/library", group: "primary" },
  { id: "tools", path: "/tools", group: "primary" },
  { id: "libraries", path: "/libraries", group: "system" },
  { id: "settings", path: "/settings", group: "system" },
  { id: "logs", path: "/logs", group: "system" },
  { id: "about", path: "/about", group: "system" },
];

/** The nav path a page sits under: a movie's detail page opens only from the library, so it stays the library's. */
export const sectionPathOf = (pathname: string): string => (pathname.startsWith("/scrape/") ? "/library" : pathname);

export const PRIMARY_DESKTOP_ROUTES = DESKTOP_ROUTE_DEFINITIONS.filter((route) => route.group === "primary");
export const SYSTEM_DESKTOP_ROUTES = DESKTOP_ROUTE_DEFINITIONS.filter((route) => route.group === "system");
