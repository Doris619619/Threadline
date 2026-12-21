/** @fileoverview 小窗仅挂载当天正文和按需出现的原生窗口操作，编辑器运行在自己的页面内。 */
'use client';
import { Minus, Pin, PinOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getThreadlineDesktopBridge } from '@/lib/desktop-bridge';
import { MemoEditor } from './today-memo-panel';
import { memoConnect, memoReady, type MemoConnection } from './use-memo-window';

/** 同源主窗提供会话。独立渲染确保粘贴、选区、快捷键和输入法都属于小窗。 */
export function DesktopMemoWindow() {
  const [connection, setConnection] = useState<MemoConnection>();
  const [pinned, setPinned] = useState(true);
  const [error, setError] = useState('');
  const bridge = getThreadlineDesktopBridge();
  useEffect(() => {
    /** 不在此页面初始化登录或新建仓储，直接订阅主窗传来的会话。 */
    const receive = (event: Event) =>
      setConnection((event as CustomEvent<MemoConnection>).detail);
    window.addEventListener(memoConnect, receive);
    window.opener?.postMessage(memoReady, '*');
    return () => window.removeEventListener(memoConnect, receive);
  }, []);
  useEffect(() => {
    if (!connection || bridge?.role !== 'memo') return;
    document.title = '备忘录 · ' + connection.date;
    void bridge.memoControl('show').catch(() => window.close());
  }, [connection, bridge]);
  if (!connection || bridge?.role !== 'memo') return null;
  /** 只在原生操作成功后更新按钮状态。 */
  async function control(action: 'pin' | 'unpin' | 'minimize') {
    if (bridge?.role !== 'memo') return;
    try {
      await bridge.memoControl(action);
      if (action !== 'minimize') setPinned(action === 'pin');
      setError('');
    } catch {
      setError('窗口操作失败，请重试。');
    }
  }
  return (
    <main className="memo-window" aria-label="备忘录小窗">
      <div className="memo-window-edge">
        <div className="memo-window-drag" />
        <div className="memo-window-controls">
          <button
            type="button"
            title={pinned ? '取消置顶' : '置顶'}
            aria-label={pinned ? '取消置顶' : '置顶'}
            onClick={() => void control(pinned ? 'unpin' : 'pin')}
          >
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
          <button
            type="button"
            title="最小化"
            aria-label="最小化备忘录"
            onClick={() => void control('minimize')}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            title="关闭"
            aria-label="关闭备忘录"
            onClick={() => window.close()}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <MemoEditor
        key={connection.date}
        detached
        session={connection.session}
        date={connection.date}
      />
    </main>
  );
}
