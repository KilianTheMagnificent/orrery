export const MODEL_VERSION = "orrery-1.0.0";

const FIELD_META = {
  prior: { label: "confidence", min: 1, max: 99, favorable: 1, unit: "%" },
  upside: { label: "upside", min: 0, max: 100, favorable: 1, unit: "" },
  downside: { label: "downside", min: 0, max: 100, favorable: -1, unit: "" },
  reversibility: { label: "reversibility", min: 0, max: 100, favorable: 1, unit: "%" },
  evidence: { label: "evidence quality", min: 0, max: 100, favorable: 1, unit: "%" },
  testCost: { label: "test effort", min: 0, max: 100, favorable: -1, unit: "" },
};

export const PRESETS = [
  {
    id: "focused-release",
    eyebrow: "Product decision",
    title: "Which path earns six focused weeks?",
    assumption: "Repeated use will appear before polish becomes the bottleneck.",
    falsifier: "Three deliberate trials produce no voluntary return use.",
    riskPosture: 56,
    urgency: 64,
    options: [
      {
        id: "probe",
        name: "Run the narrow probe",
        shortName: "Probe",
        prior: 58,
        upside: 54,
        downside: 18,
        reversibility: 92,
        evidence: 42,
        testCost: 18,
      },
      {
        id: "build",
        name: "Commit to the full build",
        shortName: "Build",
        prior: 64,
        upside: 88,
        downside: 62,
        reversibility: 38,
        evidence: 56,
        testCost: 68,
      },
      {
        id: "hold",
        name: "Preserve the current system",
        shortName: "Hold",
        prior: 78,
        upside: 24,
        downside: 25,
        reversibility: 85,
        evidence: 70,
        testCost: 10,
      },
    ],
  },
  {
    id: "creative-format",
    eyebrow: "Creative decision",
    title: "How much format should the next idea earn?",
    assumption: "The hook survives repetition without exhausting the premise.",
    falsifier: "The second release loses both completion and voluntary follow-through.",
    riskPosture: 48,
    urgency: 72,
    options: [
      {
        id: "single",
        name: "Publish one clean test",
        shortName: "One test",
        prior: 60,
        upside: 48,
        downside: 14,
        reversibility: 96,
        evidence: 34,
        testCost: 16,
      },
      {
        id: "series",
        name: "Produce a three-part run",
        shortName: "Short run",
        prior: 57,
        upside: 82,
        downside: 47,
        reversibility: 58,
        evidence: 45,
        testCost: 55,
      },
      {
        id: "familiar",
        name: "Stay with the proven format",
        shortName: "Stay",
        prior: 76,
        upside: 31,
        downside: 20,
        reversibility: 88,
        evidence: 74,
        testCost: 12,
      },
    ],
  },
  {
    id: "system-shape",
    eyebrow: "Architecture decision",
    title: "Which structure reduces tomorrow’s drag?",
    assumption: "The duplicated surface costs more attention than migration consumes.",
    falsifier: "A traced week finds less than one material handoff or duplicated repair.",
    riskPosture: 66,
    urgency: 46,
    options: [
      {
        id: "consolidate",
        name: "Consolidate the core path",
        shortName: "Consolidate",
        prior: 68,
        upside: 76,
        downside: 55,
        reversibility: 43,
        evidence: 61,
        testCost: 62,
      },
      {
        id: "parallel",
        name: "Run a bounded parallel track",
        shortName: "Parallel",
        prior: 62,
        upside: 57,
        downside: 25,
        reversibility: 82,
        evidence: 48,
        testCost: 36,
      },
      {
        id: "preserve",
        name: "Preserve the baseline",
        shortName: "Preserve",
        prior: 81,
        upside: 22,
        downside: 24,
        reversibility: 94,
        evidence: 79,
        testCost: 8,
      },
    ],
  },
];

export function clonePreset(id = PRESETS[0].id) {
  const preset = PRESETS.find((candidate) => candidate.id === id) ?? PRESETS[0];
  return {
    ...preset,
    options: preset.options.map((option) => ({ ...option })),
  };
}

export function clamp(value, min = 0, max = 100) {
  return Math.min(max, Math.max(min, Number(value)));
}

export function scoreOption(option, riskPosture = 50, urgency = 50) {
  const probability = clamp(option.prior, 1, 99) / 100;
  const upside = clamp(option.upside);
  const downside = clamp(option.downside);
  const reversibility = clamp(option.reversibility) / 100;
  const evidence = clamp(option.evidence) / 100;
  const testCost = clamp(option.testCost);
  const risk = clamp(riskPosture) / 100;
  const timePressure = clamp(urgency) / 100;

  const expectedValue = probability * upside - (1 - probability) * downside;
  const optionValue = reversibility * (1 - evidence) * Math.min(upside, 50) * 0.18;
  const ambiguityPenalty =
    (1 - evidence) * (0.3 + 0.7 * risk) * (upside + downside) * 0.16;
  const irreversibilityPenalty =
    (1 - reversibility) * (1 - probability) * downside * (0.35 + 0.65 * risk);
  const learningCost = testCost * timePressure * 0.1;

  return expectedValue + optionValue - ambiguityPenalty - irreversibilityPenalty - learningCost;
}

