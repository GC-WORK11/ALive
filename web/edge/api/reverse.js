/* /v2/reverse?lat&lon — live-lite reverse geocode via OSM Nominatim (keyless). */
const { send } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const lat = parseFloat(u.searchParams.get('lat'));
    const lon = parseFloat(u.searchParams.get('lon'));
    if (!isFinite(lat) || !isFinite(lon)) {
      return send(res, 400, { error: 'bad_request', detail: 'lat and lon required', mode: 'live-lite' }, 0);
    }
    const nom = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=17`;
    const r = await fetch(nom, { headers: { 'user-agent': 'alive-live-lite (delhi air app)' } });
    if (!r.ok) throw new Error('nominatim ' + r.status);
    const j = await r.json();
    send(res, 200, {
      name: j && j.display_name ? j.display_name.split(',').slice(0, 2).join(',') : null,
      display_name: j ? j.display_name : null,
      kind: j ? (j.type || j.class || null) : null,
      source: 'nominatim',
      mode: 'live-lite',
      generated_at: new Date().toISOString(),
    }, 300);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
