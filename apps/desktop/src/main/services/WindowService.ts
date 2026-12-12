import { existsSync } from "node:fs";
import { join } from "node:path";
import { CUSTOM_TITLE_BAR_ARG, type DesktopBridgeEvents } from "@mdcz/shared/desktopBridge";
import { app, BrowserWindow, nativeImage, nativeTheme, shell } from "electron";
import windowStateKeeper from "electron-window-state";
import iconPath from "../../../build/icon.png?asset";
import { APP_URL, isTrustedRendererUrl } from "../rendererTrust";
import {
  buildTitleBarOverlay,
  resolveCustomTitleBarWindowOptions,
  shouldSyncTitleBarOverlay,
} from "./windowTitleBarOptions";

const appIcon = nativeImage.createFromPath(iconPath);

const DEFAULT_WINDOW_WIDTH = 1100;
const DEFAULT_WINDOW_HEIGHT = 750;
const MIN_WINDOW_WIDTH = 900;
const MIN_WINDOW_HEIGHT = 640;

export interface MainWindowCreationOptions {
  useCustomTitleBar: boolean;
  startMinimizedToTray: boolean;
  /** Answers whether the window may close now; when it may not, it calls `proceed` once closing may go ahead. */
  holdClose: (proceed: () => void) => boolean;
}

// Links with target="_blank" and window.open() go to the system browser; the app never opens a second window.
export const openExternalInstead = ({ url }: { url: string }): { action: "deny" } => {
  if (/^https?:\/\//iu.test(url)) void shell.openExternal(url);
  return { action: "deny" };
};

const installRendererIsolation = (mainWindow: BrowserWindow): void => {
  const { webContents } = mainWindow;
  webContents.setWindowOpenHandler(openExternalInstead);
  webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererUrl(url)) {
      event.preventDefault();
    }
  });
};

const resolvePreloadPath = (): string => {
  const candidates = ["../preload/index.js", "../preload/index.cjs", "../preload/index.mjs"];

  for (const candidate of candidates) {
    const absolutePath = join(__dirname, candidate);

    if (existsSync(absolutePath)) {
      return absolutePath;
    }
  }

  return join(__dirname, "../preload/index.js");
};

export class WindowService {
  private mainWindow: BrowserWindow | null = null;

  private useCustomTitleBar = false;

  private closeToTray = false;

