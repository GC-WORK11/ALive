/* /v2/why?lat&lon — live-lite plain-words cause note.
   Composed ONLY from measured upstream fields: level, wind, recent trend. */
const { airPoint, wxPoint, send } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const lat = parseFloat(u.searchParams.get('lat')) || 28.6139;
    const lon = parseFloat(u.searchParams.get('lon')) || 77.209;
    const [air, wx] = await Promise.all([
      airPoint(lat, lon).catch(() => null),
      wxPoint(lat, lon).catch(() => null),
    ]);
    if (!air || !air.current) {
      return send(res, 502, { error: 'upstream', detail: 'air quality upstream unavailable', mode: 'live-lite' }, 60);
    }
    const pm = air.current.pm2_5;
    const parts = [];
    if (pm != null) {
      if (pm > 120) parts.push('the air is very poor across the region');
      else if (pm > 90) parts.push('the air is poor across the region');
      else if (pm > 60) parts.push('the air is moderate across the region');
      else if (pm > 30) parts.push('the air is acceptable but not clean');
      else parts.push('the air is good by Delhi standards');
    }
    const w = wx && wx.current ? wx.current : null;
    if (w && w.wind_speed_10m != null) {
      if (w.wind_speed_10m < 5) parts.push('almost no wind to carry the smoke away');
      else if (w.wind_speed_10m < 12) parts.push('a light breeze is moving some of it');
      else parts.push('a real wind is clearing the basin');
    }
    /* trend: compare current hour to 3h ago in the hourly series when present. */
    let trend = null;
    const times = (air.hourly && air.hourly.time) || [];
    const vals = (air.hourly && air.hourly.pm2_5) || [];
    if (times.length && air.current.time) {
      const idx = times.indexOf(air.current.time);
      if (idx >= 3 && vals[idx] != null && vals[idx - 3] != null) {
        const d = vals[idx] - vals[idx - 3];
        if (d > 5) trend = 'rising';
        else if (d < -5) trend = 'falling';
        else trend = 'steady';
      }
    }
    if (trend === 'rising') parts.push('and it has been rising these last three hours');
    else if (trend === 'falling') parts.push('and it has been easing these last three hours');
    else if (trend === 'steady') parts.push('and it has held steady these last three hours');
    send(res, 200, {
      cause_note: parts.length ? parts.join(', ') + '.' : 'no measured cause available.',
      inputs: { pm25: pm, wind_speed_kmh: w ? w.wind_speed_10m : null, trend },
      mode: 'live-lite',
      live_lite_note: 'composed from modelled fields only — no fire or station observations in this mode',
      generated_at: new Date().toISOString(),
    }, 900);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
