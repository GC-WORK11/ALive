/* /aqi?lat&lon — live-lite point query.
   open-meteo CAMS current + hourly, open-meteo weather for wind/conditions.
   Coarse model resolution (~11 km), honestly labeled — no kriging refinement. */
const { airPoint, wxPoint, usAqiPm25, grapStage, send, ageSecondsIst } = require('./_om');

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const lat = parseFloat(u.searchParams.get('lat'));
    const lon = parseFloat(u.searchParams.get('lon'));
    if (!isFinite(lat) || !isFinite(lon)) {
      return send(res, 400, { error: 'bad_request', detail: 'lat and lon required', mode: 'live-lite' }, 0);
    }
    const [air, wx] = await Promise.all([
      airPoint(lat, lon).catch(() => null),
      wxPoint(lat, lon).catch(() => null),
    ]);
    if (!air || !air.current) {
      return send(res, 502, { error: 'upstream', detail: 'air quality upstream unavailable', mode: 'live-lite' }, 60);
    }
    const c = air.current;
    const w = wx && wx.current ? wx.current : null;
    const age = ageSecondsIst(c.time);
    const wind = w ? {
      speed_kmh: w.wind_speed_10m != null ? +(+w.wind_speed_10m).toFixed(1) : null,
      from_deg: w.wind_direction_10m != null ? +w.wind_direction_10m : null,
      factor: null,
    } : { speed_kmh: null, from_deg: null, factor: null };
    send(res, 200, {
      pm25: c.pm2_5 != null ? +(+c.pm2_5).toFixed(1) : null,
      pm25_ambient: c.pm2_5 != null ? +(+c.pm2_5).toFixed(1) : null,
      pm25_lo: null,
      pm25_hi: null,
      pm10: c.pm10 != null ? +(+c.pm10).toFixed(1) : null,
      no2: c.nitrogen_dioxide != null ? +(+c.nitrogen_dioxide).toFixed(1) : null,
      us_aqi: usAqiPm25(c.pm2_5),
      dust: c.dust != null ? +(+c.dust).toFixed(1) : null,
      aod: c.aerosol_optical_depth != null ? +(+c.aerosol_optical_depth).toFixed(3) : null,
      conditions: {
        precip_mm: w && w.precipitation != null ? +w.precipitation : null,
        visibility_m: w && w.visibility != null ? +w.visibility : null,
        temp_c: w && w.temperature_2m != null ? +w.temperature_2m : null,
        is_day: w ? !!w.is_day : null,
      },
      nearest_sample_km: 5.5,
      smoke_modifier: null,
      fire: { status: 'unavailable', source: null, fires: null, belt_fires: null, wind_deg: null, modifier: null, age_s: null },
      wind,
      grap: grapStage(c.pm2_5),
      field: {
        source: 'open-meteo/cams',
        samples: 1,
        station_readings: 0,
        age_s: age,
        wind,
        kriging: 'none — coarse model resolution, honestly labeled',
      },
      typical: null,
      mode: 'live-lite',
      live_lite_note: 'coarse CAMS model data refreshed hourly — no station calibration, no kriging, no fire modifier in this mode',
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    send(res, 500, { error: 'internal', detail: String((e && e.message) || e), mode: 'live-lite' }, 0);
  }
};
