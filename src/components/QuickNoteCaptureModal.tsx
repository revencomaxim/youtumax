import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bell, X, Check, Mic, Loader2, AlertCircle, Hash } from 'lucide-react';
import type {
  IdeaNoteCategory,
  IdeaNotePriority,
  NoteCaptureDevice,
  ReminderPreset,
} from '../types/script';
import {
  computeReminderPreset,
  generateNoteHashtags,
  IDEA_NOTE_CATEGORY_LABELS,
  IDEA_NOTE_PRIORITY_LABELS,
} from '../utils/notesUtils';
import { formatCaptureDeviceLabel } from '../utils/deviceUtils';
import { DictationStatus, mergeTranscriptText } from '../utils/dictationUtils';
import { VoiceDictationButton } from './VoiceDictationButton';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { LAYER_CLASS } from '../utils/layerScale';
import { OverlayPortal } from './OverlayPortal';

interface QuickNoteCaptureModalProps {
  open: boolean;
  activeCaptureDevice?: NoteCaptureDevice;
  autoTagEnabled?: boolean;
  onToggleAutoTag?: (nextEnabled: boolean) => void;
  creatorNiche?: string;
  onClose: () => void;
  onSaveNote: (payload: {
    title?: string;
    content: string;
    category: IdeaNoteCategory;
    priority?: IdeaNotePriority;
    remindAt: string | null;
    pinned?: boolean;
    hashtags?: string[];
  }) => void;
}

const CATEGORIES: IdeaNoteCategory[] = ['film-idea', 'hook', 'b-roll', 'gear-edit', 'spark'];
const PRIORITIES: IdeaNotePriority[] = ['important', 'normal', 'low'];

const REMINDER_OPTIONS: Array<{ id: ReminderPreset | 'custom'; label: string }> = [
  { id: 'auto_24h', label: 'Auto (24h)' },
  { id: '1h', label: 'In 1 hour' },
  { id: '3h', label: 'In 3 hours' },
  { id: 'tomorrow_9am', label: 'Tomorrow 9 AM' },
  { id: '3d', label: 'In 3 days' },
  { id: 'custom', label: 'Pick time' },
  { id: 'none', label: 'No reminder' },
];

