/* /v2/playtime — live-lite "some hours are kinder": a rolling 24 h of air at
   the anchor (now to this time tomorrow) from the CAMS hourly forecast, with
   the server's own least-bad and heaviest windows, an honest verdict, and
   confidence. Hours carry mid only — CAMS serves no uncertainty band, so
   lo/hi stay honestly null. Copy rule honoured server-side too: never
   "don't go out" — the lighter hour is for what's optional. */
const { airPoint, send, ageSecondsIst } = require('./_om');

const pad = (n) => String(n).padStart(2, '0');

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
    const istNow = new Date(Date.now() + 5.5 * 3600e3);
    const nowH = istNow.getUTCHours();
    const day0 = times[0] ? +times[0].slice(8, 10) : 0;
    let start = times.findIndex((t) => +t.slice(8, 10) === day0 && +t.slice(11, 13) >= nowH);
    if (start < 0) start = 0;
    const hours = [];
    for (let i = start; i < Math.min(start + 24, times.length); i++) {
      const v = series[i];
      if (v == null) continue;
      const hh = +times[i].slice(11, 13);
      const dd = +times[i].slice(8, 10);
      hours.push({
        h: hh,
        ist_label: `${pad(hh)}:00`,
        day_offset: dd === day0 ? 0 : 1,
        pm25_mid: +v.toFixed(1),
        pm25_lo: null,
        pm25_hi: null,
      });
    }
    if (hours.length < 2) {
      return send(res, 502, { error: 'upstream', detail: 'no hourly values', mode: 'live-lite' }, 60);
    }
    const idxOf = (pred) => { let b = 0; hours.forEach((x, i) => { if (pred(x, hours[b])) b = i; }); return b; };
    const run = (center, sign) => {
      // contiguous run around `center` while within 4 µg/m³ of its value
      const c = center.pm25_mid;
      let i0 = hours.indexOf(center), i1 = i0;
      const within = (x) => sign > 0 ? x.pm25_mid >= c - 4 : x.pm25_mid <= c + 4;
      while (i0 > 0 && within(hours[i0 - 1])) i0--;
      while (i1 < hours.length - 1 && within(hours[i1 + 1])) i1++;
      return [i0, i1];
    };
    const win = (i0, i1) => {
      const span = hours.slice(i0, i1 + 1);
      return {
        start_h: hours[i0].h,
        end_h: hours[i1].h,
        pm25_mid: +(span.reduce((s, x) => s + x.pm25_mid, 0) / span.length).toFixed(1),
        start_label: hours[i0].ist_label,
        end_label: `${pad((hours[i1].h + 1) % 24)}:00`,
        start_day_offset: hours[i0].day_offset,
        end_day_offset: hours[i1].day_offset,
      };
    };
    const li = idxOf((x, b) => x.pm25_mid < b.pm25_mid);
    const hi2 = idxOf((x, b) => x.pm25_mid > b.pm25_mid);
    const [l0, l1] = run(hours[li], -1);
    const [h0, h1] = run(hours[hi2], 1);
    const lightest = hours[li];
    const heaviest = hours[hi2];
    const mean = +(hours.reduce((s, x) => s + x.pm25_mid, 0) / hours.length).toFixed(1);
    const spread = heaviest.pm25_mid - lightest.pm25_mid;
    const flat = spread < 8;
    const bestSpan = l1 - l0 + 1;
    const best_window = !flat && bestSpan >= 2 ? win(l0, l1) : null;
    const worst_window = spread >= 15 ? win(h0, h1) : null;
    const dayWord = (x) => (x.day_offset === 0 ? 'today' : 'tomorrow');
    const verdict = flat
      ? `flat all day — every hour within ${spread.toFixed(0)} µg/m³ of every other, so the clock is yours`
      : `${dayWord(lightest)} around ${lightest.ist_label} is the kind end of the day — ${spread.toFixed(0)} µg/m³ under the heaviest stretch`;
    const decisions = [];
    if (!flat && best_window) {
      decisions.push({ line: `the optional things — the run, the errands, the terrace — belong around ${dayWord(lightest)} ${lightest.ist_label}, when the air is at its lightest` });
    }
    if (worst_window) {
      decisions.push({ line: `${dayWord(heaviest)} ${heaviest.ist_label} is the heaviest hour — what can move, moves away from it` });
    }
    if (flat) {
      decisions.push({ line: 'no hour is meaningfully kinder — pick by your own clock, not the air' });
    }
    const ageS = a.current && a.current.time ? ageSecondsIst(a.current.time) : null;
    send(res, 200, {
      ts: Date.now() / 1000,
      mode: 'live-lite',
      source: 'open-meteo/cams hourly forecast',
      lat, lon,
      now_pm25: a.current && a.current.pm2_5 != null ? +a.current.pm2_5.toFixed(1) : null,
      field_age_s: ageS,
      forecast: { model: 'cams', age_s: ageS, note: 'model forecast — no station calibration in live-lite' },
      hours,
      mean_pm25: mean,
      flat,
      best_window,
      worst_window,
      verdict,
      decisions,
      confidence: !flat && bestSpan >= 3 && spread >= 20 ? 'hi' : !flat && bestSpan >= 2 ? 'med' : 'lo',
      nearest_station_km: null,
      note: 'CAMS model forecast at the anchor — no station calibration in live-lite',
      generated_at: new Date().toISOString(),
    }, 600);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
