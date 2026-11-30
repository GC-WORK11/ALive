/* /v2/playtime — live-lite "some hours are kinder": the next 24 hours of air
   at the anchor from the CAMS hourly forecast, the least-bad contiguous
   window honestly computed, the server's own words. No "don't go out"
   copy — the lighter hour is for what's optional. */
const { airPoint, send, ageSecondsIst } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const lat = +u.searchParams.get('lat');
    const lon = +u.searchParams.get('lon');
    if (!isFinite(lat) || !isFinite(lon)) {
      return send(res, 400, { error: 'lat and lon required', mode: 'live-lite' }, 0);
    }
    if (lat < 27.9 || lat > 29.5 || lon < 76.3 || lon > 77.9) {
      return send(res, 200, { error: 'outside_service_area', mode: 'live-lite' }, 300);
    }
    const a = await airPoint(lat, lon).catch(() => null);
    if (!a || !a.hourly || !a.hourly.time) {
      return send(res, 502, { error: 'upstream', detail: 'air field unavailable', mode: 'live-lite' }, 60);
    }
    const times = a.hourly.time;
    const series = a.hourly.pm2_5 || [];
    const nowH = new Date(Date.now() + 5.5 * 3600e3).getHours(); // IST hour
    const todayD = times[0] ? +times[0].slice(8, 10) : 0;
    // hours from now forward, 24 of them
    let start = times.findIndex((t) => +t.slice(8, 10) === todayD && +t.slice(11, 13) >= nowH);
    if (start < 0) start = 0;
    const hours = [];
    for (let i = start; i < Math.min(start + 24, times.length); i++) {
      const v = series[i];
      if (v == null) continue;
      hours.push({
        t: times[i],
        hour_ist: +times[i].slice(11, 13),
        day: +times[i].slice(8, 10) === todayD ? 'today' : 'tomorrow',
        pm25: +v.toFixed(1),
      });
    }
    if (!hours.length) {
      return send(res, 502, { error: 'upstream', detail: 'no hourly values', mode: 'live-lite' }, 60);
    }
    // least-bad contiguous window: lightest hour, extended while within 4 µg/m³
    let li = 0;
    hours.forEach((h, i) => { if (h.pm25 < hours[li].pm25) li = i; });
    let ws = li, we = li;
    while (ws > 0 && hours[ws - 1].pm25 <= hours[li].pm25 + 4) ws--;
    while (we < hours.length - 1 && hours[we + 1].pm25 <= hours[li].pm25 + 4) we++;
    const span = we - ws + 1;
    const lightest = hours[li];
    const heaviest = hours.reduce((x, y) => (x.pm25 > y.pm25 ? x : y));
    const best_window = span >= 2 ? {
      start_t: hours[ws].t,
      end_t: hours[we].t,
      hours: span,
      mean_pm25: +(hours.slice(ws, we + 1).reduce((s, h) => s + h.pm25, 0) / span).toFixed(1),
      label: `${hours[ws].hour_ist}:00–${(hours[we].hour_ist + 1) % 24}:00 ${hours[ws].day}`,
    } : null;
    const spread = heaviest.pm25 - lightest.pm25;
    send(res, 200, {
      ts: Date.now() / 1000,
      mode: 'live-lite',
      source: 'open-meteo/cams hourly forecast',
      lat, lon,
      now_pm25: a.current && a.current.pm2_5 != null ? +a.current.pm2_5.toFixed(1) : null,
      field_age_s: a.current && a.current.time ? ageSecondsIst(a.current.time) : null,
      hours,
      lightest_hour: lightest,
      heaviest_hour: heaviest,
      best_window,
      confidence: span >= 3 && spread >= 15 ? 'solid' : span >= 2 ? 'thin' : 'flat',
      decisions: spread < 8
        ? `the next day is flat within ${spread.toFixed(0)} µg/m³ — no hour is meaningfully kinder, pick by your own clock`
        : `${lightest.day} ${lightest.hour_ist}:00 is the lightest hour — ${spread.toFixed(0)} µg/m³ under the heaviest. the optional things belong there.`,
      note: 'CAMS model forecast at the anchor — no station calibration in live-lite',
      generated_at: new Date().toISOString(),
    }, 600);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
