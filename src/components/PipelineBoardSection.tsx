import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Layers,
  PenLine,
  Video,
} from 'lucide-react';
import type { ProductionStage, ScriptBlueprint } from '../types/script';
import type { CarouselDeck } from '../utils/carouselUtils';
import {
  carouselStageToPersistedStage,
  getPipelineItemKey,
  getPipelineStageIndex,
  getPipelineStageMeta,
  PIPELINE_CAROUSEL_STAGES,
  readStoredScriptingItemKeys,
  resolveCarouselDeckStage,
  resolveScriptCarouselStage,
  writeStoredScriptingItemKeys,
  type PipelineCarouselStageId,
} from '../utils/pipelineCarouselUtils';

interface PipelineBoardSectionProps {
  scripts: ScriptBlueprint[];
  carouselDecks: CarouselDeck[];
  seriesModeEnabled?: boolean;
  initialFocusStage?: PipelineCarouselStageId | null;
  focusStageNonce?: number;
  onOpenScript: (scriptId: string) => void;
  onStartFilmingScript: (scriptId: string) => void;
  onAdvanceScriptStage: (script: ScriptBlueprint, nextStage: ProductionStage) => void;
  onOpenCarousel: (deckId: string) => void;
  onAdvanceCarouselStage: (deck: CarouselDeck, nextStage: ProductionStage) => void;
}

type PipelineFilter = 'all' | 'scripts' | 'carousels';

