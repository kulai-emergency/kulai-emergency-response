import "./styles/app.css";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.jsx";
import { loadDatasets } from "./data/load.js";
import { consoleMatches, nearestHelp, recipientsFor } from "./emergency/signals.js";
import { gridRef } from "./map/grid.js";
import { regional } from "./map/regional.js";
import { labelsTiles, refreshTrafficTiles, roadsTiles, satTiles, tiles, trafficTiles } from "./map/tiles.js";
import { getData, getEngine, getMap, getResults } from "./state/analysis.js";
import { getState, setState } from "./state/store.js";
import { connectTraffic, disconnectTraffic } from "./traffic/live.js";

window.__KER__ = {
  getState: getState,
  setState: setState,
  getResults: getResults,
  getEngine: getEngine,
  getMap: getMap,
  getData: getData,
  gridRef: gridRef,
  tiles: tiles,
  satTiles: satTiles,
  roadsTiles: roadsTiles,
  labelsTiles: labelsTiles,
  trafficTiles: trafficTiles,
  refreshTrafficTiles: refreshTrafficTiles,
  regional: regional,
  connectTraffic: connectTraffic,
  disconnectTraffic: disconnectTraffic,
  nearestHelp: nearestHelp,
  recipientsFor: recipientsFor,
  consoleMatches: consoleMatches,
};

document.documentElement.dataset.theme = getState().uiTheme;

const root = createRoot(document.getElementById("root"));

root.render(<App load={(t) => loadDatasets("data/", t)} />);
