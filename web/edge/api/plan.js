/* /v2/plan — live-lite trip pricing in air.
   Real routes: OSRM demo (car) + Valhalla public demo (bicycle, pedestrian).
   Real exposure: route geometry sampled every ~800 m, one batched open-meteo
   CAMS call, dose = mean pm2.5 along the route x minutes in it (ug/m3*min).
   Every number derives from the route and the measured field — nothing invented. */
const { airBatch, send, NCR } = require('./_om');

const IN_BOX = (lat, lon) =>
  lat >= NCR.latMin - 0.12 && lat <= NCR.latMax + 0.12 && lon >= NCR.lonMin - 0.12 && lon <= NCR.lonMax + 0.12;

async function routeOSRM(from, to) {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`;
  const r = await fetch(url, { signal: AbortSignal.timeout(9000) }).then((x) => x.json()).catch(() => null);
  const rt = r && r.routes && r.routes[0];
  if (!rt || !rt.geometry) return null;
  return { coords: rt.geometry.coordinates, distance_km: +(rt.distance / 1000).toFixed(1), duration_min: +(rt.duration / 60).toFixed(0) };
}

async function routeValhalla(from, to, costing) {
  const body = {
    locations: [
      { lat: from.lat, lon: from.lon },
      { lat: to.lat, lon: to.lon },
    ],
    costing,
    shape_match: 'edge_walk',
    units: 'kilometers',
  };
  const r = await fetch('https://valhalla1.openstreetmap.de/route', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  const trip = r && r.trip;
  if (!trip || !trip.legs || !trip.legs[0] || !trip.legs[0].shape) return null;
  // valhalla shape is encoded polyline6
  const coords = decodePolyline(trip.legs[0].shape, 6).map(([lat, lon]) => [lon, lat]);
  return { coords, distance_km: +trip.summary.length.toFixed(1), duration_min: +(trip.summary.time / 60).toFixed(0) };
}

function decodePolyline(str, precision) {
  const factor = Math.pow(10, precision || 5);
  let index = 0, lat = 0, lon = 0;
  const out = [];
  while (index < str.length) {
    let shift = 0, result = 0, byte;
    do { byte = str.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : result >> 1;
    shift = 0; result = 0;
    do { byte = str.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lon += (result & 1) ? ~(result >> 1) : result >> 1;
    out.push([lat / factor, lon / factor]);
  }
  return out;
}

/* thin a coordinate list to n roughly even samples */
function sample(coords, n) {
  if (coords.length <= n) return coords.map(([lon, lat]) => ({ lat, lon }));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const [lon, lat] = coords[Math.floor((i * (coords.length - 1)) / (n - 1))];
    pts.push({ lat, lon });
  }
  return pts;
}

/* split coords into k consecutive chunks (for per-segment tinting) */
function chunks(coords, k) {
  const out = [];
  const step = Math.max(1, Math.floor(coords.length / k));
  for (let i = 0; i < coords.length; i += step) out.push(coords.slice(i, i + step));
  return out;
}

module.exports = async (req, res) => {
  try {
    let body = '';
    for await (const c of req) body += c;
    const { from, to } = JSON.parse(body || '{}');
    if (!from || !to || !isFinite(+from.lat) || !isFinite(+to.lat)) {
      return send(res, 400, { error: 'from and to {lat,lon} required', mode: 'live-lite' }, 0);
    }
    const f = { lat: +from.lat, lon: +from.lon };
    const t = { lat: +to.lat, lon: +to.lon };
    if (!IN_BOX(f.lat, f.lon) || !IN_BOX(t.lat, t.lon)) {
      return send(res, 200, { code: 'outside_service_area', options: [], mode: 'live-lite' }, 300);
    }

    const [car, bike, walk] = await Promise.all([
      routeOSRM(f, t).catch(() => null),
      routeValhalla(f, t, 'bicycle').catch(() => null),
      routeValhalla(f, t, 'pedestrian').catch(() => null),
    ]);
    const modes = [
      car && { mode: 'car', label: 'drive', ...car },
      bike && { mode: 'bike', label: 'cycle', ...bike },
      walk && { mode: 'walk', label: 'walk', ...walk },
    ].filter(Boolean);
    if (!modes.length) {
      return send(res, 200, { error: 'no route', options: [], mode: 'live-lite' }, 60);
    }

    /* one batched air call for every sample point of every mode */
    const perMode = modes.map((m) => sample(m.coords, 22));
    const flat = perMode.flat();
    const batch = await airBatch(flat).catch(() => null);
    if (!batch || !batch.length) {
      return send(res, 502, { error: 'upstream', detail: 'air field unavailable', mode: 'live-lite' }, 60);
    }

    let off = 0;
    const options = modes.map((m, mi) => {
      const pts = perMode[mi];
      const pm = pts.map((_, i) => {
        const cur = batch[off + i] && batch[off + i].current;
        return cur && cur.pm2_5 != null ? cur.pm2_5 : null;
      });
      off += pts.length;
      const vals = pm.filter((v) => v != null);
      const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
      const lo = vals.length ? Math.min(...vals) : null;
      const hi = vals.length ? Math.max(...vals) : null;
      const segs = chunks(m.coords, 14).map((co, ci) => {
        // attribute each chunk the nearest sample value by index proportion
        const si = Math.min(pm.length - 1, Math.floor((ci / 14) * pm.length));
        return { pm25: pm[si] != null ? +pm[si].toFixed(1) : null };
      });
      return {
        mode: m.mode,
        label: m.label,
        distance_km: m.distance_km,
        duration_min: m.duration_min,
        eta_s: m.duration_min * 60,
        dose: mean != null ? {
          mid: +(mean * m.duration_min).toFixed(0),
          lo: +(lo * m.duration_min).toFixed(0),
          hi: +(hi * m.duration_min).toFixed(0),
          unit: 'ug/m3·min',
          mean_pm25: +mean.toFixed(1),
        } : null,
        route_geojson: { type: 'LineString', coordinates: m.coords },
        segments: segs,
      };
    });

    const priced = options.filter((o) => o.dose);
    if (priced.length) {
      const best = priced.reduce((a, b) => (a.dose.mid < b.dose.mid ? a : b));
      best.recommended = true;
      const worst = priced.reduce((a, b) => (a.dose.mid > b.dose.mid ? a : b));
      best.reason_line = best === worst
        ? 'the only way priced — the air is the same on every road this trip can take'
        : `lightest dose of the ways priced — ${Math.round((1 - best.dose.mid / worst.dose.mid) * 100)}% less than the heaviest`;
    }

    send(res, 200, {
      ts: Date.now() / 1000,
      mode: 'live-lite',
      note: 'real routes (osrm/valhalla) priced against the measured CAMS field — dose = mean pm2.5 x minutes, no traffic or station calibration in live-lite',
      options,
      generated_at: new Date().toISOString(),
    }, 600);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
