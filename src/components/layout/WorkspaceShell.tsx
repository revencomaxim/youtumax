import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Dna,
  Kanban,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radar,
  Search,
  Sparkles,
} from 'lucide-react';
import { LAYER_CLASS } from '../../utils/layerScale';
import { useLinkedAgentAssets } from '../../utils/ecosystemBus';
import {
  SECTION_SUB_TABS,
  SECTION_TITLES,
  getWorkspaceScrollStageClassName,
  type WorkspaceSection,
  type WorkspaceSubTab,
  type WorkspaceSubTabMap,
} from './workspaceNavigation';

const SIDEBAR_STORAGE_KEY = 'youtumax_sidebar_collapsed';

export interface WorkspaceShellProps {
  activeSection: WorkspaceSection;
  activeSubTabs: WorkspaceSubTabMap;
  onSelectSection: (section: WorkspaceSection) => void;
  onSelectSubTab: (section: WorkspaceSection, subTab: WorkspaceSubTab) => void;
  onOpenQuickNote: () => void;
  onToggleAiAgent: () => void;
  onOpenQuickJump?: () => void;
  onPinFirstReel?: () => void;
  pinReelHighlightTick?: number;
  aiAgentOpen: boolean;
  hideAiAgentTrigger?: boolean;
  fullViewportContent?: boolean;
  creatorHandle?: string | null;
  creatorDisplayName?: string | null;
  dueReminderCount?: number;
  banners?: React.ReactNode;
  /** Always-mounted VideoRadar feed slot kept alive via CSS visibility */
  videoRadarSlot: React.ReactNode;
  /** Active view content rendered whenever not showing VideoRadar */
  children: React.ReactNode;
}

