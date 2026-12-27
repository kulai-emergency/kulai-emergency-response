# Kulai Emergency Response: website with 24/7 live traffic

Web GIS for simulating road disruptions and assessing emergency-service accessibility in Kulai District, Johor,
Malaysia, now with a live traffic system that runs in the cloud around the clock, whether or not anyone has the
website open.

Live traffic runs one of two ways; the Publish website workflow sees which one is set up:

| | GitHub only (free) | Render backend |
|---|---|---|
| Set up | repository secret `TOMTOM_API_KEY` | Render worker + API, Supabase; repository variable `BACKEND_URL` |
| Collects | a scheduled GitHub Actions run about every 20 min (GitHub may start it later) | a worker every 5–20 min, paced to TomTom's limits |
| Website reads | `traffic/*.json` published next to the website | the API |
| On-demand requests, traffic tiles, signals between devices | no | yes |
| Cost | free | about US$7/month per Render service |
| Guide | [PANDUAN-DEPLOY.md](PANDUAN-DEPLOY.md) (Malay), "GitHub-only mode" in [DEPLOYMENT.md](DEPLOYMENT.md) | [DEPLOYMENT.md](DEPLOYMENT.md) |

Both use the same Python code (`backend/kulai_traffic`): in GitHub-only mode `snapshot.py` runs one worker cycle and
saves the API's answers as files. Either way the TomTom key stays in a secret store, never in the website.

- **Website (GitHub Pages):** the dashboard (React + Vite source in `frontend/`) plus a Leaflet live traffic page.
- **Background worker (Render, or the scheduled GitHub Actions run):** collects TomTom traffic for Kulai, stores
  it, analyses it and sends alerts.
- **API (Render, FastAPI):** what the website talks to in Render mode. The TomTom key stays on the server.
- **Database:** Supabase PostgreSQL in Render mode; a SQLite file carried between runs in GitHub-only mode.

> **Status:** built and tested against a local test double of TomTom, Telegram and Anthropic. It has **not yet run
> with a real TomTom key**. Live traffic counts as working only when the Status tab of the live page (or
> `/api/traffic/status`, field `collector.realDataCheck.verified`) says **VERIFIED**. See [DEPLOYMENT.md](DEPLOYMENT.md), step 9.

## How it works

```
                 every 5 min (paced to the monthly limits)
 TomTom Traffic API  <───────────────  Render Background Worker (Python)
  incidents, speeds                     │  stores readings, analyses roads, routes and access,
                                        │  opens/clears alerts (Telegram), optional AI summary
                                        ▼
                               Supabase PostgreSQL
                                        ▲
                                        │ reads only
 GitHub Pages website  ──────────►  Render Web Service (FastAPI)  ──► /api/traffic/*  /api/alerts ...
  index.html (dashboard)   HTTPS      (TomTom key only here)
  live-traffic.html (Leaflet)
```

- The worker starts by itself when Render deploys it, continues after a restart from where it stopped (no burst of
  requests), and Render restarts it if it crashes. A watchdog ends it if a cycle hangs, so it is started again.
- Each cycle: 1 TomTom Incident Details request for the Kulai box and 1 Flow Segment Data request per monitoring
  point. Network errors and HTTP 5xx are retried up to 3 times with back-off, and every retry counts against the
  monthly budget. HTTP 429 waits for `Retry-After`. A refused key pauses requests for 30 minutes and raises an alert.
  The next collection time is set before each request, so no error can make requests more frequent.
- Monthly request budgets are counted in the database and shared by the worker and the API. With **pacing on**, the
  interval stretches so the month stays within the limits you set (defaults: TomTom's free monthly requests).
- Outdated data never counts as current: each speed reading and the incident list are judged by their own age when
  analysed and again whenever the API answers, and the live page labels anything outdated.

## Where it watches

- **Box:** 103.30 to 103.85 E, 1.50 to 1.95 N, the approximate Kulai box from `kulai_traffic_sources.json`. Incidents
  are counted inside the approximate district boundary (GADM 2017).
- **Monitoring points (live speeds):** one on the main road at each key place (Senai, Kulai Town, Bandar Putra Kulai,
  Indahpura, Saleng, Sedenak, Bukit Batu), then points on the roads that most emergency trips depend on, ranked from
  the dashboard's own network (Federal Route 1, Jalan Lapangan Terbang Senai, the Second Link Expressway, Lebuhraya
  Skudai, Jalan Kulai–Air Hitam ...). The worker reads the first `FLOW_POINTS_PER_CYCLE` (default 8) of 40.
- **Place coordinates:** from Wikipedia and OpenStreetMap, checked against the street names in the OSM road network
  (`backend/data/places.json` lists each source).

## What the analysis gives (rules on real data; the AI only summarises)

| Output | How |
|---|---|
| Congestion per monitored road | current speed ÷ free-flow speed: free ≥ 80 % (green), moderate 60–80 % (yellow), heavy 40–60 % (orange), severe < 40 % (red), closed |
| Incidents, accidents, closures | as reported by TomTom, matched to OSM roads, never called confirmed |
| Emergency routes | fastest route from the nearest fire station, hospital or clinic and police station to each key place, now vs normal, with up to 2 alternatives (dashboard engine rules) |
| Accessibility | share of road nodes normally within 10 min of each facility type that are now outside 10 min |
| Corridors | emergency corridors that are closed, jammed or slow |
| Alerts | road closure or accident on a corridor, major jam, very slow corridor speeds twice in a row, access loss ≥ 5 % (critical ≥ 15 %), route to a key place ≥ 5 min slower or cut off, deterioration. One key per condition, so the same incident never alerts twice. Cleared only after 2 analyses on current data without it: when the data an alert depends on is missing or outdated, the alert stays open |
| AI report (optional) | Claude (Anthropic API) writes a short summary **from the analysis facts only**. Alerts never wait for it |

