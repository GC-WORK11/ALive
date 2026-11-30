/* /v2/search?q&lat&lon&limit — live-lite place search via OSM Nominatim (keyless).
   Honest downgrade from the original 240k-place gazetteer: fewer lane-level results,
   but real and live. Shape-matches the original wire format. */
const { send } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const q = (u.searchParams.get('q') || '').trim();
    const lat = parseFloat(u.searchParams.get('lat')) || 28.6139;
    const lon = parseFloat(u.searchParams.get('lon')) || 77.209;
    const limit = Math.max(1, Math.min(10, parseInt(u.searchParams.get('limit') || '10', 10) || 10));
    if (!q) return send(res, 200, { q, results: [], count: 0, mode: 'live-lite', generated_at: new Date().toISOString() }, 300);
    const t0 = Date.now();
    const nom = 'https://nominatim.openstreetmap.org/search?format=jsonv2' +
      `&q=${encodeURIComponent(q)}` +
      `&viewbox=76.8,28.9,77.6,28.2&bounded=0` +
      `&limit=${limit}&addressdetails=1`;
    const r = await fetch(nom, { headers: { 'user-agent': 'alive-live-lite (delhi air app)' } });
    if (!r.ok) throw new Error('nominatim ' + r.status);
    const arr = await r.json();
    const results = (Array.isArray(arr) ? arr : []).map((it) => {
      const ilat = parseFloat(it.lat), ilon = parseFloat(it.lon);
      const dlat = (ilat - lat) * 111320, dlon = (ilon - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
      return {
        id: 'osm:' + it.osm_type + '/' + it.osm_id,
        name: it.display_name ? it.display_name.split(',')[0] : q,
        subtitle: (it.type || it.class || '').replace(/_/g, ' '),
        lat: ilat,
        lon: ilon,
        kind: it.type || it.class || 'place',
        match: 'nominatim',
        match_rank: null,
        distance_m: isFinite(dlat) && isFinite(dlon) ? Math.round(Math.hypot(dlat, dlon)) : null,
        source: 'nominatim',
        sources: ['t1'],
      };
    });
    send(res, 200, {
      q,
      bias: { lat, lon },
      results,
      count: results.length,
      t1: results,
      t2: 'disabled:live-lite',
      tiers: ['t1'],
      t1_engine: 'nominatim',
      took_ms: { t1: Date.now() - t0, t2: null, total: Date.now() - t0 },
      mode: 'live-lite',
      live_lite_note: 'openstreetmap search — lane-level depth reduced versus the original gazetteer',
      generated_at: new Date().toISOString(),
    }, 300);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
