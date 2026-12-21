/** @fileoverview 管理单个无框备忘录的打开白名单、窗口控制和主窗口退出清理。 */
import { BrowserWindow, ipcMain, screen } from 'electron';

let current: { child: BrowserWindow; main: BrowserWindow; url: string } | undefined;

/** 换屏后确保拖动区仍在可用工作区，保留用户手动调整的尺寸。 */
function recoverMemoBounds() {
  const child = current?.child;
  if (!child || child.isDestroyed() || child.isMinimized()) return;
  const bounds = child.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  child.setBounds({
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  });
}

/** 主窗只能唤回自己的小窗，只有已绑定的小窗顶层页面可改变自身置顶与最小化状态。 */
export function registerMemoWindowIpc() {
  screen.on('display-removed', recoverMemoBounds);
  screen.on('display-metrics-changed', recoverMemoBounds);
  ipcMain.handle('desktop:memo', (event, action: unknown) => {
    if (!current || event.senderFrame !== event.sender.mainFrame)
      throw new Error('备忘录窗口不可用');
    const { main, child, url } = current;
    const sender = BrowserWindow.fromWebContents(event.sender);
    if (action === 'focus' && sender === main) {
      if (child.isMinimized()) child.restore();
      recoverMemoBounds();
      child.show();
      child.focus();
      return;
    }
    if (sender !== child || event.senderFrame.url !== url)
      throw new Error('无效的备忘录窗口来源');
    if (action === 'show') {
      if (!child.isVisible()) {
        if (main.isVisible() && !main.isMinimized()) main.minimize();
        child.show();
        child.focus();
      }
    } else if (action === 'minimize') child.minimize();
    else if (action === 'pin' || action === 'unpin')
      child.setAlwaysOnTop(action === 'pin');
    else throw new Error('无效的备忘录窗口操作');
  });
}

/** 仅接收同源固定角色的无参数打开请求，文档与账号均不经过 URL 或原生 IPC。 */
export function createMemoWindowPolicy(
  main: BrowserWindow,
  renderer: string,
  preload: string,
  icon: string,
) {
  const target = new URL(renderer);
  target.search = '?threadline-role=memo';
  const url = target.href;
  /** 主文档重载、崩溃或关闭时，立即销毁仍引用原会话的窗口。 */
  function dispose() {
    if (current?.main !== main) return;
    const { child } = current;
    current = undefined;
    if (!child.isDestroyed()) child.destroy();
  }
  main.on('closed', dispose);
  main.webContents.on('render-process-gone', dispose);
  main.webContents.on('did-start-navigation', (_event, _url, inPlace, top) => {
    if (top && !inPlace) dispose();
  });
  return {
    /** 依据主窗口所在工作区定初始大小，边缘可调整，禁止任意子页面。 */
    open(details: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse {
      if (details.url !== url || details.postBody || current) return { action: 'deny' };
      const bounds = main.getBounds();
      const area = screen.getDisplayMatching(bounds).workArea;
      const width = Math.min(440, area.width);
      const height = Math.min(300, area.height);
      const zoom = main.webContents.getZoomFactor();
      return {
        action: 'allow',
        outlivesOpener: false,
        overrideBrowserWindowOptions: {
          title: '备忘录 · Threadline',
          icon,
          show: false,
          frame: false,
          width,
          height,
          minWidth: Math.min(Math.max(220, Math.ceil(150 * zoom)), width),
          minHeight: Math.min(Math.max(112, Math.ceil(90 * zoom)), height),
          x: Math.max(
            area.x,
            Math.min(bounds.x + bounds.width - width - 24, area.x + area.width - width),
          ),
          y: Math.max(area.y, Math.min(bounds.y + 80, area.y + area.height - height)),
          resizable: true,
          maximizable: false,
          fullscreenable: false,
          alwaysOnTop: true,
          webPreferences: {
            preload,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    },
    /** 关闭时仅恢复仍最小化的主窗，避免打断已切换到计时站的用户。 */
    attach(child: BrowserWindow) {
      current = { child, main, url };
      child.webContents.setZoomMode('isolated');
      child.webContents.setZoomFactor(main.webContents.getZoomFactor());
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      child.webContents.on('will-navigate', (event, next) => {
        if (next !== url) event.preventDefault();
      });
      child.webContents.on('will-redirect', (event) => event.preventDefault());
      child.webContents.on('render-process-gone', () => child.destroy());
      child.on('restore', recoverMemoBounds);
      child.on('closed', () => {
        if (current?.child !== child) return;
        current = undefined;
        if (!main.isDestroyed() && main.isMinimized()) main.restore();
      });
    },
  };
}
