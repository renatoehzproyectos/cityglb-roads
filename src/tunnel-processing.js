import { bilinear } from "./terrain-flatten.js";
const len = (pts) => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; };
function resample(pts, step) { const total = len(pts); const n = Math.max(2, Math.ceil(total / step) + 1); const out = []; let seg = 0, acc = 0; for (let k = 0; k < n; k++) { const d = (k / (n - 1)) * total; while (seg < pts.length - 2 && acc + Math.hypot(pts[seg + 1][0] - pts[seg][0], pts[seg + 1][1] - pts[seg][1]) < d) { acc += Math.hypot(pts[seg + 1][0] - pts[seg][0], pts[seg + 1][1] - pts[seg][1]); seg++; } const sl = Math.hypot(pts[seg + 1][0] - pts[seg][0], pts[seg + 1][1] - pts[seg][1]) || 1; const t = Math.min(1, Math.max(0, (d - acc) / sl)); out.push([pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * t, pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * t]); } return out; }
                                                 
                          
                                                                  
                             
                                                                         
  
                         
                                            
                                                                                                  
                                                            
  
                            
                                                                                                     
                                                                                                   
                                                               
  

const ROOF = 0.8, COVER_MIN = 0.5, COVER_EXTRA = 0.6;
const kindOf = (cls        , width        )             => (cls === "rail" ? "rail" : width < 3.5 ? "ped" : "road");

/** Une los tramos de túnel contiguos del mismo tipo en una sola polilínea. */
export function chainTunnels(roads               )                                                                {
  const chains = roads
    .filter((r) => r.tunnel && r.pts.length >= 2)
    .map((r) => ({ pts: r.pts.slice(), width: r.width, cls: r.cls, kind: kindOf(r.cls, r.width) }));
  const close = (a                  , b                  ) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < chains.length; i++) {
      for (let j = i + 1; j < chains.length; j++) {
        const a = chains[i], b = chains[j];
        if (a.kind !== b.kind) continue;
        const a0 = a.pts[0], a1 = a.pts[a.pts.length - 1], b0 = b.pts[0], b1 = b.pts[b.pts.length - 1];
        let np              = null;
        if (close(a1, b0)) np = [...a.pts, ...b.pts.slice(1)];
        else if (close(a1, b1)) np = [...a.pts, ...b.pts.slice(0, -1).reverse()];
        else if (close(a0, b1)) np = [...b.pts, ...a.pts.slice(1)];
        else if (close(a0, b0)) np = [...b.pts.slice().reverse(), ...a.pts.slice(1)];
        if (np) {
          chains[i] = { ...a, pts: np, width: Math.max(a.width, b.width) };
          chains.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return mergeParallelTunnels(chains.filter((c) => len(c.pts) >= 12));
}

/**
 * Regla: dos calzadas paralelas de túnel (una por sentido) NO son dos túneles: son UN túnel con dos carriles.
 * Se detectan dos cadenas del mismo tipo cuyos ejes van pegados (hueco entre bordes < 6 m en todo el recorrido)
 * y de largo parecido; se funden en un eje medio con ancho = suma de anchos + hueco.
 */
export function mergeParallelTunnels                                                                       (chains     )      {
  const at = (pts      , cum          , d        )                   => {
    let k = 1;
    while (k < cum.length - 1 && cum[k] < d) k++;
    const t = (d - cum[k - 1]) / Math.max(1e-6, cum[k] - cum[k - 1]);
    return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * t, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t];
  };
  const cumOf = (pts      ) => { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return c; };
  const list = chains.slice();
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.kind !== b.kind || a.kind === "rail") continue;
        const ca = cumOf(a.pts), cb0 = cumOf(b.pts), la = ca[ca.length - 1], lb = cb0[cb0.length - 1];
        if (Math.min(la, lb) / Math.max(la, lb) < 0.7) continue;
        const sep = (a.width + b.width) / 2 + 6; // eje a eje máximo
        const N = Math.max(6, Math.round(Math.min(la, lb) / 4));
        let best                                   = null;
        for (const rev of [false, true]) {
          const bp = rev ? b.pts.slice().reverse() : b.pts, cb = rev ? cumOf(bp) : cb0;
          let sum = 0, mx = 0;
          for (let k = 0; k <= N; k++) {
            const pa = at(a.pts, ca, (la * k) / N), pb = at(bp, cb, (lb * k) / N);
            const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
            sum += d; mx = Math.max(mx, d);
          }
          if (mx <= sep && (!best || sum / (N + 1) < best.mean)) best = { b: bp, mean: sum / (N + 1) };
        }
        if (!best || best.mean < 0.3) continue; // idénticas o no paralelas
        const bp = best.b, cb = cumOf(bp), lb2 = cb[cb.length - 1];
        const M = Math.max(8, Math.round(Math.max(la, lb2) / 3));
        const mid       = [];
        for (let k = 0; k <= M; k++) {
          const pa = at(a.pts, ca, (la * k) / M), pb = at(bp, cb, (lb2 * k) / M);
          mid.push([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]);
        }
        const gap = Math.max(0, best.mean - (a.width + b.width) / 2);
        list[i] = { ...a, pts: mid, width: a.width + b.width + gap };
        list.splice(j, 1);
        changed = true;
        break outer;
      }
    }
  }
  return list;
}

