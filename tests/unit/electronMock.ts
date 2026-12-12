import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";

const userDataPath = join(tmpdir(), "mdcz-vitest", String(process.pid));

export const app = {
  isReady: () => false,
  isPackaged: false,
  getAppPath: () => process.cwd(),
  getPath: () => userDataPath,
  getVersion: () => "0.0.0-test",
  commandLine: {
    appendSwitch: () => {},
  },
  setAppUserModelId: () => {},
  exit: () => {},
  relaunch: () => {},
};

export const ipcMain = {
  handle: () => {},
  once: () => {},
  removeHandler: () => {},
};

export const shell = {
  openExternal: async () => "",
  openPath: async () => "",
  showItemInFolder: () => {},
};

export const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
};

export const nativeImage = {
  createFromPath: () => ({}),
};

export const nativeTheme = {
  shouldUseDarkColors: false,
};

export const session = {
  webRequest: {
    onHeadersReceived: () => {},
  },
};

export class BrowserWindow {
  webContents = Object.assign(new EventEmitter(), {
    session,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} },
    setWindowOpenHandler: () => {},
    isDestroyed: () => false,
    isDevToolsOpened: () => false,
    closeDevTools: () => {},
    openDevTools: () => {},
  });

  static getAllWindows(): unknown[] {
    return [];
  }

  isDestroyed(): boolean {
    return false;
  }

  setMenuBarVisibility(): void {}
  setAutoHideMenuBar(): void {}
  setWindowButtonVisibility(): void {}
  setSkipTaskbar(): void {}
  removeMenu(): void {}
  once(): void {}
  on(): void {}
  show(): void {}
  hide(): void {}
  focus(): void {}
  restore(): void {}
  isVisible(): boolean {
    return true;
  }
  isMinimized(): boolean {
    return false;
  }
}

export const Menu = {
  buildFromTemplate: () => ({}),
};

export class Tray {
  setToolTip(): void {}
  setContextMenu(): void {}
  destroy(): void {}
}

export const net = {
  fetch: fetch,
};

export const protocol = {
  registerSchemesAsPrivileged: () => {},
  handle: () => {},
};

export const contextBridge = {
  exposeInMainWorld: () => {},
};

export const ipcRenderer = {
  invoke: async () => undefined,
  on: () => {},
  off: () => {},
  removeListener: () => {},
};