export function rankOptions(dossier, riskPosture = dossier.riskPosture) {
  return dossier.options
    .map((option) => ({
      option,
      score: scoreOption(option, riskPosture, dossier.urgency),
    }))
    .sort((a, b) => b.score - a.score || a.option.name.localeCompare(b.option.name));
}

export function decisionFrontier(dossier, step = 2) {
  const points = [];
  for (let risk = 0; risk <= 100; risk += step) {
    const ranked = rankOptions(dossier, risk);
    points.push({
      risk,
      winnerId: ranked[0].option.id,
      scores: Object.fromEntries(ranked.map(({ option, score }) => [option.id, score])),
    });
  }

  const segments = [];
  for (const point of points) {
    const previous = segments.at(-1);
    if (!previous || previous.optionId !== point.winnerId) {
      segments.push({ optionId: point.winnerId, from: point.risk, to: point.risk });
    } else {
      previous.to = point.risk;
    }
  }

  return { points, segments };
}

function hashString(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function stableHash(value) {
  const serialize = (input) => {
    if (Array.isArray(input)) return `[${input.map(serialize).join(",")}]`;
    if (input && typeof input === "object") {
      return `{${Object.keys(input)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${serialize(input[key])}`)
        .join(",")}}`;
    }
    return JSON.stringify(input);
  };
  return hashString(serialize(value)).toString(16).padStart(8, "0");
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state += 0x6d2b79f5;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(random) {
  const a = Math.max(Number.EPSILON, random());
  const b = Math.max(Number.EPSILON, random());
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
}

function quantile(sorted, probability) {
  if (!sorted.length) return 0;
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function sampleOption(option, random) {
  const evidence = clamp(option.evidence) / 100;
  const uncertainty = 0.025 + (1 - evidence) * 0.19;
  return {
    ...option,
    prior: clamp(option.prior + normal(random) * uncertainty * 100, 1, 99),
    upside: clamp(option.upside * (1 + normal(random) * uncertainty * 0.68)),
    downside: clamp(option.downside * (1 + normal(random) * uncertainty * 0.68)),
    reversibility: clamp(option.reversibility + normal(random) * uncertainty * 24),
    testCost: clamp(option.testCost * (1 + normal(random) * uncertainty * 0.35)),
  };
}

export function simulateDecision(dossier, { runs = 800, seed } = {}) {
  const resolvedSeed = Number.isFinite(seed)
    ? seed >>> 0
    : Number.parseInt(stableHash({ dossier, version: MODEL_VERSION }), 16) >>> 0;
  const random = mulberry32(resolvedSeed);
  const scores = new Map(dossier.options.map((option) => [option.id, []]));
  const winnerCounts = new Map(dossier.options.map((option) => [option.id, 0]));
  const samples = [];

  for (let run = 0; run < runs; run += 1) {
    const runScores = dossier.options.map((option) => {
      const sampled = sampleOption(option, random);
      const score = scoreOption(sampled, dossier.riskPosture, dossier.urgency);
      scores.get(option.id).push(score);
      return { option, score };
    });
    runScores.sort((a, b) => b.score - a.score || a.option.id.localeCompare(b.option.id));
    winnerCounts.set(runScores[0].option.id, winnerCounts.get(runScores[0].option.id) + 1);
    samples.push({
      winnerId: runScores[0].option.id,
      margin: runScores[0].score - runScores[1].score,
      scores: Object.fromEntries(runScores.map(({ option, score }) => [option.id, score])),
    });
  }

  const options = dossier.options.map((option) => {
    const sorted = [...scores.get(option.id)].sort((a, b) => a - b);
    return {
      id: option.id,
      name: option.name,
      shortName: option.shortName,
      currentScore: scoreOption(option, dossier.riskPosture, dossier.urgency),
      preferredProbability: winnerCounts.get(option.id) / runs,
      p10: quantile(sorted, 0.1),
      median: quantile(sorted, 0.5),
      p90: quantile(sorted, 0.9),
    };
  });

  return {
    seed: resolvedSeed,
    runs,
    options,
    samples,
    winnerId: rankOptions(dossier)[0].option.id,
  };
}

export function findSmallestFlip(dossier) {
  const baseRanking = rankOptions(dossier);
  const currentWinner = baseRanking[0].option.id;
  const baseScores = dossier.options.map((option) =>
    scoreOption(option, dossier.riskPosture, dossier.urgency),
  );
  const candidates = [];

  dossier.options.forEach((option, optionIndex) => {
    const trialOption = { ...option };
    for (const [field, meta] of Object.entries(FIELD_META)) {
      const current = clamp(option[field], meta.min, meta.max);
      const direction = option.id === currentWinner ? -meta.favorable : meta.favorable;
      const limit = direction > 0 ? meta.max : meta.min;
      const available = Math.abs(limit - current);
      const savedValue = trialOption[field];

      for (let delta = 1; delta <= available; delta += 1) {
        trialOption[field] = current + direction * delta;
        const trialScore = scoreOption(trialOption, dossier.riskPosture, dossier.urgency);
        let bestIdx = 0;
        let bestScore = optionIndex === 0 ? trialScore : baseScores[0];
        let bestName = dossier.options[0].name;
        for (let i = 1; i < dossier.options.length; i += 1) {
          const score = i === optionIndex ? trialScore : baseScores[i];
          const name = dossier.options[i].name;
          if (score > bestScore || (score === bestScore && name.localeCompare(bestName) < 0)) {
            bestIdx = i;
            bestScore = score;
            bestName = name;
          }
        }
        const nextWinner = dossier.options[bestIdx].id;
        if (nextWinner === currentWinner) continue;

        const evidenceResistance =
          field === "evidence" ? 0.85 : 0.72 + clamp(option.evidence) / 100 * 0.72;
        const testEffort = 0.48 + clamp(option.testCost) / 100 * 0.92;
        const normalizedDelta = delta / Math.max(1, meta.max - meta.min);
        candidates.push({
          optionId: option.id,
          optionName: option.name,
          challengerId: nextWinner,
          field,
          fieldLabel: meta.label,
          unit: meta.unit,
          from: current,
          to: current + direction * delta,
          delta: direction * delta,
          normalizedDelta,
          effort: normalizedDelta * evidenceResistance * testEffort,
          direction: direction > 0 ? "rise" : "fall",
        });
        break;
      }
      trialOption[field] = savedValue;
    }
  });

  return candidates.sort(
    (a, b) => a.effort - b.effort || a.normalizedDelta - b.normalizedDelta,
  );
}

export function analyzeDossier(dossier, options = {}) {
  const ranking = rankOptions(dossier);
  const frontier = decisionFrontier(dossier);
  const simulation = simulateDecision(dossier, options);
  const flips = findSmallestFlip(dossier);
  const winner = ranking[0];
  const runnerUp = ranking[1];
  const winnerSimulation = simulation.options.find((option) => option.id === winner.option.id);
  const selectedFlip = flips[0] ?? null;

  return {
    modelVersion: MODEL_VERSION,
    stateHash: stableHash(dossier),
    ranking,
    frontier,
    simulation,
    flips,
    winner,
    runnerUp,
    winnerSimulation,
    selectedFlip,
    scoreMargin: winner.score - runnerUp.score,
  };
}

function signed(value, digits = 1) {
  const rounded = Number(value).toFixed(digits);
  return value > 0 ? `+${rounded}` : rounded;
}

export function buildDecisionBrief(dossier, analysis) {
  const winner = analysis.winner.option;
  const runnerUp = analysis.runnerUp.option;
  const probability = Math.round(analysis.winnerSimulation.preferredProbability * 100);
  const flip = analysis.selectedFlip;
  const flipSentence = flip
    ? `${flip.optionName} changes the leading path if its ${flip.fieldLabel} ${flip.direction}s from ${flip.from}${flip.unit} to ${flip.to}${flip.unit}.`
    : "No single bounded input change reverses the leading path.";

  const table = analysis.ranking
    .map(({ option, score }) => {
      const simulated = analysis.simulation.options.find((candidate) => candidate.id === option.id);
      return `| ${option.name} | ${signed(score)} | ${Math.round(simulated.preferredProbability * 100)}% | ${option.evidence}% |`;
    })
    .join("\n");

  return `# ${dossier.title}

Generated by ORRERY ${MODEL_VERSION} from synthetic, user-controlled inputs. This is a decision aid, not a forecast.

## Current read

**Leading path:** ${winner.name}

It leads ${runnerUp.name} by ${analysis.scoreMargin.toFixed(1)} modeled utility points and is preferred in ${probability}% of ${analysis.simulation.runs.toLocaleString("en-US")} uncertainty draws.

## Smallest contested fact

${flipSentence}

## Assumption

${dossier.assumption}

## Falsifier

${dossier.falsifier}

## Option field

| Path | Modeled score | Preferred in draws | Evidence quality |
| --- | ---: | ---: | ---: |
${table}

## Reproduction

- State hash: \`${analysis.stateHash}\`
- Simulation seed: \`${analysis.simulation.seed}\`
- Risk posture: ${dossier.riskPosture}%
- Cost of delay: ${dossier.urgency}%
- Model: \`${MODEL_VERSION}\`

## Limits

The model is deliberately transparent and uncalibrated. Its output is only as useful as the assumptions entered. Use the flip threshold to design a falsifiable test; do not treat the leading path as a prediction or instruction.
`;
}

export function optionFieldMeta() {
  return Object.fromEntries(
    Object.entries(FIELD_META).map(([key, meta]) => [key, { ...meta }]),
  );
}

export function encodeSharePayload(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodeSharePayload(encoded) {
  if (typeof encoded !== "string" || !encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  try {
    const padded = encoded.replaceAll("-", "+").replaceAll("_", "/")
      + "=".repeat((4 - (encoded.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
