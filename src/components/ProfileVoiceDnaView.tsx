import React, { useEffect, useState } from 'react';
import type { AuthUser as User } from '../types/auth';
import {
  Check,
  Compass,
  Film,
  Globe,
  HelpCircle,
  Inbox,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Mic,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { VoiceDnaSettingsTab } from './VoiceDnaSettingsTab';
import { useLanguage } from '../i18n/LanguageContext';
import {
  CONTENT_FORMAT_OPTIONS,
  CREATOR_STAGE_OPTIONS,
  ONBOARDING_POSTING_CADENCE_OPTIONS,
  ONBOARDING_VOICE_TONE_OPTIONS,
  parseCommaOrTagInput,
  type CreatorProfile,
} from '../utils/onboardingUtils';
import type { VoiceDnaProfile } from '../utils/voiceDnaUtils';
import type { CreatorMemoryStore } from '../utils/creatorMemoryUtils';
import type { BrandProfile } from '../types/aiBoard';
import { normalizeBrandIdentity, type BrandIdentityProfile } from '../utils/brandDnaUtils';

interface ProfileVoiceDnaViewProps {
  user: User | null;
  isGuestSession: boolean;
  isSigningIn: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onExitGuest: () => Promise<void> | void;
  creatorProfile: CreatorProfile | null;
  activeBrand?: BrandProfile | null;
  onSaveBrandIdentity?: (identity: BrandIdentityProfile) => void;
  onSaveCalibrationDetails?: (patch: {
    creatorStage?: string;
    contentFormats: string[];
    voiceTones: string[];
    uniquePerspective?: string;
    postingCadence?: string;
    inspirationReferences: string[];
  }) => void;
  voiceDna: VoiceDnaProfile | null;
  onUpdateVoiceDna: (next: VoiceDnaProfile | null) => void;
  creatorMemory: CreatorMemoryStore | null;
  onUpdateCreatorMemory: (next: CreatorMemoryStore) => void;
  onReanalyzeRadarProfile?: () => Promise<{
    nicheLabel: string;
    interestTags: string[];
    source: string;
    count: number;
    radarStatus: string;
  }>;
  onRecalibrateProfile: () => void;
  onOpenFullSettings: () => void;
  onStartTour: () => void;
  onOpenDmInbox: () => void;
}

export const ProfileVoiceDnaView: React.FC<ProfileVoiceDnaViewProps> = ({
  user,
  isGuestSession,
  isSigningIn,
  onSignIn,
  onSignOut,
  onExitGuest,
  creatorProfile,
  activeBrand = null,
  onSaveBrandIdentity,
  onSaveCalibrationDetails,
  voiceDna,
  onUpdateVoiceDna,
  creatorMemory,
  onUpdateCreatorMemory,
  onReanalyzeRadarProfile,
  onRecalibrateProfile,
  onOpenFullSettings,
  onStartTour,
  onOpenDmInbox,
}) => {
  const { language, setLanguage, supportedLanguages } = useLanguage();
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeNote, setReanalyzeNote] = useState<string | null>(null);
  const [brandDraft, setBrandDraft] = useState<BrandIdentityProfile>(() =>
    normalizeBrandIdentity(creatorProfile?.brandIdentity, creatorProfile, activeBrand)
  );
  const [brandSavedAt, setBrandSavedAt] = useState<string | null>(null);

  // Editable calibration profile details (synced from 3-step onboarding & recalibration)
  const [creatorStageDraft, setCreatorStageDraft] = useState<string>(
    creatorProfile?.creatorStage || ''
  );
  const [contentFormatsDraft, setContentFormatsDraft] = useState<string[]>(
    creatorProfile?.contentFormats || []
  );
  const [customFormatDraft, setCustomFormatDraft] = useState<string>('');
  const [voiceTonesDraft, setVoiceTonesDraft] = useState<string[]>(
    creatorProfile?.voiceTones?.length
      ? creatorProfile.voiceTones.slice(0, 3)
      : (creatorProfile?.brandVoices || []).slice(0, 3)
  );
  const [uniquePerspectiveDraft, setUniquePerspectiveDraft] = useState<string>(
    creatorProfile?.uniquePerspective || ''
  );
  const [postingCadenceDraft, setPostingCadenceDraft] = useState<string>(
    creatorProfile?.postingCadence || creatorProfile?.weeklyCadence || ''
  );
  const [inspirationRefsDraft, setInspirationRefsDraft] = useState<string[]>(
    creatorProfile?.inspirationReferences || []
  );
  const [inspirationRefInput, setInspirationRefInput] = useState<string>('');
  const [calibrationSavedAt, setCalibrationSavedAt] = useState<string | null>(null);

  useEffect(() => {
    setBrandDraft(normalizeBrandIdentity(creatorProfile?.brandIdentity, creatorProfile, activeBrand));
  }, [creatorProfile, activeBrand]);

  useEffect(() => {
    setCreatorStageDraft(creatorProfile?.creatorStage || '');
    setContentFormatsDraft(creatorProfile?.contentFormats || []);
    setVoiceTonesDraft(
      creatorProfile?.voiceTones?.length
        ? creatorProfile.voiceTones.slice(0, 3)
        : (creatorProfile?.brandVoices || []).slice(0, 3)
    );
    setUniquePerspectiveDraft(creatorProfile?.uniquePerspective || '');
    setPostingCadenceDraft(creatorProfile?.postingCadence || creatorProfile?.weeklyCadence || '');
    setInspirationRefsDraft(creatorProfile?.inspirationReferences || []);
  }, [creatorProfile]);

  const activeNiche =
    creatorProfile?.radarProfile?.nicheLabel ||
    creatorProfile?.aiContext?.nicheLabel ||
    creatorProfile?.niche ||
    'Not calibrated yet';

  const interestTags: string[] =
    creatorProfile?.radarProfile?.interestTags ||
    creatorProfile?.aiContext?.selectedNiches ||
    [];

  const handleReanalyze = async () => {
    if (!onReanalyzeRadarProfile || reanalyzing) return;
    setReanalyzing(true);
    setReanalyzeNote(null);
    try {
      const res = await onReanalyzeRadarProfile();
      setReanalyzeNote(
        `Updated niche "${res.nicheLabel}" (${res.interestTags.length} interests, ${res.count} seeded Reels).`
      );
    } catch (err) {
      setReanalyzeNote(
        err instanceof Error ? err.message : 'Re-analysis failed.'
      );
    } finally {
      setReanalyzing(false);
    }
  };

  const handleSaveBrandDna = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveBrandIdentity) return;
    const cleaned = normalizeBrandIdentity(brandDraft, creatorProfile, activeBrand);
    setBrandDraft(cleaned);
    onSaveBrandIdentity(cleaned);
    setBrandSavedAt('Brand DNA saved & synced across AI Agent, Script Studio, and Video Analyzer.');
    window.setTimeout(() => setBrandSavedAt(null), 3500);
  };

  const handleSaveCalibrationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveCalibrationDetails) return;
    const mergedFormats = parseCommaOrTagInput(customFormatDraft, contentFormatsDraft, 10, 60);
    const mergedRefs = parseCommaOrTagInput(inspirationRefInput, inspirationRefsDraft, 12, 80);
    setContentFormatsDraft(mergedFormats);
    setCustomFormatDraft('');
    setInspirationRefsDraft(mergedRefs);
    setInspirationRefInput('');
    onSaveCalibrationDetails({
      creatorStage: creatorStageDraft || undefined,
      contentFormats: mergedFormats,
      voiceTones: voiceTonesDraft,
      uniquePerspective: uniquePerspectiveDraft.trim() || undefined,
      postingCadence: postingCadenceDraft || undefined,
      inspirationReferences: mergedRefs,
    });
    setCalibrationSavedAt('Calibration details saved & synced across VideoRadar and AI Agent.');
    window.setTimeout(() => setCalibrationSavedAt(null), 3500);
  };

  return (
    <main
      data-testid="profile-voice-dna-view"
      className="max-w-[1280px] w-full min-w-0 mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 pb-[calc(24px+env(safe-area-inset-bottom))] space-y-6 overflow-x-clip"
    >
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#222B35]">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <UserCheck className="w-4 h-4 text-[#E89D3C] shrink-0" />
            <span className="font-label text-[12px] font-bold uppercase tracking-[0.08em] text-[#8D99A6] break-words">
              CREATOR CALIBRATION &amp; BRAND DNA
            </span>
          </div>
          <h1 className="font-title text-[22px] font-semibold text-[#F3F5F7] break-words">
            Profile &amp; Brand DNA
          </h1>
          <p className="text-[13px] text-[#8D99A6] break-words">
            Define your Brand Identity, Voice DNA cadence, niche calibration, and account settings. Everything saved here powers the AI Agent, Script Studio, and Video Analyzer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenDmInbox}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#1D4D57] text-[12px] font-medium text-[#D6DEE6] active:scale-[0.97] cursor-pointer whitespace-nowrap"
          >
            <Inbox className="w-3.5 h-3.5 text-[#38B27A]" />
            <span>DM Inbox</span>
          </button>
          <button
            type="button"
            onClick={onStartTour}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#13181E] border border-[#222B35] hover:border-[#E89D3C] text-[12px] font-medium text-[#D6DEE6] active:scale-[0.97] cursor-pointer whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#E89D3C]" />
            <span>Replay Tour</span>
          </button>
          <button
            type="button"
            data-testid="profile-open-full-settings-btn"
            onClick={onOpenFullSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] text-[12px] font-semibold active:scale-[0.97] cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>All Studio Settings</span>
          </button>
        </div>
      </header>

      {/* Brand Identity & Creative DNA Card (Folded cleanly from standalone Brands UI) */}
      <section
        data-testid="profile-brand-identity-section"
        className="min-w-0 bg-[#13181E] border border-[#222B35] hover:border-[#2E3A47] transition-all duration-200 rounded-[10px] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#222B35]">
          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
            <Palette className="w-4 h-4 text-[#E89D3C] shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0 flex-1">
              <h2 className="font-label text-[14px] font-bold uppercase tracking-[0.06em] text-[#F3F5F7] break-words">
                BRAND IDENTITY &amp; DNA
              </h2>
              <p className="text-[12px] text-[#8D99A6] break-words">
                Injected automatically into AI Agent prompts, Script Studio drafts, and Video Analyzer remixes.
              </p>
            </div>
          </div>
          {brandSavedAt && (
            <span
              data-testid="brand-dna-saved-badge"
              className="inline-flex items-center gap-1.5 self-start sm:self-auto px-2.5 py-1 rounded-[6px] bg-[#123138] border border-[#1D4D57] text-[11px] font-medium text-[#38B27A] shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              Saved
            </span>
          )}
        </div>

        <form onSubmit={handleSaveBrandDna} className="space-y-4 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Brand Name
              </span>
              <input
                type="text"
                data-testid="brand-dna-name-input"
                value={brandDraft.brandName}
                onChange={(e) => setBrandDraft((p) => ({ ...p, brandName: e.target.value }))}
                placeholder="e.g. Revenco Film Lab"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Target Audience
              </span>
              <input
                type="text"
                data-testid="brand-dna-audience-input"
                value={brandDraft.targetAudience}
                onChange={(e) => setBrandDraft((p) => ({ ...p, targetAudience: e.target.value }))}
                placeholder="e.g. Solo filmmakers, founders & creators scaling short-form"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Positioning
              </span>
              <textarea
                rows={2}
                data-testid="brand-dna-positioning-input"
                value={brandDraft.positioning}
                onChange={(e) => setBrandDraft((p) => ({ ...p, positioning: e.target.value }))}
                placeholder="What makes your perspective unmistakable in 1–2 sentences?"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none resize-none"
              />
            </label>

            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Visual / Creative Vibe
              </span>
              <textarea
                rows={2}
                data-testid="brand-dna-visual-vibe-input"
                value={brandDraft.visualVibe}
                onChange={(e) => setBrandDraft((p) => ({ ...p, visualVibe: e.target.value }))}
                placeholder="e.g. Warm tungsten rim light, dark obsidian frames, crisp B-roll proof"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none resize-none"
              />
            </label>

            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Core Offers / Products
              </span>
              <input
                type="text"
                data-testid="brand-dna-offers-input"
                value={brandDraft.coreOffers}
                onChange={(e) => setBrandDraft((p) => ({ ...p, coreOffers: e.target.value }))}
                placeholder="e.g. Creator Studio Membership, Color LUT Pack, 1:1 Advisory"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5 min-w-0 w-full">
              <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Tone of Voice
              </span>
              <input
                type="text"
                data-testid="brand-dna-tone-input"
                value={brandDraft.toneOfVoice}
                onChange={(e) => setBrandDraft((p) => ({ ...p, toneOfVoice: e.target.value }))}
                placeholder="e.g. Direct, calm authority, zero-fluff, tactile specificity"
                className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            {brandSavedAt ? (
              <span className="text-[12px] text-[#38B27A] break-words">{brandSavedAt}</span>
            ) : (
              <span className="text-[12px] text-[#8D99A6] break-words">
                Updates persist locally &amp; to cloud sync automatically.
              </span>
            )}
            <button
              type="submit"
              data-testid="save-brand-dna-btn"
              className="inline-flex items-center justify-center gap-1.5 self-start sm:self-auto px-4 py-2 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] text-[12px] font-semibold hover:opacity-90 active:scale-[0.97] cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Save Brand DNA</span>
            </button>
          </div>
        </form>
      </section>

      {/* Top Grid: Niche & VideoRadar Calibration + Account & Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-w-0">
        <section className="lg:col-span-7 min-w-0 bg-[#13181E] border border-[#222B35] rounded-[10px] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0 flex-1 break-words">
              <div className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#E89D3C]">
                ACTIVE NICHE &amp; INTEREST PROFILE
              </div>
              <h2 className="text-[16px] leading-snug font-semibold text-[#F3F5F7] mt-1 break-words">
                {activeNiche}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
              {onReanalyzeRadarProfile && (
                <button
                  type="button"
                  data-testid="profile-reanalyze-btn"
                  disabled={reanalyzing}
                  onClick={() => void handleReanalyze()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#123138] border border-[#1D4D57] hover:border-[#E89D3C] text-[12px] font-medium text-[#F3F5F7] active:scale-[0.97] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {reanalyzing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89D3C] shrink-0" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-[#38B27A] shrink-0" />
                  )}
                  <span>Re-analyze Profile &amp; Interests</span>
                </button>
              )}
              <button
                type="button"
                data-testid="profile-recalibrate-btn"
                onClick={onRecalibrateProfile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[12px] font-medium text-[#C2CBD4] active:scale-[0.97] cursor-pointer whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5 shrink-0" />
                <span>Recalibrate</span>
              </button>
            </div>
          </div>

          {((creatorProfile?.secondaryNiches && creatorProfile.secondaryNiches.length > 0) ||
            (creatorProfile?.customNiches && creatorProfile.customNiches.length > 0)) && (
            <div className="space-y-1.5 min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8D99A6]">
                Blend Niches &amp; Sub-Topics
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(
                  new Set([
                    ...(creatorProfile?.secondaryNiches || []),
                    ...(creatorProfile?.customNiches || []),
                  ])
                ).map((sub) => (
                  <span
                    key={sub}
                    className="px-2.5 py-1 rounded-[6px] bg-[#E89D3C]/10 border border-[#E89D3C]/30 font-mono text-[11px] text-[#F3D5A5] max-w-full break-words"
                  >
                    {sub}
                  </span>
                ))}
              </div>
            </div>
          )}

          {interestTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {interestTags.map((tag: string) => (
                <span
                  key={tag}
                  className="px-2.5 py-1 rounded-[6px] bg-[#0B0E11] border border-[#222B35] font-mono text-[11px] text-[#C2CBD4] max-w-full break-words"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {creatorProfile?.radarProfile?.voiceSummary && (
            <p className="text-[13px] leading-[1.5] text-[#8D99A6] bg-[#0B0E11] border border-[#222B35] rounded-[6px] p-3 break-words min-w-0">
              {creatorProfile.radarProfile.voiceSummary}
            </p>
          )}

          {reanalyzeNote && (
            <div className="text-[12px] font-mono text-[#38B27A] bg-[#123138]/50 border border-[#1D4D57] rounded-[6px] px-3 py-2 break-words min-w-0">
              {reanalyzeNote}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 min-w-0 bg-[#13181E] border border-[#222B35] rounded-[10px] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3 min-w-0">
            <div className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
              ACCOUNT &amp; LANGUAGE
            </div>

            {user ? (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0B0E11] border border-[#222B35] rounded-[6px] p-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#F3F5F7] truncate">
                    {user.displayName || user.email || 'Signed-in Creator'}
                  </div>
                  <div className="text-[11px] font-mono text-[#8D99A6] truncate">
                    {user.email || 'Cloud sync enabled'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#222B35] text-[12px] text-[#C2CBD4] hover:text-[#F3F5F7] hover:border-[#E04F4F] active:scale-[0.97] cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <div className="bg-[#0B0E11] border border-[#222B35] rounded-[6px] p-3 space-y-2.5 min-w-0">
                <div className="text-[12px] text-[#C2CBD4] break-words">
                  {isGuestSession
                    ? 'Temporary Guest Sandbox active. Sign in with Google to save permanently across devices.'
                    : 'Not signed in to cloud sync.'}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void onSignIn()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] text-[12px] font-semibold active:scale-[0.97] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{isSigningIn ? 'Signing in...' : 'Sign In with Google'}</span>
                  </button>
                  {isGuestSession && (
                    <button
                      type="button"
                      onClick={() => void onExitGuest()}
                      className="px-3 py-1.5 rounded-[6px] border border-[#222B35] text-[12px] text-[#8D99A6] hover:text-[#F3F5F7] active:scale-[0.97] cursor-pointer whitespace-nowrap"
                    >
                      Exit Guest Session
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#222B35]">
            <div className="flex items-center gap-2 text-[13px] text-[#D6DEE6] min-w-0">
              <Globe className="w-4 h-4 text-[#E89D3C] shrink-0" />
              <span className="truncate">Workspace Language</span>
            </div>
            <div className="inline-flex items-center bg-[#0B0E11] border border-[#222B35] rounded-[6px] p-0.5 shrink-0">
              {supportedLanguages.map((langOpt) => (
                <button
                  key={langOpt.code}
                  type="button"
                  onClick={() => setLanguage(langOpt.code)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-[4px] active:scale-[0.97] cursor-pointer ${
                    language === langOpt.code
                      ? 'bg-[#E89D3C] text-[#0B0E11] font-semibold'
                      : 'text-[#8D99A6] hover:text-[#F3F5F7]'
                  }`}
                >
                  {langOpt.shortLabel}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Creator Formats, Stage, Voice & Perspective Editor */}
      {onSaveCalibrationDetails && (
        <section
          data-testid="profile-calibration-details-section"
          className="min-w-0 bg-[#13181E] border border-[#222B35] rounded-[10px] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#222B35]">
            <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
              <Film className="w-4 h-4 text-[#E89D3C] shrink-0 mt-0.5 sm:mt-0" />
              <div className="min-w-0 flex-1">
                <h2 className="font-label text-[14px] font-bold uppercase tracking-[0.06em] text-[#F3F5F7] break-words">
                  FORMATS, STAGE &amp; PERSPECTIVE
                </h2>
                <p className="text-[12px] text-[#8D99A6] break-words">
                  Captured during calibration and editable anytime—guides VideoRadar relevance and AI Agent scripts.
                </p>
              </div>
            </div>
            {calibrationSavedAt && (
              <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-2.5 py-1 rounded-[6px] bg-[#123138] border border-[#1D4D57] text-[11px] font-medium text-[#38B27A] shrink-0">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
          </div>

          <form onSubmit={handleSaveCalibrationSubmit} className="space-y-4 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Creator Stage */}
              <div className="space-y-2 min-w-0">
                <span className="block font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                  Creator Stage
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {CREATOR_STAGE_OPTIONS.map((stage) => {
                    const active = creatorStageDraft === stage;
                    return (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => setCreatorStageDraft(active ? '' : stage)}
                        className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#E89D3C]/15 border-[#E89D3C] text-[#F3F5F7]'
                            : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7]'
                        }`}
                      >
                        {stage}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Posting Cadence */}
              <div className="space-y-2 min-w-0">
                <span className="block font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                  Posting Cadence
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ONBOARDING_POSTING_CADENCE_OPTIONS.map((cadence) => {
                    const active = postingCadenceDraft === cadence;
                    return (
                      <button
                        key={cadence}
                        type="button"
                        onClick={() => setPostingCadenceDraft(cadence)}
                        className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#E89D3C]/15 border-[#E89D3C] text-[#F3F5F7]'
                            : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7]'
                        }`}
                      >
                        {cadence}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Content Formats */}
            <div className="space-y-2 min-w-0">
              <span className="block font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                Content Formats You Film
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CONTENT_FORMAT_OPTIONS.map((fmt) => {
                  const active = contentFormatsDraft.includes(fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() =>
                        setContentFormatsDraft((prev) =>
                          prev.includes(fmt)
                            ? prev.filter((item) => item !== fmt)
                            : [...prev, fmt].slice(0, 10)
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#E89D3C]/15 border-[#E89D3C] text-[#F3F5F7]'
                          : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7]'
                      }`}
                    >
                      {fmt}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-stretch gap-2 pt-1">
                <input
                  type="text"
                  value={customFormatDraft}
                  onChange={(e) => setCustomFormatDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const next = parseCommaOrTagInput(
                        customFormatDraft,
                        contentFormatsDraft,
                        10,
                        60
                      );
                      setContentFormatsDraft(next);
                      setCustomFormatDraft('');
                    }
                  }}
                  placeholder="Add custom format (optional)..."
                  className="flex-1 min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!customFormatDraft.trim()}
                  onClick={() => {
                    const next = parseCommaOrTagInput(
                      customFormatDraft,
                      contentFormatsDraft,
                      10,
                      60
                    );
                    setContentFormatsDraft(next);
                    setCustomFormatDraft('');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[12px] font-medium text-[#D6DEE6] disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E89D3C]" />
                  Add
                </button>
              </div>
              {contentFormatsDraft.filter((f) => !CONTENT_FORMAT_OPTIONS.includes(f)).length >
                0 && (
                <div className="flex flex-wrap gap-1.5">
                  {contentFormatsDraft
                    .filter((f) => !CONTENT_FORMAT_OPTIONS.includes(f))
                    .map((fmt) => (
                      <span
                        key={fmt}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#E89D3C]/10 border border-[#E89D3C]/35 text-[11px] text-[#F3D5A5]"
                      >
                        {fmt}
                        <button
                          type="button"
                          aria-label={`Remove ${fmt}`}
                          onClick={() =>
                            setContentFormatsDraft((prev) => prev.filter((item) => item !== fmt))
                          }
                          className="text-[#F3D5A5]/70 hover:text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                </div>
              )}
            </div>

            {/* Voice & Tone (up to 3) */}
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6] flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5 text-[#E89D3C]" />
                  Voice &amp; Tone (up to 3)
                </span>
                <span className="font-mono text-[10px] text-[#8D99A6]">
                  {voiceTonesDraft.length}/3
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ONBOARDING_VOICE_TONE_OPTIONS.map((tone) => {
                  const active = voiceTonesDraft.includes(tone);
                  const atLimit = !active && voiceTonesDraft.length >= 3;
                  return (
                    <button
                      key={tone}
                      type="button"
                      disabled={atLimit}
                      onClick={() =>
                        setVoiceTonesDraft((prev) =>
                          prev.includes(tone)
                            ? prev.filter((item) => item !== tone)
                            : prev.length < 3
                              ? [...prev, tone]
                              : prev
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] font-medium transition-colors ${
                        active
                          ? 'bg-[#E89D3C]/15 border-[#E89D3C] text-[#F3F5F7] cursor-pointer'
                          : atLimit
                            ? 'bg-[#0B0E11] border-[#1A2129] text-[#4C5866] cursor-not-allowed'
                            : 'bg-[#0B0E11] border-[#222B35] text-[#8D99A6] hover:text-[#F3F5F7] cursor-pointer'
                      }`}
                    >
                      {tone}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Unique Perspective */}
              <label className="block space-y-1.5 min-w-0 w-full">
                <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6]">
                  Unique Perspective / Edge
                </span>
                <textarea
                  rows={2}
                  value={uniquePerspectiveDraft}
                  onChange={(e) => setUniquePerspectiveDraft(e.target.value)}
                  placeholder="What makes your point of view unmistakably yours?"
                  className="w-full min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none resize-none"
                />
              </label>

              {/* Creative Style References */}
              <div className="space-y-1.5 min-w-0 w-full">
                <span className="font-label text-[11px] font-bold uppercase tracking-[0.06em] text-[#8D99A6] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#E89D3C]" />
                  Creative Style References
                </span>
                <div className="flex items-stretch gap-2">
                  <input
                    type="text"
                    value={inspirationRefInput}
                    onChange={(e) => setInspirationRefInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const next = parseCommaOrTagInput(
                          inspirationRefInput,
                          inspirationRefsDraft,
                          12,
                          80
                        );
                        setInspirationRefsDraft(next);
                        setInspirationRefInput('');
                      }
                    }}
                    placeholder="e.g., @aliabdaal, documentary pacing"
                    className="flex-1 min-w-0 rounded-[6px] border border-[#222B35] bg-[#0B0E11] px-3 py-2 text-base sm:text-sm text-[#F3F5F7] placeholder:text-[#5B6773] focus:border-[#E89D3C] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!inspirationRefInput.trim()}
                    onClick={() => {
                      const next = parseCommaOrTagInput(
                        inspirationRefInput,
                        inspirationRefsDraft,
                        12,
                        80
                      );
                      setInspirationRefsDraft(next);
                      setInspirationRefInput('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-[6px] bg-[#0B0E11] border border-[#222B35] hover:border-[#E89D3C] text-[12px] font-medium text-[#D6DEE6] disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E89D3C]" />
                    Add
                  </button>
                </div>
                <p className="text-[11px] text-[#6E7B88]">
                  Style &amp; pacing context only — never auto-tracks accounts.
                </p>
                {inspirationRefsDraft.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {inspirationRefsDraft.map((ref) => (
                      <span
                        key={ref}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#0B0E11] border border-[#222B35] text-[11px] text-[#C2CBD4]"
                      >
                        {ref}
                        <button
                          type="button"
                          aria-label={`Remove ${ref}`}
                          onClick={() =>
                            setInspirationRefsDraft((prev) => prev.filter((item) => item !== ref))
                          }
                          className="text-[#8D99A6] hover:text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              {calibrationSavedAt ? (
                <span className="text-[12px] text-[#38B27A] break-words">{calibrationSavedAt}</span>
              ) : (
                <span className="text-[12px] text-[#8D99A6] break-words">
                  Re-run full 3-step onboarding anytime via Recalibrate above.
                </span>
              )}
              <button
                type="submit"
                data-testid="save-calibration-details-btn"
                className="inline-flex items-center justify-center gap-1.5 self-start sm:self-auto px-4 py-2 rounded-[6px] bg-[#E89D3C] text-[#0B0E11] text-[12px] font-semibold hover:opacity-90 active:scale-[0.97] cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Calibration Details</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Embedded Voice DNA & Creator Memory Editor */}
      <section className="min-w-0 bg-[#13181E] border border-[#222B35] rounded-[10px] p-4 sm:p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-[#222B35] min-w-0">
          <Sparkles className="w-4 h-4 text-[#E89D3C] shrink-0" />
          <h2 className="font-label text-[14px] font-bold uppercase tracking-[0.06em] text-[#F3F5F7] break-words">
            VOICE DNA &amp; CREATOR MEMORY
          </h2>
        </div>
        <VoiceDnaSettingsTab
          voiceDna={voiceDna}
          onUpdateVoiceDna={onUpdateVoiceDna}
          creatorNiche={creatorProfile?.niche}
          creatorMemory={creatorMemory}
          onUpdateCreatorMemory={onUpdateCreatorMemory}
        />
      </section>
    </main>
  );
};
