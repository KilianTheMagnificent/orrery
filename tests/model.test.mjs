import assert from "node:assert/strict";
import test from "node:test";

import {
  MODEL_VERSION,
  PRESETS,
  analyzeDossier,
  buildDecisionBrief,
  clonePreset,
  decisionFrontier,
  decodeSharePayload,
  encodeSharePayload,
  findSmallestFlip,
  rankOptions,
  scoreOption,
  simulateDecision,
  stableHash,
} from "../src/model.js";

test("preset clones are isolated from canonical input", () => {
  const clone = clonePreset("focused-release");
  clone.options[0].name = "Changed";
  assert.notEqual(PRESETS[0].options[0].name, "Changed");
});

test("score responds monotonically to core decision inputs", () => {
  const base = clonePreset().options[0];
  const baseline = scoreOption(base, 60, 60);

  assert.ok(scoreOption({ ...base, prior: base.prior + 10 }, 60, 60) > baseline);
  assert.ok(scoreOption({ ...base, upside: base.upside + 10 }, 60, 60) > baseline);
  assert.ok(scoreOption({ ...base, downside: base.downside + 10 }, 60, 60) < baseline);
  assert.ok(scoreOption({ ...base, reversibility: base.reversibility - 10 }, 60, 60) < baseline);
  assert.ok(scoreOption({ ...base, testCost: base.testCost + 10 }, 60, 60) < baseline);
});

test("identical seed and state reproduce byte-equivalent simulations", () => {
  const dossier = clonePreset("system-shape");
  const first = simulateDecision(dossier, { runs: 180, seed: 156 });
  const second = simulateDecision(dossier, { runs: 180, seed: 156 });
  assert.deepEqual(second, first);
});

test("different seeds produce different sample fields", () => {
  const dossier = clonePreset("creative-format");
  const first = simulateDecision(dossier, { runs: 60, seed: 156 });
  const second = simulateDecision(dossier, { runs: 60, seed: 157 });
  assert.notDeepEqual(second.samples, first.samples);
});

test("simulation probabilities and quantiles remain coherent", () => {
  const result = simulateDecision(clonePreset(), { runs: 400, seed: 4021 });
  const total = result.options.reduce((sum, option) => sum + option.preferredProbability, 0);
  assert.ok(Math.abs(total - 1) < Number.EPSILON * 8);
  result.options.forEach((option) => {
    assert.ok(option.preferredProbability >= 0 && option.preferredProbability <= 1);
    assert.ok(option.p10 <= option.median);
    assert.ok(option.median <= option.p90);
  });
});

test("decision frontier covers the full risk-posture range without gaps", () => {
  const dossier = clonePreset();
  const frontier = decisionFrontier(dossier, 2);
  assert.equal(frontier.points[0].risk, 0);
  assert.equal(frontier.points.at(-1).risk, 100);
  assert.equal(frontier.segments[0].from, 0);
  assert.equal(frontier.segments.at(-1).to, 100);
  for (let index = 1; index < frontier.segments.length; index += 1) {
    assert.ok(frontier.segments[index].from - frontier.segments[index - 1].to <= 2);
  }
});

test("reported smallest flip actually changes the leading path", () => {
  for (const preset of PRESETS) {
    const dossier = clonePreset(preset.id);
    const originalWinner = rankOptions(dossier)[0].option.id;
    const flip = findSmallestFlip(dossier)[0];
    assert.ok(flip, `expected a flip for ${preset.id}`);
    const option = dossier.options.find((candidate) => candidate.id === flip.optionId);
    option[flip.field] = flip.to;
    assert.notEqual(rankOptions(dossier)[0].option.id, originalWinner);
  }
});

test("state hashes are stable across object key ordering", () => {
  assert.equal(stableHash({ b: 2, a: 1 }), stableHash({ a: 1, b: 2 }));
  assert.notEqual(stableHash({ a: 1 }), stableHash({ a: 2 }));
});

test("decision brief carries reproduction and limitation evidence", () => {
  const dossier = clonePreset();
  const analysis = analyzeDossier(dossier, { runs: 120, seed: 156 });
  const brief = buildDecisionBrief(dossier, analysis);
  assert.match(brief, new RegExp(MODEL_VERSION));
  assert.match(brief, new RegExp(analysis.stateHash));
  assert.match(brief, /Simulation seed: `156`/);
  assert.match(brief, /not a forecast/i);
  assert.match(brief, /Falsifier/);
});

test("offline share hash payload round-trips unicode dossiers and rejects malformed inputs", () => {
  const dossier = clonePreset("focused-release");
  dossier.title = "Launch café workflow — Q4?";
  const encoded = encodeSharePayload({ p: dossier.id, s: 156, d: dossier });
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  const decoded = decodeSharePayload(encoded);
  assert.deepEqual(decoded, { p: dossier.id, s: 156, d: dossier });
  assert.equal(decodeSharePayload(""), null);
  assert.equal(decodeSharePayload("!!!not-base64!!!"), null);
});
