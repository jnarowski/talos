// Scroll animations for the diagrams, layered on the page's own fade-in reveals.
// Each one shows the idea the diagram teaches: data moving through stages, one thread drawn from year to day,
// evidence moving the pulse, events routed to templates. Skipped entirely for reduced motion.
(function () {
  if (!window.gsap || !window.ScrollTrigger) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  gsap.registerPlugin(ScrollTrigger);
  const BRASS = "#dcb67e";
  const once = (trigger, start = "top 70%") => ({ trigger, start, once: true });

  // 1. Information flow: a brass signal travels source → skills → files → widgets → you, on a loop,
  // and each stage glows as it arrives.
  const flow = document.querySelector('[data-diagram="flow"]');
  if (flow) {
    const cols = [...flow.querySelectorAll(".flow-col")];
    const connectors = [...flow.querySelectorAll(".flow-connector")];
    const tl = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 1.2 });
    cols.forEach((col, i) => {
      tl.fromTo(col, { boxShadow: `0 0 0 0 ${BRASS}00` }, { boxShadow: `0 0 0 1px ${BRASS}, 0 0 32px -6px ${BRASS}88`, duration: 0.35, ease: "power2.out" })
        .to(col, { boxShadow: `0 0 0 0 ${BRASS}00`, duration: 0.6, ease: "power2.in" }, "+=0.25");
      const c = connectors[i];
      if (!c) return;
      const dot = document.createElement("span");
      dot.setAttribute("aria-hidden", "true");
      Object.assign(dot.style, {
        position: "absolute", left: "0", top: "50%", width: "6px", height: "6px", marginTop: "-3px",
        borderRadius: "50%", background: BRASS, boxShadow: `0 0 10px ${BRASS}`, opacity: "0",
      });
      c.appendChild(dot);
      tl.fromTo(dot, { left: "0%", opacity: 0 }, { left: "100%", opacity: 1, duration: 0.45, ease: "power1.inOut" }, "-=0.55")
        .to(dot, { opacity: 0, duration: 0.15 });
    });
    ScrollTrigger.create({ trigger: flow, start: "top 75%", end: "bottom top", onToggle: (self) => (self.isActive ? tl.play() : tl.pause()) });
  }

  // 2. Cascade: the thread draws down from the year to today as you scroll.
  const cascade = document.querySelector('[data-diagram="cascade"]');
  if (cascade) {
    const lines = cascade.querySelectorAll(".c-line");
    const dots = cascade.querySelectorAll(".c-dot");
    const tl = gsap.timeline({ scrollTrigger: { trigger: cascade, start: "top 65%", end: "bottom 60%", scrub: 0.6 } });
    dots.forEach((d, i) => {
      tl.to(d, { backgroundColor: BRASS, scale: 1.25, duration: 0.2 }).to(d, { scale: 1, duration: 0.2 });
      if (lines[i]) tl.fromTo(lines[i], { scaleY: 0, transformOrigin: "top" }, { scaleY: 1, duration: 1, ease: "none" });
    });
  }

  // 3. Pulse: evidence arrives, the ring fills to 45% and the marker climbs the ladder.
  const pulse = document.getElementById("pulse");
  if (pulse) {
    const ring = pulse.querySelector('.pulse-ring circle[stroke-dashoffset]');
    const val = pulse.querySelector(".pulse-ring-val");
    const marker = pulse.querySelector(".ladder-marker-tag");
    const tl = gsap.timeline({ scrollTrigger: once(pulse.querySelector(".chapter-head") ?? pulse, "top 55%") });
    tl.from(pulse.querySelectorAll(".ev-card"), { x: -24, opacity: 0, stagger: 0.18, duration: 0.5, ease: "power2.out" });
    if (ring) {
      const end = Number(ring.getAttribute("stroke-dashoffset"));
      const full = Number(ring.getAttribute("stroke-dasharray"));
      const n = { v: 0 };
      tl.fromTo(ring, { attr: { "stroke-dashoffset": full } }, { attr: { "stroke-dashoffset": end }, duration: 1.2, ease: "power2.out" }, "-=0.1")
        .to(n, { v: 45, duration: 1.2, ease: "power2.out", onUpdate: () => val && (val.textContent = `${Math.round(n.v)}%`) }, "<");
    }
    if (marker) tl.from(marker.parentElement ?? marker, { y: 60, opacity: 0, duration: 0.8, ease: "power3.out" }, "<0.3");
  }

  // 4. Meetings: the calendar branches out to the four templates.
  const meetings = document.querySelector('[data-diagram="meetings"]');
  if (meetings) {
    const paths = meetings.querySelectorAll(".meeting-branches-svg path");
    paths.forEach((p) => {
      const len = p.getTotalLength();
      gsap.set(p, { strokeDasharray: len, strokeDashoffset: len });
    });
    gsap.timeline({ scrollTrigger: once(meetings) })
      .to(paths, { strokeDashoffset: 0, duration: 0.9, stagger: 0.12, ease: "power2.inOut" });
  }

  // 5. Rhythm: each cadence's bar fills in turn.
  const bars = document.querySelectorAll("#rhythm .r-bar span");
  if (bars.length) {
    gsap.from(bars, { width: 0, duration: 0.9, stagger: 0.15, ease: "power2.out", scrollTrigger: once("#rhythm") });
  }
})();
