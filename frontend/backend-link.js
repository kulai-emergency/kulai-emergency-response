// Connects the unchanged Kulai Emergency Response dashboard to the deployed backend.
//
// The dashboard calls its server at fixed paths (/api/traffic/..., /api/signals...). On GitHub Pages those paths
// would go to github.io, so this script, loaded before the dashboard, sends requests for /api/... to the backend
// address in config.js instead: fetch(), EventSource (live emergency signals) and image tiles. Nothing else changes.
// With no backend address set it does nothing, and the dashboard works as before without live traffic.
(function () {
  var cfg = window.KER_CONFIG || {};
  var base = String(cfg.backendUrl || "").replace(/\/+$/, "");
  if (!base || !/^https?:\/\//.test(base)) return;
  var api = /^\/api\//;
  function rewrite(u) {
    return typeof u === "string" && api.test(u) ? base + u : u;
  }
  var origFetch = window.fetch;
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
})();
