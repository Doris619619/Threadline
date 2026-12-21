/** @fileoverview 首页今日备忘录自由笔记面板：延迟加载的富文本编辑、按日恢复和账号同步提示。 */
'use client';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { BookOpen, Ellipsis, Pencil, PictureInPicture2 } from 'lucide-react';
import { Surface } from '@/components/ui/surface';
import { useOptionalCloudRuntime } from '@/features/auth/cloud-runtime-provider';
import { TaskActionsPopover } from '@/features/tasks/components/task-actions-popover';
import { usesLocalWorkspace } from '@/lib/workspace-runtime';
import { getMainDesktopBridge } from '@/lib/desktop-bridge';
import type { MemoSession, MemoState } from './memo-session';
import { getMemoSession } from './memo-session-registry';
import { openMemoWindow } from './use-memo-window';
import { createMemoExtensions } from './memo-extensions';
import { EMPTY_MEMO, parseMemoDocument, sameMemo } from './memo-document';
import { MemoToolbar } from './memo-toolbar';

/** 账号或日期改变时重建独立编辑会话，演示不会读取云账号的本机草稿。 */
export function TodayMemoPanel({ date }: { date: string }) {
  const cloud = useOptionalCloudRuntime();
  const local = usesLocalWorkspace();
  const owner = local ? 'local' : cloud?.user.id;
  const session = useMemo(
    () =>
      owner ? getMemoSession(owner, date, local ? undefined : cloud?.client) : null,
    [cloud?.client, date, local, owner],
  );
  if (!session)
    return (
      <Surface className="memo-panel">
        <h2>今日备忘录</h2>
        <p role="alert">请登录后使用备忘录。</p>
      </Surface>
    );
  return <MemoEditor key={`${owner}:${date}`} date={date} session={session} />;
}

