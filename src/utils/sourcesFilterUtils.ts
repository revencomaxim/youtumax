import type { AiBoardGroup, AiBoardNode, AiBoardNodeKind } from '../types/aiBoard';

export type SourceCategoryFilter = 'all' | 'wired' | 'note' | 'link' | 'voice' | 'media';

export const SOURCE_FILTER_OPTIONS: ReadonlyArray<{
  id: SourceCategoryFilter;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'wired', label: 'Wired' },
  { id: 'note', label: 'Notes' },
  { id: 'link', label: 'Links' },
  { id: 'voice', label: 'Voice' },
  { id: 'media', label: 'Media' },
];

export function getDefaultBoardMobileTab(
  innerWidth?: number,
  hasPendingPrompt = false
): 'canvas' | 'sources' | 'chat' {
  if (hasPendingPrompt) return 'chat';
  if (typeof innerWidth === 'number' && innerWidth > 0 && innerWidth < 768) {
    return 'sources';
  }
  return 'canvas';
}

export function getSourceFilterCategory(
  kind: AiBoardNodeKind
): Exclude<SourceCategoryFilter, 'all' | 'wired'> | 'other' {
  if (kind === 'note' || kind === 'annotation') return 'note';
  if (kind === 'link' || kind === 'website' || kind === 'creator-profile') return 'link';
  if (kind === 'voice') return 'voice';
  if (
    kind === 'file' ||
    kind === 'image' ||
    kind === 'image-editor' ||
    kind === 'visual-blueprint'
  ) {
    return 'media';
  }
  return 'other';
}

export function matchesSourceFilter(
  node: AiBoardNode,
  filter: SourceCategoryFilter,
  isWired: boolean
): boolean {
  if (filter === 'all') return true;
  if (filter === 'wired') return isWired;
  return getSourceFilterCategory(node.kind) === filter;
}

export function computeInitialCollapsedGroupIds(
  groups: ReadonlyArray<Pick<AiBoardGroup, 'id'>>
): Record<string, boolean> {
  if (groups.length <= 2) return {};
  const next: Record<string, boolean> = {};
  groups.forEach((group, idx) => {
    next[group.id] = idx !== 0;
  });
  return next;
}

export function formatSourceTypeBadge(node: AiBoardNode): string {
  switch (node.kind) {
    case 'note':
    case 'annotation':
      return 'NOTE';
    case 'link':
    case 'website':
      return node.platform ? node.platform.toUpperCase() : 'LINK';
    case 'creator-profile':
      return 'CREATOR';
    case 'voice':
      return 'VOICE';
    case 'image':
    case 'image-editor':
      return 'IMAGE';
    case 'visual-blueprint':
      return 'BLUEPRINT';
    case 'file':
      return 'MEDIA';
    case 'output':
      return 'OUTPUT';
    case 'mindmap':
      return 'MINDMAP';
    case 'content-project':
      return 'PROJECT';
    default:
      return String(node.kind).toUpperCase();
  }
}

export function canCreateMindmapFromNode(node: AiBoardNode): boolean {
  return (
    node.kind === 'link' ||
    node.kind === 'note' ||
    node.kind === 'voice' ||
    node.kind === 'file'
  );
}
