import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';

export interface VaultControlBarProps {
  /** Changes when switching Vault tabs/sub-modes so any open Filters drawer closes automatically */
  tabKey: string;
  searchValue: string;
  onSearchChange: (nextValue: string) => void;
  searchPlaceholder: string;
  searchAriaLabel: string;
  onSearchSubmit?: () => void;

  /** Collapsible Filters drawer/popover (omit filtersContent if a tab has zero filters beyond Search) */
  activeFilterCount?: number;
  onResetFilters?: () => void;
  filtersTitle?: string;
  filtersContent?: React.ReactNode;

  /** At most ONE compact contextual primary action button for the active tab (e.g., "+ Note") */
  primaryAction?: React.ReactNode;
  testIdPrefix?: string;
}

export const VaultControlBar: React.FC<VaultControlBarProps> = ({
  tabKey,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  onSearchSubmit,
  activeFilterCount = 0,
  onResetFilters,
  filtersTitle = 'Filters',
  filtersContent,
  primaryAction,
  testIdPrefix = 'vault',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 767px)').matches;
  });

  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const desktopPanelRef = useRef<HTMLElement | null>(null);

  // Close drawer automatically whenever switching Vault tabs or sub-modes
  useEffect(() => {
    setIsOpen(false);
  }, [tabKey]);

  // Track mobile vs desktop breakpoint (< 768px)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobileViewport(mql.matches);
    sync();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', sync);
      return () => mql.removeEventListener('change', sync);
    }
    mql.addListener(sync);
    return () => mql.removeListener(sync);
  }, []);

  // Lock body scroll strictly while open on mobile (< 768px) and always restore on cleanup
  useEffect(() => {
    if (!isOpen || !isMobileViewport || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, isMobileViewport]);

  // Escape dismisses both mobile bottom sheet and desktop popover
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Outside click dismisses desktop popover (excluding the toggle button)
  useEffect(() => {
    if (!isOpen || isMobileViewport || typeof document === 'undefined') return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (desktopPanelRef.current?.contains(target)) return;
      if (toggleBtnRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [isOpen, isMobileViewport]);

  const hasFiltersDrawer = Boolean(filtersContent);
  const hasActiveFilters = activeFilterCount > 0;

  return (
    <div className="space-y-2.5 min-w-0 max-w-full">
      {/* Single Slim 1-Row Dark-Room Control Bar */}
      <section
        aria-label={`${filtersTitle} and search bar`}
        data-testid={`${testIdPrefix}-slim-control-bar`}
        className="flex items-center gap-1.5 sm:gap-2 rounded-xl border border-white/[0.08] bg-[#111419] p-1.5 sm:p-2 min-w-0 max-w-full"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit?.();
          }}
          className="relative flex-1 min-w-0"
        >
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#71717A]"
          />
          <input
            type="text"
            data-testid={`${testIdPrefix}-search-input`}
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchAriaLabel}
            className="w-full min-w-0 min-h-[40px] sm:min-h-[36px] rounded-lg border border-white/[0.08] bg-[#0B0D10] pl-8 pr-7 py-1.5 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] focus:border-[#F59E0B] focus:outline-none"
          />
          {searchValue.length > 0 && (
            <button
              type="button"
              data-testid={`${testIdPrefix}-search-clear`}
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#71717A] hover:text-[#F8FAFC] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>

        {hasFiltersDrawer && (
          <button
            ref={toggleBtnRef}
            type="button"
            data-testid={`${testIdPrefix}-filters-btn`}
            onClick={() => setIsOpen((v) => !v)}
            aria-expanded={isOpen}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isOpen || hasActiveFilters
                ? 'bg-[#0B0D10] border-[#F59E0B]/45 text-[#F8FAFC]'
                : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-[#F59E0B]" aria-hidden="true" />
            <span>Filters</span>
            {hasActiveFilters && (
              <span
                data-testid={`${testIdPrefix}-filters-count-badge`}
                className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums leading-none"
              >
                {activeFilterCount}
              </span>
            )}
          </button>
        )}

        {primaryAction && <div className="shrink-0 flex items-center">{primaryAction}</div>}
      </section>

      {/* Mobile (< 768px): Portaled Dark-Room Bottom Sheet */}
      {isOpen &&
        hasFiltersDrawer &&
        isMobileViewport &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid={`${testIdPrefix}-filters-backdrop`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsOpen(false);
            }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={`${testIdPrefix}-filters-sheet-title`}
              data-testid={`${testIdPrefix}-filters-drawer`}
              className="w-full max-h-[85dvh] bg-[#111419] border-t border-white/10 rounded-t-2xl flex flex-col overflow-hidden text-[#F8FAFC] shadow-[0_-20px_60px_rgba(0,0,0,0.85)]"
            >
              {/* Sticky Header */}
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08]">
                <div className="flex items-center gap-2 min-w-0">
                  <h2
                    id={`${testIdPrefix}-filters-sheet-title`}
                    className="text-sm font-semibold tracking-tight text-[#F8FAFC] truncate"
                  >
                    {filtersTitle}
                  </h2>
                  {hasActiveFilters && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums shrink-0">
                      {activeFilterCount} active
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-filters-close-btn`}
                  onClick={() => setIsOpen(false)}
                  aria-label="Close filters"
                  className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4 space-y-5"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {filtersContent}
              </div>

              {/* Sticky Safe-Area Footer */}
              <div className="shrink-0 border-t border-white/[0.08] bg-[#111419] px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5">
                {onResetFilters && (
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-filters-reset-btn`}
                    onClick={onResetFilters}
                    disabled={!hasActiveFilters && !searchValue.trim()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl border border-white/[0.1] bg-[#0B0D10] text-xs font-medium text-[#E4E4E7] disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid={`${testIdPrefix}-filters-done-btn`}
                  onClick={() => setIsOpen(false)}
                  className="flex-1 min-h-[44px] px-5 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Desktop (>= 768px): Anchored Collapsible Dark-Room Panel */}
      {isOpen && hasFiltersDrawer && !isMobileViewport && (
        <section
          ref={desktopPanelRef}
          aria-label={filtersTitle}
          data-testid={`${testIdPrefix}-filters-popover`}
          className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 shadow-[0_20px_50px_rgba(0,0,0,0.65)] space-y-4"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-[#F8FAFC] truncate">{filtersTitle}</span>
              {hasActiveFilters && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40 font-mono uppercase text-[11px] tabular-nums shrink-0">
                  {activeFilterCount} active
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onResetFilters && (hasActiveFilters || searchValue.trim().length > 0) && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-filters-reset-btn`}
                  onClick={onResetFilters}
                  className="inline-flex items-center gap-1.5 min-h-[30px] px-2.5 rounded-lg border border-white/[0.08] bg-[#0B0D10] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F59E0B] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Filters</span>
                </button>
              )}
              <button
                type="button"
                data-testid={`${testIdPrefix}-filters-close-btn`}
                onClick={() => setIsOpen(false)}
                aria-label="Close filters panel"
                className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-4">{filtersContent}</div>
        </section>
      )}
    </div>
  );
};