  createMainWindow(options: MainWindowCreationOptions): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow;
    }

    const state = windowStateKeeper({
      defaultWidth: DEFAULT_WINDOW_WIDTH,
      defaultHeight: DEFAULT_WINDOW_HEIGHT,
    });
    const preloadPath = resolvePreloadPath();

    const mainWindow = new BrowserWindow({
      x: state.x,
      y: state.y,
      width: state.width,
      height: state.height,
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
      title: "MDCz",
      show: false,
      skipTaskbar: process.platform !== "darwin" && options.startMinimizedToTray,
      autoHideMenuBar: true,
      icon: appIcon,
      ...resolveCustomTitleBarWindowOptions({
        useCustomTitleBar: options.useCustomTitleBar,
        isDark: nativeTheme.shouldUseDarkColors,
      }),
      webPreferences: {
        preload: preloadPath,
        additionalArguments: options.useCustomTitleBar ? [CUSTOM_TITLE_BAR_ARG] : [],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });

    installRendererIsolation(mainWindow);

    mainWindow.setMenuBarVisibility(false);
    if (process.platform !== "darwin") {
      mainWindow.removeMenu();
    }

    state.manage(mainWindow);

    mainWindow.once("ready-to-show", () => {
      if (!options.startMinimizedToTray) {
        mainWindow.show();
      }
    });
    // The page is web's app, titled for the browser.
    mainWindow.on("page-title-updated", (event) => event.preventDefault());
    // Without browser chrome, mouse side buttons and Alt+←/→ (⌘[ / ⌘] on macOS) are how a user walks history.
    const { navigationHistory } = mainWindow.webContents;
    const walkHistory = (direction: "back" | "forward") => {
      if (direction === "back" && navigationHistory.canGoBack()) navigationHistory.goBack();
      if (direction === "forward" && navigationHistory.canGoForward()) navigationHistory.goForward();
    };
    mainWindow.on("app-command", (_event, command) => {
      if (command === "browser-backward") walkHistory("back");
      if (command === "browser-forward") walkHistory("forward");
    });
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.shift || input.control) return;
      const keys =
        process.platform === "darwin"
          ? { held: input.meta && !input.alt, back: "[", forward: "]" }
          : { held: input.alt && !input.meta, back: "ArrowLeft", forward: "ArrowRight" };
      if (!keys.held || (input.key !== keys.back && input.key !== keys.forward)) return;
      event.preventDefault();
      walkHistory(input.key === keys.back ? "back" : "forward");
    });

    mainWindow.on("close", (event) => {
      if (this.closeToTray) {
        event.preventDefault();
        this.hideToTray();
        return;
      }
      // Elsewhere closing the window quits the app; on macOS the app and its server keep running.
      if (process.platform !== "darwin" && !options.holdClose(() => mainWindow.close())) {
        event.preventDefault();
      }
    });

    mainWindow.on("closed", () => {
      if (this.mainWindow === mainWindow) {
        this.mainWindow = null;
      }
    });

    this.mainWindow = mainWindow;
    this.useCustomTitleBar = options.useCustomTitleBar;

    return mainWindow;
  }

  async loadMainWindow(): Promise<void> {
    const mainWindow = this.getMainWindow();
    if (!mainWindow) {
      throw new Error("Main window has not been created");
    }

    await mainWindow.loadURL(`${APP_URL}/overview`);
  }

  send<TEvent extends keyof DesktopBridgeEvents>(event: TEvent, payload: DesktopBridgeEvents[TEvent]): void {
    this.getMainWindow()?.webContents.send(`desktop:${event}`, payload);
  }

  toggleDevTools(): void {
    const mainWindow = this.getMainWindow();

    if (!mainWindow) {
      return;
    }

    if (mainWindow.webContents.isDevToolsOpened()) {
      mainWindow.webContents.closeDevTools();
    } else {
      mainWindow.webContents.openDevTools();
    }
  }

  getMainWindow(): BrowserWindow | null {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow;
    }

    return null;
  }

  hideToTray(): void {
    const mainWindow = this.getMainWindow();
    if (!mainWindow) {
      return;
    }

    if (process.platform !== "darwin") {
      mainWindow.setSkipTaskbar(true);
    }

    mainWindow.hide();
  }

  showMainWindow(): void {
    const mainWindow = this.getMainWindow();

    if (!mainWindow) {
      return;
    }

    if (process.platform !== "darwin") {
      mainWindow.setSkipTaskbar(false);
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.show();
    mainWindow.focus();
  }

  syncTitleBarOverlay(isDark: boolean): void {
    if (!this.useCustomTitleBar || !shouldSyncTitleBarOverlay()) {
      return;
    }

    const mainWindow = this.getMainWindow();
    if (!mainWindow) {
      return;
    }

    mainWindow.setTitleBarOverlay(buildTitleBarOverlay(isDark));
  }

  applyUiConfig(config: {
    closeToTray: boolean;
    hideDock: boolean;
    hideMenu: boolean;
    hideWindowButtons: boolean;
  }): void {
    this.closeToTray = config.closeToTray;
    // hideDock: macOS only — hide/show the app icon in the Dock
    if (process.platform === "darwin" && app.dock) {
      if (config.hideDock) {
        app.dock.hide();
      } else {
        app.dock.show();
      }
    }

    const mainWindow = this.getMainWindow();
    if (!mainWindow) return;

    // hideMenu: toggle menu bar visibility (all platforms)
    mainWindow.setMenuBarVisibility(!config.hideMenu);
    mainWindow.setAutoHideMenuBar(config.hideMenu);

    // hideWindowButtons: macOS only — toggle traffic light buttons
    if (process.platform === "darwin") {
      mainWindow.setWindowButtonVisibility(!config.hideWindowButtons);
    }
  }
}
