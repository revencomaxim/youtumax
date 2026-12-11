import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ArrowRight,
  Pin,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  RotateCcw,
  Mic,
  Loader2,
  AlertCircle,
  Smartphone,
  Tablet,
  Laptop,
  Monitor,
  Layers,
  Flag,
  Hash,
  Sparkles,
} from 'lucide-react';
import { VaultControlBar } from './vault/VaultControlBar';
import { countQuickNotesFilters } from '../utils/vaultFilterUtils';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import type {
  CalendarPlanCategory,
  CalendarPlanItem,
  IdeaNote,
  IdeaNoteCategory,
  IdeaNotePriority,
  NoteCaptureDevice,
  ReminderPreset,
} from '../types/script';
import {
  collectNoteHashtagCounts,
  computeReminderPreset,
  deriveNoteTitle,
  formatRelativeAge,
  formatReminderStatus,
  generateNoteHashtags,
  getDueReminderNotes,
  getNotePriority,
  getResurfacedNote,
  IDEA_NOTE_CATEGORY_LABELS,
  IDEA_NOTE_PRIORITY_LABELS,
  isNoteReminderDue,
  mergeNoteHashtags,
  normalizeHashtag,
  sanitizeNoteHashtags,
  sortNotesForDisplay,
} from '../utils/notesUtils';
import {
  addDaysToDateKey,
  CALENDAR_CATEGORY_META,
  CALENDAR_PLAN_CATEGORIES,
  formatRelativeDayBadge,
  getScheduledDatesForNote,
  inferCalendarCategoryFromNoteCategory,
  toLocalDateKey,
} from '../utils/plannerUtils';
import {
  DeviceOverrideOption,
  formatCaptureDeviceLabel,
  NOTE_CAPTURE_DEVICE_LABELS,
} from '../utils/deviceUtils';
import { DictationStatus, mergeTranscriptText } from '../utils/dictationUtils';
import { VoiceDictationButton } from './VoiceDictationButton';

function DeviceIcon({ device, className = 'w-3 h-3' }: { device?: NoteCaptureDevice; className?: string }) {
  if (device === 'iphone' || device === 'phone') {
    return <Smartphone className={className} aria-hidden="true" />;
  }
  if (device === 'ipad' || device === 'tablet') {
    return <Tablet className={className} aria-hidden="true" />;
  }
  if (device === 'laptop') {
    return <Laptop className={className} aria-hidden="true" />;
  }
  return <Monitor className={className} aria-hidden="true" />;
}

interface IdeaNotesViewProps {
  notes: IdeaNote[];
  calendarTasks?: CalendarPlanItem[];
  nowMs: number;
  activeCaptureDevice: NoteCaptureDevice;
  deviceOverride: DeviceOverrideOption;
  onChangeDeviceOverride: (next: DeviceOverrideOption) => void;
  browserAlertsEnabled: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  onToggleBrowserAlerts: () => Promise<void>;
  autoTagEnabled?: boolean;
  onToggleAutoTag?: (nextEnabled: boolean) => void;
  untaggedNotesCount?: number;
  onBatchAutoTagNotes?: (mode?: 'untagged' | 'all') => number;
  creatorNiche?: string;
  onOpenStudioSettings?: () => void;
  onCreateNote: (payload: {
    title?: string;
    content: string;
    category: IdeaNoteCategory;
    priority?: IdeaNotePriority;
    remindAt: string | null;
    pinned?: boolean;
    hashtags?: string[];
  }) => void;
  onUpdateNote: (noteId: string, patch: Partial<IdeaNote>) => void;
  onSnoozeNote: (noteId: string, preset: ReminderPreset, customIso?: string | null) => void;
  onDeleteNote: (noteId: string) => void;
  onSendToBrainstorm: (note: IdeaNote) => void;
  onSendToCarousel: (note: IdeaNote) => void;
  onBuildInStudio?: (note: IdeaNote) => void;
  onAttachNoteToCalendar?: (
    note: IdeaNote,
    dateKey: string,
    category?: CalendarPlanCategory
  ) => void;
  onOpenCalendarDate?: (dateKey: string) => void;
}

type StatusFilter = 'active' | 'important' | 'low' | 'due' | 'pinned' | 'implemented' | 'all';

const CATEGORIES: IdeaNoteCategory[] = ['film-idea', 'hook', 'b-roll', 'gear-edit', 'spark'];
const PRIORITIES: IdeaNotePriority[] = ['important', 'normal', 'low'];

const QUICK_REMINDERS: Array<{ id: ReminderPreset | 'custom'; label: string }> = [
  { id: 'auto_24h', label: 'Auto (24h)' },
  { id: '1h', label: 'In 1h' },
  { id: '3h', label: 'In 3h' },
  { id: 'tomorrow_9am', label: 'Tomorrow 9 AM' },
  { id: '3d', label: 'In 3 days' },
  { id: 'custom', label: 'Pick time' },
  { id: 'none', label: 'No reminder' },
];

