/**
 * @fileoverview 定义 Renderer 可调用的窄 Electron bridge 及其无 bridge Web 回退读取方式。
 */

import type {
  CompactPresentation,
  CompactViewMode,
  DesktopViewMode,
  WindowStateConfig,
} from '@/lib/desktop-window-policy';
import type { DesktopUpdateBridge } from '@/lib/desktop-update';
import type { AutoStartState } from '@/lib/desktop-auto-start';

export type DesktopWindowStates = Partial<Record<DesktopViewMode, WindowStateConfig>>;

export type DesktopHydrationPayload = {
  requestId: number;
  mode: DesktopViewMode;
  presentation: CompactPresentation;
  windowStates: DesktopWindowStates;
};

export type DesktopTransitionCommand = DesktopHydrationPayload;

/** Main 裁决的桌面状态不携带 Renderer requestId，避免命令关联与权威状态版本混用。 */
export type CanonicalDesktopState = Omit<DesktopHydrationPayload, 'requestId'>;

export type NativeApplyResult = {
  requestId: number;
  stateRevision: number;
  mode: DesktopViewMode;
  presentation: CompactPresentation;
  geometry: WindowStateConfig;
  visibleSurface: 'main' | 'edge';
  fallback: boolean;
  reason?: string;
};

/** Main 主动广播的完整桌面状态；Renderer 按 stateRevision 单调应用。 */
export type NativeDesktopStateChanged = CanonicalDesktopState & {
  stateRevision: number;
  geometry: WindowStateConfig;
  visibleSurface: 'main' | 'edge';
  origin: 'renderer-command' | 'edge-restore' | 'second-instance' | 'recovery';
  reason?: string;
};

export type NativeGeometryChanged = {
  geometry: WindowStateConfig;
  mode: DesktopViewMode;
  origin: 'user' | 'content';
  nativeRevision: number;
};

/** Main 主动广播的 full 窗口最大化状态；紧凑窗口永远视为未最大化。 */
export type NativeMainWindowMaximizeChanged = {
  isMaximized: boolean;
};

export type PresentationRollback = {
  mode: DesktopViewMode;
  reason: string;
};

export type ReportPdfExportResult =
  { canceled: true } | { canceled: false; filePath: string };

type Unsubscribe = () => void;

export type TimerStationCommand =
  | {
      action: 'configure';
      layout: 'horizontal' | 'vertical';
      count: number;
      pinned: boolean;
    }
  | { action: 'close' | 'minimize' | 'focus' };

export type ThreadlineDesktopBridge =
  | (DesktopUpdateBridge & {
      environment: 'electron';
      role: 'main';
      memoControl?: (action: 'focus') => Promise<void>;
      timerStationControl?: (command: TimerStationCommand) => Promise<void>;
      getAutoStartState: () => Promise<AutoStartState>;
      setAutoStartEnabled: (enabled: boolean) => Promise<AutoStartState>;
      deferAutoStart: () => Promise<AutoStartState>;
      hydrateDesktopState: (
        payload: DesktopHydrationPayload,
      ) => Promise<NativeApplyResult>;
      transitionWindow: (
        command: DesktopTransitionCommand,
      ) => Promise<NativeApplyResult>;
      bringToFront: () => Promise<NativeApplyResult>;
      resizeCompactContent: (mode: CompactViewMode, height: number) => Promise<void>;
      setAppearanceTheme: (
        theme: 'blue' | 'anya' | 'cottage' | 'classic',
      ) => Promise<void>;
      showEntryWindow: (purpose?: 'startup' | 'authentication') => Promise<void>;
      minimizeMainWindow: () => Promise<void>;
      closeMainWindow: () => Promise<void>;
      getMainWindowMaximized: () => Promise<boolean>;
      toggleMainWindowMaximized: () => Promise<boolean>;
      exportReportPdf: () => Promise<ReportPdfExportResult>;
      openMailto: (url: string) => Promise<void>;
      acknowledgeNativeState: (stateRevision: number) => Promise<void>;
      onNativeStateChanged: (
        listener: (event: NativeDesktopStateChanged) => void,
      ) => Unsubscribe;
      onNativeGeometryChanged: (
        listener: (event: NativeGeometryChanged) => void,
      ) => Unsubscribe;
      onMainWindowMaximizeChanged: (
        listener: (event: NativeMainWindowMaximizeChanged) => void,
      ) => Unsubscribe;
      onPresentationRollback: (
        listener: (event: PresentationRollback) => void,
      ) => Unsubscribe;
    })
  | { environment: 'electron'; role: 'timer-station' }
  | {
      environment: 'electron';
      role: 'memo';
      memoControl: (action: 'show' | 'minimize' | 'pin' | 'unpin') => Promise<void>;
    }
  | {
      environment: 'electron';
      role: 'edge-tab';
      restoreMain: () => Promise<NativeApplyResult>;
      edgePointer: (phase: 'start' | 'move' | 'end' | 'cancel') => Promise<boolean>;
    };

declare global {
  interface Window {
    threadlineDesktop?: ThreadlineDesktopBridge;
  }
}

/** 同步读取预加载 bridge；普通 Web/PWA 永远返回 undefined。 */
export function getThreadlineDesktopBridge(): ThreadlineDesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.threadlineDesktop;
}

/** 判断当前 Renderer 是否为 Electron 的主业务窗口。 */
export function getMainDesktopBridge():
  Extract<ThreadlineDesktopBridge, { role: 'main' }> | undefined {
  const bridge = getThreadlineDesktopBridge();
  return bridge?.role === 'main' ? bridge : undefined;
}
