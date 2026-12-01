# web/deploy — the live production tree (live-lite)

This directory is the byte-exact source of what is deployed at
https://delhi-is-alive.vercel.app as of 2026-11-30, plus the live-lite
serverless API that revived the product's live data.

## Why it exists

The AWS backend (ECS/Fargate/CloudFront, hackathon era) was torn down around
2026-10-03 — the CloudFront distribution no longer resolves in DNS. The Vercel
edge kept serving a frozen snapshot for 58 days; the app honestly labelled it
"58 d old" but the product's core promise (a live field rebuilt every 15
minutes) was dead.

`web/edge` in this repo is an *older, incomplete snapshot* of the web app —
the production deployment had evolved past it (compare `sim/shell.js` hashes).
This tree was mirrored byte-exact from production before re-deployment, so the
repo finally matches what users see.

## live-lite mode

`api/` holds zero-dependency Node serverless functions serving:

| path        | upstream (keyless)                  | shape                  |
|-------------|-------------------------------------|------------------------|
| `/v2/city`  | open-meteo CAMS, 25-point NCR batch | original `/v2/city`    |
| `/aqi`      | open-meteo CAMS + weather, point    | original `/aqi`        |
| `/grid`     | open-meteo CAMS lattice             | original `/grid`       |
| `/v2/today` | open-meteo CAMS hourly, today       | original `/v2/today`   |
| `/v2/why`   | composed from measured fields only  | original `/v2/why`     |
| `/v2/search`| OSM Nominatim                       | original wire shape    |
| `/v2/reverse`| OSM Nominatim                      | original wire shape    |

Every response carries `mode: "live-lite"`, real upstream timestamps, and
honest nulls for what this mode cannot measure (station calibration, fires,
kriging, routing). Nothing is fabricated.

Not implemented in live-lite (honestly absent, the UI degrades): `/v2/plan`,
`/v2/strip`, `/v2/stays`, `/v2/playtime`, `/v2/archive`, `/v2/city/moves` —
these need the routing graph, the kriging core, or the community ledger, all
of which require the backend resurrection decision (AWS or re-platform).

## Deploy

```
cd web/deploy
vercel link --project delhi-is-alive --yes
vercel deploy --prod --yes
```

Verify after deploy: `/app/` renders "air reading: N min old" with N small,
and `/v2/city` shows `field_age_s` under ~1000.

## Pre-existing breakage found while mirroring (not caused by live-lite)

- Landing references `/static/god/*.webp` (6 screenshots), `/static/film/particles.svg`,
  `/static/og/og.png` — all 404 in production. The landing's showcase images are missing.
- `/ncr.geojson` 404 — the map screen's boundary overlay never loads.
- `/app/app.css` 404 — tolerated by the loader.
