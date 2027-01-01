/**
 * AI 面板与弹窗的轻量 UI 状态（不污染白板文档 store）。
 * AI 面板内容按当前工作模式自动适配（白板图形 / 思维脑图 / 笔记 / AI 画板生图），不再维护页签状态。
 */
import { useSyncExternalStore } from "react";

export type AiModalKind = "settings" | "integrations" | "docs" | null;

export interface AiUiState {
  panelOpen: boolean;
  modal: AiModalKind;
  initialDocSlug?: string;
}

let state: AiUiState = {
  panelOpen: false,
  modal: null,
  initialDocSlug: undefined,
};

const listeners = new Set<() => void>();
function emit() {
  for (const l of [...listeners]) {
    l();
  }
}
function setState(patch: Partial<AiUiState>) {
  state = { ...state, ...patch };
  emit();
}

export function useAiUi(): AiUiState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => state,
    () => state,
  );
}

export function openAiPanel(): void {
  setState({ panelOpen: true });
}

export function closeAiPanel(): void {
  setState({ panelOpen: false });
}

export function toggleAiPanel(): void {
  setState({ panelOpen: !state.panelOpen });
}

export function isAiPanelOpen(): boolean {
  return state.panelOpen;
}

export function openAiModal(modal: Exclude<AiModalKind, null>, docSlug?: string): void {
  setState({ modal, initialDocSlug: docSlug });
}

export function closeAiModal(): void {
  setState({ modal: null });
}
