import React from 'react';
import { AtSign, Command, Link2, Sparkles, X } from 'lucide-react';

export interface AgentToolActionItem {
  id: string;
  label: string;
  description?: string;
  active?: boolean;
  disabled?: boolean;
  testId?: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

export interface AgentToolsPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  quickAuditItems: AgentToolActionItem[];
  onTriggerMention: () => void;
  onTriggerSlashPrompts: () => void;
  boardActionItems: AgentToolActionItem[];
}

export const AgentToolsPopover: React.FC<AgentToolsPopoverProps> = ({
  isOpen,
  onClose,
  quickAuditItems,
  onTriggerMention,
  onTriggerSlashPrompts,
  boardActionItems,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-label="AI Agent tools"
      data-testid="ai-agent-tools-popover"
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute left-3 bottom-[calc(100%+8px)] w-[min(320px,calc(100vw-24px))] max-h-[55dvh] overflow-y-auto overscroll-contain bg-[#111419] border border-white/[0.08] rounded-xl shadow-2xl z-30 p-3 space-y-3 text-[#F3F4F6]"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-300 font-semibold">
            Agent Tools
          </span>
        </div>
        <button
          type="button"
          aria-label="Close AI Agent tools"
          onClick={onClose}
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Category 1: Quick Audits */}
      {quickAuditItems.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
            Quick Audits
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {quickAuditItems.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                disabled={item.disabled}
                title={item.description || item.label}
                aria-pressed={item.active}
                onClick={() => {
                  item.onClick();
                  onClose();
                }}
                className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-left text-[11px] font-medium transition-colors min-w-0 ${
                  item.disabled
                    ? 'border-white/[0.05] bg-[#0B0D10]/60 text-zinc-600 cursor-not-allowed'
                    : item.active
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B] cursor-pointer'
                      : 'border-white/[0.08] bg-[#0B0D10] text-zinc-200 hover:border-white/[0.20] hover:text-white cursor-pointer'
                }`}
              >
                {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Category 2: References */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
          References
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="mr-copilot-mention-btn"
            onClick={() => {
              onClose();
              onTriggerMention();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-[#F59E0B]/50 text-zinc-200 hover:text-white text-[11px] font-medium cursor-pointer transition-colors"
          >
            <AtSign className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
            <span className="truncate">@ Link</span>
          </button>
          <button
            type="button"
            data-testid="mr-copilot-slash-toggle-btn"
            onClick={() => {
              onClose();
              onTriggerSlashPrompts();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-[#F59E0B]/50 text-zinc-200 hover:text-white text-[11px] font-medium cursor-pointer transition-colors"
          >
            <Command className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
            <span className="truncate">/ Prompts</span>
          </button>
        </div>
      </div>

      {/* Category 3: Board Actions */}
      {boardActionItems.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
            Board Actions
          </div>
          <div className="space-y-1">
            {boardActionItems.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                disabled={item.disabled}
                title={item.description || item.label}
                onClick={() => {
                  item.onClick();
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left text-[11px] font-medium transition-colors min-w-0 ${
                  item.disabled
                    ? 'border-white/[0.05] bg-[#0B0D10]/60 text-zinc-600 cursor-not-allowed'
                    : item.active
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B] cursor-pointer'
                      : 'border-white/[0.08] bg-[#0B0D10] text-zinc-200 hover:border-white/[0.20] hover:text-white cursor-pointer'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  {item.icon ? (
                    <span className="shrink-0">{item.icon}</span>
                  ) : (
                    <Link2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
