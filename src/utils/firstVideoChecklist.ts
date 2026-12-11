export interface FirstVideoChecklistState {
  dnaMapped: boolean;
  pinnedReel: boolean;
  draftedScript: boolean;
  dismissed: boolean;
}

export const FIRST_VIDEO_CHECKLIST_STORAGE_KEY = 'youtumax_first_video_checklist';

export const DEFAULT_FIRST_VIDEO_CHECKLIST: FirstVideoChecklistState = {
  dnaMapped: true,
  pinnedReel: false,
  draftedScript: false,
  dismissed: false,
};

export function loadFirstVideoChecklist(hasCompletedDna: boolean): FirstVideoChecklistState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_FIRST_VIDEO_CHECKLIST, dnaMapped: hasCompletedDna };
  }
  try {
    const raw = window.localStorage.getItem(FIRST_VIDEO_CHECKLIST_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_FIRST_VIDEO_CHECKLIST, dnaMapped: hasCompletedDna };
    }
    const parsed = JSON.parse(raw) as Partial<FirstVideoChecklistState>;
    return {
      dnaMapped: typeof parsed.dnaMapped === 'boolean' ? parsed.dnaMapped : hasCompletedDna,
      pinnedReel: Boolean(parsed.pinnedReel),
      draftedScript: Boolean(parsed.draftedScript),
      dismissed: Boolean(parsed.dismissed),
    };
  } catch {
    return { ...DEFAULT_FIRST_VIDEO_CHECKLIST, dnaMapped: hasCompletedDna };
  }
}

export function saveFirstVideoChecklist(state: FirstVideoChecklistState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FIRST_VIDEO_CHECKLIST_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}

export function isFirstVideoChecklistDone(state: FirstVideoChecklistState): boolean {
  return (
    state.dismissed ||
    (state.dnaMapped && state.pinnedReel && state.draftedScript)
  );
}

export function getFirstVideoCompletedCount(state: FirstVideoChecklistState): number {
  return (
    (state.dnaMapped ? 1 : 0) +
    (state.pinnedReel ? 1 : 0) +
    (state.draftedScript ? 1 : 0)
  );
}

export type FirstVideoStepId = 'dna' | 'pin' | 'script';

export interface FirstVideoStepMeta {
  id: FirstVideoStepId;
  stepNumber: '01' | '02' | '03';
  title: string;
  description: string;
  actionLabel: string;
  quickCtaLabel: string;
  completed: boolean;
  isActive: boolean;
}

export function getFirstVideoGuideSummary(state: FirstVideoChecklistState): {
  completedCount: number;
  progressPercent: number;
  activeStepId: FirstVideoStepId | null;
  steps: FirstVideoStepMeta[];
} {
  const completedCount = getFirstVideoCompletedCount(state);
  const progressPercent = Math.round((completedCount / 3) * 100);
  const activeStepId: FirstVideoStepId | null = !state.dnaMapped
    ? 'dna'
    : !state.pinnedReel
      ? 'pin'
      : !state.draftedScript
        ? 'script'
        : null;

  const steps: FirstVideoStepMeta[] = [
    {
      id: 'dna',
      stepNumber: '01',
      title: 'Map Your Creator DNA',
      description:
        'Setting your niche, voice, and formats tunes VideoRadar recommendations and locks your voice in AI Agent.',
      actionLabel: state.dnaMapped ? 'Review DNA' : 'Set Up Creator DNA →',
      quickCtaLabel: '1. Map Creator DNA →',
      completed: state.dnaMapped,
      isActive: activeStepId === 'dna',
    },
    {
      id: 'pin',
      stepNumber: '02',
      title: 'Pin 1 Reference Reel',
      description:
        "Browse VideoRadar for a winning Reel in your niche and tap 'Adapt in Studio' to pin it to your AI Agent.",
      actionLabel: state.pinnedReel ? 'Browse VideoRadar' : 'Pin 1 Reel →',
      quickCtaLabel: '2. Pin 1 Reel →',
      completed: state.pinnedReel,
      isActive: activeStepId === 'pin',
    },
    {
      id: 'script',
      stepNumber: '03',
      title: 'Draft Your First Script',
      description:
        'Open Studio to turn your pinned Reel and Creator DNA into an original, shoot-ready script.',
      actionLabel: state.draftedScript ? 'Review Script' : 'Open Studio →',
      quickCtaLabel: '3. Draft First Script →',
      completed: state.draftedScript,
      isActive: activeStepId === 'script',
    },
  ];

  return {
    completedCount,
    progressPercent,
    activeStepId,
    steps,
  };
}