## The website

Panduan ringkas dalam Bahasa Melayu: [PANDUAN-DEPLOY.md](PANDUAN-DEPLOY.md).


- `frontend/`: the dashboard as editable source (React + Vite), rebuilt from the previous built page with the same
  design and functions. GitHub Actions builds it (`npm run build`) and publishes `frontend/dist/`. `config.js` and
  `backend-link.js` send its `/api/...` requests to the Render backend; in cloud mode its Live traffic card reads the
  stored data, so no visitor ever enters a key. How to run and change it: [frontend/README.md](frontend/README.md).
- `frontend/public/live-traffic.html`: Leaflet map of the monitored roads (4 colours plus closed), incidents, accidents and
  closures, facilities, key places and emergency routes, plus panels for roads (road name, current speed, free-flow
  speed, level), incidents, routes, alerts and status. It shows the last update time, refreshes every 60 s, and says
  clearly when data is delayed, outdated, unavailable or not verified.

## Costs and accounts

| Service | What you need | Cost |
|---|---|---|
| GitHub | public repository, Pages, Actions | free for public repositories |
| Render | background worker (no free plan) + web service | about US$7/month each on the smallest paid instance. The web service can be "free" but sleeps after 15 min without visitors (first visit then waits about a minute) |
| Supabase | Free project, region Singapore | free (500 MB). Free projects pause after a week with little database activity; the worker writes every cycle. No backups on the free plan |
| TomTom | developer account and API key | free monthly requests: Traffic Incident Details 2,500, Flow Segment Data 20,000, raster flow tiles 200,000 (docs.tomtom.com/pricing). Within these, the worker reads incidents about every 18 min and speeds about every 20 min. A strict 5-minute schedule needs about 8,900 incident and 71,000 speed requests a month: roughly US$40/month at TomTom's published US$0.75 per 1,000 non-tile requests. Check current prices in your TomTom account |
| Telegram (optional) | a bot from @BotFather | free |
| Anthropic (optional) | API key | Claude Haiku 5.5, about US$0.0005 per report, at most 48 reports a day |

Check TomTom's terms for your plan on storing traffic data. The database keeps 30 days by default (`RETENTION_DAYS`).

## Repository

```
render.yaml                  Render Blueprint (worker + web service, secrets asked once)
.github/workflows/ci.yml     tests on every push; Render deploys only after they pass
.github/workflows/pages.yml  builds frontend/ and publishes it to GitHub Pages, writes config.js from BACKEND_URL
.github/workflows/health-check.yml  checks the live backend every 30 min (fails and emails you if down or stale)
backend/kulai_traffic/       worker.py, api.py, tomtom.py, analysis.py, network.py, db.py, alerts.py, reports.py ...
backend/data/                road network export, boundary, places, traffic sources
backend/scripts/             verify_live.py (real-key check), check_backend.py, scan_secrets.py, check_blueprint.py
backend/tests/               unit, API and browser tests; fake_providers.py is a TEST DOUBLE
frontend/                    the website: dashboard source (src/, React + Vite) and public/ (data, live traffic page)
tools/                       network export and reference answers from the dashboard engine (Node.js)
```

## Configuration

All settings are environment variables; see [.env.example](.env.example). The ones you set on Render: `TOMTOM_API_KEY`,
`DATABASE_URL`, `ALLOWED_ORIGINS`, and optionally `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS`, `ANTHROPIC_API_KEY`.
Useful extras: `POLL_INTERVAL_SECONDS` (300), `FLOW_POINTS_PER_CYCLE` (8), `TOMTOM_MONTHLY_LIMIT_*` (raise these if
you buy more TomTom requests), `REPORT_LANGUAGE` (`en` or `ms`), thresholds such as `SEVERE_SPEED_RATIO`.

## Local development

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
python -m pytest -q                         # SQLite; set TEST_DATABASE_URL for PostgreSQL too
python tests/stack.py                       # whole system with the TEST DOUBLE providers, prints the URLs
```

With your own key on your computer: `docker compose up --build` (see `docker-compose.yml`), or run
`uvicorn kulai_traffic.api:app` and `python -m kulai_traffic.worker` with the variables from `.env.example`.

## Security

- The TomTom key, database URL, Telegram token and Anthropic key are only in Render's environment settings. They are
  never in the repository (CI scans for them), never sent to a browser, and removed from logs and error messages.
- The website calls only the backend. The backend accepts browser requests only from `ALLOWED_ORIGINS`, limits
  requests per client, and caps on-demand TomTom use per day.
- Emergency signals on the dashboard are a student demonstration: they do not reach 999.

## Limits

- Live speeds exist only at the monitoring points; other roads use modelled speeds (OSM maxspeed or road-class speed).
- Route times are modelled car times, not verified emergency-vehicle times.
- No TomTom report does not prove there is no incident; TomTom's coverage of small roads in Kulai is unknown.
- The district boundary is approximate.

Traffic data © TomTom. Road data © OpenStreetMap contributors (ODbL).
