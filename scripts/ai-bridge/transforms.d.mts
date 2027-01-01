export interface OutlineTreeNode {
  text: string;
  children: OutlineTreeNode[];
  color?: number;
}

export interface MindMapNodeLite {
  id: string;
  text: string;
  children: string[];
  color?: number | null;
  collapsed?: boolean;
}

export interface MindMapDataLite {
  version: number;
  rootId: string;
  nodes: Record<string, MindMapNodeLite>;
  structure: "mindmap" | "logic" | "org";
}

export interface NotebookLite {
  version: number;
  folders: { id: string; title: string; emoji: string; collapsed: boolean }[];
  notes: { id: string; folderId: string | null; title: string; emoji: string; markdown: string }[];
  activeNoteId: string | null;
}

export function stripOuterCodeFence(text: unknown, lang?: string): string;
export function extractJson(text: unknown): any;
export function recoverTruncatedSkeletonJson(text: unknown): { summary: string; elements: any[] } | null;
export function extractMermaid(text: unknown): string;
export function normalizeSkeletonList(input: unknown, opts?: { maxCount?: number; roughness?: number }): any[];
export function parseOutlineTree(markdown: unknown, fallbackRootText?: string): OutlineTreeNode;
export function treeToMindMapData(tree: Partial<OutlineTreeNode> | undefined, structure?: string): MindMapDataLite;
export function outlineToMindMapData(markdown: unknown, structure?: string, fallbackRootText?: string): MindMapDataLite;
export function mindMapDataToOutline(mm: MindMapDataLite | null | undefined): string;
export function countMindMapNodes(mm: MindMapDataLite | null | undefined): number;
export function findMindMapNodeByText(mm: MindMapDataLite | null | undefined, text?: string): string | null;
export function mergeMindMaps(base: MindMapDataLite, addition: MindMapDataLite, targetParentId?: string | null): MindMapDataLite;
export function extractNoteTitle(markdown: unknown, fallback?: string): string;
export function emptyNotebook(): NotebookLite;
export function upsertNote(
  notebookRaw: NotebookLite | null | undefined,
  options: {
    markdown?: string;
    title?: string;
    folderTitle?: string;
    folderId?: string;
    folderEmoji?: string;
    emoji?: string;
    noteId?: string;
    action?: "create" | "rewrite" | "polish" | "summarize" | "expand" | "todo" | string;
  },
): { notebook: NotebookLite; noteId: string; title: string; created: boolean; action: string };
export function adaptElementsForBackground<T = any>(elements: T[], backgroundColor?: string): T[];
export function resolveEffectiveCanvasBackground(viewBackgroundColor?: string | null, theme?: string | null): string;
