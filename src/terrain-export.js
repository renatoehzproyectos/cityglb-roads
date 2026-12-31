import { despikeGrid } from "./terrain-despike.js";
import { flattenTerrain } from "./terrain-flatten.js";
import { planTunnels } from "./tunnel-processing.js";

const METERS_PER_DEGREE = 111_320;
const TILE_SIZE = 256;
const TERRARIUM_TILE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

function lon2tile(lon, zoom) {
  return ((lon + 180) / 360) * 2 ** zoom;
}

function lat2tile(lat, zoom) {
  const radians = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * 2 ** zoom;
}

function loadImage(url) {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function createGrid(bbox, origin, cols, rows, metersPerDegreeLat, metersPerDegreeLon, imageData, zoom) {
  const xs = new Float32Array(cols);
  const zs = new Float32Array(rows);
  const data = new Float32Array(cols * rows);
  const canvasWidth = imageData.width;
  const canvasHeight = imageData.height;
  const xStart = Math.floor(lon2tile(bbox.minLon, zoom));
  const yStart = Math.floor(lat2tile(bbox.maxLat, zoom));
  let minH = Infinity;
  let maxH = -Infinity;

  for (let j = 0; j < rows; j++) {
    const t = j / (rows - 1 || 1);
    const lat = bbox.minLat + t * (bbox.maxLat - bbox.minLat);
    zs[j] = (lat - origin.lat) * metersPerDegreeLat;
    for (let i = 0; i < cols; i++) {
      const s = i / (cols - 1 || 1);
      const lon = bbox.minLon + s * (bbox.maxLon - bbox.minLon);
      xs[i] = (lon - origin.lon) * metersPerDegreeLon;
      const px = Math.floor(lon2tile(lon, zoom) * TILE_SIZE - xStart * TILE_SIZE);
      const py = Math.floor(lat2tile(lat, zoom) * TILE_SIZE - yStart * TILE_SIZE);
      const cx = Math.max(0, Math.min(canvasWidth - 1, px));
      const cy = Math.max(0, Math.min(canvasHeight - 1, py));
      const index = (cy * canvasWidth + cx) * 4;
      const height = imageData.data[index] * 256 + imageData.data[index + 1] + imageData.data[index + 2] / 256 - 32768;
      data[j * cols + i] = height;
      minH = Math.min(minH, height);
      maxH = Math.max(maxH, height);
    }
  }
  return {
    width: cols,
    height: rows,
    data,
    xs,
    zs,
    minH,
    maxH,
    originLon: origin.lon,
    originLat: origin.lat,
  };
}

export async function fetchTerrainGrid(bbox, onProgress = () => {}) {
  const origin = {
    lon: (bbox.minLon + bbox.maxLon) / 2,
    lat: (bbox.minLat + bbox.maxLat) / 2,
  };
  const metersPerDegreeLat = METERS_PER_DEGREE;
  const metersPerDegreeLon = METERS_PER_DEGREE * Math.cos((origin.lat * Math.PI) / 180);
  const widthMeters = (bbox.maxLon - bbox.minLon) * metersPerDegreeLon;
  const depthMeters = (bbox.maxLat - bbox.minLat) * metersPerDegreeLat;
  const targetMeters = Math.max(8, Math.min(24, widthMeters / 96));
  const cols = Math.max(8, Math.min(140, Math.ceil(widthMeters / targetMeters)));
  const rows = Math.max(8, Math.min(140, Math.ceil(depthMeters / targetMeters)));

  let zoom = 13;
  for (let trial = 15; trial >= 8; trial--) {
    const x0 = lon2tile(bbox.minLon, trial);
    const x1 = lon2tile(bbox.maxLon, trial);
    const y0 = lat2tile(bbox.maxLat, trial);
    const y1 = lat2tile(bbox.minLat, trial);
    zoom = trial;
    if ((Math.ceil(x1) - Math.floor(x0)) * (Math.ceil(y1) - Math.floor(y0)) <= 36) break;
  }

  const tileX0 = Math.floor(lon2tile(bbox.minLon, zoom));
  const tileX1 = Math.floor(lon2tile(bbox.maxLon, zoom));
  const tileY0 = Math.floor(lat2tile(bbox.maxLat, zoom));
  const tileY1 = Math.floor(lat2tile(bbox.minLat, zoom));
  const tilesX = tileX1 - tileX0 + 1;
  const tilesY = tileY1 - tileY0 + 1;
  const canvas = document.createElement("canvas");
  canvas.width = tilesX * TILE_SIZE;
  canvas.height = tilesY * TILE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No se pudo preparar la imagen de elevación.");

  let completed = 0;
  let loaded = 0;
  await Promise.all(
    Array.from({ length: tilesX * tilesY }, async (_, index) => {
      const dx = index % tilesX;
      const dy = Math.floor(index / tilesX);
      const url = TERRARIUM_TILE
        .replace("{z}", String(zoom))
        .replace("{x}", String(tileX0 + dx))
        .replace("{y}", String(tileY0 + dy));
      const image = await loadImage(url);
      if (image) {
        loaded++;
        context.drawImage(image, dx * TILE_SIZE, dy * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
      onProgress(++completed / (tilesX * tilesY));
    }),
  );
  if (!loaded) throw new Error("No se pudo obtener elevación de Terrarium para esta zona.");

  return createGrid(
    bbox,
    origin,
    cols,
    rows,
    metersPerDegreeLat,
    metersPerDegreeLon,
    context.getImageData(0, 0, canvas.width, canvas.height),
    zoom,
  );
}

function roadsForTerrain(features, origin) {
  const metersPerDegreeLon = METERS_PER_DEGREE * Math.cos((origin.lat * Math.PI) / 180);
  return features.map((feature) => ({
    cls: feature.properties.class,
    width: feature.properties.width_m,
    bridge: feature.properties.bridge,
    tunnel: feature.properties.tunnel,
    sub: feature.properties.subclass ?? undefined,
    surface: feature.properties.surface ?? undefined,
    pts: feature.geometry.coordinates.map(([lon, lat]) => [
      (lon - origin.lon) * metersPerDegreeLon,
      (origin.lat - lat) * METERS_PER_DEGREE,
    ]),
  }));
}

export function processTerrainGrid(rawGrid, roadFeatures) {
  const { grid: despikedGrid, fixed } = despikeGrid(rawGrid);
  const origin = { lon: rawGrid.originLon, lat: rawGrid.originLat };
  const roads = roadsForTerrain(roadFeatures, origin);
  const cityData = { buildings: [], roads };
  const flattened = flattenTerrain(despikedGrid, cityData);
  const tunnelResult = roads.some((road) => road.tunnel)
    ? planTunnels(cityData, flattened.grid)
    : { grid: flattened.grid, plans: [] };
  return {
    grid: tunnelResult.grid,
    fixes: {
      despikedCells: fixed.length,
      roadProfiles: flattened.profiles.length,
      tunnels: tunnelResult.plans.length,
      buildingsApplied: false,
    },
  };
}

const round6 = (value) => Math.round(value * 1_000_000) / 1_000_000;

export function terrainGeoJSON(grid, bbox, fixes) {
  const metersPerDegreeLon = METERS_PER_DEGREE * Math.cos((grid.originLat * Math.PI) / 180);
  const coordinates = [];
  for (let j = grid.height - 1; j >= 0; j--) {
    const lat = grid.originLat + grid.zs[j] / METERS_PER_DEGREE;
    for (let i = 0; i < grid.width; i++) {
      const lon = grid.originLon + grid.xs[i] / metersPerDegreeLon;
      coordinates.push([round6(lon), round6(lat), grid.data[j * grid.width + i]]);
    }
  }
  return {
    type: "FeatureCollection",
    attribution: "© Overture Maps Foundation and contributors; elevation © AWS Terrain Tiles",
    bbox: [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat],
    features: [
      {
        type: "Feature",
        properties: {
          width: grid.width,
          height: grid.height,
          row_0: "north",
          coordinate_order: "longitude, latitude, elevation_m",
          elevation_source: "Mapzen Terrarium",
          fixes,
        },
        geometry: { type: "MultiPoint", coordinates },
      },
    ],
  };
}
