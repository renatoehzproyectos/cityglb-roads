import assert from "node:assert/strict";
import test from "node:test";
import {
  clipPolyline,
  effectiveRoadWidth,
  roadWidth,
  validateTileBBox,
} from "../src/road-processing.js";
import { stitchFragments } from "../src/fragment-stitching.js";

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
