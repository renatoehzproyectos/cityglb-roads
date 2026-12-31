import { cp, mkdir, rm } from "node:fs/promises";

await rm(new URL("../dist", import.meta.url), { recursive: true, force: true });
await mkdir(new URL("../dist", import.meta.url), { recursive: true });
for (const file of ["index.html", "app.js", "styles.css", "favicon.svg"]) {
  await cp(new URL(`../${file}`, import.meta.url), new URL(`../dist/${file}`, import.meta.url));
}
await mkdir(new URL("../dist/src", import.meta.url), { recursive: true });
await cp(
  new URL("../src/fragment-stitching.js", import.meta.url),
  new URL("../dist/src/fragment-stitching.js", import.meta.url),
);
await cp(
  new URL("../node_modules/leaflet/dist", import.meta.url),
  new URL("../dist/leaflet", import.meta.url),
  { recursive: true },
);
