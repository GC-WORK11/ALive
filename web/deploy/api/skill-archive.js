/* /api/skill-archive — the archiving half of /v2/skill, cron-driven.
   Once per run: capture the CURRENT as-issued CAMS hourly pm2.5 forecast
   for the NCR lattice centroid and append it as one JSONL row to
   server/data/forecast-archive.jsonl in the repo, through the GitHub
   contents API. The archive is public and auditable — the product grades
   itself in the open. No row is ever rewritten: as-issued means immutable. */
const OM_AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const REPO = 'GC-WORK11/ALive';
const PATH = 'server/data/forecast-archive.jsonl';

module.exports = async (req, res) => {
  try {
    const tok = process.env.ALIVE_ARCHIVE_GH_TOKEN;
    if (!tok) return res.status(500).json({ error: 'no archive token configured', mode: 'live-lite' });
    const lat = 28.6139, lon = 77.209; // connaught place — the lattice anchor
    const url = `${OM_AIR}?latitude=${lat}&longitude=${lon}` +
      '&hourly=pm2_5&forecast_days=3&timezone=Asia%2FKolkata';
    const r = await fetch(url, { headers: { 'user-agent': 'alive-skill-archive' } });
    if (!r.ok) return res.status(502).json({ error: 'upstream', detail: 'open-meteo ' + r.status });
    const j = await r.json();
    const hours = (j.hourly && j.hourly.time || []).map((t, i) => ({
      t, pm25: j.hourly.pm2_5[i] == null ? null : +j.hourly.pm2_5[i],
    })).filter((h) => h.pm25 != null);
    if (!hours.length) return res.status(502).json({ error: 'upstream', detail: 'no hourly values' });
    const row = JSON.stringify({
      issued_at: new Date().toISOString(),
      lat, lon,
      hours,
    }) + '\n';

    // read current file (for its sha), append, write back — contents API, base64
    const gh = { Authorization: 'Bearer ' + tok, 'user-agent': 'alive-skill-archive', accept: 'application/vnd.github+json' };
    const cur = await fetch(`https://api.github.com/repos/${REPO}/contents/${PATH}`, { headers: gh });
    let sha, existing = '';
    if (cur.ok) {
      const cj = await cur.json();
      sha = cj.sha;
      existing = Buffer.from(cj.content || '', 'base64').toString('utf8');
    }
    // keep the archive bounded: drop rows older than 21 days (grading horizon is 72h; margin generous)
    const cutoff = Date.now() - 21 * 86400e3;
    const kept = existing.split('\n').filter((line) => {
      if (!line.trim()) return false;
      try { return Date.parse(JSON.parse(line).issued_at) > cutoff; } catch (e) { return false; }
    }).join('\n');
    const body = {
      message: 'forecast archive: ' + new Date().toISOString().slice(0, 16) + ' issue',
      content: Buffer.from((kept ? kept + '\n' : '') + row, 'utf8').toString('base64'),
      branch: 'main',
    };
    if (sha) body.sha = sha;
    const put = await fetch(`https://api.github.com/repos/${REPO}/contents/${PATH}`, {
      method: 'PUT', headers: gh, body: JSON.stringify(body),
    });
    if (!put.ok) return res.status(502).json({ error: 'github write failed', detail: 'status ' + put.status });
    res.status(200).json({ ok: true, hours_archived: hours.length, issued_at: JSON.parse(row).issued_at, mode: 'live-lite' });
  } catch (e) {
    res.status(500).json({ error: 'internal', detail: String((e && e.message) || e) });
  }
};
