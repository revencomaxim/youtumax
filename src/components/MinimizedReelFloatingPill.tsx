import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, X } from 'lucide-react';
import {
  clearMinimizedVideoDetails,
  restoreMinimizedVideoDetails,
  useMinimizedReelModalSnapshot,
} from '../utils/minimizedReelModalStore';
import { getSafeR2MediaUrl, getSafeStreamProxyUrl } from '../types/reelsFeed';

export const MinimizedReelFloatingPill: React.FC = () => {
  const snapshot = useMinimizedReelModalSnapshot();
  const [thumbFailed, setThumbFailed] = useState(false);

  if (!snapshot || typeof document === 'undefined') return null;

  const { reel } = snapshot;
  const thumbUrl =
    getSafeR2MediaUrl(reel.thumb_r2_url) ||
    getSafeStreamProxyUrl(reel.thumb_proxy_url) ||
    `/api/reels/${encodeURIComponent(reel.shortcode)}/thumb`;
  const cleanHandle = (reel.creator_handle || '').replace(/^@+/, '') || 'reel';
  const shortTitle = (reel.title || '').trim();

  const pillNode = (
    <div
      data-testid="minimized-reel-floating-pill"
      className="fixed left-1/2 -translate-x-1/2 bottom-[calc(80px+env(safe-area-inset-bottom))] md:left-auto md:right-6 md:translate-x-0 md:bottom-6 z-[45] max-w-[calc(100vw-24px)] sm:max-w-[340px]"
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`Restore Video Details for @${cleanHandle}`}
        onClick={() => {
          setThumbFailed(false);
          restoreMinimizedVideoDetails();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setThumbFailed(false);
            restoreMinimizedVideoDetails();
          }
        }}
        className="bg-[#111419]/95 backdrop-blur-md border border-[#F59E0B]/35 rounded-full shadow-2xl pl-2 pr-1.5 py-1.5 flex items-center gap-2 cursor-pointer hover:border-[#F59E0B]/70 active:scale-[0.98] transition-all"
      >
        <span
          aria-hidden="true"
          className="w-6 h-6 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 flex items-center justify-center shrink-0"
        >
          <ArrowUp className="w-3.5 h-3.5 text-[#F59E0B]" />
        </span>

        {thumbUrl && !thumbFailed && (
          <img
            src={thumbUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setThumbFailed(true)}
            className="w-5 h-5 rounded-full object-cover shrink-0 border border-white/15 bg-[#07090C]"
          />
        )}

        <div className="min-w-0 flex-1 pr-0.5">
          <p className="text-xs font-medium text-[#F8FAFC] truncate leading-tight">
            @{cleanHandle}
            {shortTitle ? (
              <span className="text-[#8D99A6] font-normal"> · {shortTitle}</span>
            ) : null}
          </p>
        </div>

        <button
          type="button"
          data-testid="dismiss-minimized-reel-pill-btn"
          aria-label="Dismiss minimized video details"
          onClick={(e) => {
            e.stopPropagation();
            setThumbFailed(false);
            clearMinimizedVideoDetails();
          }}
          className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[#8D99A6] hover:text-[#F8FAFC] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return createPortal(pillNode, document.body);
};
