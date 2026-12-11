export const BOARD_TOOLS_HIDDEN_STORAGE_KEY = 'youtumax_agent_board_tools_hidden';

export interface MinimalStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function getDefaultStorage(): MinimalStorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadBoardToolsHidden(storage: MinimalStorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(BOARD_TOOLS_HIDDEN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveBoardToolsHidden(
  hidden: boolean,
  storage: MinimalStorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(BOARD_TOOLS_HIDDEN_STORAGE_KEY, hidden ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private browsing errors cleanly
  }
}
