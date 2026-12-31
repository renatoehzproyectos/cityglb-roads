import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import roadsHandler from "../api/roads.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api/roads") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      req.body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    } catch {
      res.writeHead(400, { "content-type": "application/json" }).end('{"error":"JSON inválido."}');
      return;
    }
    await roadsHandler(req, res);
    return;
  }

  const requested = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const path = requested.startsWith("leaflet/")
    ? resolve(root, "node_modules/leaflet/dist", requested.slice("leaflet/".length))
    : resolve(root, requested);
  if (!path.startsWith(`${root}/`) || path.includes("/api/")) {
    res.writeHead(404).end("Not found");
    return;
  }
  let info;
  try {
    info = await stat(path);
  } catch {
    res.writeHead(404).end("Not found");
    return;
  }
  if (!info.isFile()) {
    res.writeHead(404).end("Not found");
    return;
  }
  const stream = createReadStream(path);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end("Could not read file");
  });
  res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
  stream.pipe(res);
});

server.listen(Number(process.env.PORT ?? 4173), "0.0.0.0", () => {
  console.log(`CityGLB Roads: http://localhost:${server.address().port}`);
});
