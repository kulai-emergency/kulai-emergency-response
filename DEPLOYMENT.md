# Deployment guide: GitHub + Render + Supabase + TomTom

> **Free option first:** live traffic can also run with GitHub alone (no Render, no Supabase, no card): see
> "GitHub-only mode" at the end of this guide, or the short Malay guide [PANDUAN-DEPLOY.md](PANDUAN-DEPLOY.md).

About 45 minutes. You need a GitHub account, a card for Render (the background worker has no free plan), and an
email address for Supabase and TomTom. You will enter each key **once**, into Render, never into the website, the
repository or a chat.

What you will have at the end:

| Part | Address |
|---|---|
| Website (dashboard) | `https://YOUR-NAME.github.io/kulai-emergency-response/` |
| Live traffic page | `https://YOUR-NAME.github.io/kulai-emergency-response/live-traffic.html` |
| Backend API | `https://kulai-traffic-api.onrender.com` (Render may add a suffix, e.g. `-abcd`) |
| Worker | runs on Render with no address; you see it in Render's Logs |

---

## 1. Prepare the project

The repository folder contains everything:

- `frontend/` is the website. `src/` is the dashboard source (React + Vite), rebuilt from your previous dashboard
  with the same design and functions; GitHub Actions builds it, so you never upload built files yourself.
  `public/data/` is your existing data, unchanged. `public/live-traffic.html` is the Leaflet page.
- `backend/` is the Python worker and API. `render.yaml` describes both services for Render.
- No key is anywhere in these files. Do not add a `.env` file to the repository (`.gitignore` blocks it).

Optional, to run the tests on your computer first (Python 3.13; Node.js 22 to build the website for the browser
tests, which build it themselves when `npm` is installed):

```bash
cd frontend && npm ci && npm run build && cd ..
cd backend
python -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
python -m pytest -q
```

## 2. Upload the project to GitHub

1. On github.com: **New repository**. Name it `kulai-emergency-response`, choose **Public** (GitHub Pages is free for
   public repositories), do not add a README, and click **Create repository**.
2. Before uploading: **Settings > Pages > Build and deployment > Source: GitHub Actions.** (Render deploys only
   commits whose GitHub checks all pass, and the website workflow fails if Pages is not switched on yet.)
3. Upload the folder. With Git installed, from inside the project folder:

   ```bash
   git init -b main
   git add .
   git commit -m "Kulai Emergency Response with 24/7 live traffic"
   git remote add origin https://github.com/YOUR-NAME/kulai-emergency-response.git
   git push -u origin main
   ```

   Without Git, use **GitHub Desktop** (File > Add local repository > Publish repository), or the web page's
   **uploading an existing file** link: drag the *contents* of the folder (not the folder itself) and commit. The web
   page takes at most 100 files at a time and the project has about 125, so upload everything except `frontend/src`
   first, then open the `frontend` folder on GitHub and upload `src` the same way (the checks of the first upload fail
   until `src` is there; that is expected). Never upload `node_modules` or
   `dist` (they are made by `npm`; `.gitignore` already leaves them out).
4. Open the **Actions** tab. **CI** runs the tests (about 5 minutes) and **Publish website** publishes the pages
   (without live traffic until step 8). Both should end green.

## 3. Create a TomTom API key

1. Go to developer.tomtom.com and **Register** (free, no card needed).
2. Open your **Dashboard > API & SDK Keys**. A key is created for you ("My first API key"); copy it with the copy
   button. Keep this page open, but do not paste the key anywhere except Render in step 5.
3. The free plan includes the Traffic API (Incident Details, Flow Segment Data, flow tiles) and the Routing API.

## 4. Set up Supabase (database) and Render (hosting)

**Supabase**

1. supabase.com > **Start your project** > sign in with GitHub.
2. **New project**: name `kulai-traffic`, set a strong **database password** and save it in your password manager,
   **Region: Southeast Asia (Singapore)**, plan Free. Click **Create new project** and wait about 2 minutes.
3. Click **Connect** (top of the project page) > **Session pooler**. Copy the connection string. It looks like
   `postgresql://postgres.abcdefghij:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your database password. Use the **Session pooler** string: Render cannot reach the
   direct connection, which is IPv6-only.

   If the password contains `@`, `/`, `#`, `?`, a space or brackets, write it percent-encoded (`@` → `%40`, `/` →
   `%2F`, `#` → `%23`, `?` → `%3F`), or reset it in Supabase (Project Settings > Database) to letters and digits only.
   The backend refuses a URL with an unencoded special character and says so on the status page.

**Render**

1. render.com > **Get started** > sign up with GitHub, and allow Render to see the `kulai-emergency-response` repository.
2. **Account settings > Billing**: add a card (needed for the worker).

## 5. Configure the environment variables (once)

1. Render Dashboard > **New > Blueprint**. Pick the `kulai-emergency-response` repository. Render reads `render.yaml`
   and shows two services, `kulai-traffic-worker` and `kulai-traffic-api`, region Singapore.