/** 编辑器只处理当前日期；每次输入同步落草稿，失焦或离开时立即启动剩余提交。 */
export function MemoEditor({
  detached = false,
  date,
  session,
}: {
  detached?: boolean;
  date: string;
  session: MemoSession;
}) {
  /** 原生子窗销毁时 React 不一定卸载，显式释放主窗持有的跨窗口订阅。 */
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const unsubscribe = session.subscribe(listener);
      if (detached) window.addEventListener('pagehide', unsubscribe, { once: true });
      return () => {
        window.removeEventListener('pagehide', unsubscribe);
        unsubscribe();
      };
    },
    [session, detached],
  );
  const state = useSyncExternalStore(
    subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const [reading, setReading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [notice, setNotice] = useState('');
  const anchor = useRef<HTMLButtonElement>(null);
  const id = useId();
  const extensions = useMemo(() => createMemoExtensions(setEditorError), []);
  const editor = useEditor({
    extensions,
    content: EMPTY_MEMO,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    injectCSS: false,
    editorProps: {
      attributes: {
        class: 'memo-document',
        role: 'textbox',
        'aria-label': '今日备忘录内容',
        'aria-multiline': 'true',
        spellcheck: 'false',
      },
    },
    /** 解析失败只提示未保存，不伪造成功状态；原编辑内容仍可复制或撤销。 */
    onUpdate: ({ editor: current }) => {
      try {
        session.change(parseMemoDocument(current.getJSON()));
        setEditorError('');
        setNotice('');
      } catch (error) {
        setEditorError(
          error instanceof Error ? error.message : '内容未能保存，请先复制备份。',
        );
      }
    },
    onBlur: () => {
      void session.flush();
    },
  });

  useEffect(() => {
    session.start();
    void session.refresh();
    /** 回到页面或联网后读取最新版本，未确认的草稿由会话保留并比较版本。 */
    const refresh = () => {
      void session.refresh();
    };
    /** 后台前启动提交；本机日志已经在输入事件中同步写入，不依赖异步卸载。 */
    const visibility = () => {
      if (document.visibilityState === 'hidden') void session.flush();
      else refresh();
    };
    window.addEventListener('online', refresh);
    window.addEventListener('pagehide', session.flush);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('pagehide', session.flush);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibility);
      void session.flush();
    };
  }, [session]);

  useEffect(() => {
    if (!editor || !state.ready) return;
    try {
      if (!sameMemo(editor.getJSON() as typeof EMPTY_MEMO, state.content))
        editor
          .chain()
          .setMeta('addToHistory', false)
          .setContent(state.content, { emitUpdate: false })
          .run();
    } catch {
      /* 过大的未保存输入保持在编辑器中，不能被旧快照静默覆盖。 */
    }
  }, [editor, state.content, state.ready]);

  useEffect(() => {
    editor?.setEditable(state.ready && !reading, false);
  }, [editor, reading, state.ready]);

  useEffect(() => {
    // 子窗关闭后会话仍由主窗保护，不能因旧账号存储异常阻止退出时销毁子窗。
    if (detached) return;
    /** 只有无法落盘的输入才阻止关闭；正常的待同步草稿可在下次打开继续提交。 */
    const preventLoss = (event: BeforeUnloadEvent) => {
      if (editorError || (state.dirty && state.storageError)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', preventLoss);
    return () => window.removeEventListener('beforeunload', preventLoss);
  }, [detached, editorError, state.dirty, state.storageError]);

  /** 复制当前编辑器内容，包含尚未提交的输入；权限失败不谎报成功。 */
  async function copyMarkdown() {
    if (!editor) return;
    try {
      await navigator.clipboard.writeText(editor.getMarkdown());
      setNotice('已复制 Markdown');
    } catch {
      setNotice('复制失败，请在正文中选中内容后复制。');
    }
    setMenuOpen(false);
  }

  const body = (
    <>
      {!state.ready && (
        <p className="memo-loading" role="status">
          正在读取备忘录…
        </p>
      )}
      <div
        className="memo-editor"
        hidden={!state.ready}
        data-reading={reading || undefined}
      >
        <EditorContent editor={editor} />
      </div>
      <MemoFeedback session={session} state={state} editorError={editorError} />
    </>
  );
  if (detached) return body;
  return (
    <Surface className="memo-panel" aria-labelledby={`${id}-title`}>
      <header className="memo-header">
        <h2 id={`${id}-title`}>今日备忘录</h2>
        <div className="memo-header-actions">
          {getMainDesktopBridge()?.memoControl && (
            <button
              type="button"
              aria-label="在小窗打开备忘录"
              title="在小窗打开备忘录"
              onClick={openMemoWindow}
            >
              <PictureInPicture2 size={17} />
            </button>
          )}
          <button
            type="button"
            aria-label={reading ? '编辑备忘录' : '阅读备忘录'}
            title={reading ? '编辑备忘录' : '阅读备忘录'}
            disabled={!state.ready}
            onClick={() => setReading(!reading)}
          >
            {reading ? <Pencil size={17} /> : <BookOpen size={17} />}
          </button>
          <button
            ref={anchor}
            type="button"
            aria-label="备忘录更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? id : undefined}
            disabled={!state.ready}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Ellipsis size={19} />
          </button>
        </div>
      </header>
      {menuOpen && (
        <TaskActionsPopover
          id={id}
          anchor={anchor}
          role="menu"
          label="备忘录更多操作"
          onClose={() => setMenuOpen(false)}
        >
          <button type="button" role="menuitem" onClick={() => void copyMarkdown()}>
            复制 Markdown
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              setMenuOpen(false);
              if (window.confirm('清空这一天的备忘录？离开此页前可按 Ctrl+Z 撤销。')) {
                setReading(false);
                editor?.chain().focus().clearContent().run();
              }
            }}
          >
            清空本日内容
          </button>
        </TaskActionsPopover>
      )}
      {editor && state.ready && !reading && <MemoToolbar editor={editor} />}
      {body}
      <footer className="memo-footer">
        <span>{date}</span>
        {notice && (
          <span role="status" aria-live="polite">
            {notice}
          </span>
        )}
      </footer>
    </Surface>
  );
}

/** 两个窗口都只在异常时显示同步反馈和冲突选择。 */
function MemoFeedback({
  session,
  state,
  editorError,
}: {
  session: MemoSession;
  state: MemoState;
  editorError: string;
}) {
  return state.error || state.storageError || editorError ? (
    <div className="memo-feedback" role="alert">
      <p>{editorError || state.storageError || state.error}</p>
      {state.conflict ? (
        <div>
          <button type="button" onClick={session.keepDraft}>
            保留我的版本
          </button>
          <button type="button" onClick={session.acceptRemote}>
            采用云端版本
          </button>
        </div>
      ) : state.error ? (
        <button
          type="button"
          disabled={state.saving}
          onClick={() => void session.refresh()}
        >
          重试同步
        </button>
      ) : null}
    </div>
  ) : null;
}
