import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiBoardNode } from '../types/aiBoard';
import {
  canCreateMindmapFromNode,
  computeInitialCollapsedGroupIds,
  formatSourceTypeBadge,
  getDefaultBoardMobileTab,
  matchesSourceFilter,
} from './sourcesFilterUtils';

function makeNode(overrides: Partial<AiBoardNode> = {}): AiBoardNode {
  return {
    id: 'n1',
    kind: 'note',
    title: 'Sample Node',
    x: 0,
    y: 0,
    width: 320,
    height: 180,
    zIndex: 1,
    accentColor: '#F59E0B',
    content: 'Some content here',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

test('getDefaultBoardMobileTab defaults to sources on mobile (<768) and canvas on desktop', () => {
  assert.equal(getDefaultBoardMobileTab(390), 'sources');
  assert.equal(getDefaultBoardMobileTab(767), 'sources');
  assert.equal(getDefaultBoardMobileTab(768), 'canvas');
  assert.equal(getDefaultBoardMobileTab(1280), 'canvas');
  assert.equal(getDefaultBoardMobileTab(390, true), 'chat');
  assert.equal(getDefaultBoardMobileTab(undefined), 'canvas');
});

test('computeInitialCollapsedGroupIds expands <=2 groups and collapses groups 2+ when >=3 groups exist', () => {
  assert.deepEqual(computeInitialCollapsedGroupIds([]), {});
  assert.deepEqual(computeInitialCollapsedGroupIds([{ id: 'g1' }, { id: 'g2' }]), {});
  assert.deepEqual(computeInitialCollapsedGroupIds([{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }]), {
    g1: false,
    g2: true,
    g3: true,
  });
});

test('matchesSourceFilter accurately classifies notes, links, voice, media, and wired status', () => {
  const note = makeNode({ kind: 'note' });
  const link = makeNode({ kind: 'link' });
  const website = makeNode({ kind: 'website' });
  const voice = makeNode({ kind: 'voice' });
  const file = makeNode({ kind: 'file' });
  const image = makeNode({ kind: 'image' });
  const output = makeNode({ kind: 'output' });

  assert.equal(matchesSourceFilter(note, 'all', false), true);
  assert.equal(matchesSourceFilter(output, 'all', false), true);
  assert.equal(matchesSourceFilter(note, 'wired', false), false);
  assert.equal(matchesSourceFilter(note, 'wired', true), true);

  assert.equal(matchesSourceFilter(note, 'note', false), true);
  assert.equal(matchesSourceFilter(link, 'note', false), false);
  assert.equal(matchesSourceFilter(link, 'link', false), true);
  assert.equal(matchesSourceFilter(website, 'link', false), true);
  assert.equal(matchesSourceFilter(voice, 'voice', false), true);
  assert.equal(matchesSourceFilter(file, 'media', false), true);
  assert.equal(matchesSourceFilter(image, 'media', false), true);
  assert.equal(matchesSourceFilter(output, 'note', true), false);
});

test('formatSourceTypeBadge & canCreateMindmapFromNode match card schemas', () => {
  assert.equal(formatSourceTypeBadge(makeNode({ kind: 'note' })), 'NOTE');
  assert.equal(
    formatSourceTypeBadge(makeNode({ kind: 'link', platform: 'instagram' })),
    'INSTAGRAM'
  );
  assert.equal(formatSourceTypeBadge(makeNode({ kind: 'link' })), 'LINK');
  assert.equal(formatSourceTypeBadge(makeNode({ kind: 'voice' })), 'VOICE');
  assert.equal(formatSourceTypeBadge(makeNode({ kind: 'file' })), 'MEDIA');
  assert.equal(formatSourceTypeBadge(makeNode({ kind: 'output' })), 'OUTPUT');

  assert.equal(canCreateMindmapFromNode(makeNode({ kind: 'note' })), true);
  assert.equal(canCreateMindmapFromNode(makeNode({ kind: 'output' })), false);
});
