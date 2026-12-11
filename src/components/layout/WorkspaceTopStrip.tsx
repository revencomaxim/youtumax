import React from 'react';
import { ArrowRight, Check, PlayCircle, Sparkles, X } from 'lucide-react';
import {
  getFirstVideoCompletedCount,
  isFirstVideoChecklistDone,
  type FirstVideoChecklistState,
} from '../../utils/firstVideoChecklist';

export interface WorkspaceResumeTarget {
  id: string;
  kind: 'script' | 'carousel';
  title: string;
  stageLabel: string;
}

export interface WorkspaceTopStripProps {
  checklist: FirstVideoChecklistState;
  resumeTarget: WorkspaceResumeTarget | null;
  onDismissChecklist: () => void;
  onTriggerStepDna: () => void;
  onTriggerStepPinReel: () => void;
  onTriggerStepDraftScript: () => void;
  onResumeTarget: (target: WorkspaceResumeTarget) => void;
}

/**
 * Responsive top strip rendered exclusively at the top of 01 Discover.
 * Strict mutual exclusion:
 *  - Shows the one-time "First Video" 3-step momentum strip until completed or dismissed.
 *  - Otherwise shows a single quiet 1-line "Continue: [Title] ->" strip for returning users.
 */
export const WorkspaceTopStrip: React.FC<WorkspaceTopStripProps> = ({
  checklist,
  resumeTarget,
  onDismissChecklist,
  onTriggerStepDna,
  onTriggerStepPinReel,
  onTriggerStepDraftScript,
  onResumeTarget,
}) => {
  const showChecklist = !isFirstVideoChecklistDone(checklist);

  if (showChecklist) {
    const completedCount = getFirstVideoCompletedCount(checklist);
    const progressPct = Math.round((completedCount / 3) * 100);

    const nextStep: {
      number: number;
      label: string;
      actionLabel: string;
      onClick: () => void;
    } = !checklist.dnaMapped
      ? {
          number: 1,
          label: 'Map Creator DNA',
          actionLabel: 'Map DNA',
          onClick: onTriggerStepDna,
        }
      : !checklist.pinnedReel
        ? {
            number: 2,
            label: 'Pin 1 Reel to Studio',
            actionLabel: '2. Pin 1 Reel',
            onClick: onTriggerStepPinReel,
          }
        : {
            number: 3,
            label: 'Draft First Script',
            actionLabel: '3. Draft Script',
            onClick: onTriggerStepDraftScript,
          };

    return (
      <div
        data-testid="first-video-momentum-strip"
        className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3"
      >
        {/* DESKTOP: Single horizontal row */}
        <div className="hidden md:flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#111419] px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-amber-400 shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
              <span>First Video</span>
              <span className="text-[#71717A] tabular-nums">({completedCount}/3)</span>
            </span>

            <span className="h-4 w-px bg-white/[0.08] shrink-0" aria-hidden="true" />

            <div className="flex items-center gap-2 min-w-0">
              {/* Step 1 */}
              <button
                type="button"
                onClick={onTriggerStepDna}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs whitespace-nowrap transition-colors cursor-pointer ${
                  checklist.dnaMapped
                    ? 'text-emerald-300 bg-emerald-500/10 border border-emerald-500/25'
                    : 'text-[#F8FAFC] bg-amber-500/12 border border-amber-500/35 font-medium'
                }`}
              >
                {checklist.dnaMapped ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <span className="font-mono text-[11px] text-amber-400">1.</span>
                )}
                <span>Creator DNA Mapped</span>
              </button>

              <span className="text-[#52525B] text-xs" aria-hidden="true">
                ·
              </span>

              {/* Step 2 */}
              <button
                type="button"
                data-testid="checklist-step-pin-reel"
                onClick={onTriggerStepPinReel}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs whitespace-nowrap transition-colors cursor-pointer ${
                  checklist.pinnedReel
                    ? 'text-emerald-300 bg-emerald-500/10 border border-emerald-500/25'
                    : checklist.dnaMapped
                      ? 'text-amber-300 bg-amber-500/12 border border-amber-500/40 font-semibold hover:bg-amber-500/20'
                      : 'text-[#A1A1AA] border border-white/[0.06] hover:text-[#F8FAFC]'
                }`}
              >
                {checklist.pinnedReel ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <span className="font-mono text-[11px]">2.</span>
                )}
                <span>Pin 1 Reel</span>
              </button>

              <span className="text-[#52525B] text-xs" aria-hidden="true">
                ·
              </span>

              {/* Step 3 */}
              <button
                type="button"
                data-testid="checklist-step-draft-script"
                onClick={onTriggerStepDraftScript}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs whitespace-nowrap transition-colors cursor-pointer ${
                  checklist.draftedScript
                    ? 'text-emerald-300 bg-emerald-500/10 border border-emerald-500/25'
                    : checklist.pinnedReel
                      ? 'text-amber-300 bg-amber-500/12 border border-amber-500/40 font-semibold hover:bg-amber-500/20'
                      : 'text-[#A1A1AA] border border-white/[0.06] hover:text-[#F8FAFC]'
                }`}
              >
                {checklist.draftedScript ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <span className="font-mono text-[11px]">3.</span>
                )}
                <span>Draft First Script</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            data-testid="dismiss-first-video-strip-btn"
            onClick={onDismissChecklist}
            aria-label="Dismiss First Video checklist"
            title="Dismiss checklist"
            className="flex items-center justify-center w-7 h-7 rounded-md text-[#71717A] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* MOBILE (< 768px): Compact single-action bar + slim progress indicator */}
        <div className="flex md:hidden flex-col gap-2 rounded-xl border border-white/[0.08] bg-[#111419] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="font-mono text-[11px] font-semibold tabular-nums text-amber-400 shrink-0">
                {completedCount}/3
              </span>
              <div className="h-1.5 flex-1 max-w-[96px] rounded-full bg-white/[0.08] overflow-hidden shrink-0">
                <div
                  className="h-full rounded-full bg-[#F59E0B] transition-[width] duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <button
                type="button"
                onClick={nextStep.onClick}
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-xs font-semibold text-amber-300 truncate cursor-pointer"
              >
                <span className="truncate">{nextStep.actionLabel}</span>
                <ArrowRight className="w-3 h-3 shrink-0" />
              </button>
            </div>

            <button
              type="button"
              data-testid="mobile-dismiss-first-video-strip-btn"
              onClick={onDismissChecklist}
              aria-label="Dismiss checklist"
              className="flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#71717A] hover:text-[#F8FAFC] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Returning-user minimal 1-line resume strip (never stacked with First Video strip)
  if (!resumeTarget) return null;

  return (
    <div
      data-testid="returning-user-resume-strip"
      className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3"
    >
      <button
        type="button"
        data-testid="resume-strip-action-btn"
        onClick={() => onResumeTarget(resumeTarget)}
        className="w-full flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111419] hover:border-amber-500/40 px-3.5 py-2 text-left cursor-pointer transition-colors group min-w-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <PlayCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="text-xs text-[#A1A1AA] shrink-0">Continue:</span>
          <span className="text-xs font-medium text-[#F8FAFC] truncate">
            {resumeTarget.title}
          </span>
          <span className="hidden sm:inline-flex font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-[#A1A1AA] shrink-0">
            {resumeTarget.stageLabel}
          </span>
        </div>

        <ArrowRight className="w-3.5 h-3.5 text-[#71717A] group-hover:text-amber-400 shrink-0 transition-colors" />
      </button>
    </div>
  );
};