const PRIMARY_STEPS: Array<{
  id: Exclude<WorkspaceSection, 'dna'>;
  step: string;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'discover', step: '01', label: 'Discover', mobileLabel: 'Discover', icon: Radar },
  { id: 'vault', step: '02', label: 'Vault', mobileLabel: 'Vault', icon: Bookmark },
  { id: 'studio', step: '03', label: 'Studio', mobileLabel: 'Studio', icon: Sparkles },
  { id: 'pipeline', step: '04', label: 'Pipeline', mobileLabel: 'Pipeline', icon: Kanban },
];

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  activeSection,
  activeSubTabs,
  onSelectSection,
  onSelectSubTab,
  onOpenQuickNote,
  onToggleAiAgent,
  onOpenQuickJump,
  aiAgentOpen,
  hideAiAgentTrigger = false,
  fullViewportContent = false,
  creatorHandle,
  creatorDisplayName,
  dueReminderCount = 0,
  banners,
  videoRadarSlot,
  children,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const linkedAssetsCount = useLinkedAgentAssets().length;
  const isVideoRadarVisible =
    activeSection === 'discover' && activeSubTabs.discover === 'videoradar';

  // Single primary scroll container ref + VideoRadar scroll position preservation across tab switches
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const savedVideoRadarScrollRef = useRef<number>(0);
  const prevWasVideoRadarRef = useRef<boolean>(isVideoRadarVisible);
  const currentRouteKey = `${activeSection}:${activeSubTabs[activeSection]}`;
  const prevRouteKeyRef = useRef<string>(currentRouteKey);

  useEffect(() => {
    const wasVisible = prevWasVideoRadarRef.current;
    prevWasVideoRadarRef.current = isVideoRadarVisible;
    const prevRouteKey = prevRouteKeyRef.current;
    prevRouteKeyRef.current = currentRouteKey;
    const scroller = mainScrollRef.current;

    if (wasVisible && !isVideoRadarVisible) {
      savedVideoRadarScrollRef.current = scroller ? scroller.scrollTop : window.scrollY;
      scroller?.scrollTo({ top: 0, behavior: 'auto' });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (!wasVisible && isVideoRadarVisible) {
      const targetY = savedVideoRadarScrollRef.current;
      requestAnimationFrame(() => {
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTop = targetY;
        }
      });
    } else if (!isVideoRadarVisible && prevRouteKey !== currentRouteKey) {
      scroller?.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [isVideoRadarVisible, currentRouteKey]);

  // Keep saving VideoRadar scroll position while actively scrolling inside the unified scroller
  useEffect(() => {
    if (!isVideoRadarVisible) return;
    const scroller = mainScrollRef.current;
    if (!scroller) return;
    const onScroll = () => {
      savedVideoRadarScrollRef.current = scroller.scrollTop;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [isVideoRadarVisible]);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const currentSubTabs = SECTION_SUB_TABS[activeSection];
  const currentSubTabId = activeSubTabs[activeSection];
  const sectionMeta = SECTION_TITLES[activeSection];
  const cleanHandle = creatorHandle ? `@${creatorHandle.replace(/^@/, '')}` : null;

  return (
    <div
      id="studio-tour-camera-stage"
      className={`${
        fullViewportContent ? 'h-[100dvh] overflow-hidden' : 'h-[100dvh]'
      } relative flex w-full max-w-full overflow-x-clip bg-[#0B0D10] text-[#F8FAFC]`}
    >
      {/* =========================================================
          DESKTOP COLLAPSIBLE LEFT SIDEBAR (>= 768px)
          ========================================================= */}
      <aside
        aria-label="Primary workspace navigation"
        data-testid="workspace-desktop-sidebar"
        className={`hidden md:flex flex-col justify-between shrink-0 sticky top-0 h-[100dvh] bg-[#111419] border-r border-white/[0.08] transition-[width] duration-200 ease-out ${LAYER_CLASS.APP_CHROME} ${
          sidebarCollapsed ? 'w-[68px]' : 'w-[240px]'
        }`}
      >
        {/* Top Brand + Collapse Control */}
        <div>
          <div
            className={`h-14 border-b border-white/[0.08] flex items-center ${
              sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
            }`}
          >
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => {
                  onSelectSection('discover');
                  onSelectSubTab('discover', 'videoradar');
                }}
                className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left focus:outline-none"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0B0D10] shrink-0">
                  <svg
                    className="h-3.5 w-3.5 text-amber-500"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 8V5a1 1 0 0 1 1-1h3" />
                    <path d="M20 8V5a1 1 0 0 0-1-1h-3" />
                    <path d="M4 16v3a1 1 0 0 0 1 1h3" />
                    <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
                    <circle cx="12" cy="12" r="2.2" fill="#F59E0B" stroke="none" />
                  </svg>
                </div>
                <span className="text-sm font-semibold tracking-tight text-[#F8FAFC] truncate">
                  YouTuMax
                </span>
              </button>
            )}

            <button
              type="button"
              data-testid="sidebar-collapse-toggle"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer shrink-0 transition-colors"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* 4-Step Chronological Creative Loop */}
          <nav className="p-2.5 space-y-1" aria-label="4-step creator workflow">
            {!sidebarCollapsed && (
              <div className="px-2.5 pt-2 pb-1.5 font-mono text-[10px] font-medium tracking-[0.12em] text-[#71717A] uppercase">
                Creative Loop
              </div>
            )}

            {PRIMARY_STEPS.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <div key={item.id} className="relative group">
                  <button
                    type="button"
                    data-testid={`sidebar-nav-${item.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onSelectSection(item.id)}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-3'
                    } min-h-[42px] rounded-lg border text-sm transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-500/12 border-amber-500/35 text-amber-400 font-semibold'
                        : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#F59E0B]' : 'text-[#71717A] group-hover:text-[#D4D4D8]'
                        }`}
                      />
                      {!sidebarCollapsed && (
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              isActive ? 'text-amber-400/90' : 'text-[#52525B]'
                            }`}
                          >
                            {item.step}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </span>
                      )}
                    </span>

                    {!sidebarCollapsed && item.id === 'pipeline' && dueReminderCount > 0 && (
                      <span className="font-mono text-[10px] tabular-nums text-amber-400 shrink-0">
                        {dueReminderCount}
                      </span>
                    )}
                  </button>

                  {/* Dark Hover Tooltip when Collapsed */}
                  {sidebarCollapsed && (
                    <div
                      role="tooltip"
                      className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-50 px-2.5 py-1.5 rounded-lg bg-[#0B0D10] border border-white/[0.12] text-xs font-medium text-[#F8FAFC] shadow-xl whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                    >
                      <span className="font-mono text-[10px] text-amber-400 mr-1.5">
                        {item.step}
                      </span>
                      {item.label}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom-Pinned Creator DNA above Hairline Divider */}
        <div className="p-2.5 border-t border-white/[0.08]">
          <div className="relative group">
            <button
              type="button"
              data-testid="sidebar-nav-dna"
              aria-current={activeSection === 'dna' ? 'page' : undefined}
              onClick={() => onSelectSection('dna')}
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
              } min-h-[44px] rounded-lg border transition-colors cursor-pointer ${
                activeSection === 'dna'
                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-400'
                  : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
              }`}
            >
              <Dna
                className={`w-4 h-4 shrink-0 ${
                  activeSection === 'dna' ? 'text-[#F59E0B]' : 'text-[#71717A] group-hover:text-amber-400'
                }`}
              />
              {!sidebarCollapsed && (
                <div className="min-w-0 text-left flex-1">
                  <div className="text-xs font-semibold truncate text-inherit">Creator DNA</div>
                  <div className="text-[11px] font-mono text-[#71717A] truncate">
                    {cleanHandle || creatorDisplayName || 'Voice, Plan & Status'}
                  </div>
                </div>
              )}
            </button>

            {sidebarCollapsed && (
              <div
                role="tooltip"
                className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-50 px-2.5 py-1.5 rounded-lg bg-[#0B0D10] border border-white/[0.12] text-xs font-medium text-[#F8FAFC] shadow-xl whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150"
              >
                Creator DNA
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* =========================================================
          MAIN CONTENT COLUMN
          ========================================================= */}
      <div
        className={`flex-1 min-w-0 flex flex-col ${
          fullViewportContent ? 'h-[100dvh] overflow-hidden' : 'h-[100dvh]'
        }`}
      >
        {/* DESKTOP TOP SUB-TAB & GLOBAL ACTIONS BAR (>= 768px) */}
        <header
          className={`hidden md:flex sticky top-0 ${LAYER_CLASS.APP_CHROME} h-14 px-5 bg-[#0B0D10] border-b border-white/[0.08] items-center justify-between gap-4 shrink-0`}
        >
          {/* Left: Sub-Tabs or Section Title */}
          <div className="flex items-center gap-3 min-w-0 overflow-x-auto scrollbar-none">
            {currentSubTabs.length > 0 ? (
              <div
                role="tablist"
                aria-label={`${sectionMeta.label} views`}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#111419] p-1"
              >
                {currentSubTabs.map((tab) => {
                  const isActive = currentSubTabId === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      data-testid={`subtab-${activeSection}-${tab.id}`}
                      onClick={() => onSelectSubTab(activeSection, tab.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#F59E0B] text-[#0B0D10] font-semibold'
                          : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                {sectionMeta.step && (
                  <span className="font-mono text-xs text-amber-400">{sectionMeta.step}</span>
                )}
                <span className="text-sm font-semibold tracking-tight text-[#F8FAFC] truncate">
                  {sectionMeta.label}
                </span>
              </div>
            )}
          </div>

          {/* Right: Global Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {onOpenQuickJump && (
              <button
                type="button"
                onClick={onOpenQuickJump}
                aria-label="Quick Jump search"
                title="Quick Jump (⌘K)"
                className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-white/[0.08] bg-[#111419] hover:border-white/[0.2] text-xs text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Search className="w-3.5 h-3.5" />
                <span className="hidden lg:inline font-mono text-[11px] text-[#71717A]">⌘K</span>
              </button>
            )}

            <button
              type="button"
              data-testid="global-quick-note-btn"
              onClick={onOpenQuickNote}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-white/[0.1] bg-[#111419] hover:border-amber-500/50 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>Quick Note</span>
            </button>

            {!hideAiAgentTrigger && (
              <button
                type="button"
                data-testid="global-ai-agent-btn"
                onClick={onToggleAiAgent}
                aria-pressed={aiAgentOpen}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  aiAgentOpen
                    ? 'bg-[#F59E0B] text-[#0B0D10]'
                    : 'border border-amber-500/40 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI Agent</span>
                {linkedAssetsCount > 0 && (
                  <span
                    className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                      aiAgentOpen
                        ? 'bg-[#0B0D10]/20 text-[#0B0D10]'
                        : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {linkedAssetsCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* MOBILE 2-ROW STICKY TOP BAR (< 768px) */}
        <header
          className={`md:hidden sticky top-0 ${LAYER_CLASS.APP_CHROME} bg-[#111419] border-b border-white/[0.08] pt-[env(safe-area-inset-top,0px)] shrink-0`}
        >
          {/* Row 1: Brand/Section Title + Compact + Note & AI Agent (44px tap targets) */}
          <div className="h-[52px] px-3 flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0B0D10] shrink-0">
                <svg
                  className="h-3.5 w-3.5 text-amber-500"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 8V5a1 1 0 0 1 1-1h3" />
                  <path d="M20 8V5a1 1 0 0 0-1-1h-3" />
                  <path d="M4 16v3a1 1 0 0 0 1 1h3" />
                  <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
                  <circle cx="12" cy="12" r="2.2" fill="#F59E0B" stroke="none" />
                </svg>
              </div>
              <span className="text-sm font-semibold tracking-tight text-[#F8FAFC] truncate">
                {sectionMeta.label}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="mobile-quick-note-btn"
                onClick={onOpenQuickNote}
                aria-label="New Quick Note"
                className="inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 rounded-lg border border-white/[0.1] bg-[#0B0D10] text-xs font-medium text-[#F8FAFC] whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Note</span>
              </button>

              {!hideAiAgentTrigger && (
                <button
                  type="button"
                  data-testid="mobile-ai-agent-btn"
                  onClick={onToggleAiAgent}
                  aria-label="Open AI Agent"
                  aria-pressed={aiAgentOpen}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    aiAgentOpen
                      ? 'bg-[#F59E0B] text-[#0B0D10]'
                      : 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>AI Agent</span>
                  {linkedAssetsCount > 0 && (
                    <span className="font-mono text-[10px] tabular-nums">
                      {linkedAssetsCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Horizontally Scrollable Sub-Tab Pill Strip (only when section has sub-tabs) */}
          {currentSubTabs.length > 0 && (
            <div
              role="tablist"
              aria-label={`${sectionMeta.label} sub-navigation`}
              className="flex items-center gap-1.5 overflow-x-auto scrollbar-none px-3 pb-2.5 pt-0.5"
            >
              {currentSubTabs.map((tab) => {
                const isActive = currentSubTabId === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`mobile-subtab-${activeSection}-${tab.id}`}
                    onClick={() => onSelectSubTab(activeSection, tab.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0D10] font-semibold'
                        : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {/* System / Sync / Reminder Banners */}
        {banners}

        {/* Single Primary Scroll Viewport Stage */}
        <main
          ref={mainScrollRef}
          id="studio-tour-content-stage"
          data-workspace-scroll-container="true"
          style={!fullViewportContent ? { WebkitOverflowScrolling: 'touch' } : undefined}
          className={getWorkspaceScrollStageClassName({
            fullViewportContent,
            activeSection,
            discoverSubTab: activeSubTabs.discover,
          })}
        >
          {/* Persistent VideoRadar Mount (never unmounts on tab switch — zero lost scroll / zero extra API calls) */}
          <div
            data-testid="persistent-videoradar-slot"
            className={isVideoRadarVisible ? 'block min-w-0 w-full' : 'hidden'}
            aria-hidden={!isVideoRadarVisible}
          >
            {videoRadarSlot}
          </div>

          {/* Active Non-VideoRadar Content */}
          {!isVideoRadarVisible && children}
        </main>
      </div>

      {/* =========================================================
          MOBILE FIXED BOTTOM NAVIGATION BAR (< 768px)
          ========================================================= */}
      <nav
        aria-label="Mobile workspace navigation"
        data-testid="workspace-mobile-bottom-nav"
        className={`md:hidden fixed bottom-0 inset-x-0 ${LAYER_CLASS.SIDE_DRAWER} bg-[#111419] border-t border-white/[0.08]`}
        style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}
      >
        <div className="grid grid-cols-5 items-center pt-1.5 px-1">
          {PRIMARY_STEPS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mobile-nav-${item.id}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectSection(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-lg transition-colors cursor-pointer ${
                  isActive ? 'text-[#F59E0B]' : 'text-[#A1A1AA]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="mobile-nav-dna"
            aria-current={activeSection === 'dna' ? 'page' : undefined}
            onClick={() => onSelectSection('dna')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-lg transition-colors cursor-pointer ${
              activeSection === 'dna' ? 'text-[#F59E0B]' : 'text-[#A1A1AA]'
            }`}
          >
            <Dna className="w-5 h-5" />
            <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
              DNA
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
};
