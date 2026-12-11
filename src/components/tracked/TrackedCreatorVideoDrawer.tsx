import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Film,
  Loader2,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatCompactMetric,
  formatOutlierMultiplier,
  formatRelativeReelAge,
  getSafeInstagramPermalink,
  getSafeR2MediaUrl,
  isTrendOnlyOutlier,
  type GlobalCreatorItem,
  type GlobalReelItem,
} from '../../types/reelsFeed';
import {
  getCreatorInitials,
  getReelPlayableVideoUrl,
  getReelThumbnailUrl,
} from '../../utils/trackedChannelsUtils';

export interface TrackedCreatorVideoDrawerProps {
  open: boolean;
  reel: GlobalReelItem | null;
  creator?: GlobalCreatorItem | null;
  creatorReels: GlobalReelItem[];
  onSelectReel: (reel: GlobalReelItem) => void;
  onClose: () => void;
  onToggleSaveVault: (reel: GlobalReelItem) => void | Promise<void>;
  isSavingVault?: boolean;
  onAdaptInStudio?: (reel: GlobalReelItem) => void;
}

export const TrackedCreatorVideoDrawer: React.FC<TrackedCreatorVideoDrawerProps> = ({
  open,
  reel,
  creator,
  creatorReels,
  onSelectReel,
  onClose,
  onToggleSaveVault,
  isSavingVault = false,
  onAdaptInStudio,
}) => {
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [freshRetryNonce, setFreshRetryNonce] = useState<number | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [failedThumbCodes, setFailedThumbCodes] = useState<Record<string, boolean>>({});
  const [avatarFailed, setAvatarFailed] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const lastReelRef = useRef<GlobalReelItem | null>(reel);

  if (reel) {
    lastReelRef.current = reel;
  }
  const activeReel = reel || lastReelRef.current;

  // Smooth slide-in/out lifecycle
  useEffect(() => {
    if (open && reel) {
      setRendered(true);
      const raf = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setEntered(true));
      });
      return () => window.cancelAnimationFrame(raf);
    }
    setEntered(false);
    const vid = videoRef.current;
    if (vid) {
      vid.pause();
    }
    const timer = window.setTimeout(() => setRendered(false), 210);
    return () => window.clearTimeout(timer);
  }, [open, reel]);

  // Body scroll lock with guaranteed restore
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Reset per-reel playback and caption state cleanly on Reel switch
  useEffect(() => {
    const vid = videoRef.current;
    if (vid) {
      vid.pause();
      try {
        vid.currentTime = 0;
      } catch {
        // ignore seek error before metadata loads
      }
    }
    setFreshRetryNonce(null);
    setVideoFailed(false);
    setCaptionExpanded(false);
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [activeReel?.shortcode]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [creator?.handle, creator?.avatar_r2_url]);

  // Ensure iOS Safari webkit-playsinline attribute is attached to the <video> element
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.setAttribute('playsinline', 'true');
    vid.setAttribute('webkit-playsinline', 'true');
  }, [activeReel?.shortcode, freshRetryNonce, rendered]);

  const thumbUrl = useMemo(
    () => (activeReel ? getReelThumbnailUrl(activeReel) : null),
    [activeReel]
  );
  const videoUrl = useMemo(
    () => (activeReel ? getReelPlayableVideoUrl(activeReel, freshRetryNonce) : null),
    [activeReel, freshRetryNonce]
  );

  if (!rendered || !activeReel || typeof document === 'undefined') {
    return null;
  }

  const safePermalink = getSafeInstagramPermalink(activeReel.permalink, activeReel.shortcode);
  const safeAvatarUrl = !avatarFailed ? getSafeR2MediaUrl(creator?.avatar_r2_url) : null;
  const handleLabel = (creator?.handle || activeReel.creator_handle || 'creator').replace(/^@+/, '');
  const hasOutlier = !isTrendOnlyOutlier(activeReel.outlier_score);
  const isStrongOutlier = hasOutlier && (activeReel.outlier_score ?? 0) >= 2;
  const ageLabel = formatRelativeReelAge(activeReel.posted_at || activeReel.last_stats_refresh_at);

  const rawTitle = (activeReel.title || '').trim();
  const rawCaption = (activeReel.caption || '').trim();
  const captionBody =
    rawCaption && rawCaption.toLowerCase() !== rawTitle.toLowerCase() ? rawCaption : '';
  const showExpandToggle = captionBody.length > 200;
  const visibleCaption =
    showExpandToggle && !captionExpanded ? `${captionBody.slice(0, 200).trimEnd()}…` : captionBody;

  const handleVideoError = () => {
    if (!freshRetryNonce && activeReel.shortcode) {
      setFreshRetryNonce(Date.now());
      return;
    }
    setVideoFailed(true);
  };

  const handleAdaptClick = () => {
    const vid = videoRef.current;
    if (vid) vid.pause();
    onAdaptInStudio?.(activeReel);
    onClose();
  };

  const drawerContent = (
    <div
      data-testid="tracked-creator-video-drawer-backdrop"
      className={`fixed inset-0 z-[90] flex justify-end transition-opacity duration-200 motion-reduce:transition-none ${
        entered ? 'bg-black/75 backdrop-blur-sm opacity-100' : 'bg-black/0 opacity-0 pointer-events-none'
      }`}
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Reel by @${handleLabel}`}
        data-testid="tracked-creator-video-drawer"
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:w-[440px] md:w-[480px] h-[100dvh] bg-[#111419] border-l border-white/[0.08] flex flex-col overflow-hidden shadow-2xl transform transition-transform duration-200 ease-out motion-reduce:transition-none ${
          entered ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Sticky Drawer Header */}
        <header className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#111419]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-full border border-white/[0.1] bg-[#0B0D10] overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-mono font-semibold text-[#F8FAFC]">
              {safeAvatarUrl ? (
                <img
                  src={safeAvatarUrl}
                  alt={`@${handleLabel}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span>{getCreatorInitials(handleLabel, creator?.full_name)}</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-[#F8FAFC] truncate">@{handleLabel}</div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#A1A1AA] truncate">
                <span className={isStrongOutlier ? 'text-[#F59E0B] font-semibold' : ''}>
                  {formatOutlierMultiplier(activeReel.outlier_score)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{ageLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={safePermalink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open @${handleLabel} Reel on Instagram`}
              title="Open on Instagram"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2] transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close video drawer"
              data-testid="tracked-drawer-close-btn"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#0B0D10] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.2] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div
          ref={scrollBodyRef}
          style={{ WebkitOverflowScrolling: 'touch' }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4 space-y-4"
        >
          {/* Inline Video Frame */}
          <div className="w-full h-[38dvh] max-h-[360px] sm:h-[400px] bg-[#07090C] rounded-xl overflow-hidden border border-white/[0.08] relative flex items-center justify-center">
            {videoUrl && !videoFailed ? (
              <video
                key={`${activeReel.shortcode}-${freshRetryNonce || 'base'}`}
                ref={videoRef}
                src={videoUrl}
                poster={thumbUrl && !failedThumbCodes[activeReel.shortcode] ? thumbUrl : undefined}
                playsInline
                controls
                preload="metadata"
                onError={handleVideoError}
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <div className="relative w-full h-full flex flex-col items-center justify-center">
                {thumbUrl && !failedThumbCodes[activeReel.shortcode] ? (
                  <img
                    src={thumbUrl}
                    alt={rawTitle || `@${handleLabel} Reel`}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedThumbCodes((prev) => ({ ...prev, [activeReel.shortcode]: true }))
                    }
                    className="w-full h-full object-contain opacity-65"
                  />
                ) : (
                  <Film className="w-10 h-10 text-[#52525B]" />
                )}
                <div className="absolute inset-0 bg-black/45 flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                  <p className="text-xs text-[#D4D4D8] max-w-[240px]">
                    Direct stream unavailable for this Reel. Watch the original post on Instagram.
                  </p>
                  <a
                    href={safePermalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open on Instagram</span>
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Compact 1-Row Stats Strip */}
          <div className="grid grid-cols-4 gap-2 rounded-xl border border-white/[0.08] bg-[#0B0D10] p-2.5">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-[#71717A]">Views</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-[#F8FAFC] truncate mt-0.5">
                {formatCompactMetric(activeReel.views)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-[#71717A]">Likes</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-[#F8FAFC] truncate mt-0.5">
                {formatCompactMetric(activeReel.likes)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-[#71717A]">Comments</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-[#F8FAFC] truncate mt-0.5">
                {formatCompactMetric(activeReel.comments)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-[#71717A]">Outlier</div>
              <div
                className={`text-sm font-mono tabular-nums font-semibold truncate mt-0.5 ${
                  isStrongOutlier ? 'text-[#F59E0B]' : 'text-[#F8FAFC]'
                }`}
              >
                {formatOutlierMultiplier(activeReel.outlier_score)}
              </div>
            </div>
          </div>

          {/* Caption / Hook Preview */}
          {(rawTitle || visibleCaption) && (
            <div className="space-y-1.5">
              {rawTitle && (
                <h3 className="text-sm font-semibold text-[#F8FAFC] leading-snug">{rawTitle}</h3>
              )}
              {visibleCaption && (
                <p className="text-xs text-[#A1A1AA] leading-relaxed whitespace-pre-line break-words">
                  {visibleCaption}
                </p>
              )}
              {showExpandToggle && (
                <button
                  type="button"
                  onClick={() => setCaptionExpanded((prev) => !prev)}
                  className="text-xs font-medium text-[#F59E0B] hover:text-amber-300 cursor-pointer"
                >
                  {captionExpanded ? 'Show less' : 'Read full caption'}
                </button>
              )}
            </div>
          )}

          {/* More from @creator Recent Reels Switcher */}
          {creatorReels.length > 1 && (
            <section className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#D4D4D8] truncate">
                  More from @{handleLabel}
                </h4>
                <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
                  {creatorReels.length} Reels
                </span>
              </div>

              <div
                data-testid="tracked-drawer-reel-switcher"
                className="flex items-center gap-2 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] pb-1"
              >
                {creatorReels.map((candidate) => {
                  const isCurrent = candidate.shortcode === activeReel.shortcode;
                  const candThumb = getReelThumbnailUrl(candidate);
                  const candThumbFailed = Boolean(failedThumbCodes[candidate.shortcode]);
                  return (
                    <button
                      key={candidate.shortcode}
                      type="button"
                      data-testid={`tracked-drawer-switch-${candidate.shortcode}`}
                      aria-label={`Switch to Reel ${candidate.title || candidate.shortcode}`}
                      aria-pressed={isCurrent}
                      onClick={() => {
                        if (!isCurrent) onSelectReel(candidate);
                      }}
                      className={`w-14 shrink-0 aspect-[9/16] relative rounded-md overflow-hidden bg-[#07090C] border cursor-pointer transition-all ${
                        isCurrent
                          ? 'ring-2 ring-[#F59E0B] border-[#F59E0B]'
                          : 'border-white/[0.1] opacity-80 hover:opacity-100 hover:border-white/[0.25]'
                      }`}
                    >
                      {candThumb && !candThumbFailed ? (
                        <img
                          src={candThumb}
                          alt=""
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={() =>
                            setFailedThumbCodes((prev) => ({
                              ...prev,
                              [candidate.shortcode]: true,
                            }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#52525B]">
                          <Play className="w-3.5 h-3.5" />
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent px-1 pb-0.5 pt-3">
                        <div className="text-[9px] font-mono tabular-nums text-[#F8FAFC] truncate text-center">
                          {formatCompactMetric(candidate.views)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Sticky Bottom Action Bar (iOS Home Indicator Safe) */}
        <footer className="shrink-0 px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] border-t border-white/[0.08] bg-[#111419] flex items-center gap-2">
          <button
            type="button"
            disabled={isSavingVault}
            data-testid="tracked-drawer-save-vault-btn"
            onClick={() => void onToggleSaveVault(activeReel)}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors disabled:opacity-60 ${
              activeReel.vault_saved
                ? 'border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#F59E0B]'
                : 'border-white/[0.1] bg-[#0B0D10] text-[#F8FAFC] hover:border-[#F59E0B]/45'
            }`}
          >
            {isSavingVault ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : activeReel.vault_saved ? (
              <BookmarkCheck className="w-4 h-4 shrink-0" />
            ) : (
              <Bookmark className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">{activeReel.vault_saved ? 'Saved in Vault' : 'Save to Vault'}</span>
          </button>

          {onAdaptInStudio && (
            <button
              type="button"
              data-testid="tracked-drawer-adapt-studio-btn"
              onClick={handleAdaptClick}
              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B0D10] text-xs font-semibold cursor-pointer transition-colors"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="truncate">Adapt in Studio</span>
            </button>
          )}
        </footer>
      </aside>
    </div>
  );

  return createPortal(drawerContent, document.body);
};
