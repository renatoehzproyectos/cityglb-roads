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

export function stitchFragments(fragments) {
  const lines = dedupeFragments(fragments).map((line) => line.slice());
  const active = new Array(lines.length).fill(true);
  const endpoints = new Map();
  const endpointKeys = lines.map((line) => [coordinateKey(line[0]), coordinateKey(line.at(-1))]);

  for (let index = 0; index < lines.length; index++) {
    for (const key of new Set(endpointKeys[index])) {
      if (!endpoints.has(key)) endpoints.set(key, new Set());
      endpoints.get(key).add(index);
    }
  }

  const nextCandidate = (key, after) => {
    for (const index of endpoints.get(key) ?? []) {
      if (index > after) return index;
    }
    return Infinity;
  };

  for (let i = 0; i < lines.length; i++) {
    if (!active[i]) continue;
    let merged = true;
    while (merged) {
      merged = false;
      const a = lines[i];
      const j = Math.min(
        nextCandidate(coordinateKey(a.at(-1)), i),
        nextCandidate(coordinateKey(a[0]), i),
      );
      if (j === Infinity) break;

      const b = lines[j];
      if (samePoint(a.at(-1), b[0])) {
        lines[i] = [...a, ...b.slice(1)];
      } else if (samePoint(a.at(-1), b.at(-1))) {
        lines[i] = [...a, ...b.slice().reverse().slice(1)];
      } else if (samePoint(a[0], b.at(-1))) {
        lines[i] = [...b, ...a.slice(1)];
      } else if (samePoint(a[0], b[0])) {
        lines[i] = [...b.slice().reverse(), ...a.slice(1)];
      }

      active[j] = false;
      for (const key of new Set(endpointKeys[j])) endpoints.get(key).delete(j);
      merged = true;
    }
  }
  return lines.filter((_, index) => active[index]);
}