/** Planifica rasante, trinchera/cobertura y talla el terreno. Devuelve la malla de alturas (copia) tallada. */
export function planTunnels(data          , grid            , maxTunnels = 60)                                            {
  const chains = chainTunnels(data.roads ?? []).slice(0, maxTunnels);
  const plans               = [];
  const gAt = (x        , z        ) => bilinear(grid, x, -z);

  for (const c of chains) {
    const kind = c.kind;
    const inner = kind === "road" ? Math.min(18, Math.max(c.width, 5.5)) : kind === "rail" ? 5.2 : Math.max(2.6, c.width);
    const half = inner / 2 + (kind === "ped" ? 0.2 : 0.45);
    const H = kind === "rail" ? 6.0 : kind === "road" ? 5.0 : 3.0;
    const slope = kind === "rail" ? 0.04 : kind === "ped" ? 0.12 : 0.08;
    const total = len(c.pts);
    const step = Math.min(4, Math.max(1.5, total / 700));
    const P = resample(c.pts, step);
    const n = P.length;
    const tx           = [], tz           = [], s           = [0];
    for (let i = 0; i < n; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      tx.push(dx / l); tz.push(dz / l);
      if (i > 0) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    }
    // terreno sobre el túnel: el más bajo entre el eje y los costados (ladera)
    const g = P.map(([x, z], i) => {
      const off = half + 2;
      return Math.min(gAt(x, z), gAt(x - tz[i] * off, z + tx[i] * off), gAt(x + tz[i] * off, z - tx[i] * off));
    });
    const g0 = gAt(P[0][0], P[0][1]), g1 = gAt(P[n - 1][0], P[n - 1][1]);
    const tot = s[n - 1] || 1;
    const sl = Math.max(slope, Math.min(0.2, (H + ROOF + COVER_EXTRA) / (tot * 0.4))); // túneles cortos: rampa más fuerte
    const f = P.map((_, i) => {
      const lin = g0 + (g1 - g0) * (s[i] / tot);
      const cap = g[i] - (H + ROOF + COVER_EXTRA);
      return Math.max(Math.min(lin, cap), g0 - sl * s[i], g1 - sl * (tot - s[i]));
    });
    f[0] = g0 + 0.05; f[n - 1] = g1 + 0.05; // portales a nivel del terreno
    // limita la pendiente en ambos sentidos SOLO bajando la rasante (más cobertura, nunca menos)
    for (let i = 1; i < n; i++) f[i] = Math.min(f[i], f[i - 1] + sl * (s[i] - s[i - 1]));
    for (let i = n - 2; i >= 0; i--) f[i] = Math.min(f[i], f[i + 1] + sl * (s[i + 1] - s[i]));
    for (let pass = 0; pass < 2; pass++) {
      const cp = f.slice();
      for (let i = 1; i < n - 1; i++) f[i] = (cp[i - 1] + 2 * cp[i] + cp[i + 1]) / 4;
    }
    // cubierto con histéresis: para PASAR a cubierto se exige cobertura >= COVER_MIN; una vez cubierto, se sigue así
    // mientras quede >= 0 (evita parpadeo abierto/cubierto, que generaba varios portales seguidos)
    const open            = new Array(n).fill(true);
    {
      const cov = (i        ) => g[i] - (f[i] + H + ROOF);
      let state = false;
      for (let i = 0; i < n; i++) {
        state = state ? cov(i) >= 0 : cov(i) >= COVER_MIN;
        open[i] = !state;
      }
    }
    const runs = (val         ) => {
      const out                     = [];
      for (let i = 0; i < n; ) {
        if (open[i] !== val) { i++; continue; }
        let e = i;
        while (e + 1 < n && open[e + 1] === val) e++;
        out.push([i, e]);
        i = e + 1;
      }
      return out;
    };
    // huecos abiertos cortos entre dos tramos cubiertos (< 14 m): se cubren; tramos cubiertos cortos (< 10 m): se abren
    for (const [a, b] of runs(true)) if (a > 0 && b < n - 1 && s[b] - s[a] < 14) for (let k = a; k <= b; k++) open[k] = false;
    for (const [a, b] of runs(false)) if (s[b] - s[a] < 10) for (let k = a; k <= b; k++) open[k] = true;
    plans.push({ P, f, g, open, s, tx, tz, half, H, kind, total: tot, step });
  }

  // tallar el terreno en las trincheras: la calzada y ~1/3 de celda a cada lado quedan por debajo de la solera;
  // más afuera la transición es suave. Así el terreno no tapa el camino y no quedan muros sueltos.
  const w = grid.width, h = grid.height;
  const hd = Float32Array.from(grid.data);
  const dx = (grid.xs[w - 1] - grid.xs[0]) / (w - 1), dz = (grid.zs[h - 1] - grid.zs[0]) / (h - 1);
  const cellM = Math.max(Math.abs(dx), Math.abs(dz));
  const PORTAL_PORCH = 10; // m de tramo cubierto junto a cada portal con el terreno recortado a la clave
  for (const pl of plans) {
    for (let i = 0; i < pl.P.length; i++) {
      let level = pl.f[i] - 0.5;
      if (!pl.open[i]) {
        let near = false;
        for (let k = i; k >= 0 && pl.s[i] - pl.s[k] <= PORTAL_PORCH; k--) if (pl.open[k]) { near = true; break; }
        if (!near) for (let k = i; k < pl.P.length && pl.s[k] - pl.s[i] <= PORTAL_PORCH; k++) if (pl.open[k]) { near = true; break; }
        if (!near) continue;
        level = pl.f[i] + pl.H + ROOF + 0.1; // el terreno nunca invade la sección: queda a la altura de la clave
      }
      const [x, z] = pl.P[i];
      const hard = pl.half + 0.35 * cellM, reach = pl.half + 0.9 * cellM;
      const ci = Math.round((x - grid.xs[0]) / dx), cj = Math.round((-z - grid.zs[0]) / dz);
      const ri = Math.ceil(reach / Math.abs(dx)) + 1, rj = Math.ceil(reach / Math.abs(dz)) + 1;
      for (let j = Math.max(0, cj - rj); j <= Math.min(h - 1, cj + rj); j++) {
        for (let k = Math.max(0, ci - ri); k <= Math.min(w - 1, ci + ri); k++) {
          const d = Math.hypot(grid.xs[k] - x, -grid.zs[j] - z);
          if (d > reach) continue;
          const wt = d <= hard ? 1 : 1 - (d - hard) / (reach - hard);
          const nh = hd[j * w + k] * (1 - wt) + level * wt;
          if (nh < hd[j * w + k]) hd[j * w + k] = nh;
        }
      }
    }
  }
  let minH = Infinity, maxH = -Infinity;
  for (let i = 0; i < hd.length; i++) { if (hd[i] < minH) minH = hd[i]; if (hd[i] > maxH) maxH = hd[i]; }
  return { grid: { ...grid, data: hd, minH, maxH }, plans };
}

