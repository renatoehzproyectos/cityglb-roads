import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { decompress as zstdDecompress } from "fzstd";
import {
  clipPolyline,
  effectiveRoadWidth,
  project,
  round6,
  validateTileBBox,
} from "../src/road-processing.js";

const S3 = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com";
const STAC = "https://stac.overturemaps.org";
const THEME = "transportation";
const TYPE = "segment";
const MAX_ROWS = 3_000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const listingCache = new Map();
const stacCache = new Map();
const compressors = { ZSTD: (data) => zstdDecompress(data) };

function decodeXml(value) {
  return value.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

async function responseText(url, label) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  return res.text();
}

async function getRelease() {
  const url = new URL(S3);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", "release/");
  url.searchParams.set("delimiter", "/");
  const xml = await responseText(url, "No se pudo consultar la lista de versiones Overture");
  const releases = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)]
    .map((match) => match[1])
    .filter((value) => /^\d{4}-\d{2}-\d{2}\.\d+$/.test(value))
    .sort()
    .reverse();
  if (!releases.length) throw new Error("Overture no publicó versiones de datos disponibles.");
  return releases[0];
}

function filePartIndex(key) {
  return Number(key.match(/part-(\d+)-/)?.[1] ?? -1);
}

async function getFiles(release) {
  const cacheKey = `${release}/${THEME}/${TYPE}`;
  const cached = listingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.files;

  const prefix = `release/${release}/theme=${THEME}/type=${TYPE}/`;
  const files = [];
  let token;
  do {
    const url = new URL(S3);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", prefix);
    if (token) url.searchParams.set("continuation-token", token);
    const xml = await responseText(url, "No se pudieron listar las particiones Overture");
    for (const match of xml.matchAll(/<Contents>\s*<Key>([^<]+)<\/Key>[\s\S]*?<Size>(\d+)<\/Size>[\s\S]*?<\/Contents>/g)) {
      if (match[1].endsWith(".parquet")) {
        files.push({ key: decodeXml(match[1]), size: Number(match[2]), part: filePartIndex(match[1]) });
      }
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    token = truncated ? decodeXml(xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "") : "";
    if (truncated && !token) throw new Error("Overture devolvió una lista paginada incompleta.");
  } while (token);

  if (!files.length) throw new Error(`Overture no tiene segmentos de transporte en ${release}.`);
  listingCache.set(cacheKey, { files, expiresAt: Date.now() + CACHE_MS });
  return files;
}

function boxesIntersect(a, b) {
  return a.maxLon >= b[0] && a.minLon <= b[2] && a.maxLat >= b[1] && a.minLat <= b[3];
}

async function filesForBBox(files, release, bbox) {
  const cacheKey = `${release}/${THEME}/${TYPE}`;
  let cached = stacCache.get(cacheKey);
  if (!cached || cached.expiresAt <= Date.now()) {
    const url = `${STAC}/${release}/${THEME}/${TYPE}/collection.json`;
    const res = await fetch(url);
    if (res.ok) {
      const collection = await res.json();
      const allBoxes = collection.extent?.spatial?.bbox;
      const itemCount = (collection.links ?? []).filter((link) => link.rel === "item").length;
      if (Array.isArray(allBoxes) && itemCount > 0) {
        const perFile = allBoxes.length === itemCount + 1 ? allBoxes.slice(1) : allBoxes;
        if (perFile.length === itemCount) cached = { boxes: perFile, expiresAt: Date.now() + CACHE_MS };
      }
    }
    if (cached) stacCache.set(cacheKey, cached);
  }
  if (!cached) return files;
  const selected = files.filter((file) => file.part < 0 || !cached.boxes[file.part] || boxesIntersect(bbox, cached.boxes[file.part]));
  return selected.length ? selected : files;
}

function bboxFilter(bbox) {
  return {
    $and: [
      { "bbox.xmin": { $lte: bbox.maxLon } },
      { "bbox.xmax": { $gte: bbox.minLon } },
      { "bbox.ymin": { $lte: bbox.maxLat } },
      { "bbox.ymax": { $gte: bbox.minLat } },
    ],
  };
}

async function readFile(file, columns, filter, remaining) {
  const url = `${S3}/${file.key}`;
  const parquet = await asyncBufferFromUrl({ url, byteLength: file.size });
  let metadata;
  try {
    metadata = await parquetMetadataAsync(parquet);
  } catch {
    metadata = undefined;
  }
  let rowStart;
  let rowEnd;
  if (metadata) {
    const box = bboxFromFilter(filter);
    const groups = intersectingRowGroups(metadata, box);
    if (!groups.length) return [];
    const ranges = rowRanges(metadata, groups);
    rowStart = ranges[0]?.start;
    rowEnd = ranges.at(-1)?.end;
  }
  const rows = await parquetReadObjects({
    file: parquet,
    metadata,
    compressors,
    columns,
    filter,
    ...(rowStart != null ? { rowStart, rowEnd } : {}),
  });
  return rows.slice(0, remaining);
}

function bboxFromFilter(filter) {
  const parts = filter.$and;
  return {
    minLon: parts.find((part) => part["bbox.xmax"])["bbox.xmax"].$gte,
    minLat: parts.find((part) => part["bbox.ymax"])["bbox.ymax"].$gte,
    maxLon: parts.find((part) => part["bbox.xmin"])["bbox.xmin"].$lte,
    maxLat: parts.find((part) => part["bbox.ymin"])["bbox.ymin"].$lte,
  };
}

function intersectingRowGroups(metadata, bbox) {
  const selected = [];
  for (let index = 0; index < metadata.row_groups.length; index++) {
    const bounds = rowGroupBounds(metadata.row_groups[index]);
    if (!bounds || (
      bounds.xmax >= bbox.minLon &&
      bounds.xmin <= bbox.maxLon &&
      bounds.ymax >= bbox.minLat &&
      bounds.ymin <= bbox.maxLat
    )) selected.push(index);
  }
  return selected;
}

function rowGroupBounds(group) {
  let xmin;
  let xmax;
  let ymin;
  let ymax;
  for (const column of group.columns) {
    const path = column.meta_data?.path_in_schema?.join(".");
    const stats = column.meta_data?.statistics;
    if (!stats) continue;
    if (path === "bbox.xmin" && typeof stats.min_value === "number") xmin = stats.min_value;
    if (path === "bbox.xmax" && typeof stats.max_value === "number") xmax = stats.max_value;
    if (path === "bbox.ymin" && typeof stats.min_value === "number") ymin = stats.min_value;
    if (path === "bbox.ymax" && typeof stats.max_value === "number") ymax = stats.max_value;
  }
  return xmin == null || xmax == null || ymin == null || ymax == null ? null : { xmin, xmax, ymin, ymax };
}

function rowRanges(metadata, indexes) {
  const ranges = [];
  let offset = 0;
  for (let index = 0; index < metadata.row_groups.length; index++) {
    const count = Number(metadata.row_groups[index].num_rows);
    if (indexes.includes(index)) ranges.push({ start: offset, end: offset + count });
    offset += count;
  }
  return ranges;
}

async function queryFiles(files, bbox, columns, limit) {
  const filter = bboxFilter(bbox);
  const rows = [];
  let next = 0;
  let firstError;
  let successfulFiles = 0;

  async function worker() {
    while (rows.length < limit) {
      const index = next++;
      if (index >= files.length) return;
      let result;
      let lastError;
      for (let attempt = 0; attempt < 3 && !result; attempt++) {
        try {
          result = await readFile(files[index], columns, filter, limit - rows.length);
        } catch (error) {
          lastError = error;
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
      if (result) {
        successfulFiles++;
        rows.push(...result);
      } else {
        firstError ||= lastError;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
  if (!successfulFiles && files.length) {
    throw new Error(`No se pudo leer ningún archivo Parquet de Overture: ${firstError?.message ?? "error de red"}`);
  }
  return rows.slice(0, limit);
}

function valueRanges(value, flag) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!Array.isArray(entry?.values) || !entry.values.map(String).includes(flag)) return [];
    return [Array.isArray(entry.between) && entry.between.length === 2
      ? [Number(entry.between[0]), Number(entry.between[1])]
      : [0, 1]];
  });
}

function firstStringValue(value) {
  if (!Array.isArray(value)) return undefined;
  for (const entry of value) {
    if (typeof entry?.value === "string" && entry.value) return entry.value;
  }
  return undefined;
}

function realWidth(value) {
  if (!Array.isArray(value)) return undefined;
  for (const entry of value) {
    const width = Number(entry?.value);
    if (Number.isFinite(width) && width >= 1.5 && width <= 40) return Math.round(width * 10) / 10;
  }
  return undefined;
}

function sliceLine(line, t0, t1, cosLat) {
  const lengths = [0];
  for (let i = 1; i < line.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot((line[i][0] - line[i - 1][0]) * cosLat, line[i][1] - line[i - 1][1]));
  }
  const total = lengths.at(-1) || 1;
  const at = (distance) => {
    let k = 1;
    while (k < lengths.length - 1 && lengths[k] < distance) k++;
    const span = lengths[k] - lengths[k - 1] || 1;
    const t = Math.max(0, Math.min(1, (distance - lengths[k - 1]) / span));
    return [
      line[k - 1][0] + (line[k][0] - line[k - 1][0]) * t,
      line[k - 1][1] + (line[k][1] - line[k - 1][1]) * t,
    ];
  };
  const start = t0 * total;
  const end = t1 * total;
  const points = [at(start)];
  for (let i = 0; i < line.length; i++) {
    if (lengths[i] > start + 1e-9 && lengths[i] < end - 1e-9) points.push(line[i]);
  }
  points.push(at(end));
  return points;
}

function roadPieces(row, rowIndex, bbox) {
  const subtype = String(row.subtype ?? "");
  if (subtype !== "road" && subtype !== "rail") return [];
  const geometry = row.geometry;
  if (!geometry || !["LineString", "MultiLineString"].includes(geometry.type)) return [];
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  const cls = subtype === "rail" ? "rail" : String(row.class ?? "unknown");
  const bridges = valueRanges(row.road_flags, "is_bridge");
  const tunnels = valueRanges(row.road_flags, "is_tunnel");
  const subclass = row.subclass ? String(row.subclass) : undefined;
  const surface = firstStringValue(row.road_surface);
  const sourceWidth = realWidth(row.width_rules);
  const width = effectiveRoadWidth(cls, subclass, sourceWidth);
  const cosLat = Math.cos((((bbox.minLat + bbox.maxLat) / 2) * Math.PI) / 180);
  const parts = [];

  lines.forEach((sourceLine, lineIndex) => {
    const line = (sourceLine ?? []).filter((point) =>
      Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])).map(([lon, lat]) => [lon, lat]);
    if (line.length < 2) return;
    const cuts = new Set([0, 1]);
    if (lines.length === 1) {
      for (const [start, end] of [...bridges, ...tunnels]) {
        cuts.add(Math.max(0, Math.min(1, start)));
        cuts.add(Math.max(0, Math.min(1, end)));
      }
    }
    const sortedCuts = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < sortedCuts.length - 1; i++) {
      const start = sortedCuts[i];
      const end = sortedCuts[i + 1];
      if (end - start < 1e-6) continue;
      const midpoint = (start + end) / 2;
      const active = (ranges) => ranges.some(([a, b]) => midpoint >= a && midpoint <= b);
      const piece = sortedCuts.length === 2 ? line : sliceLine(line, start, end, cosLat);
      if (piece.length < 2) continue;

      const originLon = (bbox.minLon + bbox.maxLon) / 2;
      const originLat = (bbox.minLat + bbox.maxLat) / 2;
      const local = piece.map(([lon, lat]) => project(lon, lat, originLon, originLat));
      const localBox = {
        minX: project(bbox.minLon, originLat, originLon, originLat)[0],
        maxX: project(bbox.maxLon, originLat, originLon, originLat)[0],
        minZ: project(originLon, bbox.maxLat, originLon, originLat)[1],
        maxZ: project(originLon, bbox.minLat, originLon, originLat)[1],
      };
      const clipped = clipPolyline(local, localBox);
      const bridge = active(bridges);
      const tunnel = active(tunnels);
      const sourceId = row.id == null ? `row-${rowIndex}` : String(row.id);
      clipped.forEach((run) => {
        const coordinates = run.map(([x, z]) => {
          const cos = Math.cos((originLat * Math.PI) / 180);
          return [
            round6(originLon + x / (111_320 * cos)),
            round6(originLat - z / 111_320),
          ];
        });
        if (coordinates.length < 2) return;
        parts.push({
          type: "Feature",
          properties: {
            source_key: `${sourceId}:${lineIndex}:${i}`,
            class: cls,
            subclass: subclass ?? null,
            surface: surface ?? null,
            width_m: Math.round(width * 100) / 100,
            source_width_m: sourceWidth ?? null,
            bridge,
            tunnel,
          },
          geometry: { type: "LineString", coordinates },
        });
      });
    }
  });
  return parts;
}

