import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_TOOLS_HIDDEN_STORAGE_KEY,
  loadBoardToolsHidden,
  saveBoardToolsHidden,
  type MinimalStorageLike,
} from './boardToolsVisibility';

describe('boardToolsVisibility', () => {
  it('defaults to false and persists toggle state cleanly', () => {
    const map = new Map<string, string>();
    const storage: MinimalStorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };

    assert.equal(loadBoardToolsHidden(storage), false);

    saveBoardToolsHidden(true, storage);
    assert.equal(map.get(BOARD_TOOLS_HIDDEN_STORAGE_KEY), 'true');
    assert.equal(loadBoardToolsHidden(storage), true);

    saveBoardToolsHidden(false, storage);
    assert.equal(map.get(BOARD_TOOLS_HIDDEN_STORAGE_KEY), 'false');
    assert.equal(loadBoardToolsHidden(storage), false);
  });

  it('handles unavailable or throwing storage without crashing', () => {
    const throwingStorage: MinimalStorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };

    assert.equal(loadBoardToolsHidden(null), false);
    assert.equal(loadBoardToolsHidden(throwingStorage), false);
    assert.doesNotThrow(() => saveBoardToolsHidden(true, throwingStorage));
  });
});
