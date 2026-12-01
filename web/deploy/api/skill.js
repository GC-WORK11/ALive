/* /v2/skill — the product grading its own forecast, in public.
   live-lite mode: the durable archive this endpoint reads in the full
   deployment does not exist here. The documented contract answers
   honestly for an empty archive: thin, n=0, nothing invented.
   The frontend already degrades gracefully on exactly this shape. */
const { send } = require('./_om');

module.exports = async (req, res) => {
  send(res, 200, {
    status: 'thin',
    n: 0,
    horizons: [],
    mode: 'live-lite',
    live_lite_note:
      'the archive that pairs served forecasts with recorded hours does not exist in live-lite mode — thin is the honest answer, not a missing one',
    source: 'alive-live-lite',
    generated_at: new Date().toISOString(),
  });
};
