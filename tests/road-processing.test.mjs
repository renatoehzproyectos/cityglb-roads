import assert from "node:assert/strict";
import test from "node:test";
import {
  clipPolyline,
  effectiveRoadWidth,
  roadWidth,
  validateTileBBox,
} from "../src/road-processing.js";
import { stitchFragments } from "../src/fragment-stitching.js";
import { processTerrainGrid, terrainGeoJSON } from "../src/terrain-export.js";

test("keeps CityGLB road-class widths and clamps real widths", () => {
  assert.equal(roadWidth("motorway"), 13);
  assert.equal(roadWidth("residential"), 6);
  assert.equal(roadWidth("motorway", "link"), 6.5);
  assert.equal(Math.round(effectiveRoadWidth("residential", undefined, 1) * 100) / 100, 3.6);
  assert.equal(Math.round(effectiveRoadWidth("residential", undefined, 30) * 100) / 100, 13.2);
  assert.equal(effectiveRoadWidth("rail", undefined, 12), 5);
});

test("clips a road line into in-bounds runs and drops outside pieces", () => {
  const runs = clipPolyline([[-5, 5], [5, 5], [15, 5], [15, 15], [5, 15]], {
    minX: 0, minZ: 0, maxX: 10, maxZ: 10,
  });
  assert.deepEqual(runs, [[[0, 5], [5, 5], [10, 5]]]);
});

test("rejects oversized or invalid tiles", () => {
  assert.match(validateTileBBox({ minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 }), /12 km/);
  assert.match(validateTileBBox({ minLon: 180, minLat: 0, maxLon: 181, maxLat: 1 }), /mundo/);
  assert.equal(validateTileBBox({ minLon: 0, minLat: 0, maxLon: 0.05, maxLat: 0.05 }), null);
});

test("stitches fragments in the same order and removes reversed duplicates", () => {
  const fragments = [
    [[0, 0], [1, 0]],
    [[2, 0], [1, 0]],
    [[2, 0], [3, 0]],
    [[1, 0], [0, 0]],
    [[8, 0], [9, 0]],
  ];
  assert.deepEqual(stitchFragments(fragments), [
    [[0, 0], [1, 0], [2, 0], [3, 0]],
    [[8, 0], [9, 0]],
  ]);
});

test("keeps rounded-coordinate endpoint matching behavior", () => {
  assert.deepEqual(stitchFragments([
    [[0, 0], [1, 0]],
    [[1.0000004, 0], [2, 0]],
  ]), [[[0, 0], [1, 0], [2, 0]]]);
});

test("exports a corrected terrain grid as north-first 3D MultiPoint without buildings", () => {
  const data = new Float32Array(25).fill(100);
  data[12] = -1_000;
  const grid = {
    width: 5,
    height: 5,
    data,
    xs: Float32Array.from([-20, -10, 0, 10, 20]),
    zs: Float32Array.from([-20, -10, 0, 10, 20]),
    minH: -1_000,
    maxH: 100,
    originLon: 0,
    originLat: 0,
  };
  const road = {
    properties: { class: "residential", width_m: 6, bridge: false, tunnel: false },
    geometry: { type: "LineString", coordinates: [[-0.00018, 0], [0.00018, 0]] },
  };
  const processed = processTerrainGrid(grid, [road]);
  const output = terrainGeoJSON(processed.grid, {
    minLon: -0.0002, minLat: -0.0002, maxLon: 0.0002, maxLat: 0.0002,
  }, processed.fixes);

  assert.ok(processed.fixes.despikedCells > 0);
  assert.equal(processed.fixes.roadProfiles, 1);
  assert.equal(processed.fixes.buildingsApplied, false);
  assert.equal(output.features.length, 1);
  assert.equal(output.features[0].geometry.type, "MultiPoint");
  assert.equal(output.features[0].geometry.coordinates.length, processed.grid.width * processed.grid.height);
  assert.equal(output.features[0].properties.row_0, "north");
  assert.equal(output.features[0].geometry.coordinates[0].length, 3);
  assert.ok(processed.grid.data.every((height) => height > -1_000));
});

test("applies CityGLB tunnel terrain cuts without requesting building data", () => {
  const grid = {
    width: 5,
    height: 5,
    data: new Float32Array(25).fill(80),
    xs: Float32Array.from([-20, -10, 0, 10, 20]),
    zs: Float32Array.from([-20, -10, 0, 10, 20]),
    minH: 80,
    maxH: 80,
    originLon: 0,
    originLat: 0,
  };
  const tunnel = {
    properties: { class: "residential", width_m: 6, bridge: false, tunnel: true },
    geometry: { type: "LineString", coordinates: [[-0.0002, 0], [0.0002, 0]] },
  };
  const processed = processTerrainGrid(grid, [tunnel]);

  assert.equal(processed.fixes.buildingsApplied, false);
  assert.equal(processed.fixes.tunnels, 1);
  assert.ok(processed.grid.data.some((height) => height < 80));
});
