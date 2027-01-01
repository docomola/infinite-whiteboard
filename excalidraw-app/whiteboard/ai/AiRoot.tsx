import React, { useEffect } from "react";

import { AiAssistantPanel } from "./AiAssistantPanel";
import { AiSettingsCenter } from "./AiDialogs";
import { closeAiModal, useAiUi } from "./aiUiStore";
import { startAiBridgeClient } from "./bridgeClient";

import "./ai.scss";

/**
 * AI 能力根组件：挂载在 WhiteboardChrome 内（继承 .wb-chrome CSS 变量与主题），
 * 启动实时桥接客户端 + window.WBAI SDK，并按状态渲染助手面板与三个弹窗。
 */
export const AiRoot: React.FC = () => {
  const ui = useAiUi();

  useEffect(() => {
    const stop = startAiBridgeClient();
    return () => {
      // 组件真正卸载时停止（React StrictMode 双调用场景由单例保护兼容）
      if (window.__WB_AI_BRIDGE_STOP__ === stop) {
        stop();
      }
    };
  }, []);

  return (
    <>
      {ui.panelOpen && <AiAssistantPanel />}
      {ui.modal && <AiSettingsCenter />}
    </>
  );
};

export { closeAiModal };
