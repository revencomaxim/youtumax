import React from 'react';
import { Brain, GraduationCap, Sparkles, X } from 'lucide-react';
import type { AiCustomSkill, BrandProfile, ChatFocusPreset } from '../../types/aiBoard';

export interface AgentConfigBoardScopeProps {
  effectiveBoardScope: 'selected' | 'chat_only' | 'entire_board';
  selectedBoardCardsCount: number;
  allBoardCardsCount: number;
  onSelectScope: (scope: 'selected' | 'chat_only' | 'entire_board') => void;
}

export interface AgentConfigPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  brands: BrandProfile[];
  selectedBrandId: string;
  allowNoBrand?: boolean;
  onSelectBrand?: (brandId: string) => void;
  focusOptions: Array<{ id: ChatFocusPreset; label: string }>;
  focusPreset: ChatFocusPreset;
  onSelectFocusPreset: (preset: ChatFocusPreset) => void;
  customSkills?: AiCustomSkill[];
  activeSkillId?: string | null;
  onSelectSkill?: (skillId: string | null) => void;
  onOpenSkillTrainer?: () => void;
  boardScope?: AgentConfigBoardScopeProps;
  memoryRuleCount?: number;
  onOpenMemory?: () => void;
  extraSections?: React.ReactNode;
}

