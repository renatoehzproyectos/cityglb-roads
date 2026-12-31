const METERS_PER_DEGREE = 111_320;

export function roadWidth(cls, sub) {
  if (sub === "link" && ["motorway", "trunk", "primary", "secondary", "tertiary"].includes(cls)) {
    return cls === "motorway" || cls === "trunk" ? 6.5 : cls === "primary" ? 6 : 5.5;
  }
  switch (cls) {
    case "motorway": return 13;
    case "trunk": return 11;
    case "primary": return 10;
    case "secondary": return 8.5;
    case "tertiary": return 7.5;
    case "residential":
    case "living_street":
    case "unclassified": return 6;
    case "service":
    case "driveway":
    case "alley":
    case "parking_aisle": return 3.8;
    case "rail": return 5;
    case "pedestrian": return 4;
    case "track": return 3.2;
    case "footway":
    case "path":
    case "steps":
    case "cycleway":
    case "bridleway":
    case "sidewalk":
    case "crosswalk": return 2;
    default: return 5.5;
  }
}

export function effectiveRoadWidth(cls, sub, realWidth) {
  const baseline = roadWidth(cls, sub);
  if (cls === "rail" || !Number.isFinite(realWidth) || realWidth <= 0) return baseline;
  return Math.max(baseline * 0.6, Math.min(realWidth, baseline * 2.2));
}

export function project(lon, lat, originLon, originLat) {
  return [
    (lon - originLon) * METERS_PER_DEGREE * Math.cos((originLat * Math.PI) / 180),
    (originLat - lat) * METERS_PER_DEGREE,
  ];
}

export function unproject(x, z, originLon, originLat) {
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  return [
    originLon + x / (METERS_PER_DEGREE * cosLat),
    originLat - z / METERS_PER_DEGREE,
  ];
}

function clipSegment(a, b, box) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [a[0] - box.minX, box.maxX - a[0], a[1] - box.minZ, box.maxZ - a[1]];

  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [
    [a[0] + dx * t0, a[1] + dz * t0],
    [a[0] + dx * t1, a[1] + dz * t1],
  ];
}

export function clipPolyline(points, box) {
  const runs = [];
  let current = [];
  const flush = () => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };

  for (let i = 0; i < points.length - 1; i++) {
    const clipped = clipSegment(points[i], points[i + 1], box);
    if (!clipped) {
      flush();
      continue;
    }
    const [a, b] = clipped;
    if (!current.length) current.push(a);
    else if (Math.hypot(current.at(-1)[0] - a[0], current.at(-1)[1] - a[1]) > 1e-5) {
      flush();
      current.push(a);
    }
    current.push(b);
    const originalEnd = points[i + 1];
    if (Math.hypot(b[0] - originalEnd[0], b[1] - originalEnd[1]) > 1e-5) flush();
  }
  flush();
  return runs;
}

export function bboxMeters(bbox) {
  const lat = (bbox.minLat + bbox.maxLat) / 2;
  return {
    width: (bbox.maxLon - bbox.minLon) * METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180),
    height: (bbox.maxLat - bbox.minLat) * METERS_PER_DEGREE,
  };
}

export function validateTileBBox(bbox) {
  const values = [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat];
  if (!values.every(Number.isFinite)) return "Las coordenadas no son válidas.";
  if (bbox.minLon < -180 || bbox.maxLon > 180 || bbox.minLat < -85 || bbox.maxLat > 85) {
    return "El cuadrado debe quedar entre las latitudes 85° S y 85° N y dentro del mundo.";
  }
  if (bbox.minLon >= bbox.maxLon || bbox.minLat >= bbox.maxLat) return "El área no tiene tamaño.";
  const { width, height } = bboxMeters(bbox);
  if (Math.max(width, height) > 12_050) return "Cada consulta debe cubrir como máximo 12 km por lado.";
  return null;
}

export function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}