2. Render asks for the values marked `sync: false`. Paste:

   | Variable | Service | Value |
   |---|---|---|
   | `TOMTOM_API_KEY` | worker | your TomTom key (step 3) |
   | `DATABASE_URL` | api | the Supabase Session pooler string with your password (step 4) |
   | `ALLOWED_ORIGINS` | api | `https://YOUR-NAME.github.io` (your GitHub user name, lower case, no path, no `/` at the end) |
   | `TELEGRAM_BOT_TOKEN` | worker | optional, see "Telegram alerts" below; leave empty to skip |
   | `TELEGRAM_CHAT_IDS` | worker | optional |
   | `ANTHROPIC_API_KEY` | worker | optional, for AI summaries; leave empty to skip |

   The other service receives `TOMTOM_API_KEY`, `DATABASE_URL` and the Telegram values automatically (`fromService`).
3. Click **Apply** (or **Deploy Blueprint**). Render builds both services (3 to 5 minutes).

Your keys now live only in **Render > service > Environment**. To change one later, edit it there and Render restarts
the service. Change a copied value (`TOMTOM_API_KEY`, `DATABASE_URL`) on **both** services: the copy may not follow
later edits. If a copied value shows empty on the other service, paste it there too.

If Render rejects `plan: 0.5c-512mb`, change it to `plan: starter` in `render.yaml` (same instance size) and push.
If Render insists on a value for an optional variable you do not use, type `none`.

## 6. Deploy the background worker

Render deploys the worker from the Blueprint. Open **kulai-traffic-worker > Logs**. Within a minute you should see
lines like:

```
{"msg": "road network loaded", "nodes": 24876, "edges": 33664, ...}
{"msg": "worker started", "tomtom_key": "set (not shown)", "incidents_interval_s": 1072, "flow_interval_s": 1191, ...}
{"msg": "incidents stored", "total": 12, "inside": 7, ...}
{"msg": "flow stored", "requested": 8, "succeeded": 8}
{"msg": "analysis stored", "severity": "normal", ...}
```

- `the monthly request limits do not allow the configured interval; collection is paced` is expected on TomTom's free
  plan: the worker reads incidents about every 18 minutes and speeds about every 20 minutes to stay free. Raise
  `TOMTOM_MONTHLY_LIMIT_*` in the worker's Environment if you buy more requests.
- `TomTom refused the API key (HTTP 403)`: the key is wrong or the Traffic API is not enabled for it. Fix
  `TOMTOM_API_KEY` in the worker's Environment.
- `database not reachable yet`: check `DATABASE_URL` (Session pooler, password filled in).

## 7. Deploy the backend API

Render deploys `kulai-traffic-api` with a health check on `/healthz`. Copy its address from the top of its page
(for example `https://kulai-traffic-api.onrender.com`) and open in your browser:

- `https://kulai-traffic-api.onrender.com/healthz`: `"status": "ok"` once the worker has collected data
  (`"degraded"` before the first collection).
- `https://kulai-traffic-api.onrender.com/api/traffic/status`: `collector.alive: true`, the intervals, and
  `realDataCheck`.
- `https://kulai-traffic-api.onrender.com/docs`: every endpoint, interactive.

## 8. Connect the frontend website

1. GitHub repository > **Settings > Secrets and variables > Actions > Variables tab > New repository variable**:
   name `BACKEND_URL`, value your API address, e.g. `https://kulai-traffic-api.onrender.com` (no `/` at the end).
   This address is public, not a secret.
2. **Actions > Publish website > Run workflow** (it also runs after every change to `frontend/`). When it is green,
   open:
   - `https://YOUR-NAME.github.io/kulai-emergency-response/live-traffic.html`
   - `https://YOUR-NAME.github.io/kulai-emergency-response/` (the dashboard)
3. If the page says the traffic server is not reachable, check `ALLOWED_ORIGINS` on the API service: it must be
   exactly `https://YOUR-NAME.github.io`.

## 9. Test actual live traffic in Kulai

1. On the live traffic page, open **Status**. **Live data check** must say **VERIFIED: real answers received from
   api.tomtom.com**. Until it does, live traffic is not working, whatever else the page shows.
2. The badge at the top must say **Live · updated HH:MM MYT**, and **Roads** must list the monitoring points with
   current and free-flow speeds read a few minutes ago.
3. Compare with another live traffic map (TomTom's traffic map on tomtom.com, Google Maps with the Traffic layer, or
   Waze) at Senai or Federal Route 1 near Kulai and check that the slow roads and incidents broadly agree. Small
   differences are normal: readings are a few minutes apart and each service has its own sources.
4. Optional, from the worker: **kulai-traffic-worker > Shell** (if your Render plan offers it) and run
   `python scripts/verify_live.py` (or `python backend/scripts/verify_live.py` if the Shell opens at the repository
   root). It makes 2 real requests, counted in the monthly budget, and prints **VERIFIED** only if both came from
   api.tomtom.com.
