/**
 * Saneado de la malla de elevación (DEM) y de las vías antes de construir la escena.
 *
 *  · despikeGrid: el DEM puede traer celdas basura aisladas (p. ej. −1857 m en plena ciudad a 10 m). Al densificar
 *    (interpolación bilineal) y aplanar (mínimo local + suavizado) cada una se convierte en un foso de cientos de
 *    metros. Se detectan comparando cada celda con la MEDIANA de sus 8 vecinas y se sustituyen por esa mediana.
 *    Un acantilado real o una costa no se tocan: sus vecinas también son altas/bajas, así que la mediana coincide.
 *  · clipRoads: las vías de Overture llegan sin recortar al bbox (hasta decenas de km fuera). Fuera del terreno no hay
 *    malla que las sostenga: la calzada quedaba flotando o hundida en el vacío. Se recortan al área generada.
 */
                                              
                                                 

                                                                                                                     

/** Desviación mínima respecto a la mediana de las 8 vecinas para considerar una celda basura (m). */
export const DESPIKE_THRESHOLD_M = 120;

function median8(data              , w        , h        , i        , j        )         {
  const v           = [];
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ii = Math.min(w - 1, Math.max(0, i + di));
      const jj = Math.min(h - 1, Math.max(0, j + dj));
      const x = data[jj * w + ii];
      if (Number.isFinite(x)) v.push(x);
    }
  }
  if (!v.length) return 0;
  v.sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function despikeGrid(src                               , threshold = DESPIKE_THRESHOLD_M)                                                               {
  if (!src || src.width < 3 || src.height < 3) return { grid: src, fixed: [] };
  const { width: w, height: h } = src;
  const data = Float32Array.from(src.data);
  const fixed               = [];
  for (let pass = 1; pass <= 3; pass++) {
    const upd                     = [];
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const v = data[j * w + i];
        const m = median8(data, w, h, i, j);
        if (!Number.isFinite(v) || Math.abs(v - m) > threshold) upd.push([j * w + i, m]);
      }
    }
    if (!upd.length) break;
    for (const [idx, m] of upd) {
      const i = idx % w, j = (idx - i) / w;
      fixed.push({ i, j, x: src.xs[i], zNorth: src.zs[j], from: data[idx], to: m, pass });
      data[idx] = m;
    }
  }
  if (!fixed.length) return { grid: src, fixed };
  let minH = Infinity, maxH = -Infinity;
  for (let k = 0; k < data.length; k++) { if (data[k] < minH) minH = data[k]; if (data[k] > maxH) maxH = data[k]; }
  return { grid: { ...src, data, minH, maxH }, fixed };
}

                                                                      

/** Recorta una polilínea a un rectángulo (Liang–Barsky por tramo); devuelve los tramos que quedan dentro. */
function clipPolyline(pts                    , e     )                       {
  const runs                       = [];
  let cur                     = [];
  const flush = () => { if (cur.length >= 2) runs.push(cur); cur = []; };
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
    const dx = bx - ax, dz = bz - az;
    let t0 = 0, t1 = 1;
    const p = [-dx, dx, -dz, dz];
    const q = [ax - e.minX, e.maxX - ax, az - e.minZ, e.maxZ - az];
    let ok = true;
    for (let s = 0; s < 4; s++) {
      if (p[s] === 0) { if (q[s] < 0) { ok = false; break; } continue; }
      const t = q[s] / p[s];
      if (p[s] < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok) { flush(); continue; }
    const A                   = [ax + dx * t0, az + dz * t0];
    const B                   = [ax + dx * t1, az + dz * t1];
    if (!cur.length) cur.push(A);
    else if (t0 > 0) { flush(); cur.push(A); }
    cur.push(B);
    if (t1 < 1) flush();
  }
  flush();
  return runs;
}

/** Recorta las vías al área generada (con un pequeño margen). Conserva clase, ancho, puente y túnel. */
export function clipRoads(roads                           , extent     , margin = 0)                                                                         {
  if (!roads) return { roads, clipped: 0, dropped: 0 };
  const e = { minX: extent.minX - margin, maxX: extent.maxX + margin, minZ: extent.minZ - margin, maxZ: extent.maxZ + margin };
  const out                = [];
  let clipped = 0, dropped = 0;
  for (const r of roads) {
    const inside = r.pts.every(([x, z]) => x >= e.minX && x <= e.maxX && z >= e.minZ && z <= e.maxZ);
    if (inside) { out.push(r); continue; }
    const runs = clipPolyline(r.pts, e);
    if (!runs.length) { dropped++; continue; }
    clipped++;
    for (const pts of runs) out.push({ ...r, pts });
  }
  return { roads: out, clipped, dropped };
}
