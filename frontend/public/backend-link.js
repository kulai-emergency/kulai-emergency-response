// Connects the dashboard and the live traffic page to the live traffic data, in one of two ways (config.js):
//
// 1. backendUrl: a deployed backend (Render). The pages call fixed paths (/api/traffic/..., /api/signals...); on
//    GitHub Pages those would go to github.io, so requests for /api/... are sent to the backend address instead:
//    fetch(), EventSource (live emergency signals) and image tiles.
// 2. trafficData: GitHub-only mode. A scheduled GitHub Actions run saves the backend's answers as static files
//    (traffic/status.json, incidents.json ...) next to the website. Requests for those paths read the files; paths
//    that need a running backend (on-demand TomTom requests, map tiles, emergency signals between devices) answer
//    "not available" so the pages say so instead of failing.
//
// With neither set it does nothing, and the dashboard works as before without live traffic.
(function () {
  var cfg = window.KER_CONFIG || {};
  var base = String(cfg.backendUrl || "").replace(/\/+$/, "");
  var api = /^\/api\//;
  var origFetch = window.fetch;

  if (base && /^https?:\/\//.test(base)) {
    var rewrite = function (u) {
      return typeof u === "string" && api.test(u) ? base + u : u;
    };
    window.fetch = function (input, init) {
      if (typeof input === "string") return origFetch.call(this, rewrite(input), init);
      if (input instanceof URL && input.origin === location.origin && api.test(input.pathname)) return origFetch.call(this, base + input.pathname + input.search, init);
      if (input instanceof Request) {
        var u = new URL(input.url);
        if (u.origin === location.origin && api.test(u.pathname)) return origFetch.call(this, new Request(base + u.pathname + u.search, input), init);
      }
      return origFetch.call(this, input, init);
    };
    if (window.EventSource) {
      var OrigES = window.EventSource;
      var ES = function (url, opts) { return new OrigES(rewrite(url), opts); };
      ES.prototype = OrigES.prototype;
      ES.CONNECTING = OrigES.CONNECTING; ES.OPEN = OrigES.OPEN; ES.CLOSED = OrigES.CLOSED;
      window.EventSource = ES;
    }
    var d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (d && d.set) {
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        configurable: true, enumerable: d.enumerable,
        get: function () { return d.get.call(this); },
        set: function (v) { d.set.call(this, rewrite(v)); },
      });
    }
    window.KER_BACKEND = base;
    return;
  }

  var dir = String(cfg.trafficData || "");
  if (!dir) return;
  if (!/\/$/.test(dir)) dir += "/";
  // answers the scheduled run saves; everything else under /api/ needs a running backend
  var FILES = {
    "/api/traffic/status": "status.json",
    "/api/traffic/incidents": "incidents.json",
    "/api/traffic/speeds": "speeds.json",
    "/api/traffic/summary": "summary.json",
    "/api/alerts": "alerts.json",
    "/api/reports/latest": "reports-latest.json",
    "/api/sources/llm-closures": "sources-llm-closures.json",
    "/api/sources/historical-incidents": "sources-historical-incidents.json",
  };
  var json = function (body, status) {
    return new Response(JSON.stringify(body), { status: status, headers: { "Content-Type": "application/json" } });
  };
  var pathOf = function (input) {
    var url = typeof input === "string" ? input : input instanceof URL ? input.href : input instanceof Request ? input.url : null;
    if (url === null) return null;
    var u = new URL(url, location.href);
    if (u.origin !== location.origin) return null;
    return api.test(u.pathname) ? u.pathname : null;
  };
  window.fetch = function (input, init) {
    var p = pathOf(input);
    if (p === null) return origFetch.call(this, input, init);
    var file = FILES[p];
    if (!file) {
      if (/^\/api\/signals/.test(p)) return Promise.resolve(json({ error: "not_found" }, 404));
      return Promise.resolve(json({ error: "not_available", message: "Not available on this site: it shows live traffic collected on a schedule by GitHub Actions, without a running backend for on-demand requests." }, 501));
    }
    var sig = init && init.signal;
    return origFetch.call(this, dir + file + "?t=" + Date.now(), { cache: "no-store", signal: sig }).then(function (r) {
      if (!r.ok) return json({ error: "no_data", message: "No live traffic data has been published yet." }, 503);
      return r.json().then(function (body) {
        // saved error answers (e.g. an unconfigured source) keep the meaning they had on the backend
        return json(body, body && typeof body === "object" && body.error ? 503 : 200);
      }, function () {
        return json({ error: "no_data", message: "The published live traffic file could not be read." }, 503);
      });
    });
  };
  window.KER_STATIC_TRAFFIC = dir;
})();
