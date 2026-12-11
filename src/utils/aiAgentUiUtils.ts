export type AgentPopoverKind = 'config' | 'tools' | null;

/**
 * Toggles between mutually exclusive AI Agent popovers ('config' | 'tools').
 * Clicking the already-open popover closes it; clicking the other switches immediately.
 */
export function toggleAgentPopover(
  current: AgentPopoverKind,
  target: Exclude<AgentPopoverKind, null>
): AgentPopoverKind {
  return current === target ? null : target;
}

export interface AgentConfigIndicatorInput {
  focusPreset?: string | null;
  activeSkillId?: string | null;
  boardScope?: string | null;
  quickMode?: string | null;
  productionFormat?: string | null;
  isDiscoveryScope?: boolean;
}

/**
 * Returns true when any non-default AI Agent configuration is active so the
 * header Config trigger can display a subtle Tungsten Amber indicator dot.
 */
export function hasNonDefaultAgentConfig(input: AgentConfigIndicatorInput): boolean {
  const focus = (input.focusPreset || 'poppy-balanced').trim();
  const hasCustomFocus = focus !== '' && focus !== 'poppy-balanced';
  const hasActiveSkill = Boolean(input.activeSkillId && input.activeSkillId.trim());
  const scope = (input.boardScope || 'chat_only').trim();
  const hasBoardScope = scope === 'selected' || scope === 'entire_board';
  const format = (input.productionFormat || 'auto').trim();
  const hasCustomFormat = format !== '' && format !== 'auto';
  const isDiscovery = Boolean(input.isDiscoveryScope);

  return hasCustomFocus || hasActiveSkill || hasBoardScope || hasCustomFormat || isDiscovery;
}

export interface ActiveToolsCountInput {
  quickMode?: string | null;
  brainstormMode?: boolean;
  activeTool?: string | null;
}

/**
 * Counts currently active tool/audit toggles for badge feedback on the + Tools button.
 */
export function countActiveToolsState(input: ActiveToolsCountInput): number {
  let count = 0;
  if (input.quickMode && input.quickMode !== 'general') count += 1;
  if (input.brainstormMode) count += 1;
  if (input.activeTool && input.activeTool !== 'chat') count += 1;
  return count;
}

/**
 * Cleanly appends an '@' or '/' trigger token into the composer draft and returns
 * the updated text and cursor index so the autocomplete/prompt popover opens immediately.
 */
export function insertComposerTriggerToken(
  draft: string,
  token: '@' | '/'
): { nextDraft: string; nextCaretPos: number } {
  const current = draft ?? '';
  if (token === '/' && current.trim().length === 0) {
    return { nextDraft: '/', nextCaretPos: 1 };
  }
  const needsSpace = current.length > 0 && !/\s$/.test(current);
  const nextDraft = `${current}${needsSpace ? ' ' : ''}${token}`;
  return { nextDraft, nextCaretPos: nextDraft.length };
}

export interface LinkedContextStripInput {
  linkedAssetsCount?: number;
  hasActiveProject?: boolean;
  hasApprovedBrief?: boolean;
  hasAttachment?: boolean;
  hasSelectedContext?: boolean;
  hasActiveToolChip?: boolean;
}

/**
 * Determines whether the slim horizontal linked-context strip above the composer
 * should render at all. Returns false when nothing is linked so it takes zero vertical space.
 */
export function shouldShowLinkedContextStrip(input: LinkedContextStripInput): boolean {
  return Boolean(
    (input.linkedAssetsCount ?? 0) > 0 ||
      input.hasActiveProject ||
      input.hasApprovedBrief ||
      input.hasAttachment ||
      input.hasSelectedContext ||
      input.hasActiveToolChip
  );
}
