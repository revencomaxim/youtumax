import React, { useMemo, useState } from 'react';
import { ArrowRight, Clapperboard, Layers, Video } from 'lucide-react';
import type { ProductionStage, ScriptBlueprint } from '../types/script';
import type { CarouselDeck } from '../utils/carouselUtils';
import {
  getCarouselStage,
  getNextProductionStage,
  getScriptStage,
  PRODUCTION_STAGES,
} from '../utils/workflowUtils';

interface PipelineBoardSectionProps {
  scripts: ScriptBlueprint[];
  carouselDecks: CarouselDeck[];
  seriesModeEnabled?: boolean;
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
  stage: ProductionStage;
  title: string;
  meta: string;
  outcomeLabel?: string;
  script?: ScriptBlueprint;
  deck?: CarouselDeck;
}

export const PipelineBoardSection: React.FC<PipelineBoardSectionProps> = ({
  scripts,
  carouselDecks,
  seriesModeEnabled = false,
  onOpenScript,
  onStartFilmingScript,
  onAdvanceScriptStage,
  onOpenCarousel,
  onAdvanceCarouselStage,
}) => {
  const [filter, setFilter] = useState<PipelineFilter>('all');
  const [mobileStage, setMobileStage] = useState<ProductionStage | 'all'>('all');

  const itemsByStage = useMemo(() => {
    const grouped: Record<ProductionStage, PipelineCardItem[]> = {
      idea: [],
      scripted: [],
      shot: [],
      edited: [],
      posted: [],
    };

    if (filter === 'all' || filter === 'scripts') {
      for (const script of scripts) {
        const stage = getScriptStage(script);
        grouped[stage].push({
          kind: 'script',
          id: script.id,
          stage,
          title: script.title || 'Untitled Script',
          meta: seriesModeEnabled
            ? `Day ${script.dayNumber} · ${script.targetLength || '~40s'}`
            : `${script.targetLength || '~40s'} · Script`,
          outcomeLabel: script.performanceLog?.outcome
            ? script.performanceLog.outcome.toUpperCase()
            : undefined,
          script,
        });
      }
    }

    if (filter === 'all' || filter === 'carousels') {
      for (const deck of carouselDecks) {
        const stage = getCarouselStage(deck);
        grouped[stage].push({
          kind: 'carousel',
          id: deck.id,
          stage,
          title: deck.title || 'Untitled Carousel',
          meta: `${deck.slides.length} slides · Carousel`,
          deck,
        });
      }
    }

    return grouped;
  }, [scripts, carouselDecks, filter, seriesModeEnabled]);

  return (
    <section
      aria-label="Visual production pipeline board"
      data-testid="pipeline-board-section"
      className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 sm:p-6 space-y-5 min-w-0 max-w-full"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="min-w-0">
          <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">
            Shoot Board
          </div>
          <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F8FAFC] mt-0.5">
            Idea → Scripting → Ready to Film → Edited → Posted
          </h2>
        </div>

        <div
          className="inline-flex bg-[#0B0D10] border border-white/[0.08] rounded-lg p-1 overflow-x-auto scrollbar-none max-w-full"
          role="group"
          aria-label="Filter pipeline items"
        >
          {(
            [
              { id: 'all', label: `All (${scripts.length + carouselDecks.length})` },
              { id: 'scripts', label: `Scripts (${scripts.length})` },
              { id: 'carousels', label: `Carousels (${carouselDecks.length})` },
            ] as Array<{ id: PipelineFilter; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filter === opt.id
                  ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Compact Stage Switcher (< md) */}
      <div className="flex md:hidden items-center gap-1.5 overflow-x-auto scrollbar-none pb-1 -mx-1 px-1">
        <button
          type="button"
          onClick={() => setMobileStage('all')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border cursor-pointer ${
            mobileStage === 'all'
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 font-semibold'
              : 'border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA]'
          }`}
        >
          Swipe All
        </button>
        {PRODUCTION_STAGES.map((stageMeta) => {
          const count = itemsByStage[stageMeta.id].length;
          const active = mobileStage === stageMeta.id;
          return (
            <button
              key={stageMeta.id}
              type="button"
              onClick={() => setMobileStage(stageMeta.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border cursor-pointer ${
                active
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 font-semibold'
                  : 'border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA]'
              }`}
            >
              {stageMeta.shortLabel} ({count})
            </button>
          );
        })}
      </div>

      {/* 5-Stage Production Columns (snap-x swipe on mobile when viewing all, full grid on desktop) */}
      <div
        className={
          mobileStage === 'all'
            ? 'flex md:grid md:grid-cols-2 xl:grid-cols-5 gap-3.5 overflow-x-auto md:overflow-visible snap-x snap-mandatory pb-2 md:pb-0 scrollbar-none'
            : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5'
        }
      >
        {PRODUCTION_STAGES.map((stageMeta) => {
          const cards = itemsByStage[stageMeta.id];
          const hiddenOnMobile = mobileStage !== 'all' && mobileStage !== stageMeta.id;
          return (
            <div
              key={stageMeta.id}
              data-testid={`pipeline-col-${stageMeta.id}`}
              className={`${
                hiddenOnMobile ? 'hidden md:flex' : 'flex'
              } ${
                mobileStage === 'all' ? 'w-[84vw] max-w-[320px] shrink-0 snap-start md:w-auto md:max-w-none' : 'w-full'
              } bg-[#0B0D10] border border-white/[0.08] rounded-xl p-3 flex-col gap-2.5 min-h-[220px]`}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
                    {stageMeta.label}
                  </h3>
                  <p className="text-[11px] text-[#71717A] truncate">{stageMeta.hint}</p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-amber-400 shrink-0">
                  {cards.length}
                </span>
              </div>

              {cards.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-6 text-[11px] text-[#5B707B] text-center">
                  No items in {stageMeta.label}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {cards.map((card) => {
                    const nextStage = getNextProductionStage(card.stage);
                    return (
                      <article
                        key={`${card.kind}-${card.id}`}
                        className="bg-[#0D1418] border border-[#24353F] hover:border-[#2BB3C0]/60 rounded-md p-3 space-y-2 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (card.kind === 'script') {
                              onOpenScript(card.id);
                            } else {
                              onOpenCarousel(card.id);
                            }
                          }}
                          className="w-full text-left cursor-pointer space-y-1"
                        >
                          <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums text-[#7D939E]">
                            <span className="inline-flex items-center gap-1 truncate">
                              {card.kind === 'script' ? (
                                <Clapperboard className="w-3 h-3 text-[#F28C28] shrink-0" aria-hidden="true" />
                              ) : (
                                <Layers className="w-3 h-3 text-[#2BB3C0] shrink-0" aria-hidden="true" />
                              )}
                              {card.meta}
                            </span>
                            {card.outcomeLabel && (
                              <span
                                className={
                                  card.outcomeLabel === 'BANGER'
                                    ? 'text-[#34D399] font-semibold'
                                    : card.outcomeLabel === 'FLOP'
                                      ? 'text-[#FCA5A5]'
                                      : 'text-[#A2B3BC]'
                                }
                              >
                                {card.outcomeLabel}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-[#F1F5F6] leading-snug line-clamp-2">
                            {card.title}
                          </div>
                        </button>

                        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#1A2830]">
                          {card.kind === 'script' && card.stage === 'scripted' ? (
                            <button
                              type="button"
                              onClick={() => onStartFilmingScript(card.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#070B0E] bg-[#2BB3C0] hover:bg-[#3CC8D6] rounded cursor-pointer whitespace-nowrap"
                            >
                              <Video className="w-3 h-3" aria-hidden="true" />
                              Film
                            </button>
                          ) : (
                            <span className="text-[10px] font-mono text-[#6D828D]">
                              {card.kind === 'script' ? 'Reel' : 'Carousel'}
                            </span>
                          )}

                          {nextStage ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (card.kind === 'script' && card.script) {
                                  onAdvanceScriptStage(card.script, nextStage);
                                } else if (card.kind === 'carousel' && card.deck) {
                                  onAdvanceCarouselStage(card.deck, nextStage);
                                }
                              }}
                              aria-label={`Advance ${card.title} to ${nextStage}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#D7E2E7] bg-[#111B21] hover:bg-[#17242C] border border-[#24353F] hover:border-[#F28C28] rounded transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>→ {PRODUCTION_STAGES.find((s) => s.id === nextStage)?.shortLabel}</span>
                              <ArrowRight className="w-3 h-3" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="text-[11px] font-mono text-[#34D399]">Shipped</span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
