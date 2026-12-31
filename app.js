const $ = (selector) => document.querySelector(selector);
const sideInput = $("#side");
const sideValue = $("#side-value");
const areaSummary = $("#area-summary");
const tileSummary = $("#tile-summary");
const coordinates = $("#coordinates");
const generateButton = $("#generate");
const buttonLabel = $("#button-label");
const progressWrap = $("#progress-wrap");
const progressLabel = $("#progress-label");
const progressCount = $("#progress-count");
const progressBar = $("#progress-bar");
const message = $("#message");
const locateButton = $("#locate");

const state = { center: null, marker: null, rectangle: null, busy: false };
const map = L.map("map", { minZoom: 2, maxZoom: 19, worldCopyJump: true }).setView([18, 8], 2);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
}).addTo(map);

const markerIcon = L.divIcon({
  className: "",
  html: '<span class="selection-marker"></span>',
  iconSize: [27, 27],
  iconAnchor: [13, 13],
});

function getBBox(center, sideKm) {
  const halfMeters = sideKm * 500;
  const latDelta = halfMeters / 111_320;
  const cosLat = Math.cos((center.lat * Math.PI) / 180);
  if (cosLat < Math.cos((85 * Math.PI) / 180)) throw new Error("Selecciona un punto entre las latitudes 85° S y 85° N.");
  const lonDelta = halfMeters / (111_320 * cosLat);
  const bbox = {
    minLon: center.lon - lonDelta,
    minLat: center.lat - latDelta,
    maxLon: center.lon + lonDelta,
    maxLat: center.lat + latDelta,
  };
  if (bbox.minLon < -180 || bbox.maxLon > 180 || bbox.minLat < -85 || bbox.maxLat > 85) {
    throw new Error("El cuadrado cruza el límite del mapa. Elige un punto más hacia el interior.");
  }
  return bbox;
}

function tileCount(sideKm) {
  const side = Math.max(1, Math.ceil(sideKm / 10));
  return side * side;
}

function formatKm(value) {
  return `${Number(value).toLocaleString("es", { maximumFractionDigits: 0 })} km`;
}

function updateArea() {
  const sideKm = Number(sideInput.value);
  sideValue.value = formatKm(sideKm);
  areaSummary.textContent = `${formatKm(sideKm)} × ${formatKm(sideKm)}`;
  const count = tileCount(sideKm);
  tileSummary.textContent = `${count} ${count === 1 ? "consulta base" : "consultas base"}`;
  if (state.center) updateRectangle();
}

function updateRectangle() {
  try {
    const bbox = getBBox(state.center, Number(sideInput.value));
    const bounds = [[bbox.minLat, bbox.minLon], [bbox.maxLat, bbox.maxLon]];
    if (!state.rectangle) {
      state.rectangle = L.rectangle(bounds, {
        color: "#77d9b5",
        weight: 1.5,
        opacity: 0.9,
        fillColor: "#69d8ad",
        fillOpacity: 0.1,
        dashArray: "5 5",
        interactive: false,
      }).addTo(map);
    } else {
      state.rectangle.setBounds(bounds);
    }
    generateButton.disabled = state.busy;
    message.textContent = "";
    message.classList.remove("success");
  } catch (error) {
    if (state.rectangle) {
      map.removeLayer(state.rectangle);
      state.rectangle = null;
    }
    generateButton.disabled = true;
    message.textContent = error.message;
    message.classList.remove("success");
  }
}

function setCenter(lat, lon) {
  state.center = { lat, lon };
  coordinates.textContent = `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`;
  if (!state.marker) state.marker = L.marker([lat, lon], { icon: markerIcon }).addTo(map);
  else state.marker.setLatLng([lat, lon]);
  updateRectangle();
}

map.on("click", (event) => {
  if (!state.busy) setCenter(event.latlng.lat, event.latlng.lng);
});

sideInput.addEventListener("input", updateArea);
locateButton.addEventListener("click", () => {
  if (!navigator.geolocation) {
    message.textContent = "Este navegador no permite consultar la ubicación.";
    return;
  }
  locateButton.disabled = true;
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      setCenter(coords.latitude, coords.longitude);
      map.setView([coords.latitude, coords.longitude], 12);
      locateButton.disabled = false;
    },
    () => {
      message.textContent = "No se pudo obtener tu ubicación. Puedes seleccionar el punto en el mapa.";
      locateButton.disabled = false;
    },
    { enableHighAccuracy: true, timeout: 12_000 },
  );
});

function subdivide(bbox) {
  const midLon = (bbox.minLon + bbox.maxLon) / 2;
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  return [
    { minLon: bbox.minLon, minLat: bbox.minLat, maxLon: midLon, maxLat: midLat },
    { minLon: midLon, minLat: bbox.minLat, maxLon: bbox.maxLon, maxLat: midLat },
    { minLon: bbox.minLon, minLat: midLat, maxLon: midLon, maxLat: bbox.maxLat },
    { minLon: midLon, minLat: midLat, maxLon: bbox.maxLon, maxLat: bbox.maxLat },
  ];
}

function initialTiles(bbox, sideKm) {
  const count = Math.max(1, Math.ceil(sideKm / 10));
  const tiles = [];
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      tiles.push({
        minLon: bbox.minLon + ((bbox.maxLon - bbox.minLon) * x) / count,
        maxLon: bbox.minLon + ((bbox.maxLon - bbox.minLon) * (x + 1)) / count,
        minLat: bbox.minLat + ((bbox.maxLat - bbox.minLat) * y) / count,
        maxLat: bbox.minLat + ((bbox.maxLat - bbox.minLat) * (y + 1)) / count,
        depth: 0,
      });
    }
  }
  return tiles;
}