async function getRoads(bbox) {
  const release = await getRelease();
  const allFiles = await getFiles(release);
  const files = await filesForBBox(allFiles, release, bbox);
  const rich = ["id", "subtype", "class", "subclass", "road_surface", "width_rules", "road_flags", "geometry"];
  const base = ["id", "subtype", "class", "road_flags", "geometry"];
  const basic = ["id", "subtype", "class", "geometry"];
  let rows;
  try {
    rows = await queryFiles(files, bbox, rich, MAX_ROWS + 1);
  } catch {
    try {
      rows = await queryFiles(files, bbox, base, MAX_ROWS + 1);
    } catch {
      rows = await queryFiles(files, bbox, basic, MAX_ROWS + 1);
    }
  }
  if (rows.length > MAX_ROWS) {
    const error = new Error("TILE_TOO_DENSE: Divide la consulta en cuadros más pequeños.");
    error.statusCode = 413;
    throw error;
  }
  return rows.flatMap((row, index) => roadPieces(row, index, bbox));
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Usa POST para consultar calles." }));
    return;
  }

  const bbox = req.body;
  if (!bbox || typeof bbox !== "object") {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: "Falta el área de consulta." }));
    return;
  }
  const validation = validateTileBBox(bbox);
  if (validation) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: validation }));
    return;
  }

  try {
    const features = await getRoads(bbox);
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
    res.setHeader("Content-Type", "application/geo+json; charset=utf-8");
    res.statusCode = 200;
    res.end(JSON.stringify({ type: "FeatureCollection", features }));
  } catch (error) {
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 502;
    console.error("[roads]", error);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.statusCode = status;
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Error al consultar Overture." }));
  }
}
