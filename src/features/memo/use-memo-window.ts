/** @fileoverview 主窗按当前日期打开同源备忘录小窗，复用已有的保存队列，账号退出时撤销连接。 */
'use client';
import { useEffect, useEffectEvent, useState } from 'react';
import { getMainDesktopBridge } from '@/lib/desktop-bridge';
import { usesLocalWorkspace } from '@/lib/workspace-runtime';
import { useOptionalCloudRuntime } from '@/features/auth/cloud-runtime-provider';
import { getMemoSession } from './memo-session-registry';

const openEvent = 'threadline:open-memo';
export const memoReady = 'threadline:memo-ready';
export const memoConnect = 'threadline:memo-connect';
export type MemoConnection = {
  date: string;
  session: ReturnType<typeof getMemoSession>;
};

/** 标题栏和右栏使用同一个入口，不依赖右栏当前是否展开。 */
export function openMemoWindow() {
  window.dispatchEvent(new Event(openEvent));
}

/** 主窗负责会话，小窗有独立的 DOM 选区和输入法。只向自己打开且地址匹配的页面传递引用。 */
export function useMemoWindow(date: string) {
  const cloud = useOptionalCloudRuntime();
  const local = usesLocalWorkspace();
  const owner = local ? 'local' : cloud?.user.id;
  const client = local ? undefined : cloud?.client;
  const [error, setError] = useState('');
  /** 点击入口时取得最新工作日期，导航不会重建或重定向正在编辑的小窗。 */
  const selectedDate = useEffectEvent(() => date);
  useEffect(() => {
    const control = getMainDesktopBridge()?.memoControl;
    if (!control || !owner) return;
    const url = new URL(window.location.href);
    url.search = '?threadline-role=memo';
    url.hash = '';
    let child: Window | null = null;
    let connection: MemoConnection | undefined;
    let timeout: number | undefined;
    let connected = false;
    /** 仅握手信号使用消息事件，同源窗口直接共享对象，正文不会广播给其他页面。 */
    function connect() {
      if (!child || child.closed || child.location.href !== url.href || !connection)
        return;
      window.clearTimeout(timeout);
      connected = true;
      child.dispatchEvent(new CustomEvent(memoConnect, { detail: connection }));
    }
    /** 子窗口重载也重新接入原日期，不能从 URL 自行指定账号或日期。 */
    function ready(event: MessageEvent) {
      if (event.source === child && event.data === memoReady) connect();
    }
    /** 重复打开使用新的显式选中日期；仅切换主窗口日期不会替换正在编辑的内容。 */
    const open = () => {
      const selected = selectedDate();
      setError('');
      connection = { date: selected, session: getMemoSession(owner, selected, client) };
      if (child && !child.closed) {
        if (!connected) return;
        connect();
        void control('focus').catch(() => setError('备忘录小窗未能恢复，请重试。'));
        return;
      }
      connected = false;
      child = window.open(url.href, 'threadline-memo');
      if (!child) {
        setError('备忘录小窗未能打开，请重试。');
        return;
      }
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        if (!child?.closed) {
          child?.close();
          setError('备忘录小窗加载超时，请重试。');
        }
      }, 20000);
    };
    window.addEventListener('message', ready);
    window.addEventListener(openEvent, open);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('message', ready);
      window.removeEventListener(openEvent, open);
      child?.close();
    };
  }, [owner, client]);
  return error;
}