async function fetchTile(tile) {
  const response = await fetch("/api/roads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      minLon: tile.minLon,
      minLat: tile.minLat,
      maxLon: tile.maxLon,
      maxLat: tile.maxLat,
    }),
  });
  if (response.status === 413 && tile.depth < 2) {
    return { subdivided: subdivide(tile).map((child) => ({ ...child, depth: tile.depth + 1 })) };
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`La consulta falló (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new Error(payload.error ?? `La consulta falló (HTTP ${response.status}).`);
  return { features: payload.features ?? [] };
}

async function fetchAllTiles(bbox, sideKm) {
  const queue = initialTiles(bbox, sideKm);
  let total = queue.length;
  let finished = 0;
  const features = [];
  let failure;

  const updateProgress = (label) => {
    progressLabel.textContent = label;
    progressCount.textContent = `${finished} / ${total}`;
    progressBar.style.width = `${total ? Math.round((finished / total) * 100) : 0}%`;
  };

  async function worker() {
    while (queue.length && !failure) {
      const tile = queue.shift();
      try {
        const result = await fetchTile(tile);
        if (result.subdivided) {
          total += result.subdivided.length - 1;
          queue.push(...result.subdivided);
          updateProgress("Dividiendo una zona densa…");
        } else {
          features.push(...result.features);
          finished++;
          updateProgress("Descargando tramos de calles…");
        }
      } catch (error) {
        failure = error;
      }
    }
  }

  updateProgress("Consultando Overture Maps…");
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  if (failure) throw failure;
  return features;
}

function coordinateKey(point) {
  return `${point[0].toFixed(6)},${point[1].toFixed(6)}`;
}

function samePoint(a, b) {
  return coordinateKey(a) === coordinateKey(b);
}

function dedupeFragments(fragments) {
  const seen = new Set();
  return fragments.filter((line) => {
    const forward = line.map(coordinateKey).join(";");
    const reverse = line.slice().reverse().map(coordinateKey).join(";");
    const key = forward < reverse ? forward : reverse;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stitchFragments(fragments) {
  const lines = dedupeFragments(fragments).map((line) => line.slice());
  for (let i = 0; i < lines.length; i++) {
    let merged = true;
    while (merged) {
      merged = false;
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i];
        let b = lines[j];
        if (samePoint(a.at(-1), b[0])) {
          lines[i] = [...a, ...b.slice(1)];
        } else if (samePoint(a.at(-1), b.at(-1))) {
          b = b.slice().reverse();
          lines[i] = [...a, ...b.slice(1)];
        } else if (samePoint(a[0], b.at(-1))) {
          lines[i] = [...b, ...a.slice(1)];
        } else if (samePoint(a[0], b[0])) {
          b = b.slice().reverse();
          lines[i] = [...b, ...a.slice(1)];
        } else {
          continue;
        }
        lines.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return lines;
}

function makeGeoJSON(parts) {
  const groups = new Map();
  for (const feature of parts) {
    const { source_key: sourceKey, ...properties } = feature.properties;
    if (!groups.has(sourceKey)) groups.set(sourceKey, { properties, fragments: [] });
    groups.get(sourceKey).fragments.push(feature.geometry.coordinates);
  }

  const output = [];
  const sorted = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [, group] of sorted) {
    for (const coordinates of stitchFragments(group.fragments)) {
      if (coordinates.length < 2) continue;
      output.push({
        type: "Feature",
        properties: { id: output.length, ...group.properties },
        geometry: { type: "LineString", coordinates },
      });
    }
  }
  return {
    type: "FeatureCollection",
    attribution: "© Overture Maps Foundation and contributors",
    features: output,
  };
}

function downloadGeoJSON(collection) {
  const blob = new Blob([`${JSON.stringify(collection)}\n`], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "roads.geojson";
  anchor.click();
  URL.revokeObjectURL(url);
}

generateButton.addEventListener("click", async () => {
  if (!state.center || state.busy) return;
  const sideKm = Number(sideInput.value);
  let bbox;
  try {
    bbox = getBBox(state.center, sideKm);
  } catch (error) {
    message.textContent = error.message;
    return;
  }

  state.busy = true;
  generateButton.disabled = true;
  sideInput.disabled = true;
  locateButton.disabled = true;
  buttonLabel.textContent = "Generando…";
  message.textContent = "";
  message.classList.remove("success");
  progressWrap.hidden = false;
  progressBar.style.width = "0%";
  try {
    const parts = await fetchAllTiles(bbox, sideKm);
    const collection = makeGeoJSON(parts);
    downloadGeoJSON(collection);
    message.textContent = `${collection.features.length.toLocaleString("es")} tramos guardados en roads.geojson.`;
    message.classList.add("success");
    progressLabel.textContent = "Archivo listo";
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "No se pudo generar el archivo.";
    message.classList.remove("success");
    progressLabel.textContent = "La generación se detuvo";
  } finally {
    state.busy = false;
    sideInput.disabled = false;
    locateButton.disabled = false;
    generateButton.disabled = !state.center || !state.rectangle;
    buttonLabel.textContent = "Generar roads.geojson";
  }
});

updateArea();
