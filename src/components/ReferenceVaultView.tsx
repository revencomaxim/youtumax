import React, { useMemo, useState } from 'react';
import { aiFetch } from '../utils/aiClientUtils';
import {
  Copy,
  Check,
  ArrowUpRight,
  Loader2,
  Flame,
  Sparkles,
  RotateCcw,
  Dna,
  X,
} from 'lucide-react';
import { ScriptBlueprint, StyleDNA } from '../types/script';
import { countSpokenWords, estimateDurationSeconds } from '../utils/scriptUtils';
import { compareBangersByFollowerGrowth, getFollowersGained, isBangerScript } from '../utils/vaultUtils';
import { formatCompactMetric } from '../utils/workflowUtils';
import { VaultControlBar } from './vault/VaultControlBar';
import {
  countBlueprintFilters,
  type BlueprintSortOption,
} from '../utils/vaultFilterUtils';

interface ReferenceVaultViewProps {
  referenceScripts: ScriptBlueprint[];
  styleProfiles: StyleDNA[];
  activeStyleId: string;
  onSelectStyle: (id: string) => void;
  onAddStyleProfile: (profile: StyleDNA) => void;
  onCloneToStudio: (script: ScriptBlueprint) => void;
  onBrainstormFromReference: (script: ScriptBlueprint) => void;
  onBuildInStudio?: (script: ScriptBlueprint) => void;
  ultraEcoMode?: boolean;
  examplePackLoaded?: boolean;
  onLoadExamplePack?: () => void;
}

const BLUEPRINT_SORT_OPTIONS: ReadonlyArray<{ id: BlueprintSortOption; label: string }> = [
  { id: 'bangers_first', label: 'Banger Winners First' },
  { id: 'day_asc', label: 'Episode Order' },
  { id: 'shortest', label: 'Shortest First' },
  { id: 'longest', label: 'Longest First' },
];

