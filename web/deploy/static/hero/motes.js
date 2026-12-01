/* motes.js — the hero particulate field.
   One drifting mote per µg/m³ of the live read, carried on the live wind.
   Contract with the landing film: window.Motes.mount(canvas, spec) ->
   {count}; spec = {pm25, fps, windFromDeg, windKmh}. The film fades the
   canvas in and out itself — this module only draws. No dependencies. */
(function () {
  'use strict';

  function mount(canvas, spec) {
    if (!canvas || !spec || !(spec.pm25 > 0)) return { count: 0 };
    var count = Math.min(420, Math.round(spec.pm25));
    if (!(count > 0)) return { count: 0 };

    var ctx = canvas.getContext('2d');
    if (!ctx) return { count: 0 };

    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = 0, h = 0;

    function resize() {
      var r = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    /* wind: meteorological degrees = the direction the wind comes FROM.
       Drift is the inverse, projected onto the canvas plane. A calm or
       missing wind falls back to a slow ambient wander. */
    var windRad = null, windPx = 0;
    if (typeof spec.windFromDeg === 'number' && typeof spec.windKmh === 'number' && spec.windKmh > 0.5) {
      windRad = ((spec.windFromDeg + 180) % 360) * Math.PI / 180;
      windPx = Math.min(34, 3 + spec.windKmh * 0.9); // px/s of bulk drift, capped — motes are not weather
    }
    // note: screen y grows downward, so a vector pointing "to deg" uses +sin for the y leg
    var windX = windRad == null ? 0 : Math.sin(windRad) * windPx;
    var windY = windRad == null ? 0 : -Math.cos(windRad) * windPx;

    /* the motes: pm2.5 grains — small, ink-soft, each on its own slow
       sine wander layered over the bulk wind. radius scales a touch
       with the reading: worse air is coarser. */
    var coarse = Math.min(1, spec.pm25 / 250);
    var motes = [];
    for (var i = 0; i < count; i++) {
      motes.push({
        x: Math.random() * (w || 1200),
        y: Math.random() * (h || 675),
        r: 0.5 + Math.random() * (1.1 + coarse * 1.3),
        a: 0.05 + Math.random() * 0.22,
        ph: Math.random() * Math.PI * 2,
        sp: 0.13 + Math.random() * 0.4,
        amp: 4 + Math.random() * 16,
        dk: Math.random() < 0.85 // most grains are ink; a few catch the light
      });
    }

    var fps = spec.fps === 30 ? 30 : 30;
    var frame = 1000 / fps;
    var last = 0, running = true, raf = 0;

    function tick(now) {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      if (now - last < frame) return;
      var dt = Math.min(0.1, (now - last) / 1000 || frame / 1000);
      last = now;
      var t = now / 1000;

      ctx.clearRect(0, 0, w, h);
      for (var j = 0; j < motes.length; j++) {
        var m = motes[j];
        m.x += (windX + Math.sin(t * m.sp + m.ph) * m.amp * 0.22) * dt;
        m.y += (windY + Math.cos(t * m.sp * 0.83 + m.ph) * m.amp * 0.18 - 1.1) * dt; // everything settles, slowly
        if (m.x < -8) m.x = w + 7; else if (m.x > w + 8) m.x = -7;
        if (m.y < -8) m.y = h + 7; else if (m.y > h + 8) m.y = -7;
        var shimmer = 0.75 + 0.25 * Math.sin(t * 0.6 + m.ph * 3);
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, 6.2832);
        ctx.fillStyle = m.dk
          ? 'rgba(28,25,19,' + (m.a * shimmer).toFixed(3) + ')'
          : 'rgba(111,103,90,' + (m.a * 0.7 * shimmer).toFixed(3) + ')';
        ctx.fill();
      }
    }
    raf = requestAnimationFrame(tick);

    /* the film never unmounts us, but a hidden tab has no business
       burning frames — pause when the document is hidden. */
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    });

    return { count: count };
  }

  window.Motes = { mount: mount };
})();
