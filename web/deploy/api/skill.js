/* /v2/skill — the product grading its own forecast, in public.

   What this is, exactly:
   - REAL GRADES: rows in the public archive (server/data/forecast-archive.jsonl)
     pair the forecast as-issued at time T0 for target hour H with what the same
     upstream field later analysed for H. MAE by horizon bucket, n published.
     Only hours that were in the FUTURE at issue time count — a prediction of
     the past is not a forecast.
   - What it is NOT: a measure against station truth. Ground stations are
     key-gated in live-lite mode, so the realized reference is the model's own
     analysis field. That grades our upstream's internal consistency, and we
     say so, in so many words, every time.
   - STABILITY PROXY meanwhile: how much consecutive issues disagree about the
     SAME target hour. Stability is not accuracy and is never presented as such.
   The degradation ladder is the contract: thin (n=0) → accumulating (real
   pairs exist but few) → graded. Nothing invented at any rung. */
const { send } = require('./_om');

const ARCHIVE_URL = 'https://raw.githubusercontent.com/GC-WORK11/ALive/main/server/data/forecast-archive.jsonl';
const OM_AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const LAT = 28.6139, LON = 77.209;

async function readArchive() {
  const r = await fetch(ARCHIVE_URL, { headers: { 'user-agent': 'alive-live-lite' }, signal: AbortSignal.timeout(9000) }).catch(() => null);
  if (!r || !r.ok) return [];
  const txt = await r.text();
  return txt.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}

async function readRealized() {
  /* the upstream's own analysis for the last 3 days — the reference the
     archive's target hours are graded against, honestly labelled */
  const url = `${OM_AIR}?latitude=${LAT}&longitude=${LON}` +
    '&hourly=pm2_5&past_days=3&forecast_days=1&timezone=Asia%2FKolkata';
  const r = await fetch(url, { headers: { 'user-agent': 'alive-live-lite' }, signal: AbortSignal.timeout(9000) }).catch(() => null);
  if (!r || !r.ok) return null;
  const j = await r.json();
  const out = {};
  (j.hourly && j.hourly.time || []).forEach((t, i) => {
    const v = j.hourly.pm2_5[i];
    if (v != null) out[t] = +v;
  });
  return out;
}

const ARCHIVE_REPO = 'GC-WORK11/ALive';
const ARCHIVE_PATH = 'server/data/forecast-archive.jsonl';

/* the archiving half lives here too — hobby plan caps functions at 12.
   GET /api/skill?archive=1 captures the current as-issued forecast into
   the public archive; the cron and any supplemental trigger use it. */
