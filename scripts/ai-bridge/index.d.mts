export interface AiBridgeInstance {
  middleware: (req: any, res: any, next?: () => void) => void;
  handle: (req: any, res: any) => Promise<boolean>;
  invokeTool: (toolName: string, args?: Record<string, any>, ctx?: Record<string, any>) => Promise<any>;
  getInfo: (req?: any) => { url: string; token: string; cloudDir: string; tokenFile: string; globalPointerFile: string; onlineClients: number };
  getToken: () => string;
  getTokenFile: () => string;
  broadcastSseEvent: (event: string, data: unknown) => void;
  close: () => void;
}

export function createAiBridge(options?: {
  cloudDir?: string;
  docsDir?: string;
  strictAuth?: boolean;
  token?: string;
  publicHost?: string;
}): AiBridgeInstance;

export function parseRemoteFileName(fileName: string): { name: string; id: string } | null;
export function extractNoteTitle(markdown: unknown, fallback?: string): string;
