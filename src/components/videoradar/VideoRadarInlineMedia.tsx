import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Film,
  Loader2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  getSafeInstagramPermalink,
  getSafeR2MediaUrl,
  type GlobalReelItem,
} from '../../types/reelsFeed';

export interface VideoRadarInlineMediaProps {
  reel: GlobalReelItem;
  safeThumb: string | null;
  isPlaying: boolean;
  isMuted: boolean;
  onTogglePlay: (shortcode: string) => void;
  onToggleMute: () => void;
  onAutoPause: (shortcode: string) => void;
  onOpenDetails: (reel: GlobalReelItem) => void;
  onThumbError: (shortcode: string) => void;
  scrollRootRef?: React.RefObject<HTMLElement | null>;
  topLeftOverlay?: React.ReactNode;
  topRightOverlay?: React.ReactNode;
}

/**
 * Phone-fit inline VideoRadar media frame.
 * - Defaults to crisp thumbnail poster image (never a blank black box on iOS Safari).
 * - Tapping the media area toggles inline playback right on the feed (playsInline, no fullscreen hijack).
 * - Shows a compact mute/unmute pill + thin bottom progress bar while playing.
 * - Auto-pauses via IntersectionObserver when scrolled completely out of view.
 */
export const VideoRadarInlineMedia: React.FC<VideoRadarInlineMediaProps> = ({
  reel,
  safeThumb,
  isPlaying,
  isMuted,
  onTogglePlay,
  onToggleMute,
  onAutoPause,
  onOpenDetails,
  onThumbError,
  scrollRootRef,
  topLeftOverlay,
  topRightOverlay,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isBuffering, setIsBuffering] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [attemptedFreshRetry, setAttemptedFreshRetry] = useState(false);
  const [freshStreamSrc, setFreshStreamSrc] = useState<string | null>(null);
  const [streamFailed, setStreamFailed] = useState(false);

  const cachedR2VideoUrl = reel.video_cached ? getSafeR2MediaUrl(reel.video_r2_url) : null;
  const hasPlayableSource = Boolean(
    cachedR2VideoUrl || (reel.shortcode && reel.shortcode.trim().length > 0)
  );
  const videoSrc =
    freshStreamSrc ||
    cachedR2VideoUrl ||
    (reel.shortcode ? `/api/reels/${encodeURIComponent(reel.shortcode)}/stream` : '');
  const safePermalink = getSafeInstagramPermalink(reel.permalink, reel.shortcode);

  // Reset per-playback transient state when playback stops or reel changes
  useEffect(() => {
    if (!isPlaying) {
      setIsBuffering(false);
      setHasVideoFrame(false);
      setProgressPct(0);
    } else {
      setIsBuffering(true);
    }
  }, [isPlaying, reel.shortcode]);

  // Keep muted property synchronized and ensure iOS webkit-playsinline attribute is present
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = isMuted;
    vid.setAttribute('playsinline', 'true');
    vid.setAttribute('webkit-playsinline', 'true');
  }, [isMuted, isPlaying, videoSrc]);

  // Trigger play() explicitly when mounted in playing state
  useEffect(() => {
    if (!isPlaying) return;
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = isMuted;
    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Fallback: ensure muted and retry once for strict mobile autoplay policies
        if (!vid.muted) {
          vid.muted = true;
          void vid.play().catch(() => {
            setIsBuffering(false);
          });
        } else {
          setIsBuffering(false);
        }
      });
    }
  }, [isPlaying, videoSrc, isMuted]);

  // Auto-pause cleanly when the playing card scrolls completely out of view
  useEffect(() => {
    if (!isPlaying) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const rootEl =
      scrollRootRef?.current ||
      (typeof document !== 'undefined'
        ? document.querySelector<HTMLElement>('[data-workspace-scroll-container="true"]')
        : null) ||
      null;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.05) {
            onAutoPause(reel.shortcode);
          }
        }
      },
      { root: rootEl, threshold: [0, 0.05] }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [isPlaying, onAutoPause, reel.shortcode, scrollRootRef]);

  const handleMediaAreaClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!hasPlayableSource) {
      onOpenDetails(reel);
      return;
    }
    if (streamFailed) {
      // Allow retrying inline playback on tap, or user can tap Instagram fallback
      setStreamFailed(false);
      setAttemptedFreshRetry(false);
      setFreshStreamSrc(null);
    }
    onTogglePlay(reel.shortcode);
  };

  const handleVideoError = () => {
    if (!attemptedFreshRetry && reel.shortcode) {
      setAttemptedFreshRetry(true);
      setFreshStreamSrc(
        `/api/reels/${encodeURIComponent(reel.shortcode)}/stream?fresh=1&t=${Date.now()}`
      );
      setIsBuffering(true);
      return;
    }
    setIsBuffering(false);
    setHasVideoFrame(false);
    setStreamFailed(true);
    onAutoPause(reel.shortcode);
  };

  return (
    <div
      ref={containerRef}
      data-testid={`reel-media-area-${reel.shortcode}`}
      onClick={handleMediaAreaClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          if (!hasPlayableSource) {
            onOpenDetails(reel);
            return;
          }
          onTogglePlay(reel.shortcode);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={isPlaying ? `Pause ${reel.title}` : `Play ${reel.title} inline`}
      className="relative w-full h-[42dvh] max-h-[360px] sm:h-auto sm:max-h-none sm:aspect-[9/16] bg-[#07090C] overflow-hidden cursor-pointer select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#E89D3C]"
    >
      {/* Default Thumbnail Poster (stays visible underneath until video paints first frame) */}
      {safeThumb ? (
        <img
          src={safeThumb}
          alt={reel.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => onThumbError(reel.shortcode)}
          className={`w-full h-full object-contain sm:object-cover bg-[#07090C] transition-opacity duration-200 ${
            isPlaying && hasVideoFrame ? 'opacity-0' : 'opacity-100'
          }`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#161D26] via-[#10151C] to-[#07090C] px-4 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#222B35] bg-[#13181E]/90">
            <Film className="h-5 w-5 text-[#8D99A6]" />
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#5B6773]">
            @{reel.creator_handle}
          </span>
        </div>
      )}

      {/* Inline HTML5 Video Player (mounted strictly on tap so iOS Safari never shows a blank box) */}
      {isPlaying && hasPlayableSource && !streamFailed && (
        <video
          ref={videoRef}
          key={videoSrc}
          src={videoSrc}
          poster={safeThumb || undefined}
          playsInline
          autoPlay
          loop
          muted={isMuted}
          preload="metadata"
          onLoadStart={() => setIsBuffering(true)}
          onWaiting={() => setIsBuffering(true)}
          onLoadedData={() => {
            setIsBuffering(false);
            setHasVideoFrame(true);
          }}
          onCanPlay={() => {
            setIsBuffering(false);
            setHasVideoFrame(true);
          }}
          onPlaying={() => {
            setIsBuffering(false);
            setHasVideoFrame(true);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (el.duration && Number.isFinite(el.duration) && el.duration > 0) {
              setProgressPct(Math.min(100, Math.max(0, (el.currentTime / el.duration) * 100)));
            }
          }}
          onError={handleVideoError}
          className={`absolute inset-0 w-full h-full object-contain sm:object-cover bg-[#07090C] transition-opacity duration-150 ${
            hasVideoFrame ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle top & bottom gradient scrims for legible overlays */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/55 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent"
      />

      {/* Top-Left Overlay (Outlier pill + NEW badge) */}
      {topLeftOverlay && (
        <div
          className="absolute top-2.5 left-2.5 flex items-center gap-1.5 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {topLeftOverlay}
        </div>
      )}

      {/* Top-Right Overlay (Quick icons) */}
      {topRightOverlay && (
        <div
          className="absolute top-2.5 right-2.5 flex items-center gap-1 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {topRightOverlay}
        </div>
      )}

      {/* Center Play Overlay (when not playing) */}
      {!isPlaying && !streamFailed && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-auto w-12 h-12 rounded-full bg-[#0B0D10]/75 border border-white/20 group-hover:border-[#E89D3C] backdrop-blur-sm text-[#F8FAFC] flex items-center justify-center shadow-lg transition-all duration-150"
        >
          <Play className="w-4 h-4 fill-[#F8FAFC] translate-x-[1px]" />
        </span>
      )}

      {/* Buffering Indicator while loading inline stream */}
      {isPlaying && isBuffering && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0B0D10]/80 border border-white/15 backdrop-blur-sm shadow-lg">
            <Loader2 className="h-5 w-5 animate-spin text-[#F59E0B]" />
          </div>
        </div>
      )}

      {/* Graceful fallback pill if stream cannot play inline */}
      {streamFailed && (
        <div
          className="absolute bottom-3 inset-x-3 z-20 flex items-center justify-between gap-2 rounded-lg bg-[#0B0D10]/90 border border-white/15 px-2.5 py-1.5 backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="text-[11px] text-[#D4D4D8] truncate">
            Inline stream unavailable
          </span>
          <a
            href={safePermalink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#F59E0B] hover:underline whitespace-nowrap shrink-0"
          >
            <span>Open on Instagram</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}

      {/* Active Playback Controls: Pause indicator + Compact Mute/Unmute Toggle Pill */}
      {isPlaying && !streamFailed && (
        <>
          <div className="pointer-events-none absolute bottom-3 left-2.5 z-20 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#0B0D10]/75 border border-white/15 backdrop-blur-md text-[10px] font-mono text-[#F8FAFC]">
            <Pause className="w-2.5 h-2.5 text-[#F59E0B]" />
            <span>Playing</span>
          </div>

          <button
            type="button"
            data-testid={`reel-mute-toggle-${reel.shortcode}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute();
            }}
            aria-label={isMuted ? 'Unmute video' : 'Mute video'}
            className="absolute bottom-2.5 right-2.5 z-20 inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-full bg-[#0B0D10]/85 hover:bg-[#111419] border border-white/20 backdrop-blur-md text-[11px] font-medium text-[#F8FAFC] cursor-pointer transition-colors"
          >
            {isMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5 text-[#A1A1AA]" />
                <span>Muted</span>
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span>Sound</span>
              </>
            )}
          </button>

          {/* Thin Progress Bar along Bottom Edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/15 z-20"
          >
            <div
              className="h-full bg-[#F59E0B] transition-[width] duration-150 ease-linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </>
      )}
    </div>
  );
};