export const IdeaNotesView: React.FC<IdeaNotesViewProps> = ({
  notes,
  calendarTasks = [],
  nowMs,
  activeCaptureDevice,
  deviceOverride,
  onChangeDeviceOverride,
  browserAlertsEnabled,
  notificationPermission,
  onToggleBrowserAlerts,
  autoTagEnabled = true,
  onToggleAutoTag,
  untaggedNotesCount = 0,
  onBatchAutoTagNotes,
  creatorNiche = '',
  onOpenStudioSettings,
  onCreateNote,
  onUpdateNote,
  onSnoozeNote,
  onDeleteNote,
  onSendToBrainstorm,
  onSendToCarousel,
  onBuildInStudio,
  onAttachNoteToCalendar,
  onOpenCalendarDate,
}) => {
  const todayKey = useMemo(() => toLocalDateKey(nowMs), [nowMs]);

  // Collapsible Quick-Capture Composer & batch tag feedback
  const [composerOpen, setComposerOpen] = useState(false);
  const [batchTagFeedback, setBatchTagFeedback] = useState<string | null>(null);

  // Quick-capture inline composer state
  const [draftContent, setDraftContent] = useState('');
  const [draftCategory, setDraftCategory] = useState<IdeaNoteCategory>('film-idea');
  const [draftPriority, setDraftPriority] = useState<IdeaNotePriority>('normal');
  const [draftReminder, setDraftReminder] = useState<ReminderPreset | 'custom'>('auto_24h');
  const [draftCustomTime, setDraftCustomTime] = useState('');
  const [draftCustomTags, setDraftCustomTags] = useState<string[]>([]);
  const [draftTagInput, setDraftTagInput] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [dictationStatus, setDictationStatus] = useState<DictationStatus>('idle');
  const [dictationError, setDictationError] = useState<string | null>(null);

  // List filter & editing state
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [categoryFilter, setCategoryFilter] = useState<IdeaNoteCategory | 'all'>('all');
  const [deviceFilter, setDeviceFilter] = useState<NoteCaptureDevice | 'all'>('all');
  const [activeTagFilter, setActiveTagFilter] = useState<string | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<IdeaNoteCategory>('film-idea');
  const [editPriority, setEditPriority] = useState<IdeaNotePriority>('normal');
  const [editHashtags, setEditHashtags] = useState<string[]>([]);
  const [editTagInput, setEditTagInput] = useState('');
  const [reminderMenuNoteId, setReminderMenuNoteId] = useState<string | null>(null);
  const [customEditReminder, setCustomEditReminder] = useState('');
  const [calendarMenuNoteId, setCalendarMenuNoteId] = useState<string | null>(null);
  const [calendarPickDate, setCalendarPickDate] = useState<string>(() => toLocalDateKey(nowMs));
  const [calendarPickCategory, setCalendarPickCategory] = useState<CalendarPlanCategory>('film');
  const [lastAttachedFeedback, setLastAttachedFeedback] = useState<{
    noteId: string;
    dateKey: string;
  } | null>(null);

  const dueNotes = useMemo(() => getDueReminderNotes(notes, nowMs), [notes, nowMs]);
  const resurfacedNote = useMemo(() => getResurfacedNote(notes, nowMs), [notes, nowMs]);

  const counts = useMemo(() => {
    const active = notes.filter((n) => n.status !== 'implemented').length;
    const important = notes.filter(
      (n) => n.status !== 'implemented' && getNotePriority(n) === 'important'
    ).length;
    const low = notes.filter(
      (n) => n.status !== 'implemented' && getNotePriority(n) === 'low'
    ).length;
    const pinned = notes.filter((n) => n.pinned && n.status !== 'implemented').length;
    const implemented = notes.filter((n) => n.status === 'implemented').length;
    return { active, important, low, due: dueNotes.length, pinned, implemented, all: notes.length };
  }, [notes, dueNotes]);

  const previewAutoTags = useMemo(() => {
    const cleanCustom = sanitizeNoteHashtags(draftCustomTags);
    if (!autoTagEnabled) return cleanCustom;
    if (!draftContent.trim() && cleanCustom.length === 0) return [];
    const generated = generateNoteHashtags({
      content: draftContent,
      category: draftCategory,
      niche: creatorNiche,
    });
    return mergeNoteHashtags(cleanCustom, generated);
  }, [autoTagEnabled, draftContent, draftCategory, creatorNiche, draftCustomTags]);

  const hashtagCounts = useMemo(() => {
    const scoped =
      statusFilter === 'implemented'
        ? notes.filter((n) => n.status === 'implemented')
        : statusFilter === 'all'
          ? notes
          : notes.filter((n) => n.status !== 'implemented');
    return collectNoteHashtagCounts(scoped);
  }, [notes, statusFilter]);

  const visibleNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = notes.filter((note) => {
      if (statusFilter === 'active' && note.status === 'implemented') return false;
      if (
        statusFilter === 'important' &&
        (note.status === 'implemented' || getNotePriority(note) !== 'important')
      ) {
        return false;
      }
      if (
        statusFilter === 'low' &&
        (note.status === 'implemented' || getNotePriority(note) !== 'low')
      ) {
        return false;
      }
      if (statusFilter === 'due' && !isNoteReminderDue(note, nowMs)) return false;
      if (statusFilter === 'pinned' && (!note.pinned || note.status === 'implemented')) return false;
      if (statusFilter === 'implemented' && note.status !== 'implemented') return false;
      if (categoryFilter !== 'all' && note.category !== categoryFilter) return false;
      if (deviceFilter !== 'all' && note.createdDevice !== deviceFilter) return false;
      if (activeTagFilter !== 'all') {
        const noteTags = sanitizeNoteHashtags(note.hashtags);
        if (!noteTags.includes(activeTagFilter)) return false;
      }
      if (q) {
        const deviceName = formatCaptureDeviceLabel(note.createdDevice);
        const priorityName = IDEA_NOTE_PRIORITY_LABELS[getNotePriority(note)];
        const tagList = sanitizeNoteHashtags(note.hashtags).join(' ');
        const hay = `${note.title} ${note.content} ${tagList} ${IDEA_NOTE_CATEGORY_LABELS[note.category]} ${priorityName} ${deviceName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortNotesForDisplay(filtered, nowMs);
  }, [notes, statusFilter, categoryFilter, deviceFilter, activeTagFilter, searchQuery, nowMs]);

  const activeFilterCount = useMemo(
    () =>
      countQuickNotesFilters({
        statusFilter,
        categoryFilter,
        deviceFilter,
        activeTagFilter,
      }),
    [statusFilter, categoryFilter, deviceFilter, activeTagFilter]
  );

  const handleResetFilters = () => {
    setStatusFilter('active');
    setCategoryFilter('all');
    setDeviceFilter('all');
    setActiveTagFilter('all');
    setSearchQuery('');
  };

  const addDraftCustomTag = () => {
    const normalized = normalizeHashtag(draftTagInput);
    if (!normalized) {
      setDraftTagInput('');
      return;
    }
    setDraftCustomTags((prev) => sanitizeNoteHashtags([...prev, normalized]));
    setDraftTagInput('');
  };

  const addEditTag = () => {
    const normalized = normalizeHashtag(editTagInput);
    if (!normalized) {
      setEditTagInput('');
      return;
    }
    setEditHashtags((prev) => sanitizeNoteHashtags([...prev, normalized]));
    setEditTagInput('');
  };

  const handleQuickSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draftContent.trim();
    if (!trimmed) {
      setDraftError('Type or dictate your idea first so we can lock it in.');
      return;
    }

    let remindAt: string | null = null;
    if (draftReminder === 'custom') {
      if (!draftCustomTime) {
        setDraftError('Pick a reminder date and time, or choose a preset.');
        return;
      }
      const parsed = new Date(draftCustomTime);
      if (Number.isNaN(parsed.getTime())) {
        setDraftError('Enter a valid reminder date and time.');
        return;
      }
      remindAt = parsed.toISOString();
    } else {
      remindAt = computeReminderPreset(draftReminder, nowMs);
    }

    const pendingTag = normalizeHashtag(draftTagInput);
    const customTags = sanitizeNoteHashtags(
      pendingTag ? [...draftCustomTags, pendingTag] : draftCustomTags
    );

    onCreateNote({
      content: trimmed,
      category: draftCategory,
      priority: draftPriority,
      remindAt,
      ...(customTags.length > 0 ? { hashtags: customTags } : {}),
    });
    setDraftContent('');
    setDraftCustomTime('');
    setDraftCustomTags([]);
    setDraftTagInput('');
    setDraftError(null);
    setComposerOpen(false);
    if (statusFilter === 'implemented') {
      setStatusFilter('active');
    }
  };

  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = draftTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.max(92, Math.min(320, el.scrollHeight));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > 320 ? 'auto' : 'hidden';
  }, [draftContent]);

  useLayoutEffect(() => {
    if (!editingNoteId) return;
    const el = editTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.max(104, Math.min(360, el.scrollHeight));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > 360 ? 'auto' : 'hidden';
  }, [editContent, editingNoteId]);

  const startEditing = (note: IdeaNote) => {
    setEditingNoteId(note.id);
    setEditTitle(note.title);
    setEditContent(note.content);
    setEditCategory(note.category);
    setEditPriority(getNotePriority(note));
    setEditHashtags(sanitizeNoteHashtags(note.hashtags));
    setEditTagInput('');
    setReminderMenuNoteId(null);
  };

  const commitEdit = (noteId: string) => {
    const trimmedContent = editContent.trim();
    const cleanTitle = deriveNoteTitle(trimmedContent, editTitle);
    const pendingTag = normalizeHashtag(editTagInput);
    const cleanHashtags = sanitizeNoteHashtags(
      pendingTag ? [...editHashtags, pendingTag] : editHashtags
    );
    onUpdateNote(noteId, {
      title: cleanTitle,
      content: trimmedContent,
      category: editCategory,
      priority: editPriority,
      hashtags: cleanHashtags,
    });
    setEditingNoteId(null);
    setEditTagInput('');
  };

  return (
    <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3 pb-[calc(24px+env(safe-area-inset-bottom))] sm:py-5 space-y-4 min-w-0 overflow-x-hidden">
      {/* Single Slim 1-Row Vault Control Bar */}
      <VaultControlBar
        tabKey="vault-quick-notes"
        testIdPrefix="vault-notes"
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search quick notes, #tags, or categories..."
        searchAriaLabel="Search idea notes"
        activeFilterCount={activeFilterCount}
        onResetFilters={handleResetFilters}
        filtersTitle="Quick Notes Filters"
        primaryAction={
          <button
            type="button"
            data-testid="quick-notes-new-btn"
            aria-expanded={composerOpen}
            onClick={() => setComposerOpen((prev) => !prev)}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              composerOpen
                ? 'bg-[#0B0D10] border border-[#F59E0B]/60 text-[#F59E0B]'
                : 'bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10]'
            }`}
          >
            {composerOpen ? (
              <>
                <X className="w-3.5 h-3.5 shrink-0" />
                <span>Close</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Note</span>
              </>
            )}
          </button>
        }
        filtersContent={
          <div className="space-y-4">
            {/* Status Filter */}
            <div className="space-y-2">
              <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                Status
              </span>
              <div
                role="tablist"
                aria-label="Filter idea notes"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    { id: 'active', label: `Active (${counts.active})` },
                    { id: 'important', label: `Important (${counts.important})` },
                    { id: 'low', label: `Less Important (${counts.low})` },
                    { id: 'due', label: `Due Now (${counts.due})` },
                    { id: 'pinned', label: `Pinned (${counts.pinned})` },
                    { id: 'implemented', label: `Built (${counts.implemented})` },
                    { id: 'all', label: `All (${counts.all})` },
                  ] as Array<{ id: StatusFilter; label: string }>
                ).map((tab) => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(tab.id)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        active
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category + Device Selects */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-white/[0.08]">
              <div className="space-y-1.5">
                <label
                  htmlFor="vault-notes-category-select"
                  className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]"
                >
                  Category
                </label>
                <select
                  id="vault-notes-category-select"
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as IdeaNoteCategory | 'all')}
                  className="w-full min-h-[38px] px-3 py-1.5 text-base sm:text-xs font-medium text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B] cursor-pointer"
                >
                  <option value="all">All Categories</option>
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {IDEA_NOTE_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="vault-notes-device-select"
                  className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]"
                >
                  Capture Device
                </label>
                <select
                  id="vault-notes-device-select"
                  aria-label="Filter by device"
                  value={deviceFilter}
                  onChange={(e) => setDeviceFilter(e.target.value as NoteCaptureDevice | 'all')}
                  className="w-full min-h-[38px] px-3 py-1.5 text-base sm:text-xs font-medium text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B] cursor-pointer"
                >
                  <option value="all">All Devices</option>
                  <option value="iphone">iPhone</option>
                  <option value="phone">Phone</option>
                  <option value="ipad">iPad</option>
                  <option value="laptop">Laptop</option>
                  <option value="desktop">Desktop</option>
                </select>
              </div>
            </div>

            {/* Hashtag Filter Chips */}
            {(hashtagCounts.length > 0 || activeTagFilter !== 'all') && (
              <div
                data-testid="notes-hashtag-filter-bar"
                className="space-y-2 pt-3 border-t border-white/[0.08]"
              >
                <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                  <Hash className="w-3 h-3 text-[#F59E0B]" aria-hidden="true" />
                  <span>Hashtags</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={activeTagFilter === 'all'}
                    onClick={() => setActiveTagFilter('all')}
                    className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      activeTagFilter === 'all'
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                        : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    All tags
                  </button>
                  {hashtagCounts.slice(0, 16).map(({ tag, count }) => {
                    const active = activeTagFilter === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`notes-filter-tag-${tag.slice(1)}`}
                        aria-pressed={active}
                        onClick={() => setActiveTagFilter((curr) => (curr === tag ? 'all' : tag))}
                        className={`inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 text-xs font-mono rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                            : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <span>{tag}</span>
                        <span className="text-[10px] text-[#71717A] tabular-nums">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Notes Settings & Browser Alerts */}
            {(onToggleAutoTag || notificationPermission !== 'unsupported' || onOpenStudioSettings) && (
              <div className="pt-3 border-t border-white/[0.08] space-y-3">
                <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#8D99A6]">
                  Preferences
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {onToggleAutoTag && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoTagEnabled}
                      data-testid="notes-auto-tag-toggle"
                      onClick={() => onToggleAutoTag(!autoTagEnabled)}
                      className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                        autoTagEnabled
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <Hash className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{autoTagEnabled ? 'Auto-Tag: On' : 'Auto-Tag: Off'}</span>
                    </button>
                  )}

                  {onBatchAutoTagNotes && (
                    <button
                      type="button"
                      data-testid="notes-autotag-existing-btn"
                      onClick={() => {
                        const updated = onBatchAutoTagNotes(
                          untaggedNotesCount > 0 ? 'untagged' : 'all'
                        );
                        setBatchTagFeedback(
                          updated > 0
                            ? `Added #hashtags to ${updated} note${updated === 1 ? '' : 's'}.`
                            : 'All active notes are already tagged.'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                      <span>
                        {untaggedNotesCount > 0
                          ? `Auto-tag ${untaggedNotesCount} untagged`
                          : 'Refresh all tags'}
                      </span>
                    </button>
                  )}

                  {notificationPermission !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={() => void onToggleBrowserAlerts()}
                      className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                        browserAlertsEnabled && notificationPermission === 'granted'
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {browserAlertsEnabled && notificationPermission === 'granted' ? (
                        <>
                          <BellRing className="w-3.5 h-3.5" />
                          <span>Browser Alerts: On</span>
                        </>
                      ) : (
                        <>
                          <BellOff className="w-3.5 h-3.5" />
                          <span>
                            {notificationPermission === 'denied'
                              ? 'Alerts Blocked'
                              : 'Enable Browser Alerts'}
                          </span>
                        </>
                      )}
                    </button>
                  )}

                  {onOpenStudioSettings && (
                    <button
                      type="button"
                      onClick={onOpenStudioSettings}
                      className="inline-flex items-center min-h-[34px] px-3 py-1 rounded-lg bg-[#0B0D10] border border-white/[0.08] hover:border-white/[0.2] text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                    >
                      Studio Settings
                    </button>
                  )}
                </div>
                {batchTagFeedback && (
                  <p data-testid="notes-autotag-feedback" className="text-xs text-emerald-400">
                    {batchTagFeedback}
                  </p>
                )}
              </div>
            )}
          </div>
        }
      />

      {/* On-Demand Collapsible Quick-Capture Composer */}
      {composerOpen && (
        <section
          aria-label="Capture a new idea note"
          data-testid="quick-notes-composer"
          className="bg-[#111419] border border-white/[0.1] rounded-xl p-4 sm:p-5 space-y-4"
        >
          <form onSubmit={handleQuickSave} className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="notes-inline-input"
                className="text-sm font-semibold text-[#F8FAFC]"
              >
                New Quick Note
              </label>
              <VoiceDictationButton
                label="Dictate Idea"
                compact
                hideInlineError
                onStatusChange={(nextStatus, detail) => {
                  setDictationStatus(nextStatus);
                  if (nextStatus === 'error') {
                    setDictationError(detail || 'Could not capture microphone audio.');
                  } else if (nextStatus !== 'idle') {
                    setDictationError(null);
                  }
                }}
                onTranscript={(text) => {
                  setDraftContent((prev) => mergeTranscriptText(prev, text));
                  setDraftError(null);
                }}
              />
            </div>

            {dictationStatus === 'listening' && (
              <div
                role="status"
                className="flex items-center gap-2 px-3 py-2 text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/35 rounded-lg"
              >
                <Mic className="w-3.5 h-3.5 shrink-0 text-[#F87171]" />
                <span>Listening... speak naturally, then click the red button to transcribe.</span>
              </div>
            )}

            {dictationStatus === 'transcribing' && (
              <div
                role="status"
                className="flex items-center gap-2 px-3 py-2 text-xs text-amber-300 bg-[#F59E0B]/10 border border-[#F59E0B]/35 rounded-lg"
              >
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[#F59E0B]" />
                <span>Transcribing your voice note...</span>
              </div>
            )}

            {dictationError && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2 text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/35 rounded-lg"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F87171]" />
                <span className="flex-1">{dictationError}</span>
                <button
                  type="button"
                  aria-label="Dismiss microphone error"
                  onClick={() => setDictationError(null)}
                  className="text-[#FCA5A5] hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <AutoResizeTextarea
              ref={draftTextareaRef}
              id="notes-inline-input"
              rows={3}
              minHeight={88}
              maxHeight={420}
              value={draftContent}
              onChange={(e) => {
                setDraftContent(e.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickSave();
                }
              }}
              placeholder="Write a raw hook, shot idea, lighting trick, or random thought—no formatting needed..."
              className={`w-full px-3.5 py-3 text-base sm:text-sm text-[#F8FAFC] placeholder:text-[#71717A] bg-[#0B0D10] border rounded-lg leading-relaxed focus:outline-none transition-colors ${
                dictationStatus === 'listening'
                  ? 'border-[#EF4444]/60'
                  : dictationStatus === 'transcribing'
                    ? 'border-[#F59E0B]/60'
                    : 'border-white/[0.08] focus:border-[#F59E0B]'
              }`}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-4 space-y-1.5">
                <span className="block text-xs text-[#A1A1AA]">Category</span>
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setDraftCategory(cat)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        draftCategory === cat
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {IDEA_NOTE_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-3 space-y-1.5">
                <span className="block text-xs text-[#A1A1AA]">Importance</span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Note importance">
                  {PRIORITIES.map((prio) => (
                    <button
                      key={prio}
                      type="button"
                      onClick={() => setDraftPriority(prio)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        draftPriority === prio
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B] font-semibold'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {IDEA_NOTE_PRIORITY_LABELS[prio]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-3 space-y-1.5">
                <span className="block text-xs text-[#A1A1AA]">Automatic Reminder</span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REMINDERS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDraftReminder(opt.id);
                        setDraftError(null);
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        draftReminder === opt.id
                          ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0D10] font-semibold'
                          : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {draftReminder === 'custom' && (
                  <input
                    type="datetime-local"
                    aria-label="Custom reminder date and time"
                    value={draftCustomTime}
                    onChange={(e) => setDraftCustomTime(e.target.value)}
                    className="mt-2 w-full min-h-[40px] px-3 py-1.5 text-base sm:text-xs font-mono text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B]"
                  />
                )}
              </div>

              <div className="lg:col-span-2 flex justify-end">
                <button
                  type="submit"
                  className="w-full lg:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  <span>Save Note</span>
                </button>
              </div>
            </div>

            {(previewAutoTags.length > 0 || draftCustomTags.length > 0 || draftContent.trim().length > 0) && (
              <div
                data-testid="notes-composer-tag-preview"
                className="flex flex-wrap items-center gap-2 px-3 py-2 bg-[#0B0D10] border border-white/[0.08] rounded-lg"
              >
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#F59E0B]">
                  <Hash className="w-3 h-3" aria-hidden="true" />
                  <span>{autoTagEnabled ? 'Auto #tags:' : 'Manual #tags:'}</span>
                </span>

                {previewAutoTags.map((tag) => {
                  const isCustom = draftCustomTags.includes(tag);
                  return isCustom ? (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setDraftCustomTags((prev) => prev.filter((item) => item !== tag))
                      }
                      title="Remove custom tag"
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-[#F8FAFC] bg-[#111419] border border-[#F59E0B]/45 rounded-md cursor-pointer"
                    >
                      <span>{tag}</span>
                      <X className="w-2.5 h-2.5 text-[#A1A1AA]" aria-hidden="true" />
                    </button>
                  ) : (
                    <span
                      key={tag}
                      className="px-1.5 py-0.5 text-[11px] font-mono text-[#D4D4D8]"
                    >
                      {tag}
                    </span>
                  );
                })}

                <div className="inline-flex items-center gap-1 ml-auto">
                  <input
                    type="text"
                    aria-label="Add custom hashtag before saving"
                    value={draftTagInput}
                    onChange={(e) => setDraftTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        addDraftCustomTag();
                      }
                    }}
                    placeholder="+ #tag"
                    className="w-28 px-2 py-1 text-base sm:text-xs font-mono text-[#F8FAFC] placeholder:text-[#71717A] bg-[#111419] border border-white/[0.08] rounded focus:outline-none focus:border-[#F59E0B]"
                  />
                  {draftTagInput.trim() && (
                    <button
                      type="button"
                      onClick={addDraftCustomTag}
                      className="px-2 py-1 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] rounded cursor-pointer"
                    >
                      Add
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-2 text-xs text-[#A1A1AA]">
                  <DeviceIcon device={activeCaptureDevice} className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span>Device:</span>
                  <select
                    aria-label="This device label"
                    data-testid="note-device-selector"
                    value={deviceOverride}
                    onChange={(e) => onChangeDeviceOverride(e.target.value as DeviceOverrideOption)}
                    className="px-2 py-1 text-base sm:text-xs font-medium text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.08] rounded-lg focus:outline-none focus:border-[#F59E0B] cursor-pointer"
                  >
                    <option value="auto">
                      Auto ({NOTE_CAPTURE_DEVICE_LABELS[activeCaptureDevice]})
                    </option>
                    <option value="iphone">iPhone</option>
                    <option value="phone">Phone</option>
                    <option value="ipad">iPad</option>
                    <option value="laptop">Laptop</option>
                    <option value="desktop">Desktop</option>
                  </select>
                </div>

                {onToggleAutoTag && (
                  <button
                    type="button"
                    data-testid="notes-composer-autotag-toggle"
                    aria-pressed={autoTagEnabled}
                    onClick={() => onToggleAutoTag(!autoTagEnabled)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      autoTagEnabled
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]'
                        : 'bg-[#0B0D10] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Hash className="w-3 h-3" aria-hidden="true" />
                    <span>{autoTagEnabled ? 'Auto-Tag: On' : 'Auto-Tag: Off'}</span>
                  </button>
                )}
              </div>
              <span className="text-[11px] font-mono text-[#71717A]">
                ⌘/Ctrl+Enter to save
              </span>
            </div>

            {draftError && (
              <p role="alert" className="text-xs text-[#FCA5A5]">
                {draftError}
              </p>
            )}
          </form>
        </section>
      )}

      {/* Compact Resurfaced Forgotten-Spark Strip (only when applicable) */}
      {resurfacedNote && (
        <section
          aria-label="Resurfaced forgotten idea"
          className="bg-[#111419] border border-[#F59E0B]/30 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-[#F59E0B]">
              <span className="uppercase tracking-wider">Resurfaced Idea</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#A1A1AA] tabular-nums">
                {formatRelativeAge(resurfacedNote.createdAt, nowMs)}
              </span>
            </div>
            <h2 className="text-sm font-semibold text-[#F8FAFC] truncate">
              {resurfacedNote.title}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSendToBrainstorm(resurfacedNote)}
              className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1.5 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Brainstorm</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="resurfaced-send-carousel-btn"
              onClick={() => onSendToCarousel(resurfacedNote)}
              className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1.5 text-xs font-medium text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.1] hover:border-[#F59E0B]/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Carousel</span>
            </button>
            <button
              type="button"
              onClick={() => onSnoozeNote(resurfacedNote.id, 'tomorrow_9am')}
              className="min-h-[34px] px-2.5 py-1.5 text-xs font-medium text-[#A1A1AA] hover:text-[#F8FAFC] bg-[#0B0D10] border border-white/[0.08] rounded-lg cursor-pointer whitespace-nowrap"
            >
              Tomorrow
            </button>
          </div>
        </section>
      )}

      {/* Notes List Immediately Above the Fold */}
      {visibleNotes.length === 0 ? (
        <div className="bg-[#111419] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#F8FAFC]">
            {notes.length === 0
              ? 'Your Quick Notes vault is ready'
              : 'No notes match your current search or filters'}
          </p>
          <p className="text-xs text-[#A1A1AA] max-w-md mx-auto">
            {notes.length === 0
              ? 'Tap + Note above or Quick Note in the top bar anytime to capture a hook or shot idea.'
              : 'Clear your search or reset active filters to view your saved notes.'}
          </p>
          {notes.length === 0 ? (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Note</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleNotes.map((note) => {
            const isDue = isNoteReminderDue(note, nowMs);
            const isDone = note.status === 'implemented';
            const isEditing = editingNoteId === note.id;
            const reminderOpen = reminderMenuNoteId === note.id;
            const calendarOpen = calendarMenuNoteId === note.id;
            const reminderLabel = formatReminderStatus(note, nowMs);
            const scheduledDates = getScheduledDatesForNote(calendarTasks, note.id);
            const tomorrowKey = addDaysToDateKey(todayKey, 1);
            const in3DaysKey = addDaysToDateKey(todayKey, 3);

            return (
              <article
                key={note.id}
                className={`bg-[#0D1418] border rounded-xl p-4 sm:p-5 transition-colors space-y-3 ${
                  isDue
                    ? 'border-[#F28C28]/60'
                    : note.pinned && !isDone
                      ? 'border-[#2BB3C0]/45'
                      : 'border-[#1E2E37]'
                }`}
              >
                {isEditing ? (
                  <div className="space-y-3">
                    <AutoResizeTextarea
                      rows={1}
                      minHeight={38}
                      maxHeight={140}
                      aria-label="Edit note title"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-sm font-semibold text-[#F1F5F6] bg-[#090F13] border border-[#24353F] rounded-md focus:outline-none focus:border-[#2BB3C0]"
                    />
                    <AutoResizeTextarea
                      ref={editTextareaRef}
                      rows={4}
                      minHeight={108}
                      maxHeight={480}
                      aria-label="Edit note details"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-sm text-[#E2EBEE] bg-[#090F13] border border-[#24353F] rounded-md leading-relaxed focus:outline-none focus:border-[#2BB3C0]"
                    />
                    {/* Edit Hashtags Row */}
                    <div
                      data-testid="note-edit-hashtags"
                      className="space-y-2 p-2.5 bg-[#090F13] border border-[#1E2E37] rounded-md"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#8CA0AB]">
                          <Hash className="w-3.5 h-3.5 text-[#2BB3C0]" aria-hidden="true" />
                          <span>Hashtags</span>
                        </span>
                        <button
                          type="button"
                          data-testid={`note-edit-autotag-${note.id}`}
                          onClick={() => {
                            const suggested = generateNoteHashtags({
                              title: editTitle,
                              content: editContent,
                              category: editCategory,
                              niche: creatorNiche,
                            });
                            setEditHashtags((prev) => mergeNoteHashtags(prev, suggested));
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#7DE3ED] bg-[#10242A] border border-[#2BB3C0]/55 hover:border-[#2BB3C0] rounded cursor-pointer whitespace-nowrap"
                        >
                          <Sparkles className="w-3 h-3" aria-hidden="true" />
                          <span>Auto-generate #tags</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {editHashtags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setEditHashtags((prev) => prev.filter((item) => item !== tag))
                            }
                            title={`Remove ${tag}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono text-[#7DE3ED] bg-[#12242B] border border-[#24353F] hover:border-[#F28C28] rounded-md cursor-pointer"
                          >
                            <span>{tag}</span>
                            <X className="w-3 h-3 text-[#8CA0AB]" aria-hidden="true" />
                          </button>
                        ))}

                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            aria-label="Add hashtag to note"
                            value={editTagInput}
                            onChange={(e) => setEditTagInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ',') {
                                e.preventDefault();
                                addEditTag();
                              }
                            }}
                            placeholder="Add #tag..."
                            className="w-28 px-2 py-1 text-xs font-mono text-[#F1F5F6] placeholder:text-[#5B707B] bg-[#0D1418] border border-[#24353F] rounded focus:outline-none focus:border-[#2BB3C0]"
                          />
                          <button
                            type="button"
                            onClick={addEditTag}
                            className="px-2 py-1 text-xs font-medium text-[#D7E2E7] bg-[#0D1418] border border-[#24353F] hover:border-[#2BB3C0] rounded cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex flex-wrap gap-1.5">
                          {CATEGORIES.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setEditCategory(cat)}
                              className={`px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                                editCategory === cat
                                  ? 'bg-[#172832] border-[#2BB3C0] text-[#F1F5F6]'
                                  : 'bg-[#090F13] border-[#1E2E37] text-[#8CA0AB]'
                              }`}
                            >
                              {IDEA_NOTE_CATEGORY_LABELS[cat]}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {PRIORITIES.map((prio) => (
                            <button
                              key={prio}
                              type="button"
                              onClick={() => setEditPriority(prio)}
                              className={`px-2 py-1 text-xs rounded-md border cursor-pointer ${
                                editPriority === prio
                                  ? prio === 'important'
                                    ? 'bg-[#F28C28]/20 border-[#F28C28] text-[#F28C28] font-semibold'
                                    : prio === 'low'
                                      ? 'bg-[#17232A] border-[#4E6572] text-[#C6D4DB]'
                                      : 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                                  : 'bg-[#090F13] border-[#1E2E37] text-[#8CA0AB]'
                              }`}
                            >
                              {IDEA_NOTE_PRIORITY_LABELS[prio]}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingNoteId(null)}
                          className="px-3 py-1.5 text-xs text-[#8CA0AB] hover:text-[#F1F5F6] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => commitEdit(note.id)}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold text-[#070B0E] bg-[#F28C28] hover:bg-[#FF9E3D] rounded-md cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Save Changes
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Top Metadata + Primary Text */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8CA0AB]">
                          <span
                            className={`inline-flex items-center gap-1 font-mono font-semibold ${
                              getNotePriority(note) === 'important'
                                ? 'text-[#F28C28]'
                                : getNotePriority(note) === 'low'
                                  ? 'text-[#6D828D]'
                                  : 'text-[#2BB3C0]'
                            }`}
                          >
                            <Flag className="w-3 h-3" aria-hidden="true" />
                            <span>{IDEA_NOTE_PRIORITY_LABELS[getNotePriority(note)]}</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#A2B3BC]">
                            {IDEA_NOTE_CATEGORY_LABELS[note.category]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatRelativeAge(note.createdAt, nowMs)}
                          </span>
                          {formatCaptureDeviceLabel(note.createdDevice) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                data-testid="note-device-badge"
                                className="inline-flex items-center gap-1 text-[#C6D4DB] font-medium"
                              >
                                <DeviceIcon device={note.createdDevice} className="w-3 h-3 text-[#2BB3C0]" />
                                <span>{formatCaptureDeviceLabel(note.createdDevice)}</span>
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                              isDue
                                ? 'text-[#F28C28] font-medium'
                                : isDone
                                  ? 'text-[#6EE7B7]'
                                  : 'text-[#8CA0AB]'
                            }`}
                          >
                            {isDue ? (
                              <BellRing className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <Bell className="w-3 h-3" aria-hidden="true" />
                            )}
                            {reminderLabel}
                          </span>
                          {note.pinned && !isDone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#2BB3C0] font-medium">Pinned</span>
                            </>
                          )}
                          {scheduledDates.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                data-testid={`vault-note-scheduled-${note.id}`}
                                onClick={() => onOpenCalendarDate?.(scheduledDates[0])}
                                className="inline-flex items-center gap-1 font-mono text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
                              >
                                <CalendarDays className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  On Calendar: {formatRelativeDayBadge(scheduledDates[0], todayKey)}
                                  {scheduledDates.length > 1
                                    ? ` (+${scheduledDates.length - 1})`
                                    : ''}
                                </span>
                              </button>
                            </>
                          )}
                        </div>

                        <h3
                          className={`text-base font-semibold leading-snug ${
                            isDone ? 'line-through text-[#7D939E]' : 'text-[#F1F5F6]'
                          }`}
                        >
                          {note.title}
                        </h3>

                        {note.content && note.content.trim() !== note.title.trim() && (
                          <p
                            className={`text-sm whitespace-pre-wrap leading-relaxed ${
                              isDone ? 'text-[#6D828D]' : 'text-[#C6D4DB]'
                            }`}
                          >
                            {note.content}
                          </p>
                        )}

                        {sanitizeNoteHashtags(note.hashtags).length > 0 && (
                          <div
                            data-testid="note-hashtags-list"
                            className="flex flex-wrap items-center gap-1.5 pt-1"
                          >
                            {sanitizeNoteHashtags(note.hashtags).map((tag) => {
                              const selected = activeTagFilter === tag;
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() =>
                                    setActiveTagFilter((curr) => (curr === tag ? 'all' : tag))
                                  }
                                  title={`Filter notes by ${tag}`}
                                  className={`px-2 py-0.5 text-[11px] font-mono rounded-md border transition-colors cursor-pointer ${
                                    selected
                                      ? 'bg-[#12242B] border-[#2BB3C0] text-[#7DE3ED]'
                                      : 'bg-[#090F13] border-[#1E2E37] text-[#2BB3C0] hover:border-[#2BB3C0] hover:text-[#7DE3ED]'
                                  }`}
                                >
                                  {tag}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={note.pinned ? `Unpin '${note.title}'` : `Pin '${note.title}'`}
                          title={note.pinned ? 'Unpin idea' : 'Pin idea'}
                          onClick={() => onUpdateNote(note.id, { pinned: !note.pinned })}
                          className={`p-2 rounded-md transition-colors cursor-pointer ${
                            note.pinned
                              ? 'text-[#2BB3C0] bg-[#13252D]'
                              : 'text-[#6D828D] hover:text-[#F1F5F6] hover:bg-[#111B21]'
                          }`}
                        >
                          <Pin className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit '${note.title}'`}
                          title="Edit note"
                          onClick={() => startEditing(note)}
                          className="p-2 text-[#6D828D] hover:text-[#F1F5F6] hover:bg-[#111B21] rounded-md transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete '${note.title}'`}
                          title="Delete note"
                          onClick={() => onDeleteNote(note.id)}
                          className="p-2 text-[#6D828D] hover:text-[#FCA5A5] hover:bg-[#EF4444]/10 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1A2830]">
                      <div className="flex flex-wrap items-center gap-2">
                        {onBuildInStudio && (
                          <button
                            type="button"
                            data-testid={`note-build-studio-${note.id}`}
                            onClick={() => onBuildInStudio(note)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-[#0B0D10] bg-[#F59E0B] hover:bg-amber-400 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Sparkles className="w-3.5 h-3.5 shrink-0" />
                            <span>Build in Studio</span>
                          </button>
                        )}
                        {!isDone && (
                          <button
                            type="button"
                            onClick={() => onSendToBrainstorm(note)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-[#F8FAFC] bg-[#111419] border border-white/[0.12] hover:border-amber-500/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <span>Send to Brainstorm</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`note-send-carousel-${note.id}`}
                          onClick={() => onSendToCarousel(note)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#7DE3ED] bg-[#10242A] border border-[#2BB3C0]/55 hover:bg-[#153139] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Layers className="w-3.5 h-3.5 text-[#2BB3C0]" />
                          <span>Send to Carousel Ideas</span>
                        </button>

                        {!isDone && onAttachNoteToCalendar && (
                          <button
                            type="button"
                            data-testid={`note-add-to-calendar-${note.id}`}
                            aria-expanded={calendarOpen}
                            onClick={() => {
                              if (calendarOpen) {
                                setCalendarMenuNoteId(null);
                              } else {
                                setCalendarMenuNoteId(note.id);
                                setReminderMenuNoteId(null);
                                setCalendarPickDate(todayKey);
                                setCalendarPickCategory(
                                  inferCalendarCategoryFromNoteCategory(note.category)
                                );
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                              calendarOpen
                                ? 'text-[#7DE3ED] bg-[#13252D] border-[#2BB3C0]'
                                : 'text-[#D7E2E7] bg-[#090F13] border-[#24353F] hover:border-[#2BB3C0]'
                            }`}
                          >
                            <CalendarPlus className="w-3.5 h-3.5 text-[#2BB3C0]" />
                            <span>Add to Calendar</span>
                          </button>
                        )}

                        {!isDone && (
                          <button
                            type="button"
                            aria-expanded={reminderOpen}
                            onClick={() => {
                              setCalendarMenuNoteId(null);
                              setReminderMenuNoteId((prev) => (prev === note.id ? null : note.id));
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#D7E2E7] bg-[#090F13] border border-[#24353F] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Clock className="w-3.5 h-3.5 text-[#2BB3C0]" />
                            <span>{isDue ? 'Snooze Reminder' : 'Set Reminder'}</span>
                          </button>
                        )}

                        {!isDone && (
                          <div
                            className="inline-flex items-center gap-1"
                            role="group"
                            aria-label={`Set importance for ${note.title}`}
                          >
                            {PRIORITIES.map((prio) => (
                              <button
                                key={prio}
                                type="button"
                                onClick={() => onUpdateNote(note.id, { priority: prio })}
                                className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                                  getNotePriority(note) === prio
                                    ? prio === 'important'
                                      ? 'bg-[#F28C28]/20 border-[#F28C28] text-[#F28C28] font-semibold'
                                      : prio === 'low'
                                        ? 'bg-[#17232A] border-[#4E6572] text-[#C6D4DB]'
                                        : 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                                    : 'bg-[#090F13] border-[#1E2E37] text-[#6D828D] hover:text-[#E2EBEE]'
                                }`}
                              >
                                {prio === 'low' ? 'Less' : IDEA_NOTE_PRIORITY_LABELS[prio]}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateNote(note.id, {
                            status: isDone ? 'inbox' : 'implemented',
                            remindAt: isDone ? computeReminderPreset('auto_24h', nowMs) : null,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                          isDone
                            ? 'text-[#D7E2E7] bg-[#090F13] border-[#24353F] hover:border-[#2BB3C0]'
                            : 'text-[#86EFAC] bg-[#090F13] border-[#1E3B2B] hover:border-[#34D399]'
                        }`}
                      >
                        {isDone ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reopen Idea</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Mark Implemented</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Inline Attach-to-Calendar Day Picker */}
                    {calendarOpen && !isDone && onAttachNoteToCalendar && (
                      <div
                        data-testid={`note-calendar-picker-${note.id}`}
                        className="pt-3 border-t border-[#1A2830] flex flex-wrap items-center gap-2"
                      >
                        <span className="text-xs text-[#8CA0AB]">Attach to day:</span>
                        <button
                          type="button"
                          onClick={() => setCalendarPickDate(todayKey)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                            calendarPickDate === todayKey
                              ? 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                              : 'bg-[#090F13] border-[#24353F] text-[#D7E2E7] hover:border-[#2BB3C0]'
                          }`}
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalendarPickDate(tomorrowKey)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                            calendarPickDate === tomorrowKey
                              ? 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                              : 'bg-[#090F13] border-[#24353F] text-[#D7E2E7] hover:border-[#2BB3C0]'
                          }`}
                        >
                          Tomorrow
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalendarPickDate(in3DaysKey)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                            calendarPickDate === in3DaysKey
                              ? 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                              : 'bg-[#090F13] border-[#24353F] text-[#D7E2E7] hover:border-[#2BB3C0]'
                          }`}
                        >
                          +3 days
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                          <input
                            type="date"
                            aria-label="Pick calendar date to attach this note"
                            data-testid={`note-calendar-date-${note.id}`}
                            value={calendarPickDate}
                            onChange={(e) => setCalendarPickDate(e.target.value)}
                            className="px-2.5 py-1 text-xs font-mono text-[#F1F5F6] bg-[#090F13] border border-[#24353F] rounded-md focus:outline-none focus:border-[#2BB3C0]"
                          />
                          <select
                            aria-label="Calendar category"
                            value={calendarPickCategory}
                            onChange={(e) =>
                              setCalendarPickCategory(e.target.value as CalendarPlanCategory)
                            }
                            className="px-2.5 py-1 text-xs text-[#D7E2E7] bg-[#090F13] border border-[#24353F] rounded-md focus:outline-none focus:border-[#2BB3C0] cursor-pointer"
                          >
                            {CALENDAR_PLAN_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {CALENDAR_CATEGORY_META[cat].shortLabel}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            data-testid={`note-calendar-confirm-${note.id}`}
                            disabled={!calendarPickDate}
                            onClick={() => {
                              if (!calendarPickDate) return;
                              onAttachNoteToCalendar(note, calendarPickDate, calendarPickCategory);
                              setLastAttachedFeedback({ noteId: note.id, dateKey: calendarPickDate });
                              setCalendarMenuNoteId(null);
                            }}
                            className="px-3 py-1 text-xs font-semibold text-[#070B0E] bg-[#2BB3C0] hover:bg-[#4AD1DF] rounded-md cursor-pointer disabled:opacity-40 whitespace-nowrap"
                          >
                            Attach to Day
                          </button>
                        </div>
                      </div>
                    )}

                    {lastAttachedFeedback?.noteId === note.id && (
                      <div className="pt-2 border-t border-[#1A2830] flex flex-wrap items-center justify-between gap-2 text-xs text-[#6EE7B7]">
                        <span>
                          Attached to calendar on{' '}
                          <strong className="font-mono">{lastAttachedFeedback.dateKey}</strong>.
                        </span>
                        {onOpenCalendarDate && (
                          <button
                            type="button"
                            data-testid={`note-view-on-calendar-${note.id}`}
                            onClick={() => onOpenCalendarDate(lastAttachedFeedback.dateKey)}
                            className="inline-flex items-center gap-1 font-semibold text-[#2BB3C0] hover:text-[#7DE3ED] cursor-pointer"
                          >
                            <span>View on Calendar</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Inline Snooze / Reminder Picker */}
                    {reminderOpen && !isDone && (
                      <div className="pt-2 border-t border-[#1A2830] flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-[#8CA0AB] mr-1">Remind:</span>
                        {(
                          [
                            { id: '1h', label: '+1 hour' },
                            { id: '3h', label: '+3 hours' },
                            { id: 'tomorrow_9am', label: 'Tomorrow 9 AM' },
                            { id: '3d', label: '+3 days' },
                            { id: 'none', label: 'Clear reminder' },
                          ] as Array<{ id: ReminderPreset; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              onSnoozeNote(note.id, opt.id);
                              setReminderMenuNoteId(null);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-[#D7E2E7] bg-[#090F13] border border-[#24353F] hover:border-[#F28C28] hover:text-[#F28C28] rounded-md cursor-pointer whitespace-nowrap"
                          >
                            {opt.label}
                          </button>
                        ))}
                        <div className="flex items-center gap-1.5 ml-auto">
                          <input
                            type="datetime-local"
                            aria-label="Pick custom reminder time"
                            value={customEditReminder}
                            onChange={(e) => setCustomEditReminder(e.target.value)}
                            className="px-2 py-1 text-xs font-mono text-[#F1F5F6] bg-[#090F13] border border-[#24353F] rounded-md"
                          />
                          <button
                            type="button"
                            disabled={!customEditReminder}
                            onClick={() => {
                              const parsed = new Date(customEditReminder);
                              if (!Number.isNaN(parsed.getTime())) {
                                onSnoozeNote(note.id, 'none', parsed.toISOString());
                                setCustomEditReminder('');
                                setReminderMenuNoteId(null);
                              }
                            }}
                            className="px-2.5 py-1 text-xs font-semibold text-[#070B0E] bg-[#2BB3C0] hover:bg-[#4AD1DF] rounded-md cursor-pointer disabled:opacity-40"
                          >
                            Set
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
};
