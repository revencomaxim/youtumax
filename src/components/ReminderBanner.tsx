import React from 'react';
import { BellRing, ArrowRight, Clock, CheckCircle2, Layers } from 'lucide-react';
import type { IdeaNote, ReminderPreset } from '../types/script';
import { formatRelativeAge, IDEA_NOTE_CATEGORY_LABELS } from '../utils/notesUtils';
import { formatCaptureDeviceLabel } from '../utils/deviceUtils';

interface ReminderBannerProps {
  dueNotes: IdeaNote[];
  onSendToBrainstorm: (note: IdeaNote) => void;
  onSendToCarousel: (note: IdeaNote) => void;
  onSnooze: (noteId: string, preset: ReminderPreset) => void;
  onMarkImplemented: (noteId: string) => void;
  onOpenNotes: () => void;
}

export const ReminderBanner: React.FC<ReminderBannerProps> = ({
  dueNotes,
  onSendToBrainstorm,
  onSendToCarousel,
  onSnooze,
  onMarkImplemented,
  onOpenNotes,
}) => {
  if (dueNotes.length === 0) return null;

  const topNote = dueNotes[0];
  const remainingCount = dueNotes.length - 1;
  const deviceLabel = formatCaptureDeviceLabel(topNote.createdDevice);

  return (
    <section
      role="region"
      aria-label="Automatic idea reminder"
      className="bg-[#121C22] border-b border-[#F28C28]/45 px-4 sm:px-6 lg:px-8 py-3"
    >
      <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <BellRing className="w-4 h-4 text-[#F28C28] shrink-0 mt-1" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#A2B3BC]">
              <span className="font-semibold text-[#F28C28]">Idea Reminder Due</span>
              <span aria-hidden="true">·</span>
              <span>{IDEA_NOTE_CATEGORY_LABELS[topNote.category]}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Captured {formatRelativeAge(topNote.createdAt)}
              </span>
              {deviceLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#C6D4DB]">from {deviceLabel}</span>
                </>
              )}
              {remainingCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenNotes}
                    className="font-medium text-[#2BB3C0] hover:underline cursor-pointer"
                  >
                    +{remainingCount} more due
                  </button>
                </>
              )}
            </div>
            <p className="text-sm font-medium text-[#F1F5F6] truncate">{topNote.title}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onSendToBrainstorm(topNote)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#070B0E] bg-[#F28C28] hover:bg-[#FF9E3D] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Build in Brainstorm</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSendToCarousel(topNote)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#7DE3ED] bg-[#10242A] border border-[#2BB3C0]/55 hover:bg-[#153139] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5 text-[#2BB3C0]" />
            <span>Send to Carousels</span>
          </button>

          <button
            type="button"
            onClick={() => onSnooze(topNote.id, '1h')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#D7E2E7] bg-[#0D1418] border border-[#24353F] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Clock className="w-3.5 h-3.5 text-[#2BB3C0]" />
            <span>Snooze 1h</span>
          </button>

          <button
            type="button"
            onClick={() => onSnooze(topNote.id, 'tomorrow_9am')}
            className="px-2.5 py-1.5 text-xs font-medium text-[#D7E2E7] bg-[#0D1418] border border-[#24353F] hover:border-[#2BB3C0] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Tomorrow
          </button>

          <button
            type="button"
            onClick={() => onMarkImplemented(topNote.id)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#86EFAC] bg-[#0D1418] border border-[#1E3B2B] hover:border-[#34D399] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Mark Done</span>
          </button>
        </div>
      </div>
    </section>
  );
};
