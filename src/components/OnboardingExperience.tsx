import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  Compass,
  Film,
  Instagram,
  Layers,
  Mic,
  Plus,
  SkipForward,
  Sparkles,
  Target,
  Users,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import {
  compileCreatorAIContext,
  CONTENT_FORMAT_OPTIONS,
  CREATOR_STAGE_OPTIONS,
  FOLLOWER_MILESTONE_OPTIONS,
  getNichePresetMeta,
  GROWTH_OBJECTIVE_OPTIONS,
  NICHE_PRESETS,
  normalizeInstagramIdentity,
  ONBOARDING_POSTING_CADENCE_OPTIONS,
  ONBOARDING_VOICE_TONE_OPTIONS,
  parseCommaOrTagInput,
  resolveCombinedNicheSelection,
  sanitizeCreatorProfilePayload,
  SPEAKING_CADENCE_OPTIONS,
  type CreatorNichePresetId,
  type CreatorProfile,
  type GrowthObjectiveId,
} from '../utils/onboardingUtils';

export interface OnboardingExperienceProps {
  initialProfile?: CreatorProfile | null;
  isRecalibrating?: boolean;
  isGuest?: boolean;
  onComplete: (profile: CreatorProfile, options: { launchTour: boolean }) => void;
  onSkip?: (draftProfile: CreatorProfile) => void;
  onCancelRecalibrate?: () => void;
}

const CALIBRATION_STEP_LABELS = [
  'Niche, Focus & Audience',
  'Voice DNA & Formats',
  'Instagram & Preview',
] as const;

const MAX_VOICE_TONES = 3;

