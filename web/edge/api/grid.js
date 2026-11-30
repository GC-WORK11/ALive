/* /grid?cells=34&param=pm2_5 — live-lite field lattice for map colouring.
   GeoJSON FeatureCollection of rectangular cells, pm25 per cell, real timestamps. */
const { NCR, gridPoints, airBatch, send, ageSecondsIst } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const cells = Math.max(4, Math.min(100, parseInt(u.searchParams.get('cells') || '34', 10) || 34));
    const cols = Math.max(2, Math.round(Math.sqrt(cells * ((NCR.lonMax - NCR.lonMin) / (NCR.latMax - NCR.latMin)))));
    const rows = Math.max(2, Math.round(cells / cols));
    const pts = gridPoints(cols, rows);
    const batch = await airBatch(pts).catch(() => null);
    if (!batch || !batch.length || !batch[0].current) {
      return send(res, 502, { error: 'upstream', detail: 'air quality upstream unavailable', mode: 'live-lite' }, 60);
    }
    const dLon = (NCR.lonMax - NCR.lonMin) / cols;
    const dLat = (NCR.latMax - NCR.latMin) / rows;
    const features = [];
    pts.forEach((p, k) => {
      const b = batch[k];
      const pm = b && b.current ? b.current.pm2_5 : null;
      if (pm == null) return;
      const x0 = NCR.lonMin + p.i * dLon;
      const y0 = NCR.latMin + p.j * dLat;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[[x0, y0], [x0 + dLon, y0], [x0 + dLon, y0 + dLat], [x0, y0 + dLat], [x0, y0]]],
        },
        properties: { pm25: +(+pm).toFixed(1), conf: 'model' },
      });
    });
    send(res, 200, {
      type: 'FeatureCollection',
      features,
      mode: 'live-lite',
      field_age_s: ageSecondsIst(batch[0].current.time),
      generated_at: new Date().toISOString(),
    }, 900);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
