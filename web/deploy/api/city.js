/* /v2/city — live-lite city overview.
   Samples a 5x5 lattice over NCR in one keyless upstream call, real timestamps. */
const { gridPoints, airBatch, airPoint, wxPoint, send, ageSecondsIst } = require('./_om');

module.exports = async (req, res) => {
  try {
    const pts = gridPoints(5, 5);
    const [batch, wx, cp] = await Promise.all([
      airBatch(pts).catch(() => null),
      wxPoint(28.6139, 77.209).catch(() => null),
      airPoint(28.6139, 77.209).catch(() => null),
    ]);
    if (!batch || !batch.length || !batch[0].current) {
      return send(res, 502, { error: 'upstream', detail: 'air quality upstream unavailable', mode: 'live-lite' }, 60);
    }
    const vals = batch.map((b) => (b.current && b.current.pm2_5) || null).filter((v) => v != null).sort((a, b) => a - b);
    if (!vals.length) {
      return send(res, 502, { error: 'upstream', detail: 'no pm2_5 values in upstream batch', mode: 'live-lite' }, 60);
    }
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const median = vals[Math.floor(vals.length / 2)];
    const max = vals[vals.length - 1];
    const age = ageSecondsIst(batch[0].current.time);
    const w = wx && wx.current ? wx.current : null;
    const wind = {
      speed_kmh: w && w.wind_speed_10m != null ? +(+w.wind_speed_10m).toFixed(1) : null,
      from_deg: w && w.wind_direction_10m != null ? +w.wind_direction_10m : null,
      factor: null,
    };
    /* next_hours — the film's lightest-hour beat reads these. hourly forecast
       at the connaught place centroid, h = whole hours ahead of the current
       IST hour (0 = this hour). null entries dropped, never invented. */
    let nextHours = [];
    if (cp && cp.hourly && Array.isArray(cp.hourly.time) && Array.isArray(cp.hourly.pm2_5)) {
      const times = cp.hourly.time, valsH = cp.hourly.pm2_5;
      const istNow = new Date(Date.now() + 5.5 * 3600e3);
      const nowKey = istNow.toISOString().slice(0, 13); // UTC hour of the IST wall clock — matches upstream labels
      let startIdx = times.findIndex((t) => t.slice(0, 13) === nowKey);
      if (startIdx < 0) {
        // fall back: first hour at or after now in wall-time compare
        const nowStr = istNow.toISOString().slice(0, 16);
        startIdx = times.findIndex((t) => t >= nowStr);
      }
      if (startIdx >= 0) {
        for (let i = startIdx; i < Math.min(startIdx + 24, times.length); i++) {
          if (valsH[i] == null) continue;
          nextHours.push({
            h: i - startIdx,
            pm25: +(+valsH[i]).toFixed(1),
            start: times[i],
          });
        }
      }
    }
    const above15 = Math.round((vals.filter((v) => v > 15).length / vals.length) * 100);
    const above60 = Math.round((vals.filter((v) => v > 60).length / vals.length) * 100);
    send(res, 200, {
      ts: Date.now() / 1000,
      pm25_stats: {
        n: vals.length,
        mean: +mean.toFixed(1),
        median: +median.toFixed(1),
        max: +max.toFixed(1),
        above_who24h_15: above15,
        above_cpcb_60: above60,
        note: '% of sampled NCR points above each 24h guideline',
      },
      field: {
        source: 'open-meteo/cams',
        samples: vals.length,
        station_readings: 0,
        age_s: age,
        refresh_ttl_s: 900,
        wind,
        kriging: 'none — coarse model grid, honestly labeled',
      },
      field_age_s: age,
      wind,
      next_hours: nextHours,
      sources: {
        model: { up: true, source: 'open-meteo/cams' },
        stations: { up: false, count: 0 },
        fires: { up: false, count: null },
        location: { up: false },
      },
      trips: { days: {}, cells_tracked: 0, corridors_publishable: 0 },
      mode: 'live-lite',
      live_lite_note: 'coarse CAMS model data refreshed hourly — no station calibration, no fires feed, no community trips in this mode',
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
