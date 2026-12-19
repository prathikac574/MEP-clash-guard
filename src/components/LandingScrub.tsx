import React, { useEffect, useRef } from 'react';
import {
  Layers,
  ShieldAlert,
  Box,
  FileText,
  UploadCloud,
  Cpu,
  Wrench,
  ShieldCheck,
  Users,
  ArrowUpRight,
  ChevronDown,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { HowToUseGuide } from './HowToUseGuide';
import { PWAInstallButton } from './PWAInstallButton';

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
  const triRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLElement | null>(null);
  const panel0Ref = useRef<HTMLElement | null>(null);
  const panel1Ref = useRef<HTMLElement | null>(null);
  const panel2Ref = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const downPageRef = useRef<HTMLElement | null>(null);
  const footRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);

    var disposed = false;
    var rafId = 0;

    var canvas = triRef.current;
    var ctx = canvas ? canvas.getContext('2d') : null;
    var boot = bootRef.current;
    var bootBar = bootBarRef.current;
    var bootPct = bootPctRef.current;
    var meter = meterRef.current;
    var trackEl = trackRef.current;
    var footEl = footRef.current;
    var panels = [panel0Ref.current, panel1Ref.current, panel2Ref.current].filter(
      Boolean
    ) as HTMLElement[];

    if (!canvas || !ctx || !boot || !bootBar || !bootPct || !meter) return;

    /*
      Dead zones between CUES give each headline brief breathing room
      against the spinning triangle ring before the next panel enters.
    */
    var CUES = [
      [0.0, 0.0, 0.15, 0.23],
      [0.34, 0.42, 0.55, 0.63],
      [0.70, 0.78, 0.85, 0.93],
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

    // Deterministic PRNG + preallocated typed arrays (no per-frame allocations)
    var MAX_TRIS = 2800;
    var seed = 0x5f3759df;
    function rand() {
      seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    var uBase = new Float32Array(MAX_TRIS);
    var vBase = new Float32Array(MAX_TRIS);
    var rJitter = new Float32Array(MAX_TRIS);
    var sizeBase = new Float32Array(MAX_TRIS);
    var rotBase = new Float32Array(MAX_TRIS);
    var rotSpeed = new Float32Array(MAX_TRIS);
    var tumblePhase = new Float32Array(MAX_TRIS);
    var tumbleSpeed = new Float32Array(MAX_TRIS);
    var driftPhase = new Float32Array(MAX_TRIS);
    var lineWidthArr = new Float32Array(MAX_TRIS);

    for (var i = 0; i < MAX_TRIS; i++) {
      var u = rand() * Math.PI * 2;
      uBase[i] = u;
      vBase[i] = rand() * Math.PI * 2;
      rJitter[i] = 1 + (rand() - 0.5) * 0.56; // ~0.28 tube-radius shell jitter

      var baseSz = 2.4 + Math.pow(rand(), 2.2) * 4.2;
      var topCluster = Math.pow(Math.max(0, Math.cos(u + Math.PI * 0.5)), 7);
      sizeBase[i] = baseSz + topCluster * (2.6 + rand() * 4.4); // up to ~11px near u = -90 deg

      rotBase[i] = rand() * Math.PI * 2;
      rotSpeed[i] = (rand() < 0.5 ? -1 : 1) * (0.25 + rand() * 0.65);
      tumblePhase[i] = rand() * Math.PI * 2;
      tumbleSpeed[i] = 0.7 + rand() * 1.2;
      driftPhase[i] = rand() * Math.PI * 2;
      lineWidthArr[i] = 0.55 + rand() * 0.4;
    }

    var STROKE_LUT: string[] = [];
    for (var k = 0; k <= 64; k++) {
      STROKE_LUT.push('rgba(13,12,11,' + (0.18 + (k / 64) * 0.72).toFixed(3) + ')');
    }

    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var activeCount = MAX_TRIS;

    function resizeCanvas() {
      if (!canvas || !ctx) return;
      vw = window.innerWidth;
      vh = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineJoin = 'round';
      activeCount = vw <= 420 ? 1100 : vw <= 720 ? 1600 : 2800;
    }

    var totalProgress = 0;
    var progress = 0;
    var eased = 0;

    var reduceQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    var reducedMotion = Boolean(reduceQuery && reduceQuery.matches);

    function readScroll() {
      var totalMax = document.documentElement.scrollHeight - window.innerHeight;
      totalProgress = totalMax > 0 ? clamp(window.pageYOffset / totalMax, 0, 1) : 0;

      var trackSpan = trackEl ? Math.max(1, trackEl.offsetHeight) : totalMax;
      progress = trackSpan > 0 ? clamp(window.pageYOffset / trackSpan, 0, 1) : 0;
    }

    function paint() {
      if (!meter) return;
      meter.style.transform = 'scaleX(' + totalProgress + ')';
      for (var p = 0; p < panels.length; p++) {
        var c = CUES[p];
        var enter = ramp(progress, c[0], c[1]);
        var leave = ramp(progress, c[2], c[3]);
        var o = enter * (1 - leave);
        var y = (1 - enter) * DRIFT - leave * DRIFT;
        var el = panels[p];
        el.style.opacity = String(o);
        el.style.transform = 'translate3d(0,' + y + 'px,0)';
        el.style.pointerEvents = o > 0.6 ? 'auto' : 'none';
      }
      if (footEl) {
        var footFade = 1 - ramp(progress, 0.82, 0.92);
        footEl.style.opacity = String(footFade);
      }
    }

    // Torus perspective projection + 3D height-squash triangle tumble
    function drawTriangles(timeMs: number) {
      if (!ctx || vw <= 0 || vh <= 0) return;
      ctx.clearRect(0, 0, vw, vh);

      var tSec = reducedMotion ? 0 : timeMs * 0.001;
      var cx = vw * 0.5;
      var cy = vh * 0.48;
      var outerR = 0.5 * Math.min(vw * 0.84, vh * 1.3);
      var innerR = outerR * 0.3;
      var majorR = 0.5 * (outerR + innerR);
      var tubeR = 0.5 * (outerR - innerR);
      var focal = 900;
      var camZ = 900;

      var uOffset = eased * Math.PI * 2 + tSec * 0.045;
      var tiltDeg =
        eased <= 0.5
          ? 62 + (28 - 62) * smooth(eased / 0.5)
          : 28 + (70 - 28) * smooth((eased - 0.5) / 0.5);
      var tilt = tiltDeg * (Math.PI / 180);
      var cosTilt = Math.cos(tilt);
      var sinTilt = Math.sin(tilt);
      var maxDepth = Math.max(1, outerR);

      ctx.lineJoin = 'round';
      for (var idx = 0; idx < activeCount; idx++) {
        var u = uBase[idx] + uOffset;
        var v = vBase[idx];
        var r = tubeR * rJitter[idx];
        var ringR = majorR + r * Math.cos(v);

        var x0 = ringR * Math.cos(u);
        var y0 = ringR * Math.sin(u);
        var z0 = r * Math.sin(v);

        var y1 = y0 * cosTilt - z0 * sinTilt;
        var z1 = y0 * sinTilt + z0 * cosTilt;
        var persp = focal / Math.max(120, camZ - z1);

        var driftX = reducedMotion ? 0 : Math.cos(tSec * 0.75 + driftPhase[idx]) * 1.4;
        var driftY = reducedMotion ? 0 : Math.sin(tSec * 0.9 + driftPhase[idx] * 1.3) * 1.4;
        var sx = cx + x0 * persp + driftX;
        var sy = cy + y1 * persp + driftY;

        var zNorm = clamp((z1 + maxDepth) / (2 * maxDepth), 0, 1);
        ctx.strokeStyle = STROKE_LUT[(zNorm * 64) | 0];
        ctx.lineWidth = lineWidthArr[idx];

        // Tumble squashes local triangle height to emulate 3D flipping
        var squash = 0.45 + 0.55 * Math.abs(Math.cos(tSec * tumbleSpeed[idx] + tumblePhase[idx]));
        var spin = rotBase[idx] + tSec * rotSpeed[idx];
        var cosS = Math.cos(spin);
        var sinS = Math.sin(spin);
        var s = sizeBase[idx] * persp;

        var xA = 0;
        var yA = -s * 0.62 * squash;
        var xB = s * 0.54;
        var yB = s * 0.36 * squash;
        var xC = -s * 0.54;
        var yC = s * 0.36 * squash;

        ctx.beginPath();
        ctx.moveTo(sx + xA * cosS - yA * sinS, sy + xA * sinS + yA * cosS);
        ctx.lineTo(sx + xB * cosS - yB * sinS, sy + xB * sinS + yB * cosS);
        ctx.lineTo(sx + xC * cosS - yC * sinS, sy + xC * sinS + yC * cosS);
        ctx.closePath();
        ctx.stroke();
      }
    }

    function setProgress(f: number) {
      if (disposed || !bootBar || !bootPct) return;
      bootBar.style.transform = 'scaleX(' + f + ')';
      bootPct.textContent = 'LOADING ' + Math.round(f * 100) + '%';
    }

    var bootStart = performance.now();
    var bootDone = false;

    function stepBoot(now: number) {
      if (bootDone) return;
      var frac = clamp((now - bootStart) / 700, 0, 1);
      setProgress(smooth(frac));
      if (frac >= 1 && boot) {
        bootDone = true;
        boot.classList.add('done');
      }
    }

    function scheduleFrame() {
      if (disposed || document.hidden || rafId) return;
      rafId = requestAnimationFrame(frame);
    }

    function frame(now: number) {
      rafId = 0;
      if (disposed || document.hidden) return;
      stepBoot(now);
      eased += (progress - eased) * 0.115;
      paint();
      drawTriangles(now);
      if (!reducedMotion || !bootDone || Math.abs(progress - eased) > 0.0005) {
        scheduleFrame();
      }
    }

    function onScroll() {
      readScroll();
      if (reducedMotion) {
        eased += (progress - eased) * 0.115;
        paint();
        drawTriangles(performance.now());
      }
      scheduleFrame();
    }

    function onResize() {
      resizeCanvas();
      readScroll();
      paint();
      drawTriangles(performance.now());
      scheduleFrame();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        scheduleFrame();
      }
    }

    function onReducedMotionChange(ev: MediaQueryListEvent) {
      reducedMotion = ev.matches;
      drawTriangles(performance.now());
      if (!reducedMotion) scheduleFrame();
    }

    resizeCanvas();
    readScroll();
    eased = progress;
    paint();
    drawTriangles(performance.now());

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (reduceQuery && typeof reduceQuery.addEventListener === 'function') {
      reduceQuery.addEventListener('change', onReducedMotionChange);
    }
    scheduleFrame();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reduceQuery && typeof reduceQuery.removeEventListener === 'function') {
        reduceQuery.removeEventListener('change', onReducedMotionChange);
      }
    };
  }, []);

  const scrollToTrackFraction = (fraction: number) => {
    const trackSpan = trackRef.current?.offsetHeight || 3200;
    window.scrollTo({ top: trackSpan * fraction, behavior: 'smooth' });
  };

  const scrollToDownPage = () => {
    if (downPageRef.current) {
      downPageRef.current.scrollIntoView({ behavior: 'smooth' });
    }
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
        <canvas id="tri" ref={triRef} aria-hidden="true" />
        <div className="veil" />
        <div className="grain" />
      </div>

      <i className="meter" id="meter" ref={meterRef} />

      <header className="chrome">
        <button type="button" className="mark" onClick={() => scrollToTrackFraction(0)}>
          <BrandLogo variant="inline" />
        </button>
        <nav className="nav">
          <button type="button" onClick={scrollToDownPage}>
            Platform
          </button>
          <button type="button" onClick={() => scrollToTrackFraction(0.45)}>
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
            BIM Coordination <span>&middot;</span> Aeriod
          </div>
          <h1>
            Detect conflicts.
            <br />
            Before you build.
          </h1>
          <p className="sub">
            Mechanical ducts, electrical trays, and plumbing lines verified in one 3D space before site work begins.
          </p>
          <div className="cta gap-3 flex-wrap">
            <button
              type="button"
              className="pill"
              onClick={isAuthenticated ? onGoDashboard : onGoLogin}
            >
              Explore Platform
            </button>
            <button
              type="button"
              onClick={scrollToDownPage}
              className="inline-flex items-center gap-2 h-12 px-6 rounded-full border border-black/15 bg-white/55 backdrop-blur-md text-sm font-medium text-[#0d0c0b] hover:bg-white/85 transition cursor-pointer"
            >
              Read Overview <ChevronDown className="w-4 h-4" />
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

      <footer className="foot" ref={footRef}>
        Aeriod &nbsp;&middot;&nbsp; Scroll down for platform details &amp; workflow
      </footer>

      <div className="track" ref={trackRef} />

      {/* ================= DOWN-PAGE PLATFORM CONTENT ================= */}
      <section className="down-page" ref={downPageRef}>
        <div className="max-w-6xl mx-auto px-6 md:px-10 py-24 space-y-24">
          {/* Intro + Core Engineering Capabilities */}
          <div className="space-y-12">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-black/10 pb-10">
              <div className="space-y-3 max-w-2xl">
                <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#0d0c0b]/55 block">
                  Engineering Architecture
                </span>
                <h2 className="text-3xl sm:text-5xl font-normal tracking-[-0.03em] leading-[1.04] text-[#0d0c0b]">
                  Precision BIM clash detection built for real MEP teams.
                </h2>
              </div>
              <p className="text-sm sm:text-base text-[#0d0c0b]/68 max-w-md leading-relaxed">
                Upload standard IFC building models, inspect Mechanical, Electrical, and Plumbing systems in 3D, catch bounding-box interference early, and document every fix.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {[
                {
                  icon: UploadCloud,
                  title: 'IFC4 & IFC2x3 Parsing',
                  desc: 'Server-side web-ifc ingestion for .ifc and .ifczip files with storey extraction and duplicate SHA-256 verification.',
                },
                {
                  icon: Layers,
                  title: 'Discipline Classification',
                  desc: 'Automatically categorizes Mechanical, Electrical, Plumbing, and Structural elements from IFC entity schemas.',
                },
                {
                  icon: ShieldAlert,
                  title: 'AABB Clash Engine',
                  desc: 'Configurable millimeter tolerance checks across discipline pairs with Critical, High, Medium, and Low severity.',
                },
                {
                  icon: Box,
                  title: 'Three.js 3D Inspection',
                  desc: 'Orbit full building models, filter by storey or system, isolate overlapping pairs, and inspect element dimensions.',
                },
              ].map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={idx}
                    className="glass-surface rounded-3xl p-6 flex flex-col justify-between space-y-5 hover:bg-white/80 transition"
                  >
                    <div className="w-11 h-11 rounded-2xl bg-[#0a0908] text-white flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="space-y-2">
                      <h3 className="text-base font-semibold tracking-tight text-[#0d0c0b]">
                        {item.title}
                      </h3>
                      <p className="text-xs sm:text-sm text-[#0d0c0b]/65 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4-Step Workflow Showcase */}
          <div className="glass-dark rounded-[2rem] p-8 md:p-12 text-white space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-8">
              <div className="space-y-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-400 block">
                  End-to-End Coordination Workflow
                </span>
                <h2 className="text-2xl sm:text-4xl font-normal tracking-[-0.025em]">
                  From raw IFC upload to verified sign-off.
                </h2>
              </div>
              <button
                type="button"
                onClick={isAuthenticated ? onGoDashboard : onGoLogin}
                className="px-6 py-3 rounded-full bg-white text-[#0a0908] hover:bg-[#f2f0ec] text-xs font-semibold inline-flex items-center gap-2 transition self-start md:self-auto cursor-pointer"
              >
                {isAuthenticated ? 'Open Workspace' : 'Sign In to Workspace'}
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  step: '01',
                  icon: UploadCloud,
                  title: 'Upload Building Model',
                  desc: 'Create a project and upload .ifc / .ifczip files or verify parsed MEP geometry in 3D.',
                },
                {
                  step: '02',
                  icon: Cpu,
                  title: 'Detect Clashes',
                  desc: 'Run AABB bounding-box overlap checks across Mechanical, Electrical, and Plumbing elements.',
                },
                {
                  step: '03',
                  icon: Wrench,
                  title: 'Resolve Issues',
                  desc: 'Jump directly into the 3D viewer, assign coordination issues, post notes, and track closure.',
                },
                {
                  step: '04',
                  icon: FileText,
                  title: 'Export PDF Reports',
                  desc: 'Generate multi-page engineering PDF reports via pdf-lib with full clash and issue tables.',
                },
              ].map((wf) => {
                const Icon = wf.icon;
                return (
                  <div
                    key={wf.step}
                    className="rounded-2xl bg-white/[0.05] border border-white/10 p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between text-zinc-400">
                      <span className="font-mono text-xs font-semibold tracking-widest">
                        STEP {wf.step}
                      </span>
                      <Icon className="w-4 h-4 text-white/80" />
                    </div>
                    <h3 className="text-base font-semibold text-white">{wf.title}</h3>
                    <p className="text-xs text-zinc-300/80 leading-relaxed">{wf.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive How-To-Use Video Walkthrough Component */}
          <HowToUseGuide
            isAuthenticated={isAuthenticated}
            onGoLogin={onGoLogin}
            onGoRegister={onGoRegister}
            onGoDashboard={onGoDashboard}
          />

          {/* Dedicated User Panel & Admin Panel Overview */}
          <div className="space-y-8">
            <div className="max-w-2xl space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#0d0c0b]/55 block">
                Role-Separated Access
              </span>
              <h2 className="text-2xl sm:text-4xl font-normal tracking-[-0.025em] text-[#0d0c0b]">
                Dedicated User &amp; Administrator panels.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="glass-surface rounded-3xl p-8 space-y-5">
                <div className="flex items-center justify-between">
                  <span className="px-3 py-1 rounded-full bg-[#0a0908]/10 text-[#0a0908] text-[11px] font-bold uppercase tracking-wider">
                    User Panel
                  </span>
                  <Users className="w-5 h-5 text-[#0a0908]/75" />
                </div>
                <h3 className="text-xl font-semibold text-[#0d0c0b]">
                  Engineers &amp; BIM Coordinators
                </h3>
                <p className="text-sm text-[#0d0c0b]/68 leading-relaxed">
                  Focused coordination workspace to create projects, upload IFC models, navigate the interactive 3D viewer, evaluate clash candidates, manage issue assignments, and export PDF deliverables.
                </p>
                <div className="pt-2 flex flex-wrap gap-2 text-xs text-[#0d0c0b]/75">
                  <span className="glass-subcard px-3 py-1.5 rounded-full">Project Management</span>
                  <span className="glass-subcard px-3 py-1.5 rounded-full">3D BIM Viewer</span>
                  <span className="glass-subcard px-3 py-1.5 rounded-full">Clash &amp; Issue Tracking</span>
                </div>
              </div>

              <div className="glass-surface rounded-3xl p-8 space-y-5">
                <div className="flex items-center justify-between">
                  <span className="px-3 py-1 rounded-full bg-[#0a0908] text-white text-[11px] font-bold uppercase tracking-wider">
                    Admin Panel
                  </span>
                  <ShieldCheck className="w-5 h-5 text-[#0a0908]" />
                </div>
                <h3 className="text-xl font-semibold text-[#0d0c0b]">
                  System &amp; Platform Governance
                </h3>
                <p className="text-sm text-[#0d0c0b]/68 leading-relaxed">
                  Server-verified administration suite to oversee all projects and IFC storage, manage user roles and account status, audit platform activity logs, configure RBAC permissions, and tune system limits.
                </p>
                <div className="pt-2 flex flex-wrap gap-2 text-xs text-[#0d0c0b]/75">
                  <span className="glass-subcard px-3 py-1.5 rounded-full">User &amp; Role Control</span>
                  <span className="glass-subcard px-3 py-1.5 rounded-full">Cross-Project Monitoring</span>
                  <span className="glass-subcard px-3 py-1.5 rounded-full">Audit Logs &amp; Settings</span>
                </div>
              </div>
            </div>
          </div>

          {/* Final CTA Banner */}
          <div className="glass-surface rounded-[2rem] p-8 md:p-12 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
            <div className="space-y-2 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-normal tracking-[-0.025em] text-[#0d0c0b]">
                Ready to inspect your MEP model?
              </h2>
              <p className="text-sm text-[#0d0c0b]/65">
                Sign in with your coordinator account or register to start running clash checks in minutes.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <PWAInstallButton variant="subtle" label="Install App" showGuideWhenUnavailable />
              <button
                type="button"
                onClick={isAuthenticated ? onGoDashboard : onGoLogin}
                className="px-6 py-3 rounded-full glass-subcard hover:bg-white text-sm font-medium text-[#0d0c0b] transition cursor-pointer"
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={isAuthenticated ? onGoViewer : onGoRegister}
                className="pill"
              >
                {isAuthenticated ? 'Launch 3D Viewer' : 'Get Started'}
              </button>
            </div>
          </div>

          {/* Editorial Footer */}
          <footer className="border-t border-black/10 pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#0d0c0b]/55">
            <div className="flex items-center gap-3">
              <BrandLogo variant="inline" />
              <span>&middot;</span>
              <span>MEP Clash Detection &amp; BIM Coordination</span>
            </div>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => scrollToTrackFraction(0)}
                className="hover:text-[#0d0c0b] transition cursor-pointer"
              >
                Back to Top
              </button>
              <button
                type="button"
                onClick={isAuthenticated ? onGoDashboard : onGoLogin}
                className="hover:text-[#0d0c0b] transition cursor-pointer"
              >
                Workspace Login
              </button>
            </div>
          </footer>
        </div>
      </section>
    </>
  );
};
