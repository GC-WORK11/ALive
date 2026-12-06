/* /v2/today — live-lite hourly pm2.5 curve for Delhi today, from the CAMS hourly series.
   Original shape: {month, hour_now_ist, hours_ist[24], source, generated_at}. */
const { send } = require('./_om');

module.exports = async (req, res) => {
  try {
    const url = 'https://air-quality-api.open-meteo.com/v1/air-quality' +
      '?latitude=28.6139&longitude=77.209&hourly=pm2_5' +
      '&forecast_days=1&timezone=Asia%2FKolkata';
    const r = await fetch(url, { headers: { 'user-agent': 'alive-live-lite' } });
    if (!r.ok) throw new Error('open-meteo ' + r.status);
    const j = await r.json();
    const times = (j.hourly && j.hourly.time) || [];
    const vals = (j.hourly && j.hourly.pm2_5) || [];
    const nowIst = new Date(Date.now() + 19800000);
    const todayStr = nowIst.toISOString().slice(0, 10);
    const hours = new Array(24).fill(null);
    times.forEach((t, i) => {
      if (t.slice(0, 10) === todayStr) {
        const h = parseInt(t.slice(11, 13), 10);
        if (h >= 0 && h < 24 && vals[i] != null) hours[h] = +(+vals[i]).toFixed(1);
      }
    });
    const published = hours.filter((v) => v != null).length;
    // when the model has not published today yet (post-midnight rollover), an all-null
    // curve must not be pinned at the edge for 30 min — revalidate within a minute.
    const cacheS = published === 0 ? 60 : 1800;
    send(res, 200, {
      month: nowIst.getUTCMonth() + 1,
      hour_now_ist: nowIst.getUTCHours(),
      hours_ist: hours,
      source: 'open-meteo/cams-hourly',
      mode: 'live-lite',
      live_lite_note: 'modelled hourly curve for today, not a climatology — nulls are hours the model has not published',
      generated_at: new Date().toISOString(),
    }, cacheS);
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
