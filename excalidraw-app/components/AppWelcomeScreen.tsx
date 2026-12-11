import React from "react";

/**
 * 定制：移除首次打开时画布中央的欢迎块，以及角落的工具栏提示箭头
 * （MenuHint / ToolbarHint / HelpHint）。画布保持干净，不显示任何提示。
 */
export const AppWelcomeScreen: React.FC<{
  onCollabDialogOpen: () => any;
  isCollabEnabled: boolean;
}> = React.memo(() => {
  return null;
});
