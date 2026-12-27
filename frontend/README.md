# Kulai Emergency Response GIS: website source

The dashboard as editable source code: React 19 + Vite 7, plain JavaScript (no TypeScript), one CSS file.
Dark blue by default (the sun/moon button switches to light and the choice is remembered); otherwise it looks and
behaves exactly like the dashboard that was online before (details under "How this source was made").

## Run it on your computer

Needs Node.js 20.19 or newer (22 recommended).

```bash
cd frontend
npm install          # once
npm run dev          # opens a local server with live reload, e.g. http://localhost:5173/
npm run build        # makes dist/, the files GitHub Pages publishes
npm run preview      # serves dist/ to check the build
npm run build:single # after build: one file, Kulai-Emergency-Response.html, that opens with a double-click
```

Live traffic and emergency signals need the backend. For a local backend (`docker compose up` in the repository
root) set `backendUrl` in `public/config.js` to `http://localhost:8000`. Without a backend everything else works:
the road network, simulations, routes and accessibility run in the browser.

## Where things are

```
index.html                 page shell: fonts, config.js, backend-link.js, then src/main.jsx
public/                    copied as-is into the build
  config.js                where live traffic comes from (public, no key); GitHub Actions rewrites it:
                           backendUrl (Render backend) or trafficData: "traffic/" (GitHub-only files)
  backend-link.js          sends the pages' /api/... requests to that backend, or answers them from traffic/*.json
  data/                    road network, facilities, boundary, population, audit (unchanged project data)
  live-traffic.html/.css/.js, vendor/leaflet/   the separate Leaflet live traffic page
src/
  main.jsx                 starts the app; window.__KER__ is the test hook used by the browser tests
  styles/app.css           all styles; the colours are tokens in the "SIMPLE THEME" block (:root = dark blue,
                           :root[data-theme="light"] = light)
  app/                     App.jsx (top bar, section list, splitter, toasts), sections.js (section names)
  intro/Intro.jsx          the five animated intro slides
  overview/                Overview section: key figures, main tasks, study area, facilities, closure
                           monitoring (Overview.jsx), data panel and uploads (DataPanel.jsx), other sources
  simulator/Simulator.jsx  GIS Map & Simulator: tools, presets, disruption list, results, save/compare/JSON
  road/                    Road Simulation: route choices, ETA, directions, arrival board, comparisons
  access/Accessibility.jsx Accessibility Analysis: service areas, impact, gaps, density, alternative road
  emergency/               Emergency Signal section (Emergency.jsx) and signal logic (signals.js)
  about/About.jsx          About section (builders, analyses, data sources)
  map/                     MapEngine.js (canvas map: drawing, zoom, tiles, animation), MapView.jsx (map
                           buttons, search, legend, inspector, minimap), styles.js (basemaps and colours),
                           tiles.js, regional.js (Malaysia context), places.js (Nominatim, location)
  network/                 road engine: graph, Dijkstra routing, alternatives, service areas, accessibility,
                           directions, live speed matching (pure functions, no React)
  state/                   store.js (app state, useStore), analysis.js (runs the analysis on every change,
                           map overlays, map clicks), scenario.js (disruption types, new scenario)
  traffic/                 live traffic: backend client (server.js), direct TomTom client (tomtom.js), the
                           refresh logic (live.js) and the Live traffic card
  data/                    loading the data files, reading uploaded GeoJSON / KML / CSV
  geo/                     map projection, polygons, areas
  ui/                      small shared components (buttons, toggles, icons per category), charts, number format
```

## Common changes

| To change | Edit |
|---|---|
| Colours, fonts, spacing | `src/styles/app.css` (tokens in the "SIMPLE THEME" block) |
| Dark or light as the default | `savedTheme()` in `src/state/store.js` |
| Map colours (Offline Map) | `offline` in `STYLES`, `src/map/styles.js` |
| Facility colours and names per category | `CATEGORIES` in `src/map/styles.js` |
| Basemaps | `BASEMAPS`, `BASEMAP_CHOICES` in `src/map/styles.js`, tile addresses in `src/map/tiles.js` |
| Section titles and short descriptions | `src/app/sections.js` |
| Disruption types | `DISRUPTION_TYPES` in `src/state/scenario.js` |
| Quick presets of the simulator | `PRESETS` in `src/simulator/Simulator.jsx` |
| Default speeds per road type | `DEFAULT_SPEEDS` in `src/network/graph.js` |
| Emergency types and who receives them | `EMERGENCY_TYPES` in `src/emergency/signals.js` |
| Builders and analysis list on About | `BUILDERS`, `ANALYSES` in `src/about/About.jsx` |
| Facilities, boundary, population | the files in `public/data/` (keep the same format) |

Icons come from `react-icons/lu` (Lucide); search https://react-icons.github.io/react-icons/icons/lu/ for names.

## How this source was made

The original React source of the dashboard was not available, only the built page. This source was rebuilt from
that build: the readable parts were recovered, the code was split back into one file per part, every function,
component and constant got a descriptive name, and the libraries (React, react-icons, d3-zoom) are now normal
npm packages instead of copies inside the page.

It was checked against the old build with a scripted session (add a closure, run the simulation, route from a fire
station, switch views and dark mode): the analysis results, the text of every section and the screenshots are the
same. Inside some functions the local variables still have short names (`t`, `e`, `a`); rename them as you work on
a file. The browser tests in `backend/tests/test_e2e_browser.py` check the built site with the backend
(`npm run build` first, or let the tests build it).
