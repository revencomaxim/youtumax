import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Check, ChevronDown, PlayCircle, Sparkles, X } from 'lucide-react';
import {
  getFirstVideoGuideSummary,
  isFirstVideoChecklistDone,
  type FirstVideoChecklistState,
  type FirstVideoStepId,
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
 *  - Shows the slim, expandable "First Video" 3-step loop strip until completed or dismissed.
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
  const [isExpanded, setIsExpanded] = useState(false);
  const showChecklist = !isFirstVideoChecklistDone(checklist);

  useEffect(() => {
    if (!showChecklist && isExpanded) {
      setIsExpanded(false);
    }
  }, [showChecklist, isExpanded]);

  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExpanded]);

  if (showChecklist) {
    const { completedCount, progressPercent, activeStepId, steps } =
      getFirstVideoGuideSummary(checklist);

    const stepActionMap: Record<FirstVideoStepId, () => void> = {
      dna: onTriggerStepDna,
      pin: onTriggerStepPinReel,
      script: onTriggerStepDraftScript,
    };

    const runStepAndCollapse = (stepId: FirstVideoStepId) => {
      setIsExpanded(false);
      stepActionMap[stepId]();
    };

    const activeStep = steps.find((s) => s.id === activeStepId) || steps[steps.length - 1];

    return (
      <div
        data-testid="first-video-momentum-strip"
        className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3"
      >
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] overflow-hidden shadow-sm">
          {/* Collapsed Header Row: Compact on 375px-430px mobile & crisp single-row on desktop */}
          <div className="flex items-center justify-between gap-2 min-w-0 px-3 py-2 sm:px-4">
            <button
              type="button"
              data-testid="first-video-progress-toggle"
              onClick={() => setIsExpanded((v) => !v)}
              aria-expanded={isExpanded}
              aria-controls="first-video-guide-panel"
              className="flex items-center gap-2 sm:gap-2.5 min-w-0 text-left cursor-pointer group py-0.5"
            >
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#A1A1AA] group-hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
                FIRST VIDEO
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#F59E0B] shrink-0">
                {completedCount}/3
              </span>
              <span
                aria-hidden="true"
                className="w-8 min-[400px]:w-12 sm:w-20 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0"
              >
                <span
                  className="block h-full rounded-full bg-[#F59E0B] transition-[width] duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </span>
              <span className="hidden lg:inline text-xs text-[#A1A1AA] truncate">
                Next: <span className="text-[#F8FAFC] font-medium">{activeStep.title}</span>
              </span>
            </button>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                data-testid={
                  activeStep.id === 'pin'
                    ? 'checklist-step-pin-reel-quick'
                    : activeStep.id === 'script'
                      ? 'checklist-step-draft-script-quick'
                      : 'checklist-step-dna-quick'
                }
                onClick={() => runStepAndCollapse(activeStep.id)}
                className="inline-flex items-center justify-center min-h-[30px] px-2 sm:px-2.5 py-1 rounded-lg bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/35 hover:bg-[#F59E0B]/25 text-[11px] sm:text-xs font-medium whitespace-nowrap truncate max-w-[132px] min-[400px]:max-w-[165px] sm:max-w-none transition-colors cursor-pointer"
              >
                <span className="truncate">{activeStep.quickCtaLabel}</span>
              </button>

              <button
                type="button"
                data-testid="first-video-expand-btn"
                onClick={() => setIsExpanded((v) => !v)}
                aria-label={isExpanded ? 'Collapse first video guide' : 'Expand first video guide'}
                aria-expanded={isExpanded}
                aria-controls="first-video-guide-panel"
                title={isExpanded ? 'Hide First Video guide' : 'Show First Video guide'}
                className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2] transition-colors cursor-pointer shrink-0"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 motion-reduce:transition-none ${
                    isExpanded ? 'rotate-180 text-[#F59E0B]' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                data-testid="dismiss-first-video-strip-btn"
                onClick={() => {
                  setIsExpanded(false);
                  onDismissChecklist();
                }}
                aria-label="Dismiss checklist"
                title="Dismiss checklist"
                className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-lg text-[#71717A] hover:text-[#F8FAFC] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Expandable Interactive 3-Step Guide Body */}
          <AnimatePresence initial={false}>
            {isExpanded && (
              <motion.div
                id="first-video-guide-panel"
                data-testid="first-video-guide-panel"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden border-t border-white/[0.08] bg-[#0B0D10]/60 motion-reduce:transition-none"
              >
                <div className="px-3 py-3 sm:px-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-xs text-[#D4D4D8] leading-relaxed">
                      Your First Video Loop — go from niche inspiration to a shoot-ready script in 3 quick steps.
                    </p>
                    <span className="font-mono text-[11px] tabular-nums text-[#F59E0B] shrink-0">
                      {completedCount} of 3 complete
                    </span>
                  </div>

                  {completedCount === 3 ? (
                    <div className="rounded-xl border border-emerald-500/35 bg-[#111419] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F8FAFC]">
                            First video workflow unlocked
                          </p>
                          <p className="text-xs text-[#A1A1AA]">
                            Your Creator DNA, reference Reel, and first script loop are ready.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsExpanded(false);
                          onDismissChecklist();
                        }}
                        className="shrink-0 text-xs font-semibold px-3.5 py-1.5 rounded-lg bg-[#F59E0B] text-[#0B0D10] hover:opacity-90 transition-opacity cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {steps.map((step) => {
                        const testId =
                          step.id === 'pin'
                            ? 'checklist-step-pin-reel'
                            : step.id === 'script'
                              ? 'checklist-step-draft-script'
                              : 'checklist-step-dna';

                        return (
                          <div
                            key={step.id}
                            data-testid={`first-video-guide-step-${step.id}`}
                            className={`rounded-xl bg-[#111419] border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 min-w-0 transition-colors ${
                              step.isActive
                                ? 'border-[#F59E0B]/40'
                                : 'border-white/[0.08]'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span
                                aria-hidden="true"
                                className={`w-7 h-7 rounded-lg border font-mono text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0 mt-0.5 ${
                                  step.completed
                                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                                    : step.isActive
                                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                                      : 'bg-[#0B0D10] border-white/[0.08] text-[#71717A]'
                                }`}
                              >
                                {step.completed ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  step.stepNumber
                                )}
                              </span>

                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-2 min-w-0">
                                  <h3 className="text-xs font-semibold text-[#F8FAFC] break-words">
                                    {step.stepNumber} · {step.title}
                                  </h3>
                                  {step.completed && (
                                    <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-400 shrink-0">
                                      Done
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#A1A1AA] leading-relaxed break-words">
                                  {step.description}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              data-testid={testId}
                              onClick={() => runStepAndCollapse(step.id)}
                              className={`shrink-0 self-start sm:self-center text-xs font-medium px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                                step.isActive
                                  ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold hover:opacity-90'
                                  : step.completed
                                    ? 'border border-white/[0.08] bg-[#0B0D10] text-[#D4D4D8] hover:border-white/[0.2]'
                                    : 'border border-white/[0.1] bg-[#0B0D10] text-[#F8FAFC] hover:border-[#F59E0B]/45'
                              }`}
                            >
                              {step.actionLabel}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1 text-xs text-[#8D99A6]">
                    <button
                      type="button"
                      data-testid="first-video-hide-details-btn"
                      onClick={() => setIsExpanded(false)}
                      className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      Hide details
                    </button>
                    <button
                      type="button"
                      data-testid="first-video-dismiss-footer-btn"
                      onClick={() => {
                        setIsExpanded(false);
                        onDismissChecklist();
                      }}
                      className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      Dismiss guide
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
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