async function captureIssue(res) {
  const tok = process.env.ALIVE_ARCHIVE_GH_TOKEN;
  if (!tok) return res.status(500).json({ error: 'no archive token configured', mode: 'live-lite' });
  const url = `${OM_AIR}?latitude=${LAT}&longitude=${LON}` +
    '&hourly=pm2_5&forecast_days=3&timezone=Asia%2FKolkata';
  const r = await fetch(url, { headers: { 'user-agent': 'alive-skill-archive' } });
  if (!r.ok) return res.status(502).json({ error: 'upstream', detail: 'open-meteo ' + r.status });
  const j = await r.json();
  const hours = (j.hourly && j.hourly.time || []).map((t, i) => ({
    t, pm25: j.hourly.pm2_5[i] == null ? null : +j.hourly.pm2_5[i],
  })).filter((h) => h.pm25 != null);
  if (!hours.length) return res.status(502).json({ error: 'upstream', detail: 'no hourly values' });
  const row = JSON.stringify({ issued_at: new Date().toISOString(), lat: LAT, lon: LON, hours }) + '\n';
  const gh = { Authorization: 'Bearer ' + tok, 'user-agent': 'alive-skill-archive', accept: 'application/vnd.github+json' };
  const cur = await fetch(`https://api.github.com/repos/${ARCHIVE_REPO}/contents/${ARCHIVE_PATH}`, { headers: gh });
  let sha, existing = '';
  if (cur.ok) {
    const cj = await cur.json();
    sha = cj.sha;
    existing = Buffer.from(cj.content || '', 'base64').toString('utf8');
  }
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
  const put = await fetch(`https://api.github.com/repos/${ARCHIVE_REPO}/contents/${ARCHIVE_PATH}`, {
    method: 'PUT', headers: gh, body: JSON.stringify(body),
  });
  if (!put.ok) return res.status(502).json({ error: 'github write failed', detail: 'status ' + put.status });
  return res.status(200).json({ ok: true, hours_archived: hours.length, issued_at: JSON.parse(row).issued_at, mode: 'live-lite' });
}

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.searchParams.get('archive') === '1') return await captureIssue(res);

    const [rows, realized] = await Promise.all([readArchive(), readRealized()]);
    const now = Date.now();

    /* pair as-issued predictions with realized analysis — future-at-issue only */
    const pairs = [];
    for (const row of rows) {
      const t0 = Date.parse(row.issued_at);
      if (!isFinite(t0)) continue;
      for (const h of row.hours || []) {
        /* archive hours are IST wall-times without an offset suffix (the
           upstream answers in Asia/Kolkata) — pin the zone or every horizon
           inflates by 5.5 h and the buckets lie */
        const th = Date.parse(/[+-]\d\d:?\d\d$|Z$/.test(h.t) ? h.t : h.t + '+05:30');
        if (!isFinite(th) || h.pm25 == null) continue;
        const horizonH = (th - t0) / 3600e3;
        if (horizonH < 0.5) continue; // not a forecast of the future
        if (th > now) continue; // not yet realized
        const key = h.t.length === 16 ? h.t + ':00' : h.t;
        const ref = realized && realized[key.replace('T', 'T')];
        const refV = realized ? realized[h.t] : null;
        if (refV == null) continue;
        pairs.push({ horizonH, err: Math.abs(h.pm25 - refV), issued: row.issued_at, target: h.t });
      }
    }

    /* per-integer-hour horizons — the shape the film's honest gate consumes:
       it looks up the exact hours-ahead of the lightest reading and compares
       the spread against the grade at THAT horizon. sparse hours stay null. */
    const perHour = [];
    for (let h = 1; h <= 48; h++) {
      const inb = pairs.filter((p) => p.horizonH >= h - 0.5 && p.horizonH < h + 0.5);
      if (!inb.length) continue;
      perHour.push({
        h,
        n: inb.length,
        mae_ug: +(inb.reduce((s, p) => s + p.err, 0) / inb.length).toFixed(1),
      });
    }
    /* day-scale summary buckets for humans reading the endpoint directly */
    const buckets = [['0-6h', 0.5, 6], ['6-24h', 6, 24], ['24-72h', 24, 72]].map(([name, lo, hi]) => {
      const inb = pairs.filter((p) => p.horizonH >= lo && p.horizonH < hi);
      return {
        horizon: name,
        n: inb.length,
        mae: inb.length ? +(inb.reduce((s, p) => s + p.err, 0) / inb.length).toFixed(1) : null,
      };
    });

    /* stability proxy: consecutive issues, same target hour, mean drift.
       NOT accuracy — the label says so wherever the number travels */
    let stability = null;
    if (rows.length >= 2) {
      const drifts = [];
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1], b = rows[i];
        const am = {};
        for (const h of a.hours || []) am[h.t] = h.pm25;
        let s = 0, n = 0;
        for (const h of b.hours || []) {
          if (am[h.t] != null && h.pm25 != null) { s += Math.abs(h.pm25 - am[h.t]); n++; }
        }
        if (n > 12) drifts.push(s / n);
      }
      if (drifts.length) {
        stability = {
          mean_drift_ugm3: +(drifts.reduce((x, y) => x + y, 0) / drifts.length).toFixed(1),
          comparisons: drifts.length,
          what_it_is: 'how much consecutive forecast issues disagree about the same hour',
          what_it_is_not: 'accuracy — a stable forecast can be steadily wrong',
        };
      }
    }

    const n = pairs.length;
    const firstIssue = rows.length ? rows[0].issued_at : null;
    const status = n === 0 ? 'thin' : n < 24 ? 'accumulating' : 'graded';
    const ladder = {
      thin: 'the archive exists but no issued prediction has matured yet — the first real grades appear within hours, not days',
      accumulating: 'real grades exist but n is small — read them as early texture, not verdict',
      graded: 'enough matured pairs to read as a real grade',
    }[status];

    send(res, 200, {
      status,
      n,
      horizons: perHour,
      buckets,
      stability,
      archive: {
        rows: rows.length,
        first_issue: firstIssue,
        latest_issue: rows.length ? rows[rows.length - 1].issued_at : null,
        latest_issue_age_h: rows.length ? +((now - Date.parse(rows[rows.length - 1].issued_at)) / 3600e3).toFixed(1) : null,
        freshness_note: rows.length && (now - Date.parse(rows[rows.length - 1].issued_at)) > 8 * 3600e3
          ? 'the archive is stale — the capture credential is owner-renewal-gated; grades below cover only the hours before the gap'
          : null,
        public_url: 'https://github.com/GC-WORK11/ALive/blob/main/server/data/forecast-archive.jsonl',
      },
      graded_against: 'the upstream model\'s own analysis field — ground stations are key-gated in live-lite mode, so this grades internal consistency, not station truth',
      horizon_caveat: 'at 1-3h the forecast and the analysis are nearly the same model state, so near-zero error there is structural, not proof of accuracy — the informative grades are 12h and beyond, where the forecast has room to be wrong',
      ladder_note: ladder,
      mode: 'live-lite',
      source: 'alive-live-lite',
      generated_at: new Date().toISOString(),
    }, 120);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
