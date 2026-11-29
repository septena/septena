#!/usr/bin/env node
// Writes src/generated/brand.ts: the api.septena.app mark, rendered from the
// app's single source of truth (scripts/dial-svg.mjs). The API uses the
// Septena Compass in Haskap (Obsidian shell, blue accent), so a browser tab on
// api.septena.app does not look like the website or the web app (Persimmon).
//   node scripts/gen-brand.mjs          write the file
//   node scripts/gen-brand.mjs --check  fail when the file is out of date

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(BACKEND, "..");
const OUT = path.join(BACKEND, "src", "generated", "brand.ts");
const PALETTE_ID = "haskap";

const { FRUIT_PALETTES, renderDialSVG } = await import(pathToFileURL(path.join(REPO, "scripts", "dial-svg.mjs")).href);
const palette = FRUIT_PALETTES.find((p) => p.id === PALETTE_ID);
if (!palette) throw new Error(`No palette ${PALETTE_ID} in scripts/dial-svg.mjs`);

// Favicon size: the drop-shadow filters are invisible at 16-32px and Safari
// rasterizes filtered SVG at low resolution, so they are removed.
const stripFilters = (svg) => svg.replace(/\s*<filter\b[\s\S]*?<\/filter>/g, "").replace(/\s+filter="url\([^)]*\)"/g, "");
const svg = stripFilters(renderDialSVG("septena-compass", palette, { shellMode: "black", faceMode: "white", size: 64, uid: "api_mark" }))
  .replace(/\n\s*/g, "");

const file = `// GENERATED FILE — DO NOT EDIT BY HAND.
// Source: scripts/dial-svg.mjs (Septena Compass, Obsidian + ${palette.name}).
// Regenerate: pnpm run gen:brand in backend/

/** The api.septena.app mark: served at /favicon.svg and /favicon.ico. */
export const MARK_SVG = ${JSON.stringify(svg)};

/** The <link> every HTML page of the API puts in its <head>. */
export const FAVICON_LINK = '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';
`;

if (process.argv.includes("--check")) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (current !== file) {
    console.error("generated file out of date: backend/src/generated/brand.ts (run: pnpm run gen:brand in backend/)");
    process.exit(1);
  }
  console.log("brand: generated file is current");
} else {
  fs.writeFileSync(OUT, file);
  console.log(`wrote ${path.relative(REPO, OUT)}`);
}
