import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  ArrowUpRight,
} from 'lucide-react';

interface HowToUseGuideProps {
  isAuthenticated: boolean;
  onGoLogin: () => void;
  onGoRegister: () => void;
  onGoDashboard: () => void;
}

interface WalkthroughSlide {
  num: string;
  title: string;
  timeLabel: string;
  startSec: number;
  endSec: number;
  summary: string;
  imageSrc: string;
}

const WALKTHROUGH_SLIDES: WalkthroughSlide[] = [
  {
    num: '01',
    title: 'Register Account & Upload IFC',
    timeLabel: '00:00',
    startSec: 0,
    endSec: 6,
    summary: 'Create an account, start a coordination project, and upload .ifc or .ifczip files.',
    imageSrc: '/assets/walkthrough_step_1.jpg',
  },
  {
    num: '02',
    title: 'Classify MEP Systems & Tolerance',
    timeLabel: '00:06',
    startSec: 6,
    endSec: 12,
    summary: 'Elements are grouped into Mechanical, Electrical, Plumbing, and Structural layers.',
    imageSrc: '/assets/walkthrough_step_2.jpg',
  },
  {
    num: '03',
    title: 'Inspect Clashes in 3D Viewport',
    timeLabel: '00:12',
    startSec: 12,
    endSec: 18,
    summary: 'Orbit the building model and isolate overlapping AABB element pairs.',
    imageSrc: '/assets/walkthrough_step_3.jpg',
  },
  {
    num: '04',
    title: 'Resolve Issues & Export PDF',
    timeLabel: '00:18',
    startSec: 18,
    endSec: 24,
    summary: 'Assign coordination owners, track resolution status, and download reports.',
    imageSrc: '/assets/walkthrough_step_4.jpg',
  },
];

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const HowToUseGuide: React.FC<HowToUseGuideProps> = ({
  isAuthenticated,
  onGoLogin,
  onGoRegister,
  onGoDashboard,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playPromiseRef = useRef<Promise<void> | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(24);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [useFallbackPlayer, setUseFallbackPlayer] = useState(false);

  const syncSlideForTime = (t: number) => {
    setCurrentTime(t);
    const idx = WALKTHROUGH_SLIDES.findIndex((s) => t >= s.startSec && t < s.endSec);
    if (idx >= 0) {
      setActiveSlideIdx(idx);
    } else if (t >= 18) {
      setActiveSlideIdx(WALKTHROUGH_SLIDES.length - 1);
    }
  };

  useEffect(() => {
    if (!useFallbackPlayer || !isPlaying) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= 24) {
          setIsPlaying(false);
          setActiveSlideIdx(WALKTHROUGH_SLIDES.length - 1);
          return 24;
        }
        const idx = WALKTHROUGH_SLIDES.findIndex((s) => next >= s.startSec && next < s.endSec);
        if (idx >= 0) setActiveSlideIdx(idx);
        return next;
      });
    }, 50);
    return () => window.clearInterval(timer);
  }, [useFallbackPlayer, isPlaying]);

  const safePlay = async (vid: HTMLVideoElement) => {
    try {
      const pending = vid.play();
      playPromiseRef.current = pending;
      await pending;
    } catch (err: any) {
      if (err?.name === 'NotSupportedError') {
        setUseFallbackPlayer(true);
        setIsPlaying(true);
      }
    } finally {
      playPromiseRef.current = null;
    }
  };

  const safePause = async (vid: HTMLVideoElement) => {
    if (playPromiseRef.current) {
      try {
        await playPromiseRef.current;
      } catch {
        // Ignore aborted play promise before pausing
      }
    }
    if (!vid.paused) {
      vid.pause();
    }
  };

  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    syncSlideForTime(vid.currentTime);
  };

  const handleTogglePlay = () => {
    if (useFallbackPlayer) {
      if (currentTime >= 24) {
        setCurrentTime(0);
        setActiveSlideIdx(0);
      }
      setIsPlaying((prev) => !prev);
      return;
    }
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.networkState === HTMLMediaElement.NETWORK_NO_SOURCE || vid.error) {
      setUseFallbackPlayer(true);
      setIsPlaying(true);
      return;
    }
    if (vid.paused) {
      void safePlay(vid);
    } else {
      void safePause(vid);
    }
  };

  const handleRestart = () => {
    syncSlideForTime(0);
    if (useFallbackPlayer) {
      setIsPlaying(true);
      return;
    }
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = 0;
    if (vid.paused) {
      void safePlay(vid);
    }
  };

  const activeSlide = WALKTHROUGH_SLIDES[activeSlideIdx] || WALKTHROUGH_SLIDES[0];

  return (
    <section
      id="how-to-use"
      aria-labelledby="how-to-use-heading"
      className="space-y-10"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-black/10 pb-8">
        <div className="space-y-2.5 max-w-2xl">
          <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#0d0c0b]/55 block">
            Product Walkthrough
          </span>
          <h2
            id="how-to-use-heading"
            className="text-2xl sm:text-4xl font-normal tracking-[-0.025em] text-[#0d0c0b]"
          >
            How to use Aeriod.
          </h2>
        </div>
        <p className="text-sm text-[#0d0c0b]/68 max-w-md leading-relaxed">
          Watch the guided walkthrough video to see how models are uploaded, classified, checked for clashes, and exported as engineering PDF reports.
        </p>
      </div>

      <div className="glass-surface rounded-3xl p-4 sm:p-6 space-y-5">
        <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#0a0908] border border-black/10">
          {!useFallbackPlayer ? (
            <video
              ref={videoRef}
              poster="/assets/how_to_use_poster.jpg"
              controls
              playsInline
              muted
              preload="auto"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={() => {
                const vid = videoRef.current;
                if (!vid) return;
                if (Number.isFinite(vid.duration) && vid.duration > 0) {
                  setDuration(vid.duration);
                }
              }}
              className="w-full h-full object-cover"
            >
              <source src="/assets/how_to_use_clashguard.webm?v=2" type="video/webm" />
              <source
                src="/assets/how_to_use_clashguard.mp4?v=2"
                type="video/mp4"
                onError={() => setUseFallbackPlayer(true)}
              />
              Your browser does not support embedded video playback.
            </video>
          ) : (
            <div className="relative w-full h-full overflow-hidden bg-[#0a0908]">
              <img
                src={activeSlide.imageSrc}
                alt={activeSlide.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover transition-opacity duration-300"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 text-white space-y-1">
                <div className="text-[11px] font-medium text-zinc-300 tabular-nums">
                  Step {activeSlide.num} &middot; {activeSlide.timeLabel}
                </div>
                <div className="text-base sm:text-lg font-semibold tracking-tight">
                  {activeSlide.title}
                </div>
                <p className="text-xs text-zinc-200 leading-relaxed max-w-xl">
                  {activeSlide.summary}
                </p>
              </div>
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                <div
                  className="h-full bg-white transition-all duration-100"
                  style={{ width: `${Math.min(100, (currentTime / 24) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 px-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0a0908] hover:bg-black text-white text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d0c0b]"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlaying ? 'Pause Video' : 'Play Walkthrough'}
            </button>
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-black/15 bg-white/70 hover:bg-white text-[#0d0c0b] text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d0c0b]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restart
            </button>
            <span className="text-xs text-[#0d0c0b]/65 tabular-nums pl-1">
              {formatClock(currentTime)} / {formatClock(duration)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!isAuthenticated && (
              <button
                type="button"
                onClick={onGoLogin}
                className="inline-flex items-center px-4 py-2 rounded-full border border-black/15 bg-white/70 hover:bg-white text-[#0d0c0b] text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={isAuthenticated ? onGoDashboard : onGoRegister}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0a0908] hover:bg-black text-white text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAuthenticated ? 'Open Workspace' : 'Create Account'}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
