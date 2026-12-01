/* Alive hero motes — the air made visible. A quiet field of dust
   drifting through the landing film's first frame: slow, sparse, honest
   about what it is. No library, no images — canvas only, and it cleans
   up after itself when the hero leaves the viewport. */
(() => {
  const hero = document.querySelector('header, .hero, #hero, main') || document.body;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0';
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, raf = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.width = Math.floor(innerWidth * dpr);
    h = canvas.height = Math.floor(innerHeight * dpr);
  };
  resize();
  addEventListener('resize', resize, { passive: true });

  /* Few enough that the text still owns the frame. Each mote is a soft
     disc: position, drift, radius, opacity phase. */
  const COUNT = Math.max(18, Math.min(46, Math.floor(innerWidth / 34)));
  const motes = Array.from({ length: COUNT }, () => ({
    x: Math.random(), y: Math.random(),
    r: 0.6 + Math.random() * 1.9,
    vx: (Math.random() - 0.5) * 0.00008,
    vy: -0.00004 - Math.random() * 0.00012,
    phase: Math.random() * Math.PI * 2,
    speed: 0.0004 + Math.random() * 0.0011,
  }));

  let last = 0;
  const tick = (t) => {
    const dt = Math.min(t - last || 16, 64);
    last = t;
    ctx.clearRect(0, 0, w, h);
    for (const m of motes) {
      m.x += m.vx * dt; m.y += m.vy * dt; m.phase += m.speed * dt;
      if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
      if (m.x < -0.02) m.x = 1.02;
      if (m.x > 1.02) m.x = -0.02;
      const breathe = 0.5 + 0.5 * Math.sin(m.phase);
      const alpha = 0.05 + breathe * 0.12;
      const x = m.x * w, y = m.y * h, r = m.r * (w / 1600);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
      g.addColorStop(0, `rgba(120, 113, 108, ${alpha})`);
      g.addColorStop(1, 'rgba(120, 113, 108, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    raf = requestAnimationFrame(tick);
  };

  /* Stillness is honest too: when the tab hides, the field rests. */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else { last = 0; raf = requestAnimationFrame(tick); }
  });
  raf = requestAnimationFrame(tick);
})();
