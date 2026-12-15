import { Toaster, TooltipProvider } from "@mdcz/ui";
import { ConfirmDialogHost } from "@mdcz/views/common";
import { ThemeProvider, useTheme } from "@mdcz/views/shell";
import { QueryClientProvider } from "@tanstack/react-query";
import { createHashHistory, createRouter, RouterProvider } from "@tanstack/react-router";

import { DEMO } from "./client";
import { syncTitleBarTheme } from "./desktop";
import { queryClient } from "./lib/queryClient";
import { routeTree } from "./routeTree.gen";

// GitHub Pages serves no fallback page for app routes, so the demo keeps its route in the hash.
const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  history: DEMO ? createHashHistory() : undefined,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Bottom-right keeps toasts clear of the native window controls; neutral colors keep the app's palette.
const AppToaster = () => <Toaster position="bottom-right" theme={useTheme().theme} />;

export const AppRouter = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider onResolvedThemeChange={syncTitleBarTheme}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <AppToaster />
        <ConfirmDialogHost />
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);
