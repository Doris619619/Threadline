/** @fileoverview 在真实 Electron 受限协议下验证备忘录小窗、双向编辑、独立日期、窗口控制和关闭恢复。 */
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect as baseExpect } from 'playwright/test';
import { removeAllowedBuildTarget } from './desktop-build-runtime.mjs';

const expect = baseExpect.configure({ timeout: 15000 });
const userData = await mkdtemp(join(tmpdir(), 'threadline-memo-'));
const app = await electron.launch({
  args: ['.', '--user-data-dir=' + userData],
  env: { ...process.env, THREADLINE_ELECTRON_RENDERER_URL: 'threadline://app/' },
});
const errors = [];
/** 只读原生窗口状态，避免仅用 DOM 可见性判断最小化和置顶。 */
async function surfaces() {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => ({
      role: new URL(win.webContents.getURL()).searchParams.get('threadline-role'),
      visible: win.isVisible() && !win.isMinimized(),
      pinned: win.isAlwaysOnTop(),
    })),
  );
}
/** 在顶边显示操作后按可访问名称使用原生控制。 */
async function control(popup, name) {
  await popup.mouse.move((await popup.evaluate(() => innerWidth)) - 50, 16);
  const button = popup.getByRole('button', { name, exact: true });
  await expect(popup.locator('.memo-window-controls')).toHaveCSS('opacity', '1');
  await button.click();
}
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  const entry = page.getByRole('button', { name: '备忘录', exact: true });
  await expect(entry).toBeVisible();
  await page.evaluate(() =>
    localStorage.setItem(
      'threadline.appearance.v1',
      JSON.stringify({
        theme: 'classic',
        font: 'source-han-serif',
        colorMode: 'light',
      }),
    ),
  );
  await page.reload();
  await page.getByRole('button', { name: /^右栏显示内容/ }).click();
  await page.getByRole('menuitemradio', { name: '今日备忘录' }).click();
  const mainEditor = page.locator('.memo-document');
  await expect(mainEditor).toHaveAttribute('contenteditable', 'true');
  await mainEditor.fill('出发前带上小书包');
  const opened = app.waitForEvent('window');
  await page.getByRole('button', { name: '在小窗打开备忘录' }).click();
  const popup = await opened;
  popup.on('pageerror', (error) => errors.push(error.message));
  const editor = popup.locator('.memo-document');
  await expect(editor).toHaveText('出发前带上小书包');
  await expect.poll(surfaces).toEqual(
    expect.arrayContaining([
      { role: 'memo', pinned: true, visible: true },
      { role: 'main', pinned: false, visible: false },
    ]),
  );
  await expect(
    popup.locator('.memo-header,.memo-toolbar,.memo-footer,.tl-window'),
  ).toHaveCount(0);
  await expect(popup.locator('html')).toHaveAttribute('data-theme', 'classic');
  await editor.click();
  await popup.keyboard.press('Control+a');
  await editor.evaluate((node) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      'text/plain',
      '今晚回宿舍前，记得这三件事。\n\n1. 带上小书包\n2. 取三个快递\n3. **送生日礼物**\n\n到宿舍后整理书桌。',
    );
    node.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(editor.locator('li')).toHaveCount(3);
  await expect(mainEditor.locator('strong')).toHaveText('送生日礼物');
  await popup.keyboard.press('Control+End');
  await popup.keyboard.insertText('早点休息。');
  await expect(mainEditor).toContainText('早点休息。');
  await popup.mouse.move(110, 120);
  await expect(popup.locator('.memo-window-controls')).toHaveCSS('opacity', '0');
  await mkdir('test-results/memo-window', { recursive: true });
  await popup.screenshot({ path: 'test-results/memo-window/classic.png' });
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('role=memo'),
    );
    win.setSize(240, 140);
  });
  await editor.fill('窄窗长文测试'.repeat(120));
  await popup.keyboard.press('Control+End');
  await expect
    .poll(() =>
      popup
        .locator('.memo-editor')
        .evaluate((area) => area.scrollTop > 0 && area.scrollWidth <= area.clientWidth),
    )
    .toBe(true);
  await expect(
    popup.evaluate(() => window.open('https://example.com/') === null),
  ).resolves.toBe(true);
  await expect(
    page.evaluate(
      () =>
        window.open(
          'threadline://app/?threadline-role=memo&extra=1',
          'threadline-memo-other',
        ) === null,
    ),
  ).resolves.toBe(true);
  await control(popup, '取消置顶');
  await expect
    .poll(surfaces)
    .toContainEqual({ role: 'memo', visible: true, pinned: false });
  await control(popup, '最小化备忘录');
  await expect
    .poll(surfaces)
    .toContainEqual({ role: 'memo', visible: false, pinned: false });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('role=main'))
      .restore(),
  );
  await mainEditor.fill('主窗接着编辑');
  await expect(editor).toHaveText('主窗接着编辑');
  await entry.click();
  await expect
    .poll(surfaces)
    .toContainEqual({ role: 'memo', visible: true, pinned: false });
  expect((await surfaces()).filter((win) => win.role === 'memo')).toHaveLength(1);
  await page.getByRole('button', { name: '后一天', exact: true }).click();
  await expect(mainEditor).toHaveText('');
  await expect(editor).toHaveText('主窗接着编辑');
  await entry.click();
  await expect(editor).toHaveText('');
  await editor.fill('明天再做');
  await control(popup, '关闭备忘录');
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(mainEditor).toHaveText('明天再做');
  await page.getByRole('button', { name: '前一天', exact: true }).click();
  await expect(mainEditor).toHaveText('主窗接着编辑');
  const reopened = app.waitForEvent('window');
  await entry.click();
  const second = await reopened;
  await expect(second.locator('.memo-document')).toHaveText('主窗接着编辑');
  await control(second, '关闭备忘录');
  await expect.poll(surfaces).toEqual([{ role: 'main', visible: true, pinned: false }]);
  const lastOpened = app.waitForEvent('window');
  await entry.click();
  const last = await lastOpened;
  await expect(last.locator('.memo-document')).toHaveText('主窗接着编辑');
  await page.reload();
  await expect.poll(() => last.isClosed()).toBe(true);
  await expect(entry).toBeVisible();
  expect(errors).toEqual([]);
  console.log(
    'PASS: memo popup, shared edits and paste, pin/minimize, reuse, dates, close and restore',
  );
} finally {
  await app.close();
  if (userData.startsWith(join(tmpdir(), 'threadline-memo-')))
    await removeAllowedBuildTarget(userData, [userData]);
}