export const ReferenceVaultView: React.FC<ReferenceVaultViewProps> = ({
  referenceScripts,
  styleProfiles,
  activeStyleId,
  onSelectStyle,
  onAddStyleProfile,
  onCloneToStudio,
  onBrainstormFromReference,
  onBuildInStudio,
  ultraEcoMode = true,
  examplePackLoaded = false,
  onLoadExamplePack,
}) => {
  const [selectedId, setSelectedId] = useState<string>(referenceScripts[0]?.id ?? '');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<BlueprintSortOption>('bangers_first');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedCaption, setCopiedCaption] = useState(false);

  // On-demand Style DNA & Paste-to-Analyze panel (collapsed by default so Blueprints render immediately above the fold)
  const [showStyleDnaPanel, setShowStyleDnaPanel] = useState(false);
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [customSourceLabel, setCustomSourceLabel] = useState('');
  const [customRawText, setCustomRawText] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const activeStyle = useMemo(
    () => styleProfiles.find((p) => p.id === activeStyleId) ?? styleProfiles[0],
    [styleProfiles, activeStyleId]
  );

  const bangerCount = useMemo(
    () => referenceScripts.filter((s) => isBangerScript(s)).length,
    [referenceScripts]
  );

  const categories = useMemo(() => {
    const unique = Array.from(new Set(referenceScripts.map((s) => s.category)));
    return bangerCount > 0 ? ['All', 'Banger Winners', ...unique] : ['All', ...unique];
  }, [referenceScripts, bangerCount]);

  const topFollowerBangerId = useMemo(() => {
    const bangers = referenceScripts
      .filter((s) => isBangerScript(s) && getFollowersGained(s) > 0)
      .sort(compareBangersByFollowerGrowth);
    return bangers[0]?.id ?? null;
  }, [referenceScripts]);

  const activeFilterCount = useMemo(
    () => countBlueprintFilters({ categoryFilter, sortBy }),
    [categoryFilter, sortBy]
  );

  const handleResetFilters = () => {
    setCategoryFilter('All');
    setSortBy('bangers_first');
    setSearchQuery('');
  };

  const filteredScripts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = referenceScripts.filter((script) => {
      const matchesCat =
        categoryFilter === 'All'
          ? true
          : categoryFilter === 'Banger Winners'
            ? isBangerScript(script)
            : script.category === categoryFilter;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        script.title.toLowerCase().includes(q) ||
        script.subtitle.toLowerCase().includes(q) ||
        script.goal.toLowerCase().includes(q) ||
        (script.performanceLog?.lesson || '').toLowerCase().includes(q) ||
        `day ${script.dayNumber}`.includes(q)
      );
    });

    if (sortBy === 'day_asc') {
      return [...list].sort((a, b) => (a.dayNumber || 0) - (b.dayNumber || 0));
    }
    if (sortBy === 'shortest') {
      return [...list].sort(
        (a, b) => countSpokenWords(a.timeline) - countSpokenWords(b.timeline)
      );
    }
    if (sortBy === 'longest') {
      return [...list].sort(
        (a, b) => countSpokenWords(b.timeline) - countSpokenWords(a.timeline)
      );
    }

    const bangers = list.filter((s) => isBangerScript(s)).sort(compareBangersByFollowerGrowth);
    const others = list.filter((s) => !isBangerScript(s));
    return [...bangers, ...others];
  }, [referenceScripts, categoryFilter, sortBy, searchQuery]);

  const selectedScript = useMemo(
    () =>
      filteredScripts.find((s) => s.id === selectedId) ??
      filteredScripts[0] ??
      referenceScripts[0],
    [filteredScripts, selectedId, referenceScripts]
  );

  const handleCopyCaption = async () => {
    if (!selectedScript) return;
    try {
      await navigator.clipboard.writeText(selectedScript.caption);
      setCopiedCaption(true);
      setTimeout(() => setCopiedCaption(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleAnalyzeCustomStyle = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnalyzeError(null);
    if (customRawText.trim().length < 80) {
      setAnalyzeError(
        'Paste at least one short sample script (80+ characters) so we can analyze its structure.'
      );
      return;
    }
    setIsAnalyzing(true);
    try {
      const res = await aiFetch('/api/style/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: customRawText.trim(),
          sourceLabel: customSourceLabel.trim() || 'Pasted Blueprint Sample',
          ecoMode: ultraEcoMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not analyze blueprint style.');
      }
      onAddStyleProfile(data.styleDNA);
      onSelectStyle(data.styleDNA.id);
      setCustomRawText('');
      setCustomSourceLabel('');
      setShowAnalyzer(false);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Failed to analyze custom style.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const selectedWordCount = selectedScript ? countSpokenWords(selectedScript.timeline) : 0;
  const selectedEstSec = estimateDurationSeconds(selectedWordCount);

  return (
    <div
      data-tour="reference-vault-content"
      className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3 pb-[calc(24px+env(safe-area-inset-bottom))] sm:py-5 space-y-4 min-w-0 overflow-x-hidden"
    >
      {/* Single Slim 1-Row Vault Control Bar */}
      <VaultControlBar
        tabKey="vault-blueprints"
        testIdPrefix="vault-blueprints"
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search blueprints & Banger winners..."
        searchAriaLabel="Search reference blueprints"
        activeFilterCount={activeFilterCount}
        onResetFilters={handleResetFilters}
        filtersTitle="Blueprint Filters"
        primaryAction={
          <button
            type="button"
            data-testid="vault-blueprints-style-dna-toggle"
            aria-expanded={showStyleDnaPanel}
            onClick={() => setShowStyleDnaPanel((prev) => !prev)}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showStyleDnaPanel
                ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0D10] font-semibold'
                : 'bg-[#0B0D10] border-white/[0.08] text-[#F8FAFC] hover:border-[#F59E0B]/50'
            }`}
          >
            <Dna className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Style DNA</span>
          </button>
        }
        filtersContent={
          <div className="space-y-4">
            {/* Category Filter */}
            <div className="space-y-2">
              <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                Category
              </span>
              <div
                role="group"
                aria-label="Filter reference scripts by category"
                className="flex flex-wrap items-center gap-1.5"
              >
                {categories.map((cat) => {
                  const active = categoryFilter === cat;
                  const isBangerTab = cat === 'Banger Winners';
                  return (
                    <button
                      key={cat}
                      type="button"
                      data-testid={isBangerTab ? 'vault-filter-bangers' : undefined}
                      aria-pressed={active}
                      onClick={() => setCategoryFilter(cat)}
                      className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? isBangerTab
                            ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300 font-semibold'
                            : 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                          : isBangerTab
                            ? 'bg-[#0B0D10] border-white/[0.08] text-emerald-400/90 hover:border-emerald-500/40'
                            : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {isBangerTab && <Flame className="w-3 h-3" aria-hidden="true" />}
                      <span>{isBangerTab ? `Banger Winners (${bangerCount})` : cat}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sort Order */}
            <div className="space-y-2 pt-3 border-t border-white/[0.08]">
              <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                Sort Order
              </span>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sort blueprints">
                {BLUEPRINT_SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSortBy(opt.id)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Style DNA Profile & Quick Actions */}
            <div className="space-y-2.5 pt-3 border-t border-white/[0.08]">
              <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                Active Style DNA Profile
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {styleProfiles.length > 1 && (
                  <select
                    data-testid="style-profile-select"
                    aria-label="Active Style DNA profile"
                    value={activeStyle.id}
                    onChange={(e) => onSelectStyle(e.target.value)}
                    className="min-h-[38px] bg-[#0B0D10] border border-white/[0.1] rounded-lg px-3 py-1.5 text-base sm:text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F59E0B]"
                  >
                    {styleProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowStyleDnaPanel(true);
                    setShowAnalyzer(true);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                >
                  Analyze New Script Style
                </button>

                {onLoadExamplePack && !examplePackLoaded && (
                  <button
                    type="button"
                    data-testid="load-example-pack-btn"
                    onClick={onLoadExamplePack}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/40 hover:bg-[#F59E0B] text-xs font-semibold text-[#F59E0B] hover:text-[#0B0D10] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Load Example Pack
                  </button>
                )}
              </div>
            </div>
          </div>
        }
      />

      {/* On-Demand Style DNA Manager & Script Style Analyzer */}
      {showStyleDnaPanel && (
        <section
          aria-labelledby="style-dna-heading"
          className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#F59E0B]">
                Style DNA · {activeStyle.sourceLabel}
              </p>
              <h2
                id="style-dna-heading"
                className="mt-0.5 text-lg font-semibold text-[#F8FAFC] truncate"
              >
                {activeStyle.name}
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowAnalyzer((prev) => !prev)}
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {showAnalyzer ? 'Hide Analyzer' : 'Analyze New Style'}
              </button>
              <button
                type="button"
                aria-label="Close Style DNA panel"
                onClick={() => setShowStyleDnaPanel(false)}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            role="group"
            aria-label="Style DNA profiles"
            data-testid="style-profiles-strip"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
          >
            {styleProfiles.map((profile) => {
              const isActive = profile.id === activeStyle.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  data-testid={`style-profile-card-${profile.id}`}
                  aria-pressed={isActive}
                  onClick={() => onSelectStyle(profile.id)}
                  className={`text-left rounded-lg border px-3.5 py-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#0B0D10] border-[#F59E0B] text-[#F8FAFC]'
                      : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-xs text-[#F8FAFC] leading-snug truncate">
                      {profile.name}
                    </span>
                    <span
                      className={`text-[11px] font-mono tabular-nums shrink-0 ${
                        isActive ? 'text-[#F59E0B]' : 'text-[#71717A]'
                      }`}
                    >
                      {isActive ? 'Active' : `~${profile.targetDurationSeconds}s`}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-mono tabular-nums text-[#71717A]">
                    ~{profile.targetDurationSeconds}s · {profile.targetWordRange[0]}–{profile.targetWordRange[1]}w · {profile.beatStructure.length} beats
                  </p>
                </button>
              );
            })}
          </div>

          {showAnalyzer && (
            <form
              onSubmit={handleAnalyzeCustomStyle}
              className="bg-[#0B0D10] border border-white/[0.08] rounded-xl p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Extract Style DNA from Any Script Sample
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-1">
                  <label
                    htmlFor="custom-style-label"
                    className="block text-xs font-medium text-[#A1A1AA] mb-1"
                  >
                    Source Label
                  </label>
                  <input
                    id="custom-style-label"
                    type="text"
                    value={customSourceLabel}
                    onChange={(e) => setCustomSourceLabel(e.target.value)}
                    placeholder="e.g., Documentary Shorts Series"
                    className="w-full px-3 py-2 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] bg-[#111419] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label
                    htmlFor="custom-style-text"
                    className="block text-xs font-medium text-[#A1A1AA] mb-1"
                  >
                    Paste Reference Script Text
                  </label>
                  <textarea
                    id="custom-style-text"
                    rows={4}
                    value={customRawText}
                    onChange={(e) => setCustomRawText(e.target.value)}
                    placeholder="Paste your script structure, visual cues, spoken lines, and caption..."
                    className="w-full px-3 py-2 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] bg-[#111419] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B]"
                  />
                </div>
              </div>
              {analyzeError && (
                <p role="alert" className="text-xs text-rose-300">
                  {analyzeError}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isAnalyzing}
                  className="inline-flex items-center gap-2 min-h-[38px] px-4 py-2 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isAnalyzing ? 'Analyzing Style DNA...' : 'Extract & Activate Style DNA'}
                </button>
              </div>
            </form>
          )}

          <div
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs"
            data-testid="active-style-dna-details"
          >
            <div className="space-y-1">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#F59E0B]">
                01. Voice &amp; Delivery
              </h3>
              <p className="text-[#D4D4D8] leading-relaxed">{activeStyle.voiceTone}</p>
            </div>
            <div className="space-y-1">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#F59E0B]">
                02. Hook Formula
              </h3>
              <p className="text-[#D4D4D8] leading-relaxed">{activeStyle.hookPattern}</p>
            </div>
            <div className="space-y-1">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#F59E0B]">
                03. Visual Signature
              </h3>
              <p className="text-[#D4D4D8] leading-relaxed">{activeStyle.visualSignature}</p>
            </div>
            <div className="space-y-1">
              <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#F59E0B]">
                04. Pacing Formula
              </h3>
              <p className="text-[#D4D4D8] leading-relaxed">{activeStyle.pacingFormula}</p>
            </div>
          </div>
        </section>
      )}

      {/* Blueprints Archive Immediately Above the Fold */}
      <section aria-label="Production Blueprint and Banger Vault" className="space-y-4 min-w-0">
        {referenceScripts.length === 0 ? (
          <div
            data-testid="vault-empty-state"
            className="bg-[#111419] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-3"
          >
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              Your Blueprint &amp; Banger Vault is ready
            </h3>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-lg mx-auto">
              Scripts you mark as verified Bangers auto-save here so future prompts learn from your own wins.
            </p>
            {onLoadExamplePack && !examplePackLoaded && (
              <button
                type="button"
                data-testid="load-example-pack-empty-btn"
                onClick={onLoadExamplePack}
                className="mt-2 min-h-[40px] px-4 py-2 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer"
              >
                Load Example Pack
              </button>
            )}
          </div>
        ) : filteredScripts.length === 0 ? (
          <div
            data-testid="vault-blueprints-filtered-empty"
            className="bg-[#111419] border border-white/[0.08] rounded-xl p-8 text-center space-y-3"
          >
            <p className="text-sm font-medium text-[#F8FAFC]">
              No blueprints match your current search or filters
            </p>
            <p className="text-xs text-[#A1A1AA]">
              Clear your search or reset active filters to view all {referenceScripts.length} saved blueprints.
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start min-w-0">
            {/* Episode Index Rail */}
            <div className="lg:col-span-4 bg-[#0D1418] border border-[#1C2A32] rounded-lg divide-y divide-[#1A2830] overflow-y-auto max-h-[260px] lg:max-h-none">
              {filteredScripts.map((script) => {
                const isSelected = selectedScript?.id === script.id;
                const words = countSpokenWords(script.timeline);
                const isBanger = isBangerScript(script);
                const followers = getFollowersGained(script);
                const isTopFollowerDriver = script.id === topFollowerBangerId;
                return (
                  <button
                    key={script.id}
                    type="button"
                    data-testid={isBanger ? `vault-banger-item-${script.id}` : undefined}
                    onClick={() => setSelectedId(script.id)}
                    className={`w-full text-left px-4 py-3.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#F28C28] ${
                      isSelected
                        ? 'bg-[#14222A] text-[#F1F5F6]'
                        : 'hover:bg-[#111B21] text-[#C6D4DB]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div
                        className={`text-xs font-mono tabular-nums ${
                          isSelected ? 'text-[#F28C28]' : 'text-[#2BB3C0]'
                        }`}
                      >
                        Day {script.dayNumber}/{script.seriesTotal} · {script.category} · {words}w
                      </div>
                      {isBanger && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide rounded ${
                            isTopFollowerDriver
                              ? 'text-[#070B0E] bg-[#34D399]'
                              : 'text-[#34D399] bg-[#0B221B] border border-[#34D399]/50'
                          }`}
                        >
                          <Flame className="w-2.5 h-2.5" aria-hidden="true" />
                          {isTopFollowerDriver ? '#1 Follower Driver' : 'Banger Winner'}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-sm font-semibold leading-snug text-[#F1F5F6]">
                      {script.title}
                    </div>
                    {isBanger &&
                    (followers > 0 || script.performanceLog?.views || script.performanceLog?.saves) ? (
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-[#6EE7B7]">
                        {[
                          followers > 0 ? `+${formatCompactMetric(followers)} followers` : '',
                          script.performanceLog?.views
                            ? `${formatCompactMetric(script.performanceLog.views)} views`
                            : '',
                          script.performanceLog?.saves
                            ? `${formatCompactMetric(script.performanceLog.saves)} saves`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    ) : (
                      script.subtitle && (
                        <div className="mt-0.5 text-xs text-[#7D939E]">
                          {script.subtitle}
                        </div>
                      )
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected Blueprint Full Sheet */}
            {selectedScript && (
              <article className="lg:col-span-8 bg-[#0D1418] border border-[#1C2A32] rounded-lg p-6 sm:p-8 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[#1A2830] pb-5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-xs font-mono tabular-nums text-[#2BB3C0]">
                        Day {selectedScript.dayNumber} of {selectedScript.seriesTotal} · {selectedScript.category} · {selectedWordCount} words · ~{selectedEstSec}s
                      </div>
                      {isBangerScript(selectedScript) && (
                        <span
                          data-testid="vault-detail-banger-badge"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold uppercase tracking-wide rounded ${
                            selectedScript.id === topFollowerBangerId
                              ? 'text-[#070B0E] bg-[#34D399]'
                              : 'text-[#34D399] bg-[#0B221B] border border-[#34D399]/50'
                          }`}
                        >
                          <Flame className="w-3 h-3" aria-hidden="true" />
                          {selectedScript.id === topFollowerBangerId
                            ? '#1 Follower-Driver Reference'
                            : 'Auto-Vaulted Banger Winner'}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 font-display text-3xl font-bold text-[#F1F5F6]">
                      {selectedScript.title}
                    </h3>
                    {selectedScript.subtitle && (
                      <p className="text-sm text-[#A2B3BC] mt-0.5">{selectedScript.subtitle}</p>
                    )}
                    {isBangerScript(selectedScript) && selectedScript.performanceLog && (
                      <div
                        data-testid="vault-detail-performance-stats"
                        className="mt-3 p-3 rounded-md bg-[#0B221B]/65 border border-[#34D399]/35 space-y-1"
                      >
                        <div className="text-[11px] font-mono uppercase tracking-wider text-[#34D399]">
                          Proven Winner Stats
                          {selectedScript.performanceLog.followersGained
                            ? ` · +${formatCompactMetric(selectedScript.performanceLog.followersGained)} followers`
                            : ''}
                          {selectedScript.performanceLog.views
                            ? ` · ${formatCompactMetric(selectedScript.performanceLog.views)} views`
                            : ''}
                          {selectedScript.performanceLog.saves
                            ? ` · ${formatCompactMetric(selectedScript.performanceLog.saves)} saves`
                            : ''}
                        </div>
                        {selectedScript.performanceLog.lesson && (
                          <p className="text-xs text-[#D1FAE5] leading-relaxed">
                            Why it won: {selectedScript.performanceLog.lesson}
                          </p>
                        )}
                      </div>
                    )}
                    <p className="mt-3 text-sm text-[#D7E2E7] leading-relaxed">
                      <span className="font-semibold text-[#F1F5F6]">Goal: </span>
                      {selectedScript.goal}
                    </p>
                  </div>

                  <div className="flex flex-wrap sm:flex-col items-stretch gap-2 shrink-0">
                    {onBuildInStudio && (
                      <button
                        type="button"
                        data-testid={`blueprint-build-studio-btn-${selectedScript.id}`}
                        onClick={() => onBuildInStudio(selectedScript)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 text-sm font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>Build in Studio</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onCloneToStudio(selectedScript)}
                      className="min-h-[38px] px-4 py-2 text-sm font-semibold text-[#F8FAFC] bg-[#111419] border border-white/[0.12] hover:border-amber-500/50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Clone into Studio
                    </button>
                    <button
                      type="button"
                      onClick={() => onBrainstormFromReference(selectedScript)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 text-sm font-medium text-[#A1A1AA] hover:text-[#F8FAFC] bg-[#111419] border border-white/[0.08] hover:border-white/[0.2] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Brainstorm Spin-Off
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 1. Studio & Visual Setup */}
                <div className="space-y-3">
                  <h4 className="font-display text-xl font-bold text-[#F1F5F6]">
                    1. Studio & Visual Setup
                  </h4>
                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div className="space-y-1">
                      <dt className="text-xs font-semibold text-[#7D939E]">Framing & Lighting</dt>
                      <dd className="text-[#D7E2E7] leading-relaxed">
                        {selectedScript.studioSetup.framingAndLighting}
                      </dd>
                    </div>
                    <div className="space-y-1">
                      <dt className="text-xs font-semibold text-[#7D939E]">B-Roll Needed</dt>
                      <dd className="text-[#D7E2E7] leading-relaxed">
                        {selectedScript.studioSetup.bRollNeeded}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* 2. Second-by-Second Timeline */}
                <div className="space-y-3">
                  <h4 className="font-display text-xl font-bold text-[#F1F5F6]">
                    2. Second-by-Second Script & Visual Timeline
                  </h4>

                  {/* Mobile & Portrait Tablet Stacked Beat Cards (< lg) */}
                  <div className="lg:hidden space-y-3">
                    {selectedScript.timeline.map((beat) => (
                      <div
                        key={beat.id}
                        className="bg-[#090F13] border border-[#1E2E37] rounded-lg p-4 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-[#1A2830] pb-1.5">
                          <span className="font-mono text-xs tabular-nums text-[#8CA0AB]">
                            {beat.timeSegment}
                          </span>
                          <span className="text-xs font-semibold text-[#2BB3C0]">
                            {beat.section}
                          </span>
                        </div>
                        <p className="text-sm text-[#F1F5F6] leading-relaxed">
                          “{beat.spokenScript}”
                        </p>
                        <div className="font-mono text-xs font-medium text-[#F28C28]">
                          {beat.onScreenText}
                        </div>
                        <p className="text-xs text-[#A2B3BC] leading-relaxed">{beat.visualCue}</p>
                      </div>
                    ))}
                  </div>

                  {/* Desktop & Landscape Tablet Table (lg+) */}
                  <div className="hidden lg:block overflow-x-auto border border-[#1E2E37] rounded-md">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#111B21] border-b border-[#1E2E37] text-xs font-semibold text-[#8CA0AB]">
                          <th className="py-2.5 px-3 whitespace-nowrap">Time</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Section</th>
                          <th className="py-2.5 px-3">Visual Cue / B-Roll</th>
                          <th className="py-2.5 px-3">On-Screen Text</th>
                          <th className="py-2.5 px-3">Spoken Script</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A2830]">
                        {selectedScript.timeline.map((beat, idx) => (
                          <tr
                            key={beat.id}
                            className={`align-top ${idx % 2 === 1 ? 'bg-[#0A1014]' : 'bg-[#0D1418]'}`}
                          >
                            <td className="py-3 px-3 font-mono text-xs tabular-nums text-[#8CA0AB] whitespace-nowrap">
                              {beat.timeSegment}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#2BB3C0] whitespace-nowrap">
                              {beat.section}
                            </td>
                            <td className="py-3 px-3 text-[#C6D4DB] leading-relaxed min-w-[160px]">
                              {beat.visualCue}
                            </td>
                            <td className="py-3 px-3 font-mono text-xs font-medium text-[#F28C28] min-w-[120px]">
                              {beat.onScreenText}
                            </td>
                            <td className="py-3 px-3 text-[#F1F5F6] leading-relaxed min-w-[220px]">
                              “{beat.spokenScript}”
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 3. Caption */}
                <div className="space-y-3 pt-2 border-t border-[#1A2830]">
                  <div className="flex items-center justify-between gap-4">
                    <h4 className="font-display text-xl font-bold text-[#F1F5F6]">
                      Caption for Day {selectedScript.dayNumber}
                    </h4>
                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#D7E2E7] bg-[#111B21] border border-[#24353F] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer"
                    >
                      {copiedCaption ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Caption
                        </>
                      )}
                    </button>
                  </div>
                  <div className="text-sm text-[#D7E2E7] leading-relaxed whitespace-pre-line bg-[#090F13] border border-[#1E2E37] rounded-md p-4">
                    {selectedScript.caption}
                  </div>
                </div>
              </article>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
