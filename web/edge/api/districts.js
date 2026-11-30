/* /v2/districts — live-lite per-district current air.
   One batched open-meteo call at each district's geographic centre (centres
   computed from the real OSM boundary polygons served at /ncr.geojson).
   No station calibration in this mode — honestly labeled. */
const { airBatch, send, ageSecondsIst, usAqiPm25 } = require('./_om');

const CENTRES = [
  { name: 'Delhi', lat: 28.6549, lon: 77.1157 },
  { name: 'Noida', lat: 28.5156, lon: 77.428 },
  { name: 'Ghaziabad', lat: 28.7566, lon: 77.5291 },
  { name: 'Meerut', lat: 29.0137, lon: 77.7783 },
  { name: 'Palwal', lat: 28.093, lon: 77.2927 },
  { name: 'Jhajjar', lat: 28.6935, lon: 76.6614 },
  { name: 'Nuh', lat: 28.0062, lon: 77.1072 },
  { name: 'Baghpat', lat: 29.0875, lon: 77.3167 },
  { name: 'Faridabad', lat: 28.301, lon: 77.3441 },
  { name: 'Sonipat', lat: 29.0317, lon: 76.8577 },
  { name: 'Panipat', lat: 29.3722, lon: 76.9147 },
  { name: 'Rohtak', lat: 28.9076, lon: 76.5519 },
  { name: 'Rewari', lat: 28.2394, lon: 76.4861 },
  { name: 'Gurugram', lat: 28.3364, lon: 76.9778 },
];

function band(pm) {
  if (pm == null) return null;
  if (pm <= 15) return 'good';
  if (pm <= 30) return 'satisfactory';
  if (pm <= 60) return 'moderate';
  if (pm <= 90) return 'poor';
  if (pm <= 120) return 'very poor';
  return 'severe';
}

module.exports = async (req, res) => {
  try {
    const batch = await airBatch(CENTRES).catch(() => null);
    if (!batch || !batch.length || !batch[0].current) {
      return send(res, 502, { error: 'upstream', detail: 'air quality upstream unavailable', mode: 'live-lite' }, 60);
    }
    const districts = CENTRES.map((c, i) => {
      const cur = batch[i] && batch[i].current ? batch[i].current : null;
      const pm = cur && cur.pm2_5 != null ? +cur.pm2_5.toFixed(1) : null;
      return {
        name: c.name,
        center: { lat: c.lat, lon: c.lon },
        pm25: pm,
        aqi_us: pm != null ? usAqiPm25(pm) : null,
        band: band(pm),
        age_s: cur && cur.time ? ageSecondsIst(cur.time) : null,
      };
    });
    const live = districts.filter((d) => d.pm25 != null);
    const mean = live.length ? +(live.reduce((s, d) => s + d.pm25, 0) / live.length).toFixed(1) : null;
    send(res, 200, {
      ts: Date.now() / 1000,
      mode: 'live-lite',
      source: 'open-meteo/cams',
      note: 'district-centre readings from the CAMS model grid — no station calibration in live-lite',
      mean_pm25: mean,
      lightest: live.length ? live.reduce((a, b) => (a.pm25 < b.pm25 ? a : b)).name : null,
      heaviest: live.length ? live.reduce((a, b) => (a.pm25 > b.pm25 ? a : b)).name : null,
      districts,
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