5. **Actions > Check live backend > Run workflow** and open the run: the log ends with **OK** when the service is up,
   the worker is running, the data is fresh and real data is verified. It then runs every 30 minutes. When it finds
   a problem it opens an issue titled "Live backend check failing" (GitHub emails you) and closes it when all is well
   again.
6. In the dashboard, open the Live traffic card: it says the server collects the data and the page sends no request to
   TomTom.

## 10. Check that monitoring continues with your computer switched off

1. Note the **last update** time on the live page, then close the browser and shut down your computer.
2. Some hours later, open the live page on your phone (mobile data, not your home Wi-Fi). The last update time should
   be recent (within about 20 minutes on the free TomTom plan), and **Status > Collector** should say *running*.
3. In Render, **kulai-traffic-worker > Events** lists any restarts; the logs show new `incidents stored` lines with
   times while your computer was off.
4. In Supabase, **Table Editor > collection_runs** shows a row for every collection, every 18 to 20 minutes, day and
   night.
5. The scheduled GitHub check (step 9.5) keeps running without your computer and opens an issue (GitHub emails you)
   if anything stops.

---

## Telegram alerts (optional)

1. In Telegram, message **@BotFather** > `/newbot` > choose a name. Copy the token it gives you.
2. Send any message to your new bot (or add it to a group and send a message there).
3. In your own browser open `https://api.telegram.org/botYOUR_TOKEN/getUpdates` and find `"chat":{"id":...}`. That
   number (negative for groups) is the chat id.
4. In Render > kulai-traffic-worker > Environment set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_IDS` (comma-separated
   for several chats).
5. Optional: set the same two values on **kulai-traffic-api** too. The API then alerts you if the worker stops
   sending its heartbeat.

## Updating the system

Push to `main`. GitHub Actions runs the tests; when they pass, Render deploys both services automatically and the
worker continues from its last collection. Changes to `frontend/` are published to GitHub Pages by the
Publish website workflow.

## Saving money

- The web service can run on Render's **Free** instance (change `plan: 0.5c-512mb` to `plan: free` for
  `kulai-traffic-api` in `render.yaml`). It then sleeps after 15 minutes without visitors, and the first visit waits
  about a minute. The live page waits for it, but the dashboard may open without live traffic until you reload.
  Collection is not affected: the worker keeps running.
- Keep `BUDGET_PACING=true` to stay within TomTom's free requests.

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| Live page: "Traffic server not reachable" | `BACKEND_URL` variable wrong (re-run Publish website), API not deployed, or `ALLOWED_ORIGINS` does not match `https://YOUR-NAME.github.io` |
| Status: "not configured" | worker missing `TOMTOM_API_KEY` or `DATABASE_URL`: set it in Render > Environment |
| Status: NOT VERIFIED, collector running | the worker has not had a successful real answer yet: see its Logs for `key_refused` or `rate_limited` |
| Badge "Outdated" | the worker stopped or TomTom fails: Render > worker > Logs and Events; a Telegram alert is sent if configured |
| Status: "DATABASE_URL: the password contains a character..." | percent-encode the password in `DATABASE_URL` (step 4) on both services |
| Roads show "Outdated" for one road | that monitoring point failed at the last readings; the others are current |
| Render build fails on `pip install` | check `PYTHON_VERSION` is `3.13` on both services |
| CI red after a change | open the failed run in Actions; Render will not deploy until it is green |
| Supabase "project paused" email | open the project in Supabase; this happens only if the worker stopped writing for a week |

## GitHub-only mode (free, no Render or Supabase)

1. Steps 2 and 3 above: the repository with Pages switched on, and a TomTom key.
2. GitHub repository > **Settings > Secrets and variables > Actions > Secrets > New repository secret**: name
   `TOMTOM_API_KEY`, value your key. Leave the variable `BACKEND_URL` unset.
3. **Actions > Publish website > Run workflow**. The step "Collect live traffic" logs `incidents stored` and
   `flow stored`; from then on the workflow runs at minutes 7, 27 and 47 of every hour.
4. Check as in step 9: the live page's Status says **VERIFIED**, the dashboard says **Live traffic on**.

How it works: each run restores a small SQLite file (request budget, last readings, open alerts) from the Actions
cache, runs one worker cycle (`python -m kulai_traffic.snapshot`), saves the API's answers as `traffic/*.json` in the
built website and publishes it. Runs are paced to TomTom's free monthly limits like the worker. Data counts as current
for 30 minutes because GitHub may start a scheduled run late; older data is marked stale and not used for ETAs.
Not available in this mode: on-demand TomTom requests (clicked-point routes on the live page, live speed of a clicked
road, TomTom route comparison), traffic tiles, and emergency signals between devices. Optional secrets:
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS`, `ANTHROPIC_API_KEY`. GitHub pauses scheduled workflows in a public
repository after 60 days without activity (it emails you); re-enable it in the Actions tab. The scheduled **Check
live backend** workflow opens an issue "Live traffic check failing" when the published data stops updating.

