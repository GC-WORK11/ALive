/* /v2/stays — live-lite "where to stay": real lodging near the anchor,
   scored by tonight's air. Hotels/guest-houses from OSM Nominatim bounded
   search (real places), air from one batched open-meteo CAMS hourly call at
   each property's real coordinates. window = tonight 21:00–07:00 IST — the
   hours a stay is actually for. Nothing invented: no rows without real
   lodging results, honest sparse flag when coverage is thin. */
const { send, ageSecondsIst } = require('./_om');

const OM_AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';

function distKm(a, b) {
  const dy = (a.lat - b.lat) * 110.6;
  const dx = (a.lon - b.lon) * 111.3 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const lat = +u.searchParams.get('lat');
    const lon = +u.searchParams.get('lon');
    if (!isFinite(lat) || !isFinite(lon)) {
      return send(res, 400, { error: 'lat and lon required', mode: 'live-lite' }, 0);
    }
    // outside the NCR field the answer is honest absence
    if (lat < 27.9 || lat > 29.5 || lon < 76.3 || lon > 77.9) {
      return send(res, 200, { error: 'outside_service_area', mode: 'live-lite' }, 300);
    }

    // real lodging from OSM, bounded ±~4km box around the anchor
    const d = 0.045;
    const vb = `${lon - d},${lat + d},${lon + d},${lat - d}`;
    const nomUrl = 'https://nominatim.openstreetmap.org/search?' +
      `q=hotel&format=json&limit=14&viewbox=${vb}&bounded=1`;
    const nom = await fetch(nomUrl, {
      headers: { 'user-agent': 'alive-live-lite (delhi-is-alive.vercel.app)' },
      signal: AbortSignal.timeout(9000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (nom === null) {
      // upstream failed — never let a failure read as "nothing here"
      return send(res, 502, { error: 'upstream', detail: 'lodging search unavailable', mode: 'live-lite' }, 60);
    }
    const places = (Array.isArray(nom) ? nom : [])
      .filter((p) => isFinite(+p.lat) && isFinite(+p.lon))
      .slice(0, 12)
      .map((p) => ({
        name: String(p.display_name || '').split(',')[0].trim(),
        kind: p.type === 'guest_house' ? 'guest house' : 'hotel',
        lat: +p.lat,
        lon: +p.lon,
      }))
      .filter((p) => p.name);
    if (!places.length) {
      return send(res, 200, { error: 'no_lodging_rows', mode: 'live-lite', stays: [] }, 300);
    }

    // one batched hourly air call — the anchor FIRST, then every property,
    // so anchor_pm is the field at the anchor itself, not at some hotel.
    const lats = [lat.toFixed(4), ...places.map((p) => p.lat.toFixed(4))].join(',');
    const lons = [lon.toFixed(4), ...places.map((p) => p.lon.toFixed(4))].join(',');
    const airUrl = `${OM_AIR}?latitude=${lats}&longitude=${lons}` +
      '&current=pm2_5&hourly=pm2_5&forecast_days=2&timezone=Asia%2FKolkata';
    const air = await fetch(airUrl, {
      headers: { 'user-agent': 'alive-live-lite' },
      signal: AbortSignal.timeout(12000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const arr = air ? (Array.isArray(air) ? air : [air]) : null;
    if (!arr || !arr.length || !arr[0].hourly) {
      return send(res, 502, { error: 'upstream', detail: 'air field unavailable', mode: 'live-lite' }, 60);
    }

    // scoring window: the next 24 forecast hours from now — the app's own
    // words are "the next-24 h air at this address", so that is what the
    // server scores.
    const times = arr[0].hourly.time || [];
    const istNow = new Date(Date.now() + 5.5 * 3600e3);
    const nowH = istNow.getUTCHours();
    const day0 = +times[0].slice(8, 10);
    let first = times.findIndex((t) => +t.slice(8, 10) === day0 && +t.slice(11, 13) >= nowH);
    if (first < 0) first = 0;
    const winIdx = [];
    for (let i = first; i < Math.min(first + 24, times.length); i++) winIdx.push(i);
    const anchor = { lat, lon };
    const rows = places.map((p, i) => {
      const a = arr[i + 1] || arr[0];
      const cur = a.current && a.current.pm2_5 != null ? +a.current.pm2_5.toFixed(1) : null;
      const series = (a.hourly && a.hourly.pm2_5) || [];
      const win = winIdx.map((x) => series[x]).filter((v) => v != null);
      const wmean = win.length ? +(win.reduce((s, v) => s + v, 0) / win.length).toFixed(1) : null;
      return {
        name: p.name,
        kind: p.kind,
        lat: p.lat,
        lon: p.lon,
        dist_km: +distKm(anchor, p).toFixed(1),
        pm25_now: cur,
        window_mean_ug: wmean,
        n_hours: win.length,
        scored_on: win.length >= 12 ? '24h' : win.length ? 'now' : 'unrated',
        sparse: win.length < 12 || null,
        nearest_station_km: null,
      };
    });
    rows.sort((x, y) => (x.window_mean_ug || 9e3) - (y.window_mean_ug || 9e3));
    // cleaner_by_ug compares LIVE reads — the anchor's current against each
    // stay's current — exactly what the app's detail sheet says it is.
    const anchorCur = arr[0].current && arr[0].current.pm2_5 != null ? +arr[0].current.pm2_5.toFixed(1) : null;
    if (anchorCur != null) {
      for (const r of rows) {
        if (r.pm25_now != null) r.cleaner_by_ug = +(anchorCur - r.pm25_now).toFixed(1);
      }
    }

    send(res, 200, {
      ts: Date.now() / 1000,
      mode: 'live-lite',
      source: 'osm-nominatim lodging + open-meteo/cams hourly',
      note: 'real hotels near the anchor scored by the model field over the next 24 forecast hours — no station calibration in live-lite',
      anchor_pm: anchorCur,
      scored_h: winIdx.length,
      // honest in live-lite: there is no monitor calibration anywhere, so the
      // whole read is thin in the station sense — said once at the top level,
      // not spammed per row.
      sparse: true,
      nearest_station_km: null,
      field_age_s: arr[0].current && arr[0].current.time ? ageSecondsIst(arr[0].current.time) : null,
      stays: rows,
      generated_at: new Date().toISOString(),
    }, 600);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