interface PipelineCardItem {
  kind: 'script' | 'carousel';
  id: string;
  stage: PipelineCarouselStageId;
  title: string;
  meta: string;
  outcomeLabel?: string;
  script?: ScriptBlueprint;
  deck?: CarouselDeck;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const PipelineBoardSection: React.FC<PipelineBoardSectionProps> = ({
  scripts,
  carouselDecks,
  seriesModeEnabled = false,
  initialFocusStage = null,
  focusStageNonce = 0,
  onOpenScript,
  onStartFilmingScript,
  onAdvanceScriptStage,
  onOpenCarousel,
  onAdvanceCarouselStage,
}) => {
  const [filter, setFilter] = useState<PipelineFilter>('all');
  const [scriptingItemKeys, setScriptingItemKeys] = useState<Set<string>>(() =>
    readStoredScriptingItemKeys()
  );
  const [activeStageIndex, setActiveStageIndex] = useState<number>(() =>
    initialFocusStage ? getPipelineStageIndex(initialFocusStage) : 0
  );

  const carouselRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stepperRef = useRef<HTMLDivElement | null>(null);
  const stepperBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef<number | null>(null);
  const scrollSyncTimerRef = useRef<number | null>(null);

  const itemsByStage = useMemo(() => {
    const grouped: Record<PipelineCarouselStageId, PipelineCardItem[]> = {
      idea: [],
      scripting: [],
      ready_to_film: [],
      edited: [],
      posted: [],
    };

    if (filter === 'all' || filter === 'scripts') {
      for (const script of scripts) {
        const stage = resolveScriptCarouselStage(script, scriptingItemKeys);
        grouped[stage].push({
          kind: 'script',
          id: script.id,
          stage,
          title: script.title?.trim() || 'Untitled Script',
          meta: seriesModeEnabled
            ? `Day ${script.dayNumber} · ${script.targetLength || '~40s'}`
            : `${script.targetLength || '~40s'}`,
          outcomeLabel: script.performanceLog?.outcome
            ? script.performanceLog.outcome.toUpperCase()
            : undefined,
          script,
        });
      }
    }

    if (filter === 'all' || filter === 'carousels') {
      for (const deck of carouselDecks) {
        const stage = resolveCarouselDeckStage(deck, scriptingItemKeys);
        grouped[stage].push({
          kind: 'carousel',
          id: deck.id,
          stage,
          title: deck.title?.trim() || 'Untitled Carousel',
          meta: `${deck.slides.length} ${deck.slides.length === 1 ? 'slide' : 'slides'}`,
          deck,
        });
      }
    }

    return grouped;
  }, [scripts, carouselDecks, filter, seriesModeEnabled, scriptingItemKeys]);

  const scrollStepperToIndex = useCallback((index: number, instant = false) => {
    const container = stepperRef.current;
    const btn = stepperBtnRefs.current[index];
    if (!container || !btn) return;

    const targetLeft = Math.max(
      0,
      btn.offsetLeft - (container.clientWidth - btn.clientWidth) / 2
    );
    container.scrollTo({
      left: targetLeft,
      behavior: instant || prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  const navigateToStage = useCallback(
    (rawIndex: number, instant = false) => {
      const clamped = Math.max(0, Math.min(PIPELINE_CAROUSEL_STAGES.length - 1, rawIndex));
      setActiveStageIndex(clamped);
      scrollStepperToIndex(clamped, instant);

      const container = carouselRef.current;
      const slide = slideRefs.current[clamped];
      if (!container || !slide) return;

      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      isProgrammaticScrollRef.current = true;

      const targetLeft = Math.max(
        0,
        slide.offsetLeft - (container.clientWidth - slide.clientWidth) / 2
      );
      container.scrollTo({
        left: targetLeft,
        behavior: instant || prefersReducedMotion() ? 'auto' : 'smooth',
      });

      programmaticTimerRef.current = window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
        programmaticTimerRef.current = null;
      }, instant ? 60 : 380);
    },
    [scrollStepperToIndex]
  );

  // Focus requested stage (e.g., "View in Pipeline ->" toast jumps directly to 03 Ready to Film)
  useEffect(() => {
    if (!initialFocusStage) return;
    const targetIdx = getPipelineStageIndex(initialFocusStage);
    const rafId = window.requestAnimationFrame(() => {
      navigateToStage(targetIdx, focusStageNonce === 0);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [initialFocusStage, focusStageNonce, navigateToStage]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      if (scrollSyncTimerRef.current !== null) {
        window.clearTimeout(scrollSyncTimerRef.current);
      }
    };
  }, []);

  const handleCarouselScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) return;
    if (scrollSyncTimerRef.current !== null) {
      window.clearTimeout(scrollSyncTimerRef.current);
    }
    scrollSyncTimerRef.current = window.setTimeout(() => {
      const container = carouselRef.current;
      if (!container) return;

      const viewportCenter = container.scrollLeft + container.clientWidth / 2;
      let closestIndex = 0;
      let minDistance = Number.POSITIVE_INFINITY;

      slideRefs.current.forEach((slide, idx) => {
        if (!slide) return;
        const slideCenter = slide.offsetLeft + slide.clientWidth / 2;
        const distance = Math.abs(slideCenter - viewportCenter);
        if (distance < minDistance) {
          minDistance = distance;
          closestIndex = idx;
        }
      });

      setActiveStageIndex((prev) => {
        if (prev !== closestIndex) {
          scrollStepperToIndex(closestIndex);
        }
        return closestIndex;
      });
    }, 85);
  }, [scrollStepperToIndex]);

  const handleMoveCardToStage = useCallback(
    (card: PipelineCardItem, targetStage: PipelineCarouselStageId) => {
      const itemKey = getPipelineItemKey(card.kind, card.id);
      setScriptingItemKeys((prev) => {
        const next = new Set(prev);
        if (targetStage === 'scripting') {
          next.add(itemKey);
        } else {
          next.delete(itemKey);
        }
        writeStoredScriptingItemKeys(next);
        return next;
      });

      const persistedStage = carouselStageToPersistedStage(targetStage);
      if (card.kind === 'script' && card.script) {
        onAdvanceScriptStage(card.script, persistedStage);
      } else if (card.kind === 'carousel' && card.deck) {
        onAdvanceCarouselStage(card.deck, persistedStage);
      }
    },
    [onAdvanceScriptStage, onAdvanceCarouselStage]
  );

  const totalCount = scripts.length + carouselDecks.length;
  const activeStageMeta = PIPELINE_CAROUSEL_STAGES[activeStageIndex] ?? PIPELINE_CAROUSEL_STAGES[0];

  return (
    <section
      aria-label="Shoot Board 5-stage pipeline carousel"
      data-testid="pipeline-board-section"
      className="w-full min-w-0 max-w-full overflow-x-hidden space-y-4 pb-[calc(24px+env(safe-area-inset-bottom))]"
    >
      {/* Single Clean Dark-Room Control Row: Type Filter + Stage Prev/Next */}
      <div className="bg-[#111419] border border-white/[0.08] rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-3 min-w-0">
        <div
          className="inline-flex items-center bg-[#0B0D10] border border-white/[0.08] rounded-xl p-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] min-w-0"
          role="group"
          aria-label="Filter pipeline items by type"
        >
          {(
            [
              { id: 'all', label: 'All', count: totalCount },
              { id: 'scripts', label: 'Scripts', count: scripts.length },
              { id: 'carousels', label: 'Carousels', count: carouselDecks.length },
            ] as Array<{ id: PipelineFilter; label: string; count: number }>
          ).map((opt) => {
            const isSelected = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`pipeline-filter-${opt.id}`}
                aria-pressed={isSelected}
                onClick={() => setFilter(opt.id)}
                className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold'
                    : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                <span>{opt.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isSelected ? 'text-[#0B0D10]/80' : 'text-[#71717A]'
                  }`}
                >
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden sm:inline-block font-mono text-[11px] tabular-nums text-[#71717A] mr-1.5">
            {activeStageMeta.numberLabel} / 05
          </span>
          <button
            type="button"
            data-testid="pipeline-prev-stage"
            aria-label="Previous stage"
            disabled={activeStageIndex === 0}
            onClick={() => navigateToStage(activeStageIndex - 1)}
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#0B0D10] border border-white/[0.08] text-[#F8FAFC] hover:border-white/[0.18] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="pipeline-next-stage"
            aria-label="Next stage"
            disabled={activeStageIndex === PIPELINE_CAROUSEL_STAGES.length - 1}
            onClick={() => navigateToStage(activeStageIndex + 1)}
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#0B0D10] border border-white/[0.08] text-[#F8FAFC] hover:border-white/[0.18] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Interactive Numbered 5-Stage Stepper */}
      <div
        ref={stepperRef}
        role="tablist"
        aria-label="Pipeline stages"
        className="flex items-center gap-2 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] pb-0.5 max-w-full"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {PIPELINE_CAROUSEL_STAGES.map((stageMeta, index) => {
          const count = itemsByStage[stageMeta.id].length;
          const isActive = index === activeStageIndex;
          return (
            <button
              key={stageMeta.id}
              ref={(el) => {
                stepperBtnRefs.current[index] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`pipeline-step-${stageMeta.id}`}
              onClick={() => navigateToStage(index)}
              className={`inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-xl border text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#F59E0B]/15 border-[#F59E0B]/55 text-[#F8FAFC] font-semibold'
                  : 'bg-[#111419] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.14]'
              }`}
            >
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isActive ? 'text-[#F59E0B] font-semibold' : 'text-[#71717A]'
                }`}
              >
                {stageMeta.numberLabel}
              </span>
              <span>{stageMeta.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
                  isActive
                    ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold'
                    : 'bg-[#0B0D10] text-[#71717A]'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Flowing 5-Stage Horizontal Carousel with Adjacent-Stage Peek */}
      <div className="w-full min-w-0 overflow-hidden">
        <div
          ref={carouselRef}
          onScroll={handleCarouselScroll}
          data-testid="pipeline-stage-carousel"
          className="w-full flex items-stretch gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory overscroll-x-contain [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] px-[7%] sm:px-[12%] md:px-[16%] lg:px-[19%] py-1"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {PIPELINE_CAROUSEL_STAGES.map((stageMeta, index) => {
            const cards = itemsByStage[stageMeta.id];
            const isActive = index === activeStageIndex;
            const prevStageMeta = stageMeta.prevStageId
              ? getPipelineStageMeta(stageMeta.prevStageId)
              : null;

            return (
              <div
                key={stageMeta.id}
                ref={(el) => {
                  slideRefs.current[index] = el;
                }}
                role="tabpanel"
                aria-label={`${stageMeta.numberLabel} ${stageMeta.label}`}
                data-testid={`pipeline-col-${stageMeta.id}`}
                onClick={() => {
                  if (!isActive) {
                    navigateToStage(index);
                  }
                }}
                className={`shrink-0 w-[86%] sm:w-[76%] md:w-[68%] lg:w-[62%] max-w-[680px] snap-center snap-always rounded-2xl border bg-[#111419] p-4 sm:p-5 flex flex-col min-h-[340px] max-h-[calc(100dvh-270px)] min-w-0 transition-opacity duration-200 ${
                  isActive
                    ? 'border-[#F59E0B]/35 opacity-100'
                    : 'border-white/[0.08] opacity-65 hover:opacity-85 cursor-pointer'
                }`}
              >
                {/* Stage Slide Header */}
                <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08] shrink-0 min-w-0">
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#F59E0B] shrink-0">
                      {stageMeta.numberLabel}
                    </span>
                    <h3 className="text-base sm:text-lg font-semibold tracking-tight text-[#F8FAFC] truncate">
                      {stageMeta.label}
                    </h3>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-[#A1A1AA] bg-[#0B0D10] border border-white/[0.08] px-2.5 py-1 rounded-lg shrink-0">
                    {cards.length} {cards.length === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {/* Vertically Scrollable Stage Cards */}
                {cards.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-10 space-y-1.5">
                    <p className="text-sm font-medium text-[#A1A1AA]">
                      No items in {stageMeta.label}
                    </p>
                    <p className="text-xs text-[#71717A] max-w-[34ch] leading-relaxed">
                      {stageMeta.emptyHint}
                    </p>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain space-y-2.5 pt-3.5 pr-0.5">
                    {cards.map((card) => (
                      <article
                        key={`${card.kind}-${card.id}`}
                        data-testid={`pipeline-card-${card.kind}-${card.id}`}
                        className="bg-[#0B0D10] border border-white/[0.08] hover:border-white/[0.15] rounded-xl p-3.5 sm:p-4 space-y-3 transition-colors min-w-0"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#71717A] min-w-0">
                            <span className="inline-flex items-center gap-1.5 truncate">
                              {card.kind === 'script' ? (
                                <Clapperboard
                                  className="w-3.5 h-3.5 text-[#F59E0B] shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Layers
                                  className="w-3.5 h-3.5 text-sky-400 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="uppercase tracking-wider text-[#A1A1AA]">
                                {card.kind === 'script' ? 'Script' : 'Carousel'}
                              </span>
                              <span className="text-white/20">·</span>
                              <span className="truncate">{card.meta}</span>
                            </span>

                            {card.outcomeLabel && (
                              <span
                                className={`shrink-0 font-semibold ${
                                  card.outcomeLabel === 'BANGER'
                                    ? 'text-emerald-400'
                                    : card.outcomeLabel === 'FLOP'
                                      ? 'text-rose-300'
                                      : 'text-[#A1A1AA]'
                                }`}
                              >
                                {card.outcomeLabel}
                              </span>
                            )}
                          </div>

                          <h4 className="text-sm sm:text-[15px] font-semibold text-[#F8FAFC] leading-snug min-w-0 break-words">
                            {card.title}
                          </h4>
                        </div>

                        {/* Card Footer: Back Step + Open in Studio (+ Film) | Primary Next-Stage CTA */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {prevStageMeta && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveCardToStage(card, prevStageMeta.id);
                                }}
                                aria-label={`Move ${card.title} back to ${prevStageMeta.label}`}
                                title={`Back to ${prevStageMeta.label}`}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#111419] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.18] transition-colors cursor-pointer shrink-0"
                              >
                                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (card.kind === 'script') {
                                  onOpenScript(card.id);
                                } else {
                                  onOpenCarousel(card.id);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-lg bg-[#111419] border border-white/[0.08] hover:border-white/[0.18] text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <PenLine className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>Open in Studio</span>
                            </button>

                            {card.kind === 'script' && stageMeta.id === 'ready_to_film' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStartFilmingScript(card.id);
                                }}
                                className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Video className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                                <span>Film</span>
                              </button>
                            )}
                          </div>

                          {stageMeta.nextStageId && stageMeta.nextCtaLabel ? (
                            <button
                              type="button"
                              data-testid={`pipeline-cta-${card.kind}-${card.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveCardToStage(card, stageMeta.nextStageId!);
                              }}
                              className="inline-flex items-center justify-center min-h-[34px] px-3 py-1.5 rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B] border border-[#F59E0B]/45 text-xs font-semibold text-[#F59E0B] hover:text-[#0B0D10] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {stageMeta.nextCtaLabel}
                            </button>
                          ) : (
                            <span className="inline-flex items-center min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 font-mono text-xs font-medium text-emerald-400 whitespace-nowrap">
                              Posted ✓
                            </span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