export const AgentConfigPopover: React.FC<AgentConfigPopoverProps> = ({
  isOpen,
  onClose,
  brands,
  selectedBrandId,
  allowNoBrand = false,
  onSelectBrand,
  focusOptions,
  focusPreset,
  onSelectFocusPreset,
  customSkills = [],
  activeSkillId = null,
  onSelectSkill,
  onOpenSkillTrainer,
  boardScope,
  memoryRuleCount = 0,
  onOpenMemory,
  extraSections,
}) => {
  if (!isOpen) return null;

  const activeSkill = activeSkillId
    ? customSkills.find((sk) => sk.id === activeSkillId) || null
    : null;

  return (
    <div
      role="dialog"
      aria-label="AI Agent configuration"
      data-testid="ai-agent-config-popover"
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute right-3 top-[calc(100%+6px)] w-[min(320px,calc(100vw-24px))] max-h-[55dvh] overflow-y-auto overscroll-contain bg-[#111419] border border-white/[0.08] rounded-xl shadow-2xl z-30 p-3 space-y-3 text-[#F3F4F6]"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-300 font-semibold">
            Agent Config
          </span>
        </div>
        <button
          type="button"
          aria-label="Close AI Agent configuration"
          onClick={onClose}
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Account / Creator DNA Picker */}
      {brands.length > 0 && onSelectBrand && (
        <div className="space-y-1.5">
          <label
            htmlFor="ai-agent-config-brand"
            className="block text-[10px] font-mono uppercase tracking-wider text-zinc-400"
          >
            Account · Creator DNA
          </label>
          <select
            id="ai-agent-config-brand"
            aria-label="Account Creator DNA"
            value={selectedBrandId}
            onChange={(e) => onSelectBrand(e.target.value)}
            className="w-full px-2.5 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-sm sm:text-xs text-zinc-100 focus:outline-none focus:border-[#F59E0B]/60 cursor-pointer"
          >
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
            {allowNoBrand && <option value="__none__">No Brand</option>}
          </select>
        </div>
      )}

      {/* Agent Mode Selector */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
          Agent Mode
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {focusOptions.map((opt) => {
            const isSelected = !activeSkillId && focusPreset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  onSelectSkill?.(null);
                  onSelectFocusPreset(opt.id);
                }}
                className={`px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-medium transition-colors cursor-pointer truncate ${
                  isSelected
                    ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                    : 'border-white/[0.08] bg-[#0B0D10] text-zinc-300 hover:border-white/[0.18] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Specialist Skills */}
      {(customSkills.length > 0 || onOpenSkillTrainer) && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              Skills
            </span>
            {onOpenSkillTrainer && (
              <button
                type="button"
                data-testid="mr-copilot-add-skill-btn"
                onClick={() => {
                  onClose();
                  onOpenSkillTrainer();
                }}
                className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#F59E0B] hover:underline cursor-pointer"
              >
                <GraduationCap className="w-3 h-3" />
                {activeSkill ? 'Manage Skills' : '+ Train Skill'}
              </button>
            )}
          </div>

          {customSkills.length > 0 ? (
            <div className="space-y-1">
              {customSkills.map((sk) => {
                const isSelected = activeSkillId === sk.id;
                return (
                  <button
                    key={sk.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectSkill?.(isSelected ? null : sk.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-[11px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B] font-medium'
                        : 'border-white/[0.08] bg-[#0B0D10] text-zinc-300 hover:border-white/[0.18] hover:text-white'
                    }`}
                  >
                    <span className="truncate">{sk.name}</span>
                    <span className="text-[9.5px] font-mono uppercase text-zinc-500 shrink-0">
                      {isSelected ? 'Active' : sk.scope === 'today' ? 'Today' : 'Expert'}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500 bg-[#0B0D10] border border-white/[0.06] rounded-lg px-2.5 py-2">
              No custom skills yet. Train a specialist skill to match any niche playbook.
            </div>
          )}
        </div>
      )}

      {/* Board Scope Segmented Control */}
      {boardScope && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              Board Scope
            </span>
            <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
              {boardScope.effectiveBoardScope === 'selected'
                ? `${boardScope.selectedBoardCardsCount} selected`
                : boardScope.effectiveBoardScope === 'entire_board'
                  ? `${boardScope.allBoardCardsCount} cards`
                  : 'Zero cards'}
            </span>
          </div>
          <div
            data-testid="copilot-scope-selector"
            role="group"
            aria-label="Board context scope"
            className="grid grid-cols-3 gap-1 p-1 rounded-lg border border-white/[0.08] bg-[#0B0D10]"
          >
            <button
              type="button"
              data-testid="copilot-scope-chat_only"
              aria-pressed={boardScope.effectiveBoardScope === 'chat_only'}
              onClick={() => boardScope.onSelectScope('chat_only')}
              className={`px-1.5 py-1.5 rounded-md text-[10.5px] font-mono font-medium transition-colors cursor-pointer text-center ${
                boardScope.effectiveBoardScope === 'chat_only'
                  ? 'bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/45'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              Chat Only
            </button>
            <button
              type="button"
              data-testid="copilot-scope-selected"
              aria-pressed={boardScope.effectiveBoardScope === 'selected'}
              disabled={boardScope.selectedBoardCardsCount === 0}
              onClick={() => boardScope.onSelectScope('selected')}
              title={
                boardScope.selectedBoardCardsCount > 0
                  ? `Use ${boardScope.selectedBoardCardsCount} selected card(s)`
                  : 'Select 1+ board cards to enable'
              }
              className={`px-1.5 py-1.5 rounded-md text-[10.5px] font-mono font-medium transition-colors text-center ${
                boardScope.effectiveBoardScope === 'selected'
                  ? 'bg-[#123138] text-[#38B27A] border border-[#38B27A]/40'
                  : boardScope.selectedBoardCardsCount === 0
                    ? 'text-zinc-600 cursor-not-allowed border border-transparent'
                    : 'text-zinc-400 hover:text-zinc-200 cursor-pointer border border-transparent'
              }`}
            >
              Selected ({boardScope.selectedBoardCardsCount})
            </button>
            <button
              type="button"
              data-testid="copilot-scope-entire_board"
              aria-pressed={boardScope.effectiveBoardScope === 'entire_board'}
              onClick={() => boardScope.onSelectScope('entire_board')}
              className={`px-1.5 py-1.5 rounded-md text-[10.5px] font-mono font-medium transition-colors cursor-pointer text-center ${
                boardScope.effectiveBoardScope === 'entire_board'
                  ? 'bg-white/[0.12] text-white border border-white/[0.18]'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              Entire Board
            </button>
          </div>
        </div>
      )}

      {/* Agent Memory shortcut */}
      {onOpenMemory && (
        <div className="pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            data-testid="agent-memory-btn"
            onClick={() => {
              onClose();
              onOpenMemory();
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-white/[0.18] text-xs text-zinc-200 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Brain className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Agent Memory</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[10px] font-mono text-zinc-300 tabular-nums">
              {memoryRuleCount} {memoryRuleCount === 1 ? 'rule' : 'rules'}
            </span>
          </button>
        </div>
      )}

      {extraSections}
    </div>
  );
};