export const QuickNoteCaptureModal: React.FC<QuickNoteCaptureModalProps> = ({
  open,
  activeCaptureDevice,
  autoTagEnabled = true,
  onToggleAutoTag,
  creatorNiche = '',
  onClose,
  onSaveNote,
}) => {
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<IdeaNoteCategory>('film-idea');
  const [priority, setPriority] = useState<IdeaNotePriority>('normal');
  const [reminderChoice, setReminderChoice] = useState<ReminderPreset | 'custom'>('auto_24h');
  const [customDateTime, setCustomDateTime] = useState('');
  const [dictationStatus, setDictationStatus] = useState<DictationStatus>('idle');
  const [dictationError, setDictationError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const previewTags = useMemo(() => {
    if (!autoTagEnabled || !content.trim()) return [];
    return generateNoteHashtags({
      content,
      category,
      niche: creatorNiche,
    });
  }, [autoTagEnabled, content, category, creatorNiche]);

  useEffect(() => {
    if (open) {
      setValidationError(null);
      setDictationError(null);
      setDictationStatus('idle');
      window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.max(104, Math.min(260, el.scrollHeight));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > 260 ? 'auto' : 'hidden';
  }, [content, open]);

  if (!open) return null;

  const handleSave = () => {
    const trimmed = content.trim();
    if (!trimmed) {
      setValidationError('Drop at least a few words—or hit Dictate to speak your idea.');
      textareaRef.current?.focus();
      return;
    }

    let remindAt: string | null = null;
    if (reminderChoice === 'custom') {
      if (!customDateTime) {
        setValidationError('Pick a reminder date and time, or choose a quick preset.');
        return;
      }
      const parsed = new Date(customDateTime);
      if (Number.isNaN(parsed.getTime())) {
        setValidationError('Enter a valid reminder date and time.');
        return;
      }
      remindAt = parsed.toISOString();
    } else {
      remindAt = computeReminderPreset(reminderChoice);
    }

    onSaveNote({
      content: trimmed,
      category,
      priority,
      remindAt,
    });

    setContent('');
    setCategory('film-idea');
    setPriority('normal');
    setReminderChoice('auto_24h');
    setCustomDateTime('');
    setValidationError(null);
    onClose();
  };

  return (
    <OverlayPortal tier="MODAL_DIALOG" overlayId="quick-note-capture-modal" onForceClose={onClose} lockScroll>
    <div
      className={`fixed inset-0 ${LAYER_CLASS.MODAL_DIALOG} flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4`}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-note-modal-title"
        className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto bg-[#111419] border border-white/[0.08] rounded-t-2xl sm:rounded-xl p-5 sm:p-6 pb-[max(20px,env(safe-area-inset-bottom))] sm:pb-6 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto -mt-1 mb-1 sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="quick-note-modal-title"
              className="font-display text-2xl font-bold text-[#F1F5F6] leading-tight"
            >
              Quick Idea Capture
            </h2>
            <p className="text-xs text-[#8CA0AB] mt-0.5">
              Dump the spark before it slips. Auto-reminds you later
              {formatCaptureDeviceLabel(activeCaptureDevice)
                ? ` · Saving from ${formatCaptureDeviceLabel(activeCaptureDevice)}`
                : '.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close quick note capture"
            onClick={onClose}
            className="p-2 text-[#8CA0AB] hover:text-[#F1F5F6] rounded-md cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main zero-friction textarea + Voice Dictation */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="quick-note-textarea" className="text-xs font-medium text-[#A2B3BC]">
              What&apos;s the idea?
            </label>
            <VoiceDictationButton
              label="Dictate"
              compact
              hideInlineError
              onStatusChange={(nextStatus, detail) => {
                setDictationStatus(nextStatus);
                if (nextStatus === 'error') {
                  setDictationError(detail || 'Microphone error.');
                } else if (nextStatus !== 'idle') {
                  setDictationError(null);
                }
              }}
              onTranscript={(text) => {
                setContent((prev) => mergeTranscriptText(prev, text));
                setValidationError(null);
              }}
            />
          </div>

          {dictationStatus === 'listening' && (
            <div
              role="status"
              className="flex items-center gap-2 px-3 py-2 text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/35 rounded-md"
            >
              <Mic className="w-3.5 h-3.5 shrink-0 text-[#F87171]" />
              <span>Listening... speak your idea, then tap stop to transcribe.</span>
            </div>
          )}

          {dictationStatus === 'transcribing' && (
            <div
              role="status"
              className="flex items-center gap-2 px-3 py-2 text-xs text-[#7DE3ED] bg-[#2BB3C0]/10 border border-[#2BB3C0]/35 rounded-md"
            >
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[#2BB3C0]" />
              <span>Transcribing your voice note...</span>
            </div>
          )}

          {dictationError && (
            <div
              role="alert"
              className="flex items-start gap-2 px-3 py-2 text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/35 rounded-md"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F87171]" />
              <span className="flex-1">{dictationError}</span>
            </div>
          )}

          <AutoResizeTextarea
            ref={textareaRef}
            id="quick-note-textarea"
            rows={4}
            minHeight={108}
            maxHeight={360}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (validationError) setValidationError(null);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSave();
              }
            }}
            placeholder="Example: Film a 30s contrarian breakdown showing the #1 mistake beginners in my niche make..."
            className={`w-full px-3.5 py-3 text-base sm:text-sm text-[#F1F5F6] placeholder:text-[#5B707B] bg-[#090F13] border rounded-md leading-relaxed focus:outline-none transition-colors ${
              dictationStatus === 'listening'
                ? 'border-[#EF4444]/60'
                : dictationStatus === 'transcribing'
                  ? 'border-[#2BB3C0]/60'
                  : 'border-[#24353F] focus:border-[#2BB3C0]'
            }`}
          />
        </div>

        {/* 1-tap Category selector */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[#8CA0AB]">Category</span>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  category === cat
                    ? 'bg-[#172832] border-[#2BB3C0] text-[#F1F5F6]'
                    : 'bg-[#090F13] border-[#1E2E37] text-[#8CA0AB] hover:text-[#F1F5F6]'
                }`}
              >
                {IDEA_NOTE_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        </div>

        {/* 1-tap Importance selector */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[#8CA0AB]">Importance</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Note importance">
            {PRIORITIES.map((prio) => (
              <button
                key={prio}
                type="button"
                onClick={() => setPriority(prio)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  priority === prio
                    ? prio === 'important'
                      ? 'bg-[#F28C28]/20 border-[#F28C28] text-[#F28C28] font-semibold'
                      : prio === 'low'
                        ? 'bg-[#17232A] border-[#4E6572] text-[#C6D4DB]'
                        : 'bg-[#12242C] border-[#2BB3C0] text-[#7DE3ED]'
                    : 'bg-[#090F13] border-[#1E2E37] text-[#8CA0AB] hover:text-[#F1F5F6]'
                }`}
              >
                {IDEA_NOTE_PRIORITY_LABELS[prio]}
              </button>
            ))}
          </div>
        </div>

        {/* 1-tap Automatic Reminder Presets */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#8CA0AB]">
            <Bell className="w-3.5 h-3.5 text-[#F28C28]" />
            <span>Remind me automatically</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REMINDER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setReminderChoice(opt.id);
                  setValidationError(null);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  reminderChoice === opt.id
                    ? 'bg-[#F28C28] border-[#F28C28] text-[#070B0E] font-semibold'
                    : 'bg-[#090F13] border-[#1E2E37] text-[#A2B3BC] hover:border-[#2BB3C0] hover:text-[#F1F5F6]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {reminderChoice === 'custom' && (
            <input
              type="datetime-local"
              aria-label="Custom reminder date and time"
              value={customDateTime}
              onChange={(e) => setCustomDateTime(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-base sm:text-sm font-mono text-[#F1F5F6] bg-[#0B0D10] border border-white/[0.1] rounded-md focus:outline-none focus:border-amber-500/70"
            />
          )}
        </div>

        {previewTags.length > 0 && (
          <div
            data-testid="quick-note-tag-preview"
            className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-[#090F13] border border-[#1E2E37] rounded-md"
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#2BB3C0] mr-1">
              <Hash className="w-3 h-3" aria-hidden="true" />
              <span>Auto-tags:</span>
            </span>
            {previewTags.map((tag) => (
              <span
                key={tag}
                className="text-[11px] font-mono text-[#7DE3ED]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {validationError && (
          <p role="alert" className="text-xs text-[#FCA5A5]">
            {validationError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A2830]">
          <div className="flex items-center gap-2.5">
            {onToggleAutoTag && (
              <button
                type="button"
                data-testid="quick-note-autotag-toggle"
                aria-pressed={autoTagEnabled}
                onClick={() => onToggleAutoTag(!autoTagEnabled)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  autoTagEnabled
                    ? 'bg-[#10242A] border-[#2BB3C0]/60 text-[#7DE3ED]'
                    : 'bg-[#090F13] border-[#24353F] text-[#8CA0AB] hover:text-[#F1F5F6]'
                }`}
              >
                <Hash className="w-3 h-3 text-[#2BB3C0]" aria-hidden="true" />
                <span>{autoTagEnabled ? 'Auto-Tag: On' : 'Auto-Tag: Off'}</span>
              </button>
            )}
            <span className="hidden sm:inline text-[11px] font-mono text-[#6D828D]">
              ⌘/Ctrl + Enter to save
            </span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-[#A2B3BC] hover:text-[#F1F5F6] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-[#070B0E] bg-[#F28C28] hover:bg-[#FF9E3D] rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              Save Idea
            </button>
          </div>
        </div>
      </div>
    </div>
    </OverlayPortal>
  );
};
