import React, { useEffect, useRef } from 'react';

interface LandingScrubProps {
  isAuthenticated: boolean;
  onGoLogin: () => void;
  onGoRegister: () => void;
  onGoDashboard: () => void;
  onGoViewer: () => void;
}

export const LandingScrub: React.FC<LandingScrubProps> = ({
  isAuthenticated,
  onGoLogin,
  onGoRegister,
  onGoDashboard,
  onGoViewer,
}) => {
  const bootRef = useRef<HTMLDivElement | null>(null);
  const bootBarRef = useRef<HTMLElement | null>(null);
  const bootPctRef = useRef<HTMLParagraphElement | null>(null);
  const clipRef = useRef<HTMLVideoElement | null>(null);
  const meterRef = useRef<HTMLElement | null>(null);
  const panel0Ref = useRef<HTMLElement | null>(null);
  const panel1Ref = useRef<HTMLElement | null>(null);
  const panel2Ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);

    var disposed = false;
    var objectUrl: string | null = null;
    var rafId = 0;

    var VIDEO_URL =
      'https://d2ol7oe51mr4n9.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/45567745-d826-44a2-a5ce-7ef670944e60.mp4';
    /*
      1920x1080, 10.04s, 241 frames, all-intra — every frame is a keyframe,
      which is why a scroll scrub can land on an exact frame instantly.
    */

    var clip = clipRef.current;
    var boot = bootRef.current;
    var bootBar = bootBarRef.current;
    var bootPct = bootPctRef.current;
    var meter = meterRef.current;
    var panels = [panel0Ref.current, panel1Ref.current, panel2Ref.current].filter(
      Boolean
    ) as HTMLElement[];

    if (!clip || !boot || !bootBar || !bootPct || !meter) return;

    /*
      Cue table: [fadeInStart, fadeInEnd, fadeOutStart, fadeOutEnd] in 0..1 page progress.
      The gaps between one panel's fadeOutEnd and the next's fadeInStart are deliberate
      dead zones — video only — so two panels are never readable at once.
    */
    var CUES = [
      [0.0, 0.0, 0.15, 0.23],
      [0.35, 0.43, 0.57, 0.65],
      [0.77, 0.85, 1.1, 1.2],
    ];
    var DRIFT = 22; // px of counter-scroll travel per panel

    function clamp(v: number, a: number, b: number) {
      return v < a ? a : v > b ? b : v;
    }
    function smooth(t: number) {
      return t * t * (3 - 2 * t);
    }
    function ramp(p: number, a: number, b: number) {
      if (b <= a) return p >= b ? 1 : 0;
      return smooth(clamp((p - a) / (b - a), 0, 1));
    }

    var progress = 0;
    var seekTo = 0;
    var seekAt = 0;
    var duration = 0;
    var ready = false;
    var started = false;
    var attached = false;

    function readScroll() {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      progress = max > 0 ? clamp(window.pageYOffset / max, 0, 1) : 0;
      if (duration) seekTo = progress * duration;
    }

    function paint() {
      if (!meter) return;
      meter.style.transform = 'scaleX(' + progress + ')';
      for (var i = 0; i < panels.length; i++) {
        var c = CUES[i];
        var enter = ramp(progress, c[0], c[1]);
        var leave = ramp(progress, c[2], c[3]);
        var o = enter * (1 - leave);
        var y = (1 - enter) * DRIFT - leave * DRIFT;
        var el = panels[i];
        el.style.opacity = String(o);
        el.style.transform = 'translate3d(0,' + y + 'px,0)';
        el.style.pointerEvents = o > 0.6 ? 'auto' : 'none';
      }
    }

    function frame() {
      if (disposed) return;
      if (ready && duration && clip) {
        var gap = seekTo - seekAt;
        if (Math.abs(gap) > 0.0008) {
          seekAt += gap * 0.115; // easing factor — do not change
          if (clip.readyState >= 2 && !clip.seeking) {
            try {
              clip.currentTime = seekAt;
            } catch (e) {}
          }
        }
      }
      paint();
      rafId = requestAnimationFrame(frame);
    }

    function setProgress(f: number) {
      if (disposed || !bootBar || !bootPct) return;
      bootBar.style.transform = 'scaleX(' + f + ')';
      bootPct.textContent = 'LOADING ' + Math.round(f * 100) + '%';
    }

    function start() {
      if (disposed || started || !boot) return;
      started = true;
      ready = true;
      boot.classList.add('done');
      readScroll();
      seekAt = seekTo;
    }

    var startTimer: number | undefined;
    var bailTimer: number | undefined;

    function attach(src: string) {
      if (disposed || attached || !clip) return;
      attached = true;

      clip.addEventListener('loadedmetadata', function () {
        if (disposed || !clip) return;
        duration = clip.duration || 0;
        clip.pause();
        readScroll();
        seekAt = seekTo;
        try {
          clip.currentTime = seekAt;
        } catch (e) {}
      });

      clip.addEventListener('loadeddata', start);
      clip.addEventListener('canplaythrough', start);
      clip.addEventListener('error', start);

      clip.src = src;
      clip.load();
      startTimer = window.setTimeout(start, 12000);
    }

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    function preload() {
      // Fetch the mp4 as a fully buffered blob first, because seeking inside a buffered blob
      // is near instant while range requests over the network are a slideshow.
      var signal = controller ? controller.signal : undefined;

      bailTimer = window.setTimeout(function () {
        if (!attached) {
          if (controller) controller.abort();
          setProgress(1);
          attach(VIDEO_URL);
        }
      }, 15000);

      fetch(VIDEO_URL, { signal: signal })
        .then(function (res) {
          if (!res.ok || !res.body) throw new Error('bad response');
          var total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
          var reader = res.body.getReader();
          var chunks: Uint8Array[] = [];
          var got = 0;

          function pump(): Promise<Blob> {
            return reader.read().then(function (r) {
              if (r.done) return new Blob(chunks as BlobPart[], { type: 'video/mp4' });
              chunks.push(r.value);
              got += r.value.length;
              setProgress(total ? got / total : Math.min(got / 11e6, 0.95));
              return pump();
            });
          }
          return pump();
        })
        .then(function (blob) {
          if (disposed) return;
          if (bailTimer) clearTimeout(bailTimer);
          setProgress(1);
          objectUrl = URL.createObjectURL(blob);
          attach(objectUrl);
        })
        .catch(function () {
          if (disposed) return;
          if (bailTimer) clearTimeout(bailTimer);
          setProgress(1);
          attach(VIDEO_URL);
        });
    }

    // iOS will not paint a frame from a video that has never been played,
    // so nudge it once on the first interaction and pause immediately.
    function unlock() {
      if (!clip) return;
      var p = clip.play();
      if (p && p.then) {
        p.then(function () {
          if (clip) clip.pause();
        }).catch(function () {});
      } else {
        clip.pause();
      }
    }

    var unlockEvents = ['touchstart', 'pointerdown', 'wheel', 'keydown'];
    unlockEvents.forEach(function (ev) {
      window.addEventListener(ev, unlock, { once: true, passive: true });
    });

    window.addEventListener('scroll', readScroll, { passive: true });
    window.addEventListener('resize', readScroll);

    readScroll();
    paint();
    preload();
    rafId = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (startTimer) clearTimeout(startTimer);
      if (bailTimer) clearTimeout(bailTimer);
      if (controller) controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      window.removeEventListener('scroll', readScroll);
      window.removeEventListener('resize', readScroll);
      unlockEvents.forEach(function (ev) {
        window.removeEventListener(ev, unlock);
      });
    };
  }, []);

  const scrollToSection = (fraction: number) => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: max * fraction, behavior: 'smooth' });
  };

  return (
    <>
      <div className="boot" id="boot" ref={bootRef}>
        <div className="bar">
          <i id="bootBar" ref={bootBarRef} />
        </div>
        <p id="bootPct" ref={bootPctRef}>
          LOADING 0%
        </p>
      </div>

      <div className="stage">
        <video id="clip" ref={clipRef} muted playsInline preload="auto" disablePictureInPicture />
        <div className="veil" />
        <div className="grain" />
      </div>

      <i className="meter" id="meter" ref={meterRef} />

      <header className="chrome">
        <button type="button" className="mark" onClick={() => scrollToSection(0)}>
          <span className="mark-star" aria-hidden="true">
            &#10037;
          </span>
          &nbsp;MEP ClashGuard
        </button>
        <nav className="nav">
          <button type="button" onClick={() => scrollToSection(0.45)}>
            Workflow
          </button>
          <button type="button" onClick={isAuthenticated ? onGoDashboard : onGoLogin}>
            {isAuthenticated ? 'Dashboard' : 'Login'}
          </button>
          <button
            type="button"
            className="pill"
            onClick={isAuthenticated ? onGoDashboard : onGoRegister}
          >
            {isAuthenticated ? 'Open Workspace' : 'Get Started'}
          </button>
        </nav>
      </header>

      <main className="panels">
        <section className="panel" data-panel ref={panel0Ref}>
          <div className="eyebrow">
            BIM Coordination <span>&middot;</span> MEP ClashGuard
          </div>
          <h1>
            Detect conflicts.
            <br />
            Before you build.
          </h1>
          <p className="sub">
            Mechanical ducts, electrical trays, and plumbing lines verified in one 3D space before site work begins.
          </p>
          <div className="cta">
            <button
              type="button"
              className="pill"
              onClick={isAuthenticated ? onGoDashboard : onGoLogin}
            >
              Explore Platform
            </button>
          </div>
        </section>

        <section className="panel" data-panel ref={panel1Ref}>
          <div className="eyebrow">Across every discipline</div>
          <h1>Clean, never clashing.</h1>
          <p className="sub">
            Parse IFC models, classify every MEP element, and inspect bounding-box overlaps directly in the browser.
          </p>
          <div className="cta">
            <button
              type="button"
              className="pill"
              onClick={isAuthenticated ? onGoViewer : onGoLogin}
            >
              Launch 3D Viewer
            </button>
          </div>
        </section>

        <section className="panel" data-panel ref={panel2Ref}>
          <div className="eyebrow">Coordination &amp; reports</div>
          <h1>
            Built to resolve
            <br />
            every clash pass.
          </h1>
          <p className="sub">
            Track engineering issues to closure, log status changes, and export structured PDF reports on demand.
          </p>
          <div className="cta">
            <button
              type="button"
              className="pill"
              onClick={isAuthenticated ? onGoDashboard : onGoRegister}
            >
              Start a project
            </button>
          </div>
        </section>
      </main>

      <footer className="foot">
        MEP ClashGuard &nbsp;&middot;&nbsp; IFC4 &amp; IFC2x3 BIM Clash Detection &amp; Coordination
      </footer>

      <div className="track" />
    </>
  );
};
