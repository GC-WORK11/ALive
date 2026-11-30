/* live-lite shared helpers — keyless upstreams, honest shapes.
   Every response carries mode:"live-lite" and real upstream timestamps.
   Nothing is fabricated: fields we cannot measure are null or absent. */

const OM_AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const OM_WX = 'https://api.open-meteo.com/v1/forecast';

/* NCR service box (matches the original field lattice). */
const NCR = { lonMin: 76.8, lonMax: 77.6, latMin: 28.2, latMax: 28.9 };

function gridPoints(cols, rows) {
  const pts = [];
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      pts.push({
        lon: NCR.lonMin + ((i + 0.5) / cols) * (NCR.lonMax - NCR.lonMin),
        lat: NCR.latMin + ((j + 0.5) / rows) * (NCR.latMax - NCR.latMin),
        i, j,
      });
    }
  }
  return pts;
}

/* open-meteo accepts comma-separated multi-location arrays in one call. */
async function airBatch(pts) {
  const lat = pts.map((p) => p.lat.toFixed(4)).join(',');
  const lon = pts.map((p) => p.lon.toFixed(4)).join(',');
  const url = `${OM_AIR}?latitude=${lat}&longitude=${lon}` +
    '&current=pm2_5,pm10,nitrogen_dioxide,aerosol_optical_depth,dust' +
    '&timezone=Asia%2FKolkata';
  const r = await fetch(url, { headers: { 'user-agent': 'alive-live-lite' } });
  if (!r.ok) throw new Error('open-meteo air ' + r.status);
  const j = await r.json();
  return Array.isArray(j) ? j : [j];
}

async function airPoint(lat, lon) {
  const url = `${OM_AIR}?latitude=${lat}&longitude=${lon}` +
    '&current=pm2_5,pm10,nitrogen_dioxide,aerosol_optical_depth,dust' +
    '&hourly=pm2_5&forecast_days=2&timezone=Asia%2FKolkata';
  const r = await fetch(url, { headers: { 'user-agent': 'alive-live-lite' } });
  if (!r.ok) throw new Error('open-meteo air ' + r.status);
  return r.json();
}

async function wxPoint(lat, lon) {
  const url = `${OM_WX}?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,precipitation,is_day,wind_speed_10m,wind_direction_10m,visibility' +
    '&timezone=Asia%2FKolkata';
  const r = await fetch(url, { headers: { 'user-agent': 'alive-live-lite' } });
  if (!r.ok) throw new Error('open-meteo wx ' + r.status);
  return r.json();
}

/* EPA US AQI from pm2.5 — standard breakpoints, real math. */
function usAqiPm25(c) {
  if (c == null || !isFinite(c)) return null;
  const bp = [
    [0.0, 12.0, 0, 50], [12.1, 35.4, 51, 100], [35.5, 55.4, 101, 150],
    [55.5, 150.4, 151, 200], [150.5, 250.4, 201, 300], [250.5, 500.4, 301, 500],
  ];
  for (const [lo, hi, alo, ahi] of bp) {
    if (c >= lo && c <= hi) return ((ahi - alo) / (hi - lo)) * (c - lo) + alo;
  }
  return 500;
}

/* GRAP indicative stage from pm2.5 — same bands the original server used. */
function grapStage(pm) {
  if (pm == null || !isFinite(pm)) return { indicative_stage: null, basis_pm25: null, note: 'indicative only — legal GRAP stage is declared by CAQM' };
  const s = pm <= 60 ? 0 : pm <= 90 ? 1 : pm <= 120 ? 2 : pm <= 250 ? 3 : 4;
  return { indicative_stage: s, basis_pm25: +pm.toFixed(1), note: 'indicative only — legal GRAP stage is declared by CAQM' };
}

function cacheHeaders(seconds) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 6}`,
    'access-control-allow-origin': '*',
  };
}

function send(res, code, obj, cacheS = 900) {
  const body = JSON.stringify(obj);
  res.writeHead(code, cacheHeaders(cacheS));
  res.end(body);
}

/* open-meteo returns local-time ISO without offset; parse as UTC+5:30 explicitly. */
function ageSecondsIst(isoTime) {
  if (!isoTime) return null;
  const t = new Date(isoTime + '+05:30').getTime();
  if (!isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 1000));
}

module.exports = { NCR, gridPoints, airBatch, airPoint, wxPoint, usAqiPm25, grapStage, send, ageSecondsIst };