export const OnboardingExperience: React.FC<OnboardingExperienceProps> = ({
  initialProfile,
  isRecalibrating = false,
  isGuest = false,
  onComplete,
  onSkip,
  onCancelRecalibrate,
}) => {
  const { language, setLanguage } = useLanguage();
  const prefersReducedMotion = useReducedMotion();

  const [stepIndex, setStepIndex] = useState<number>(0);
  const [direction, setDirection] = useState<number>(1);
  const [validationError, setValidationError] = useState<string>('');

  // Step 1: Multi-select niches (primary + blends), custom sub-topics, target audience, stage & primary goal
  const domainPresets = useMemo(
    () => NICHE_PRESETS.filter((preset) => preset.id !== 'custom'),
    []
  );

  const [selectedPresetIds, setSelectedPresetIds] = useState<CreatorNichePresetId[]>(() => {
    const fromProfile =
      initialProfile?.selectedNichePresetIds && initialProfile.selectedNichePresetIds.length > 0
        ? initialProfile.selectedNichePresetIds.filter((id) => id !== 'custom')
        : initialProfile?.nichePresetId && initialProfile.nichePresetId !== 'custom'
          ? [initialProfile.nichePresetId]
          : [];
    return fromProfile.length > 0 ? fromProfile : [];
  });

  const [customNiches, setCustomNiches] = useState<string[]>(() => {
    if (initialProfile?.customNiches && initialProfile.customNiches.length > 0) {
      return initialProfile.customNiches;
    }
    if (initialProfile?.nichePresetId === 'custom' && initialProfile.niche) {
      return parseCommaOrTagInput(initialProfile.niche, [], 16, 60);
    }
    return [];
  });
  const [customNicheDraft, setCustomNicheDraft] = useState<string>('');

  const [targetAudience, setTargetAudience] = useState<string>(
    initialProfile?.brandVoiceStyle?.targetAudience || ''
  );

  const [creatorStage, setCreatorStage] = useState<string>(
    initialProfile?.creatorStage || ''
  );

  const [primaryGrowthObjective, setPrimaryGrowthObjective] = useState<GrowthObjectiveId>(
    initialProfile?.primaryGrowthObjective || 'followers-subscribers'
  );

  // Step 2: Content formats, voice & tone (up to 3), unique perspective, avoided words/topics & posting cadence
  const [contentFormats, setContentFormats] = useState<string[]>(() =>
    Array.isArray(initialProfile?.contentFormats) ? initialProfile.contentFormats : []
  );
  const [customFormatDraft, setCustomFormatDraft] = useState<string>('');

  const [voiceTones, setVoiceTones] = useState<string[]>(() => {
    if (Array.isArray(initialProfile?.voiceTones) && initialProfile.voiceTones.length > 0) {
      return initialProfile.voiceTones.slice(0, MAX_VOICE_TONES);
    }
    if (Array.isArray(initialProfile?.brandVoices) && initialProfile.brandVoices.length > 0) {
      return initialProfile.brandVoices.slice(0, MAX_VOICE_TONES);
    }
    return [];
  });

  const [uniquePerspective, setUniquePerspective] = useState<string>(
    initialProfile?.uniquePerspective || ''
  );

  const [avoidedTerms, setAvoidedTerms] = useState<string[]>(() =>
    Array.isArray(initialProfile?.avoidedTopicsOrWords) ? initialProfile.avoidedTopicsOrWords : []
  );
  const [avoidedDraft, setAvoidedDraft] = useState<string>('');

  const [postingCadence, setPostingCadence] = useState<string>(() => {
    if (initialProfile?.postingCadence) return initialProfile.postingCadence;
    if (
      initialProfile?.weeklyCadence &&
      ONBOARDING_POSTING_CADENCE_OPTIONS.includes(initialProfile.weeklyCadence)
    ) {
      return initialProfile.weeklyCadence;
    }
    return ONBOARDING_POSTING_CADENCE_OPTIONS[1];
  });

  // Step 3: Instagram handle (optional) & style/creator references (never auto-tracked)
  const [instagramInput, setInstagramInput] = useState<string>(
    initialProfile?.instagramHandle || initialProfile?.instagramUrl || ''
  );
  const [freshAccountConfirmed, setFreshAccountConfirmed] = useState<boolean>(
    Boolean(isRecalibrating && !initialProfile?.instagramHandle && !initialProfile?.instagramUrl)
  );

  const [inspirationReferences, setInspirationReferences] = useState<string[]>(() =>
    Array.isArray(initialProfile?.inspirationReferences)
      ? initialProfile.inspirationReferences
      : []
  );
  const [inspirationDraft, setInspirationDraft] = useState<string>('');

  // Derived preview values (including any unsubmitted draft text)
  const previewCustomNiches = useMemo(
    () => parseCommaOrTagInput(customNicheDraft, customNiches, 16, 60),
    [customNicheDraft, customNiches]
  );

  const combinedSelection = useMemo(
    () =>
      resolveCombinedNicheSelection({
        selectedNichePresetIds: selectedPresetIds,
        customNiches: previewCustomNiches,
      }),
    [selectedPresetIds, previewCustomNiches]
  );

  const previewFormats = useMemo(
    () => parseCommaOrTagInput(customFormatDraft, contentFormats, 10, 60),
    [customFormatDraft, contentFormats]
  );

  const previewAvoided = useMemo(
    () => parseCommaOrTagInput(avoidedDraft, avoidedTerms, 24, 60),
    [avoidedDraft, avoidedTerms]
  );

  const previewInspirations = useMemo(
    () => parseCommaOrTagInput(inspirationDraft, inspirationReferences, 12, 80),
    [inspirationDraft, inspirationReferences]
  );

  const normalizedIg = useMemo(
    () => normalizeInstagramIdentity(freshAccountConfirmed ? '' : instagramInput),
    [freshAccountConfirmed, instagramInput]
  );

  const customFormatsOnly = useMemo(
    () => contentFormats.filter((fmt) => !CONTENT_FORMAT_OPTIONS.includes(fmt)),
    [contentFormats]
  );

  const toggleNichePreset = (id: CreatorNichePresetId) => {
    setValidationError('');
    setSelectedPresetIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 8) return prev;
      return [...prev, id];
    });
  };

  const commitCustomNicheDraft = (overrideRaw?: string): string[] => {
    const raw = overrideRaw ?? customNicheDraft;
    const merged = parseCommaOrTagInput(raw, customNiches, 16, 60);
    if (merged.length !== customNiches.length || raw.trim().length > 0) {
      setCustomNiches(merged);
      setCustomNicheDraft('');
    }
    return merged;
  };

  const commitCustomFormatDraft = (overrideRaw?: string): string[] => {
    const raw = overrideRaw ?? customFormatDraft;
    const merged = parseCommaOrTagInput(raw, contentFormats, 10, 60);
    if (merged.length !== contentFormats.length || raw.trim().length > 0) {
      setContentFormats(merged);
      setCustomFormatDraft('');
    }
    return merged;
  };

  const commitAvoidedDraft = (overrideRaw?: string): string[] => {
    const raw = overrideRaw ?? avoidedDraft;
    const merged = parseCommaOrTagInput(raw, avoidedTerms, 24, 60);
    if (merged.length !== avoidedTerms.length || raw.trim().length > 0) {
      setAvoidedTerms(merged);
      setAvoidedDraft('');
    }
    return merged;
  };

  const commitInspirationDraft = (overrideRaw?: string): string[] => {
    const raw = overrideRaw ?? inspirationDraft;
    const merged = parseCommaOrTagInput(raw, inspirationReferences, 12, 80);
    if (merged.length !== inspirationReferences.length || raw.trim().length > 0) {
      setInspirationReferences(merged);
      setInspirationDraft('');
    }
    return merged;
  };

  const toggleContentFormat = (fmt: string) => {
    setContentFormats((prev) =>
      prev.includes(fmt) ? prev.filter((item) => item !== fmt) : [...prev, fmt].slice(0, 10)
    );
  };

  const toggleVoiceTone = (tone: string) => {
    setVoiceTones((prev) => {
      if (prev.includes(tone)) {
        return prev.filter((item) => item !== tone);
      }
      if (prev.length >= MAX_VOICE_TONES) {
        return prev;
      }
      return [...prev, tone];
    });
  };

  const buildCompletedProfile = (mode: 'complete' | 'skip'): CreatorProfile => {
    const effectiveCustomNiches = parseCommaOrTagInput(customNicheDraft, customNiches, 16, 60);
    const effectiveFormats = parseCommaOrTagInput(customFormatDraft, contentFormats, 10, 60);
    const effectiveAvoided = parseCommaOrTagInput(avoidedDraft, avoidedTerms, 24, 60);
    const effectiveInspirations = parseCommaOrTagInput(
      inspirationDraft,
      inspirationReferences,
      12,
      80
    );

    const effectivePresetIds =
      selectedPresetIds.length === 0 && effectiveCustomNiches.length === 0
        ? (['marketing'] as CreatorNichePresetId[])
        : selectedPresetIds;

    const resolved = resolveCombinedNicheSelection({
      selectedNichePresetIds: effectivePresetIds,
      customNiches: effectiveCustomNiches,
    });
    const primaryMeta = getNichePresetMeta(resolved.primaryPresetId);
    const secondaryNiches = resolved.selectedNiches.slice(1);
    const effectiveVoiceTones =
      voiceTones.length > 0
        ? voiceTones
        : initialProfile?.voiceTones?.length
          ? initialProfile.voiceTones
          : ['Direct & Punchy'];
    const effectiveCadence = postingCadence || ONBOARDING_POSTING_CADENCE_OPTIONS[1];
    const effectiveAudience = targetAudience.trim() || primaryMeta.defaultAudience;
    const existingAvoidRules = Array.isArray(initialProfile?.brandVoiceStyle?.avoidRules)
      ? initialProfile.brandVoiceStyle.avoidRules
      : [];
    const mergedAvoidRules = Array.from(
      new Set([
        ...existingAvoidRules,
        ...effectiveAvoided.map((w) => `Avoid topic/phrase: "${w}"`),
      ])
    ).slice(0, 8);

    const brandVoiceStyle = {
      toneAttributes: effectiveVoiceTones,
      speakingCadence:
        initialProfile?.brandVoiceStyle?.speakingCadence || SPEAKING_CADENCE_OPTIONS[0].label,
      targetAudience: effectiveAudience.slice(0, 400),
      coreOffer: initialProfile?.brandVoiceStyle?.coreOffer || primaryMeta.defaultOffer,
      avoidRules: mergedAvoidRules,
      ...(initialProfile?.brandVoiceStyle?.writingSample
        ? { writingSample: initialProfile.brandVoiceStyle.writingSample }
        : {}),
    };

    const ig = normalizeInstagramIdentity(freshAccountConfirmed ? '' : instagramInput);
    const now = new Date().toISOString();

    const compiled = compileCreatorAIContext({
      instagramHandle: ig.handle,
      instagramUrl: ig.url,
      niche: resolved.combinedLabel,
      nichePresetId: resolved.primaryPresetId,
      niches: resolved.selectedNiches,
      secondaryNiches,
      selectedNichePresetIds: resolved.selectedNichePresetIds,
      customNiches: resolved.customNiches,
      creatorStage: creatorStage || undefined,
      contentFormats: effectiveFormats,
      voiceTones: effectiveVoiceTones,
      uniquePerspective: uniquePerspective.trim() || undefined,
      postingCadence: effectiveCadence,
      inspirationReferences: effectiveInspirations,
      occupationsSkills: initialProfile?.occupationsSkills || [],
      businessType: initialProfile?.businessType || 'solo-creator',
      businessModels: initialProfile?.businessModels,
      brandVoices: effectiveVoiceTones,
      primaryGrowthObjective,
      targetFollowersMilestone:
        initialProfile?.targetFollowersMilestone || FOLLOWER_MILESTONE_OPTIONS[0],
      weeklyCadence: effectiveCadence,
      brandVoiceStyle,
      currentBottleneck: initialProfile?.currentBottleneck || 'opening-hooks',
      analyzedLinks: initialProfile?.analyzedLinks || [],
      viralVideos: initialProfile?.viralVideos || [],
      viralVideoInsights: initialProfile?.viralVideoInsights || null,
    });

    return sanitizeCreatorProfilePayload({
      ...initialProfile,
      instagramHandle: ig.handle,
      instagramUrl: ig.url,
      niche: resolved.combinedLabel,
      nichePresetId: resolved.primaryPresetId,
      niches: resolved.selectedNiches,
      secondaryNiches,
      selectedNichePresetIds: resolved.selectedNichePresetIds,
      customNiches: resolved.customNiches,
      creatorStage: creatorStage || undefined,
      contentFormats: effectiveFormats,
      voiceTones: effectiveVoiceTones,
      uniquePerspective: uniquePerspective.trim() || undefined,
      postingCadence: effectiveCadence,
      inspirationReferences: effectiveInspirations,
      avoidedTopicsOrWords: effectiveAvoided,
      brandVoices: effectiveVoiceTones,
      primaryGrowthObjective,
      weeklyCadence: effectiveCadence,
      brandVoiceStyle,
      aiContext: compiled,
      onboardingCompletedAt:
        mode === 'complete' ? now : (initialProfile?.onboardingCompletedAt ?? null),
      onboardingSkippedAt:
        mode === 'skip'
          ? initialProfile?.onboardingCompletedAt
            ? null
            : now
          : null,
      updatedAt: now,
    });
  };

  const handleNextStep = () => {
    setValidationError('');
    if (stepIndex === 0) {
      const committedCustom = commitCustomNicheDraft();
      if (selectedPresetIds.length === 0 && committedCustom.length === 0) {
        setValidationError(
          'Pick at least one niche chip or type a custom niche/sub-topic to personalize YouTuMax.'
        );
        return;
      }
      setDirection(1);
      setStepIndex(1);
      return;
    }

    if (stepIndex === 1) {
      commitCustomFormatDraft();
      commitAvoidedDraft();
      setDirection(1);
      setStepIndex(2);
      return;
    }

    commitInspirationDraft();
    const completed = buildCompletedProfile('complete');
    onComplete(completed, { launchTour: false });
  };

  const handleBackStep = () => {
    setValidationError('');
    if (stepIndex === 1) {
      commitCustomFormatDraft();
      commitAvoidedDraft();
    } else if (stepIndex === 2) {
      commitInspirationDraft();
    }
    if (stepIndex > 0) {
      setDirection(-1);
      setStepIndex((prev) => prev - 1);
    }
  };

  const handleSkipForNow = () => {
    if (!onSkip) return;
    setValidationError('');
    const draftProfile = buildCompletedProfile('skip');
    onSkip(draftProfile);
  };

  const slideVariants = prefersReducedMotion
    ? {
        enter: { opacity: 1, x: 0 },
        center: { opacity: 1, x: 0 },
        exit: { opacity: 1, x: 0 },
      }
    : {
        enter: (dir: number) => ({ opacity: 0, x: dir > 0 ? 22 : -22 }),
        center: { opacity: 1, x: 0 },
        exit: (dir: number) => ({ opacity: 0, x: dir > 0 ? -22 : 22 }),
      };

  const activeGoalMeta =
    GROWTH_OBJECTIVE_OPTIONS.find((g) => g.id === primaryGrowthObjective) ??
    GROWTH_OBJECTIVE_OPTIONS[0];

  const primaryPresetLabel =
    selectedPresetIds.length > 0
      ? getNichePresetMeta(selectedPresetIds[0]).label
      : previewCustomNiches[0] || 'Custom Creator';

  const secondaryPreviewList = [
    ...selectedPresetIds.slice(1).map((id) => getNichePresetMeta(id).label),
    ...(selectedPresetIds.length > 0 ? previewCustomNiches : previewCustomNiches.slice(1)),
  ];

  return (
    <div
      data-testid="onboarding-experience"
      className="min-h-[100dvh] w-full overflow-x-hidden bg-[#0B0D10] text-[#F1F5F9] flex flex-col selection:bg-[#F59E0B]/25 selection:text-white"
    >
      {/* Top sticky calibration header with safe-area padding */}
      <header className="w-full border-b border-white/[0.08] bg-[#0B0D10]/95 backdrop-blur-md sticky top-0 z-20 pt-[max(10px,env(safe-area-inset-top))]">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#F59E0B] text-[#0B0D10] font-bold text-xs tracking-wider shrink-0">
              YM
            </span>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold tracking-tight text-white truncate">
                {isRecalibrating ? 'Recalibrate Creator DNA' : 'Creator DNA Calibration'}
              </p>
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#94A3B8] truncate">
                Step {stepIndex + 1} of {CALIBRATION_STEP_LABELS.length} ·{' '}
                {CALIBRATION_STEP_LABELS[stepIndex]}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Language"
              className="inline-flex items-center bg-[#111419] border border-white/[0.08] rounded-lg p-0.5 text-[11px] font-mono"
            >
              <button
                type="button"
                data-testid="onboarding-lang-en"
                onClick={() => setLanguage('en')}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  language === 'en'
                    ? 'bg-[#F59E0B] text-[#0B0D10] font-bold'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                data-testid="onboarding-lang-ro"
                onClick={() => setLanguage('ro')}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  language === 'ro'
                    ? 'bg-[#F59E0B] text-[#0B0D10] font-bold'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                RO
              </button>
            </div>

            {isGuest && (
              <span className="hidden md:inline font-mono text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                Guest
              </span>
            )}

            {isRecalibrating && onCancelRecalibrate ? (
              <button
                type="button"
                data-testid="onboarding-cancel-recalibrate-btn"
                onClick={onCancelRecalibrate}
                className="text-xs font-medium text-[#94A3B8] hover:text-white transition-colors px-2.5 py-1.5 rounded-lg border border-white/[0.08] hover:bg-white/[0.04] cursor-pointer"
              >
                Cancel
              </button>
            ) : onSkip ? (
              <button
                type="button"
                data-testid="onboarding-skip-btn"
                onClick={handleSkipForNow}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white bg-[#111419] hover:bg-[#171C23] border border-white/[0.08] hover:border-white/[0.16] transition-colors px-2.5 sm:px-3 py-1.5 rounded-lg cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                <span className="hidden sm:inline">Skip for now</span>
                <span className="sm:hidden">Skip</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* 3-segment progress bar */}
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-3">
          <div
            className="grid grid-cols-3 gap-2"
            role="progressbar"
            aria-valuenow={stepIndex + 1}
            aria-valuemin={1}
            aria-valuemax={CALIBRATION_STEP_LABELS.length}
            aria-label="Creator DNA calibration progress"
          >
            {CALIBRATION_STEP_LABELS.map((label, idx) => {
              const isDone = idx < stepIndex;
              const isActive = idx === stepIndex;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    if (idx < stepIndex) {
                      if (stepIndex === 1) {
                        commitCustomFormatDraft();
                        commitAvoidedDraft();
                      } else if (stepIndex === 2) {
                        commitInspirationDraft();
                      }
                      setDirection(-1);
                      setStepIndex(idx);
                    }
                  }}
                  disabled={idx > stepIndex}
                  aria-label={`Step ${idx + 1}: ${label}`}
                  className="group flex flex-col gap-1 text-left focus:outline-none disabled:cursor-default cursor-pointer"
                >
                  <div
                    className={`h-1 w-full rounded-full transition-colors ${
                      isActive
                        ? 'bg-[#F59E0B]'
                        : isDone
                          ? 'bg-[#F59E0B]/55'
                          : 'bg-white/[0.08]'
                    }`}
                  />
                  <span
                    className={`hidden sm:block font-mono text-[10px] uppercase tracking-[0.08em] truncate transition-colors ${
                      isActive
                        ? 'text-[#F59E0B]'
                        : isDone
                          ? 'text-[#CBD5E1]'
                          : 'text-[#64748B]'
                    }`}
                  >
                    0{idx + 1} · {label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main step container */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-6 flex flex-col justify-between">
        <div className="flex-1 min-w-0">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.section
              key={`calibration-step-${stepIndex}`}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="space-y-6"
            >
              {/* ============================================================
                  STEP 1 OF 3 — NICHE, FOCUS & AUDIENCE
                  ============================================================ */}
              {stepIndex === 0 && (
                <div className="space-y-5" data-testid="onboarding-quick-step-1">
                  <div className="space-y-2 max-w-2xl">
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#F59E0B]">
                      Step 1 of 3 · Niche, Focus &amp; Audience
                    </p>
                    <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                      What do you create &amp; who are you speaking to?
                    </h1>
                    <p className="text-sm text-[#94A3B8] leading-relaxed">
                      Pick your primary niche and blend any secondary topics. This immediately prioritizes VideoRadar Reels and locks your AI Agent to your real domain.
                    </p>
                  </div>

                  {/* Card 1: Primary + Blend Niches & Custom Sub-topics */}
                  <div className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5">
                          <Compass className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                          Primary niche + optional blend niches
                        </label>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          {selectedPresetIds.length === 0
                            ? 'Tap 1 or more'
                            : selectedPresetIds.length === 1
                              ? '1 primary selected'
                              : `1 primary + ${selectedPresetIds.length - 1} blend`}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {domainPresets.map((preset) => {
                          const idx = selectedPresetIds.indexOf(preset.id);
                          const selected = idx !== -1;
                          const isPrimary = idx === 0;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              data-testid={`quick-niche-chip-${preset.id}`}
                              onClick={() => toggleNichePreset(preset.id)}
                              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer max-w-full ${
                                selected
                                  ? 'bg-[#F59E0B]/12 border-[#F59E0B]/80 text-white'
                                  : 'bg-[#0B0D10] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.2] hover:text-white'
                              }`}
                            >
                              <span className="truncate">{preset.label}</span>
                              {selected && (
                                <span
                                  className={`font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                                    isPrimary
                                      ? 'bg-[#F59E0B] text-[#0B0D10] font-bold'
                                      : 'bg-white/[0.10] text-[#FDE68A]'
                                  }`}
                                >
                                  {isPrimary ? 'Primary' : 'Blend'}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Custom niches & sub-topics tag input */}
                    <div className="space-y-2.5 pt-4 border-t border-white/[0.06]">
                      <label
                        htmlFor="onboarding-custom-niche-input"
                        className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]"
                      >
                        Custom niches &amp; sub-topics (press Enter or comma)
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id="onboarding-custom-niche-input"
                          type="text"
                          data-testid="quick-custom-niche-input"
                          value={customNicheDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            setValidationError('');
                            if (val.includes(',')) {
                              const parts = val.split(',');
                              const trailing = parts.pop() ?? '';
                              const toCommit = parts.join(',');
                              if (toCommit.trim()) {
                                setCustomNiches((prev) =>
                                  parseCommaOrTagInput(toCommit, prev, 16, 60)
                                );
                              }
                              setCustomNicheDraft(trailing);
                            } else {
                              setCustomNicheDraft(val);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitCustomNicheDraft();
                            }
                          }}
                          placeholder="e.g., Hybrid Athlete, Solo Filmmaking, B2B SaaS, Coffee Roasting"
                          className="flex-1 min-w-0 bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => commitCustomNicheDraft()}
                          disabled={!customNicheDraft.trim()}
                          className="inline-flex items-center gap-1 px-3.5 py-2.5 rounded-lg bg-[#1A2029] hover:bg-[#222A36] border border-white/[0.10] text-xs font-medium text-[#E2E8F0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#F59E0B]" />
                          Add
                        </button>
                      </div>

                      {customNiches.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {customNiches.map((topic) => (
                            <span
                              key={topic}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F59E0B]/12 border border-[#F59E0B]/40 text-xs text-[#FDE68A] max-w-full"
                            >
                              <span className="truncate">{topic}</span>
                              <button
                                type="button"
                                aria-label={`Remove ${topic}`}
                                onClick={() =>
                                  setCustomNiches((prev) => prev.filter((item) => item !== topic))
                                }
                                className="text-[#FDE68A]/70 hover:text-white cursor-pointer shrink-0"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Target Audience + Creator Stage */}
                    <div className="grid grid-cols-1 gap-4 pt-4 border-t border-white/[0.06]">
                      <div className="space-y-2">
                        <label
                          htmlFor="onboarding-audience-input"
                          className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5"
                        >
                          <Users className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                          Target audience (optional)
                        </label>
                        <input
                          id="onboarding-audience-input"
                          type="text"
                          data-testid="quick-audience-input"
                          value={targetAudience}
                          onChange={(e) => setTargetAudience(e.target.value)}
                          placeholder="e.g., busy founders, college athletes, solo filmmakers, aspiring designers"
                          className="w-full bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
                          Creator stage (optional)
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {CREATOR_STAGE_OPTIONS.map((stage) => {
                            const active = creatorStage === stage;
                            return (
                              <button
                                key={stage}
                                type="button"
                                data-testid={`creator-stage-chip-${stage.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                onClick={() => setCreatorStage(active ? '' : stage)}
                                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[#F59E0B]/12 border-[#F59E0B]/80 text-white'
                                    : 'bg-[#0B0D10] border-white/[0.08] text-[#94A3B8] hover:border-white/[0.2] hover:text-white'
                                }`}
                              >
                                {stage}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Primary goal right now */}
                    <div className="space-y-2.5 pt-4 border-t border-white/[0.06]">
                      <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5">
                        <Target className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                        Primary goal right now
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {GROWTH_OBJECTIVE_OPTIONS.map((goal) => {
                          const selected = primaryGrowthObjective === goal.id;
                          return (
                            <button
                              key={goal.id}
                              type="button"
                              data-testid={`quick-goal-card-${goal.id}`}
                              onClick={() => setPrimaryGrowthObjective(goal.id)}
                              className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[#F59E0B]/10 border-[#F59E0B]/80 text-white'
                                  : 'bg-[#0B0D10] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.18]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold">{goal.label}</span>
                                {selected && (
                                  <Check className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                                )}
                              </div>
                              <p className="mt-1 text-[11px] text-[#94A3B8] leading-snug">
                                {goal.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================
                  STEP 2 OF 3 — VOICE DNA, FORMAT & PERSPECTIVE
                  ============================================================ */}
              {stepIndex === 1 && (
                <div className="space-y-5" data-testid="onboarding-quick-step-2">
                  <div className="space-y-2 max-w-2xl">
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#F59E0B]">
                      Step 2 of 3 · Voice DNA, Format &amp; Perspective
                    </p>
                    <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                      How do you film &amp; what should your scripts sound like?
                    </h1>
                    <p className="text-sm text-[#94A3B8] leading-relaxed">
                      Every field here is optional—pick what fits so the AI Agent matches your format, pacing, and point of view from script one.
                    </p>
                  </div>

                  <div className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
                    {/* Content formats */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5">
                          <Film className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                          Content formats you film
                        </label>
                        {contentFormats.length > 0 && (
                          <span className="font-mono text-[10px] text-[#F59E0B]">
                            {contentFormats.length} selected
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {CONTENT_FORMAT_OPTIONS.map((fmt) => {
                          const selected = contentFormats.includes(fmt);
                          return (
                            <button
                              key={fmt}
                              type="button"
                              data-testid={`format-chip-${fmt.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                              onClick={() => toggleContentFormat(fmt)}
                              className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[#F59E0B]/12 border-[#F59E0B]/80 text-white'
                                  : 'bg-[#0B0D10] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.2] hover:text-white'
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
                          data-testid="custom-format-input"
                          value={customFormatDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.includes(',')) {
                              const parts = val.split(',');
                              const trailing = parts.pop() ?? '';
                              const toCommit = parts.join(',');
                              if (toCommit.trim()) {
                                setContentFormats((prev) =>
                                  parseCommaOrTagInput(toCommit, prev, 10, 60)
                                );
                              }
                              setCustomFormatDraft(trailing);
                            } else {
                              setCustomFormatDraft(val);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitCustomFormatDraft();
                            }
                          }}
                          placeholder="Add another format (optional, e.g., Whiteboard Explainers, Gear Tests)"
                          className="flex-1 min-w-0 bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => commitCustomFormatDraft()}
                          disabled={!customFormatDraft.trim()}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#1A2029] hover:bg-[#222A36] border border-white/[0.10] text-xs font-medium text-[#E2E8F0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#F59E0B]" />
                          Add
                        </button>
                      </div>

                      {customFormatsOnly.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {customFormatsOnly.map((fmt) => (
                            <span
                              key={fmt}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F59E0B]/12 border border-[#F59E0B]/40 text-xs text-[#FDE68A]"
                            >
                              {fmt}
                              <button
                                type="button"
                                aria-label={`Remove ${fmt}`}
                                onClick={() =>
                                  setContentFormats((prev) => prev.filter((item) => item !== fmt))
                                }
                                className="text-[#FDE68A]/70 hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Voice & tone (up to 3) */}
                    <div className="space-y-3 pt-4 border-t border-white/[0.06]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5">
                          <Mic className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                          Voice &amp; tone (pick up to 3)
                        </label>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          {voiceTones.length}/{MAX_VOICE_TONES} selected
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {ONBOARDING_VOICE_TONE_OPTIONS.map((tone) => {
                          const selected = voiceTones.includes(tone);
                          const atLimit = !selected && voiceTones.length >= MAX_VOICE_TONES;
                          return (
                            <button
                              key={tone}
                              type="button"
                              data-testid={`voice-tone-chip-${tone.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                              onClick={() => toggleVoiceTone(tone)}
                              disabled={atLimit}
                              className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                                selected
                                  ? 'bg-[#F59E0B]/12 border-[#F59E0B]/80 text-white cursor-pointer'
                                  : atLimit
                                    ? 'bg-[#0B0D10] border-white/[0.05] text-[#475569] cursor-not-allowed'
                                    : 'bg-[#0B0D10] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.2] hover:text-white cursor-pointer'
                              }`}
                            >
                              {tone}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Unique perspective */}
                    <div className="space-y-2 pt-4 border-t border-white/[0.06]">
                      <label
                        htmlFor="onboarding-perspective-input"
                        className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]"
                      >
                        What makes your perspective different? (optional)
                      </label>
                      <textarea
                        id="onboarding-perspective-input"
                        data-testid="onboarding-perspective-input"
                        rows={3}
                        value={uniquePerspective}
                        onChange={(e) => setUniquePerspective(e.target.value)}
                        placeholder="e.g., I film real 5am sessions with zero hype, break down real numbers, and keep advice practical for solo creators."
                        className="w-full bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors resize-none"
                      />
                    </div>

                    {/* Topics, angles, or words to avoid */}
                    <div className="space-y-2.5 pt-4 border-t border-white/[0.06]">
                      <label
                        htmlFor="onboarding-avoid-input"
                        className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                        Topics, angles, or words to avoid (optional)
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id="onboarding-avoid-input"
                          type="text"
                          data-testid="onboarding-avoid-input"
                          value={avoidedDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.includes(',')) {
                              const parts = val.split(',');
                              const trailing = parts.pop() ?? '';
                              const toCommit = parts.join(',');
                              if (toCommit.trim()) {
                                setAvoidedTerms((prev) =>
                                  parseCommaOrTagInput(toCommit, prev, 24, 60)
                                );
                              }
                              setAvoidedDraft(trailing);
                            } else {
                              setAvoidedDraft(val);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitAvoidedDraft();
                            }
                          }}
                          placeholder="e.g., hustle culture, clickbait hooks, guru jargon"
                          className="flex-1 min-w-0 bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => commitAvoidedDraft()}
                          disabled={!avoidedDraft.trim()}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#1A2029] hover:bg-[#222A36] border border-white/[0.10] text-xs font-medium text-[#E2E8F0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#F59E0B]" />
                          Add
                        </button>
                      </div>
                      <p className="text-[11px] text-[#64748B]">
                        Appended cleanly to <span className="text-[#94A3B8]">Words We Ban</span> in Creator DNA — you can edit or delete any word anytime.
                      </p>
                      {avoidedTerms.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {avoidedTerms.map((term) => (
                            <span
                              key={term}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200"
                            >
                              {term}
                              <button
                                type="button"
                                aria-label={`Remove ${term}`}
                                onClick={() =>
                                  setAvoidedTerms((prev) => prev.filter((item) => item !== term))
                                }
                                className="text-rose-200/70 hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Posting cadence */}
                    <div className="space-y-2.5 pt-4 border-t border-white/[0.06]">
                      <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
                        Posting cadence
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {ONBOARDING_POSTING_CADENCE_OPTIONS.map((cadenceOption) => {
                          const active = postingCadence === cadenceOption;
                          return (
                            <button
                              key={cadenceOption}
                              type="button"
                              data-testid={`cadence-chip-${cadenceOption.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                              onClick={() => setPostingCadence(cadenceOption)}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#F59E0B]/12 border-[#F59E0B]/80 text-white'
                                  : 'bg-[#0B0D10] border-white/[0.08] text-[#94A3B8] hover:border-white/[0.2] hover:text-white'
                              }`}
                            >
                              {cadenceOption}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================
                  STEP 3 OF 3 — CONNECT INSTAGRAM, REFERENCES & DNA PREVIEW
                  ============================================================ */}
              {stepIndex === 2 && (
                <div className="space-y-5" data-testid="onboarding-quick-step-3">
                  <div className="space-y-2 max-w-2xl">
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#F59E0B]">
                      Step 3 of 3 · Instagram, References &amp; Preview
                    </p>
                    <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                      Connect your handle &amp; review your Creator DNA
                    </h1>
                    <p className="text-sm text-[#94A3B8] leading-relaxed">
                      Add your Instagram handle to unlock My Channel Pulse—or start fresh and jump straight into your calibrated workspace.
                    </p>
                  </div>

                  {/* Instagram & Style References card */}
                  <div className="bg-[#111419] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
                    <div className="space-y-2.5">
                      <label
                        htmlFor="quick-ig-handle"
                        className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5"
                      >
                        <Instagram className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                        Instagram @handle or profile URL (optional)
                      </label>
                      <input
                        id="quick-ig-handle"
                        data-testid="onboarding-ig-input"
                        type="text"
                        disabled={freshAccountConfirmed}
                        value={freshAccountConfirmed ? '' : instagramInput}
                        onChange={(e) => {
                          setInstagramInput(e.target.value);
                          if (e.target.value.trim()) setFreshAccountConfirmed(false);
                          setValidationError('');
                        }}
                        placeholder="@yourhandle or https://instagram.com/yourhandle"
                        className="w-full bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] disabled:opacity-45 rounded-lg px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                      />
                      {normalizedIg.handle && !freshAccountConfirmed && (
                        <p className="font-mono text-[11px] text-[#34D399]">
                          Connected for My Channel Pulse: {normalizedIg.handle}
                        </p>
                      )}

                      <label className="flex items-center gap-2.5 pt-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="onboarding-fresh-account-checkbox"
                          checked={freshAccountConfirmed}
                          onChange={(e) => {
                            setFreshAccountConfirmed(e.target.checked);
                            if (e.target.checked) setInstagramInput('');
                            setValidationError('');
                          }}
                          className="h-4 w-4 rounded border-white/20 bg-[#0B0D10] accent-[#F59E0B]"
                        />
                        <span>Starting fresh / skip Instagram for now</span>
                      </label>
                    </div>

                    {/* Optional creative references — strictly style context only, NEVER auto-tracks */}
                    <div className="space-y-2.5 pt-4 border-t border-white/[0.06]">
                      <label
                        htmlFor="onboarding-inspiration-input"
                        className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8] flex items-center gap-1.5"
                      >
                        <Layers className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                        Creators or styles that inspire you (optional)
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id="onboarding-inspiration-input"
                          type="text"
                          data-testid="onboarding-inspiration-input"
                          value={inspirationDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.includes(',')) {
                              const parts = val.split(',');
                              const trailing = parts.pop() ?? '';
                              const toCommit = parts.join(',');
                              if (toCommit.trim()) {
                                setInspirationReferences((prev) =>
                                  parseCommaOrTagInput(toCommit, prev, 12, 80)
                                );
                              }
                              setInspirationDraft(trailing);
                            } else {
                              setInspirationDraft(val);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitInspirationDraft();
                            }
                          }}
                          placeholder="e.g., @aliabdaal, documentary pacing, crisp whiteboard explainers"
                          className="flex-1 min-w-0 bg-[#0B0D10] border border-white/[0.10] focus:border-[#F59E0B] rounded-lg px-3.5 py-2 text-base sm:text-sm text-white placeholder-[#64748B] outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => commitInspirationDraft()}
                          disabled={!inspirationDraft.trim()}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#1A2029] hover:bg-[#222A36] border border-white/[0.10] text-xs font-medium text-[#E2E8F0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#F59E0B]" />
                          Add
                        </button>
                      </div>
                      <p className="text-[11px] text-[#64748B]">
                        Used for style &amp; pacing context only — never auto-tracks accounts.
                      </p>

                      {inspirationReferences.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {inspirationReferences.map((ref) => (
                            <span
                              key={ref}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.10] text-xs text-[#E2E8F0]"
                            >
                              {ref}
                              <button
                                type="button"
                                aria-label={`Remove ${ref}`}
                                onClick={() =>
                                  setInspirationReferences((prev) =>
                                    prev.filter((item) => item !== ref)
                                  )
                                }
                                className="text-[#94A3B8] hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Crisp Your DNA Preview card */}
                  <div
                    data-testid="onboarding-dna-preview"
                    className="bg-[#111419] border border-[#F59E0B]/30 rounded-xl p-4 sm:p-5 space-y-3.5"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Sparkles className="w-4 h-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
                        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#F59E0B] font-semibold truncate">
                          Your DNA Preview
                        </span>
                      </div>
                      {normalizedIg.handle && !freshAccountConfirmed && (
                        <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
                          {normalizedIg.handle}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="bg-[#0B0D10] border border-white/[0.06] rounded-lg p-3 space-y-1 min-w-0">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#64748B]">
                          Niche Blend
                        </p>
                        <p className="text-white font-medium break-words">
                          {primaryPresetLabel}
                        </p>
                        {secondaryPreviewList.length > 0 && (
                          <p className="text-[11px] text-[#94A3B8] break-words">
                            + {secondaryPreviewList.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="bg-[#0B0D10] border border-white/[0.06] rounded-lg p-3 space-y-1 min-w-0">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#64748B]">
                          Audience &amp; Goal
                        </p>
                        <p className="text-white font-medium break-words">
                          {activeGoalMeta.label}
                        </p>
                        <p className="text-[11px] text-[#94A3B8] break-words">
                          {targetAudience.trim() || combinedSelection.combinedLabel}
                          {creatorStage ? ` · ${creatorStage}` : ''}
                        </p>
                      </div>

                      <div className="bg-[#0B0D10] border border-white/[0.06] rounded-lg p-3 space-y-1 min-w-0">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#64748B]">
                          Formats &amp; Cadence
                        </p>
                        <p className="text-white font-medium break-words">
                          {previewFormats.length > 0
                            ? previewFormats.join(', ')
                            : 'Flexible short-form formats'}
                        </p>
                        <p className="text-[11px] text-[#94A3B8]">{postingCadence}</p>
                      </div>

                      <div className="bg-[#0B0D10] border border-white/[0.06] rounded-lg p-3 space-y-1 min-w-0">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#64748B]">
                          Voice &amp; Tone
                        </p>
                        <p className="text-white font-medium break-words">
                          {voiceTones.length > 0 ? voiceTones.join(' · ') : 'Direct & Punchy'}
                        </p>
                        {uniquePerspective.trim() ? (
                          <p className="text-[11px] text-[#94A3B8] line-clamp-2 break-words">
                            {uniquePerspective.trim()}
                          </p>
                        ) : previewAvoided.length > 0 ? (
                          <p className="text-[11px] text-[#94A3B8] break-words">
                            Avoiding: {previewAvoided.slice(0, 3).join(', ')}
                          </p>
                        ) : previewInspirations.length > 0 ? (
                          <p className="text-[11px] text-[#94A3B8] break-words">
                            Inspired by: {previewInspirations.slice(0, 3).join(', ')}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </motion.section>
          </AnimatePresence>

          {validationError && (
            <p
              role="alert"
              className="mt-4 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3.5 py-2.5"
            >
              {validationError}
            </p>
          )}
        </div>

        {/* Sticky/safe-area bottom footer */}
        <footer className="mt-7 pt-4 pb-[calc(16px+env(safe-area-inset-bottom))] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBackStep}
              disabled={stepIndex === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-white/[0.10] text-xs font-medium text-[#CBD5E1] hover:bg-white/[0.05] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>

            {!isRecalibrating && onSkip && (
              <button
                type="button"
                data-testid="onboarding-skip-footer-btn"
                onClick={handleSkipForNow}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                Skip calibration
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="onboarding-next-btn"
            onClick={handleNextStep}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0B0D10] text-xs sm:text-sm font-semibold transition-colors cursor-pointer ml-auto"
          >
            {stepIndex === CALIBRATION_STEP_LABELS.length - 1 ? (
              <>
                <Sparkles className="w-4 h-4" />
                {isRecalibrating ? 'Save Creator DNA' : 'Enter YouTuMax Workspace'}
              </>
            ) : (
              <>
                Continue
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </footer>
      </main>
    </div>
  );
};
