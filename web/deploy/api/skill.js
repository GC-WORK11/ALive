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

module.exports = async (req, res) => {
  try {
    const [rows, realized] = await Promise.all([readArchive(), readRealized()]);
    const now = Date.now();

    /* pair as-issued predictions with realized analysis — future-at-issue only */
    const pairs = [];
    for (const row of rows) {
      const t0 = Date.parse(row.issued_at);
      if (!isFinite(t0)) continue;
      for (const h of row.hours || []) {
        const th = Date.parse(h.t);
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

    /* horizon buckets: short (0.5–6h), day (6–30h), far (30–72h) */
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
      horizons: buckets,
      stability,
      archive: {
        rows: rows.length,
        first_issue: firstIssue,
        public_url: 'https://github.com/GC-WORK11/ALive/blob/main/server/data/forecast-archive.jsonl',
      },
      graded_against: 'the upstream model\'s own analysis field — ground stations are key-gated in live-lite mode, so this grades internal consistency, not station truth',
      ladder_note: ladder,
      mode: 'live-lite',
      source: 'alive-live-lite',
      generated_at: new Date().toISOString(),
    }, 120);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
