// Makes one self-contained HTML file of the built dashboard (dist/ -> Kulai-Emergency-Response.html): scripts,
// styles and the data files are put inside the page, so it opens with a double-click, with no server or internet.
// (Fonts, satellite/street basemaps and place search still need internet; the Offline Map and all analysis do not.)
//   npm run build && npm run build:single
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const OUT = join(ROOT, "Kulai-Emergency-Response.html");
const DATA = ["network.json", "context.json", "facilities.json", "population.json", "audit.json", "kulai_boundary.json"];

if (!existsSync(join(DIST, "index.html"))) {
  console.error("dist/index.html is missing: run `npm run build` first.");
  process.exit(1);
}
const safeJs = (s) => s.replace(/<\/(script)/gi, "<\\/$1");
const read = (p) => readFileSync(join(DIST, p), "utf8");
let html = read("index.html");

// classic scripts next to the page (config.js, backend-link.js)
html = html.replace(/<script src="\.\/([\w.-]+\.js)"><\/script>/g, (_, f) => `<script>\n${safeJs(read(f))}\n</script>`);
// the stylesheet
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[\w.-]+\.css)">/g, (_, f) => `<style>\n${read(f)}\n</style>`);
// the app module (placed at the end of <body>, after the data)
let app = "";
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[\w.-]+\.js)"><\/script>/g, (_, f) => {
  app = `<script type="module">\n${safeJs(read(f))}\n</script>`;
  return "";
});
if (!app || /src="\.\/assets\//.test(html) || /href="\.\/assets\//.test(html)) {
  console.error("unexpected dist/index.html layout: a script or stylesheet was not inlined");
  process.exit(1);
}
const data = DATA.map((f) => {
  const text = read(join("data", f)).replace(/<\//g, "<\\/");
  JSON.parse(text);
  return `<script type="application/json" data-file="${f}">${text}</script>`;
}).join("\n");
html = html.replace("</body>", () => `${data}\n${app}\n</body>`); // a function: "$" in the code is not a pattern
writeFileSync(OUT, html);
console.log(`wrote ${OUT} (${(html.length / 1048576).toFixed(1)} MB)`);
