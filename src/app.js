import {
  MODEL_VERSION,
  PRESETS,
  analyzeDossier,
  buildDecisionBrief,
  clamp,
  clonePreset,
  decodeSharePayload,
  encodeSharePayload,
  mulberry32,
  optionFieldMeta,
  stableHash,
} from "./model.js";

const STORAGE_KEY = "orrery.studio.v1";
const SVG_NS = "http://www.w3.org/2000/svg";
const FIELD_META = optionFieldMeta();
const OPTION_COLORS = ["--option-a", "--option-b", "--option-c"];
const RUNS = 800;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cssColor(variable) {
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
}

function initialState() {
  return {
    activePresetId: PRESETS[0].id,
    dossiers: Object.fromEntries(PRESETS.map((preset) => [preset.id, clonePreset(preset.id)])),
    seeds: Object.fromEntries(PRESETS.map((preset) => [preset.id, 156])),
    activeOptions: Object.fromEntries(
      PRESETS.map((preset) => [preset.id, preset.options[0].id]),
    ),
    dispatchIndex: 0,
  };
}

function normalizedDossier(preset, candidate) {
  const dossier = clonePreset(preset.id);
  if (!candidate || typeof candidate !== "object") return dossier;
  dossier.title = String(candidate.title ?? dossier.title).slice(0, 120);
  dossier.assumption = String(candidate.assumption ?? dossier.assumption).slice(0, 180);
  dossier.falsifier = String(candidate.falsifier ?? dossier.falsifier).slice(0, 180);
  dossier.riskPosture = clamp(candidate.riskPosture ?? dossier.riskPosture);
  dossier.urgency = clamp(candidate.urgency ?? dossier.urgency);

  dossier.options = dossier.options.map((option) => {
    const saved = candidate.options?.find((entry) => entry?.id === option.id);
    if (!saved) return option;
    const nextName = String(saved.name ?? option.name).slice(0, 64);
    const keepShortName = nextName === option.name;
    return {
      ...option,
      name: nextName,
      shortName: keepShortName ? option.shortName : "",
      prior: clamp(saved.prior ?? option.prior, 1, 99),
      upside: clamp(saved.upside ?? option.upside),
      downside: clamp(saved.downside ?? option.downside),
      reversibility: clamp(saved.reversibility ?? option.reversibility),
      evidence: clamp(saved.evidence ?? option.evidence),
      testCost: clamp(saved.testCost ?? option.testCost),
    };
  });
  return dossier;
}

function applyImportedPayload(targetState, payload) {
  if (!payload || typeof payload !== "object") return false;
  const rawDossier = payload.dossier && typeof payload.dossier === "object" ? payload.dossier : payload;
  if (!rawDossier || !Array.isArray(rawDossier.options) || rawDossier.options.length === 0) {
    return false;
  }
  const requestedPresetId = payload.presetId ?? rawDossier.id ?? targetState.activePresetId;
  const preset = PRESETS.find((candidate) => candidate.id === requestedPresetId)
    ?? PRESETS.find((candidate) => candidate.id === targetState.activePresetId)
    ?? PRESETS[0];
  targetState.activePresetId = preset.id;
  targetState.dossiers[preset.id] = normalizedDossier(preset, rawDossier);
  if (Number.isFinite(payload.seed)) {
    targetState.seeds[preset.id] = payload.seed >>> 0;
  }
  targetState.activeOptions[preset.id] = targetState.dossiers[preset.id].options[0].id;
  targetState.dispatchIndex = 0;
  return true;
}

function parseLocationHashState() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#state=")) return null;
  const encoded = hash.slice("#state=".length);
  const decoded = decodeSharePayload(encoded);
  if (!decoded) return null;
  if (decoded.d && typeof decoded.d === "object") {
    return { presetId: decoded.p, seed: decoded.s, dossier: decoded.d };
  }
  return decoded;
}

function loadState() {
  const fallback = initialState();
  let loaded = fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && typeof saved === "object") {
      const activePresetId = PRESETS.some((preset) => preset.id === saved.activePresetId)
        ? saved.activePresetId
        : fallback.activePresetId;
      loaded = {
        activePresetId,
        dossiers: Object.fromEntries(
          PRESETS.map((preset) => [
            preset.id,
            normalizedDossier(preset, saved.dossiers?.[preset.id]),
          ]),
        ),
        seeds: Object.fromEntries(
          PRESETS.map((preset) => [
            preset.id,
            Number.isFinite(saved.seeds?.[preset.id]) ? saved.seeds[preset.id] >>> 0 : 156,
          ]),
        ),
        activeOptions: Object.fromEntries(
          PRESETS.map((preset) => {
            const requested = saved.activeOptions?.[preset.id];
            const valid = preset.options.some((option) => option.id === requested);
            return [preset.id, valid ? requested : preset.options[0].id];
          }),
        ),
        dispatchIndex: clamp(saved.dispatchIndex ?? 0, 0, 2),
      };
    }
  } catch {
    loaded = fallback;
  }
  const shared = parseLocationHashState();
  if (shared) {
    applyImportedPayload(loaded, shared);
  }
  return loaded;
}

let state = loadState();
let analysis;
let saveTimer;
let toastTimer;
let analysisRaf = 0;
let dispatches = [];

function currentDossier() {
  return state.dossiers[state.activePresetId];
}

function currentSeed() {
  return state.seeds[state.activePresetId];
}

function scheduleSave() {
  clearTimeout(saveTimer);
  $("#save-status").textContent = "Saving locally";
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      $("#save-status").textContent = "Saved locally";
    } catch {
      $("#save-status").textContent = "Local save unavailable";
    }
  }, 180);
}

function showToast(message) {
  const toast = $("#toast");
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("is-visible");
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function applyRangeProgress(input, color = cssColor("--acid")) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value);
  const progress = ((value - min) / Math.max(1, max - min)) * 100;
  input.style.setProperty("--range-progress", `${progress}%`);
  input.style.setProperty("--range-color", color);
}

function optionColor(index) {
  return cssColor(OPTION_COLORS[index % OPTION_COLORS.length]);
}

function displayName(option) {
  const trimmed = String(option.name ?? "").trim();
  if (trimmed.length <= 20) return trimmed || option.shortName || option.id;
  if (option.shortName) return option.shortName;
  return `${trimmed.slice(0, 19).trimEnd()}…`;
}

function setActiveOptionTab(activeId) {
  const accordion = $("#option-accordion");
  const tabs = $$("[data-option-tab]", accordion);
  if (!tabs.some((tab) => tab.dataset.optionTab === activeId)) {
    renderOptionAccordion();
    return;
  }
  tabs.forEach((tab) => {
    const active = tab.dataset.optionTab === activeId;
    const slice = tab.closest(".option-slice");
    const panel = slice?.querySelector(".option-controls");
    tab.setAttribute("aria-expanded", String(active));
    slice?.classList.toggle("is-active", active);
    if (panel) panel.hidden = !active;
  });
}

function renderOptionAccordion() {
  const dossier = currentDossier();
  const activeId = state.activeOptions[state.activePresetId];
  const accordion = $("#option-accordion");
  const letters = ["A", "B", "C"];

  accordion.innerHTML = dossier.options
    .map((option, index) => {
      const active = option.id === activeId;
      const controls = Object.entries(FIELD_META)
        .map(([field, meta]) => {
          const value = option[field];
          const suffix = meta.unit || "";
          return `
            <label class="range-field" for="${option.id}-${field}">
              <span>
                <span>${escapeHtml(meta.label)}</span>
                <output for="${option.id}-${field}">${Math.round(value)}${suffix}</output>
              </span>
              <input
                id="${option.id}-${field}"
                type="range"
                min="${meta.min}"
                max="${meta.max}"
                value="${value}"
                data-option-field="${field}"
                data-option-id="${option.id}"
              />
            </label>`;
        })
        .join("");

      return `
        <section class="option-slice${active ? " is-active" : ""}" style="--option-color: ${optionColor(index)}">
          <button
            class="option-tab"
            type="button"
            data-option-tab="${option.id}"
            aria-expanded="${active}"
            aria-controls="controls-${option.id}"
          >
            <span class="option-letter">${letters[index]}</span>
            <span class="option-tab-name">${escapeHtml(displayName(option))}</span>
          </button>
          <div class="option-controls" id="controls-${option.id}"${active ? "" : " hidden"}>
            <label class="path-name-field" for="${option.id}-name">
              <span>Path name</span>
              <input
                id="${option.id}-name"
                value="${escapeHtml(option.name)}"
                maxlength="64"
                data-option-field="name"
                data-option-id="${option.id}"
              />
            </label>
            <div class="option-control-grid">${controls}</div>
          </div>
        </section>`;
    })
    .join("");

  $$('input[type="range"]', accordion).forEach((input) => {
    const optionIndex = dossier.options.findIndex((option) => option.id === input.dataset.optionId);
    applyRangeProgress(input, optionColor(optionIndex));
  });
}

function renderDossierShell() {
  const dossier = currentDossier();
  $("#dossier-kind").textContent = dossier.eyebrow;
  $("#dossier-title").value = dossier.title;
  $("#dossier-assumption").value = dossier.assumption;
  $("#dossier-falsifier").value = dossier.falsifier;
  $("#risk-posture").value = dossier.riskPosture;
  $("#risk-posture-value").textContent = `${Math.round(dossier.riskPosture)}%`;
  $("#urgency").value = dossier.urgency;
  $("#urgency-value").textContent = `${Math.round(dossier.urgency)}%`;
  applyRangeProgress($("#risk-posture"));
  applyRangeProgress($("#urgency"), cssColor("--cobalt"));

  $$('[data-preset]').forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.preset === state.activePresetId));
  });
  renderOptionAccordion();
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

function pathFromPoints(points) {
  return points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
}

function renderFrontier() {
  const dossier = currentDossier();
  const svg = $("#frontier-chart");
  const tooltip = $("#chart-tooltip");
  const { points, segments } = analysis.frontier;
  const compact = window.innerWidth <= 580;
  const width = compact ? 400 : 720;
  const height = compact ? 290 : 270;
  const margin = compact
    ? { top: 30, right: 18, bottom: 42, left: 38 }
    : { top: 28, right: 86, bottom: 38, left: 50 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const allScores = points.flatMap((point) => Object.values(point.scores));
  const rawMin = Math.min(...allScores);
  const rawMax = Math.max(...allScores);
  const padding = Math.max(4, (rawMax - rawMin) * 0.12);
  const yMin = rawMin - padding;
  const yMax = rawMax + padding;
  const x = (risk) => margin.left + (risk / 100) * plotWidth;
  const y = (score) => margin.top + ((yMax - score) / Math.max(1, yMax - yMin)) * plotHeight;
  const optionIndexes = new Map(dossier.options.map((option, index) => [option.id, index]));

  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.replaceChildren();

  (compact ? [0, 50, 100] : [0, 25, 50, 75, 100]).forEach((tick) => {
    svg.append(
      svgElement("line", {
        class: "grid-line",
        x1: x(tick),
        x2: x(tick),
        y1: margin.top,
        y2: height - margin.bottom,
      }),
    );
    const label = svgElement("text", {
      x: x(tick),
      y: height - 15,
      "text-anchor": "middle",
    });
    label.textContent = tick;
    svg.append(label);
  });

  [0, 0.5, 1].forEach((fraction) => {
    const score = yMax - (yMax - yMin) * fraction;
    svg.append(
      svgElement("line", {
        class: "grid-line",
        x1: margin.left,
        x2: width - margin.right,
        y1: y(score),
        y2: y(score),
      }),
    );
    const label = svgElement("text", {
      x: margin.left - 9,
      y: y(score) + 3,
      "text-anchor": "end",
    });
    label.textContent = score.toFixed(0);
    svg.append(label);
  });

  const axisTitle = svgElement("text", {
    x: margin.left + plotWidth / 2,
    y: height - 2,
    "text-anchor": "middle",
  });
  axisTitle.textContent = "risk posture";
  svg.append(axisTitle);

  segments.forEach((segment) => {
    const index = optionIndexes.get(segment.optionId);
    const line = svgElement("line", {
      class: "frontier-segment",
      x1: x(segment.from),
      x2: x(segment.to),
      y1: 10,
      y2: 10,
      stroke: optionColor(index),
    });
    svg.append(line);
  });

  dossier.options.forEach((option, index) => {
    const linePoints = points.map((point) => ({ x: x(point.risk), y: y(point.scores[option.id]) }));
    svg.append(
      svgElement("path", {
        class: "option-line",
        d: pathFromPoints(linePoints),
        "data-index": index,
        "data-option-id": option.id,
      }),
    );
    if (!compact) {
      const finalScore = points.at(-1).scores[option.id];
      const label = svgElement("text", {
        x: width - margin.right + 10,
        y: y(finalScore) + 3,
        style: `fill: ${optionColor(index)}`,
      });
      label.textContent = displayName(option);
      svg.append(label);
    }
  });

  const currentRisk = dossier.riskPosture;
  svg.append(
    svgElement("line", {
      class: "current-line",
      x1: x(currentRisk),
      x2: x(currentRisk),
      y1: margin.top,
      y2: height - margin.bottom,
    }),
  );

  const currentPoint = points.reduce((closest, point) =>
    Math.abs(point.risk - currentRisk) < Math.abs(closest.risk - currentRisk) ? point : closest,
  );
  dossier.options.forEach((option, index) => {
    svg.append(
      svgElement("circle", {
        class: "cursor-dot",
        cx: x(currentRisk),
        cy: y(currentPoint.scores[option.id]),
        r: 4,
        stroke: optionColor(index),
      }),
    );
  });

  const hoverGuide = svgElement("line", {
    class: "current-line",
    x1: margin.left,
    x2: margin.left,
    y1: margin.top,
    y2: height - margin.bottom,
    opacity: 0,
  });
  svg.append(hoverGuide);
  const hoverDots = dossier.options.map((option, index) => {
    const dot = svgElement("circle", {
      class: "cursor-dot",
      r: 4,
      stroke: optionColor(index),
      opacity: 0,
    });
    svg.append(dot);
    return dot;
  });

  const overlay = svgElement("rect", {
    x: margin.left,
    y: margin.top,
    width: plotWidth,
    height: plotHeight,
    fill: "transparent",
  });
  overlay.style.cursor = "crosshair";
  svg.append(overlay);

  overlay.addEventListener("pointermove", (event) => {
    const bounds = svg.getBoundingClientRect();
    const svgX = ((event.clientX - bounds.left) / bounds.width) * width;
    const risk = clamp(((svgX - margin.left) / plotWidth) * 100);
    const point = points.reduce((closest, candidate) =>
      Math.abs(candidate.risk - risk) < Math.abs(closest.risk - risk) ? candidate : closest,
    );
    const guideX = x(point.risk);
    hoverGuide.setAttribute("x1", guideX);
    hoverGuide.setAttribute("x2", guideX);
    hoverGuide.setAttribute("opacity", "0.72");
    hoverDots.forEach((dot, index) => {
      dot.setAttribute("cx", guideX);
      dot.setAttribute("cy", y(point.scores[dossier.options[index].id]));
      dot.setAttribute("opacity", "1");
    });

    const winner = dossier.options.find((option) => option.id === point.winnerId);
    const rows = dossier.options
      .map(
        (option) =>
          `<span><i>${escapeHtml(displayName(option))}</i><b>${point.scores[option.id].toFixed(1)}</b></span>`,
      )
      .join("");
    tooltip.innerHTML = `<strong>${point.risk}% posture · ${escapeHtml(displayName(winner))} leads</strong>${rows}`;
    tooltip.hidden = false;
    const wrapBounds = tooltip.offsetParent?.getBoundingClientRect() ?? bounds;
    const leftPx = (bounds.left - wrapBounds.left) + (guideX / width) * bounds.width;
    const rawTopPx = event.clientY - wrapBounds.top;
    const maxTopPx = Math.max(52, wrapBounds.height - (tooltip.offsetHeight || 80) - 8);
    tooltip.style.left = `${leftPx.toFixed(1)}px`;
    tooltip.style.top = `${Math.min(maxTopPx, Math.max(52, rawTopPx)).toFixed(1)}px`;
  });

  overlay.addEventListener("pointerleave", () => {
    hoverGuide.setAttribute("opacity", "0");
    hoverDots.forEach((dot) => dot.setAttribute("opacity", "0"));
    tooltip.hidden = true;
  });

  $("#chart-legend").innerHTML = dossier.options
    .map(
      (option, index) => `
        <span class="legend-item" style="--option-color: ${optionColor(index)}">
          <i class="legend-swatch" aria-hidden="true"></i>
          ${escapeHtml(displayName(option))}
        </span>`,
    )
    .join("");
}

function formatDelta(delta, unit) {
  const magnitude = Math.abs(Math.round(delta));
  return `${magnitude}${unit || " points"}`;
}

function renderDecision() {
  const dossier = currentDossier();
  const flip = analysis.selectedFlip;
  const winner = analysis.winner.option;
  const challenger = flip
    ? dossier.options.find((option) => option.id === flip.challengerId)
    : analysis.runnerUp.option;
  const preferred = Math.round(analysis.winnerSimulation.preferredProbability * 100);
  const fieldMeta = flip ? FIELD_META[flip.field] : null;

  if (flip) {
    const subject = flip.optionId === winner.id ? winner.name : flip.optionName;
    const subjectReference = flip.optionId === challenger.id ? "its" : `${subject}’s`;
    $("#decision-title").textContent = `${challenger.name} leads if ${subjectReference} ${flip.fieldLabel} ${flip.direction}s ${formatDelta(flip.delta, flip.unit)}.`;
    $("#decision-explanation").textContent = `The current field prefers ${winner.name} by ${analysis.scoreMargin.toFixed(1)} modeled utility points and in ${preferred}% of seeded draws. The nearest one-variable reversal moves ${flip.fieldLabel} from ${Math.round(flip.from)}${flip.unit} to ${Math.round(flip.to)}${flip.unit}.`;
    const range = Math.max(1, fieldMeta.max - fieldMeta.min);
    const target = ((flip.to - fieldMeta.min) / range) * 100;
    $("#flip-meter-fill").style.width = `${target}%`;
    $("#flip-meter-marker").style.left = `${target}%`;
  } else {
    $("#decision-title").textContent = `${winner.name} remains ahead across every bounded single-input test.`;
    $("#decision-explanation").textContent = `The current field prefers this path in ${preferred}% of seeded draws. A reversal requires changing more than one assumption at once.`;
    $("#flip-meter-fill").style.width = "100%";
    $("#flip-meter-marker").style.left = "100%";
  }

  $("#posture-readout").textContent = Math.round(dossier.riskPosture);
  $("#simulation-seed").textContent = `Seed ${analysis.simulation.seed}`;
  $("#probability-field").innerHTML = analysis.simulation.options
    .map((option, index) => {
      const probability = Math.round(option.preferredProbability * 100);
      return `
        <div class="probability-item" style="--option-color: ${optionColor(index)}">
          <span><span>${escapeHtml(displayName(option))}</span><strong>${probability}%</strong></span>
          <div class="probability-track" aria-hidden="true"><i style="width: ${probability}%"></i></div>
        </div>`;
    })
    .join("");
}

function buildDispatches() {
  const dossier = currentDossier();
  const winner = analysis.winner.option;
  const runner = analysis.runnerUp.option;
  const winnerField = analysis.simulation.options.find((option) => option.id === winner.id);
  const runnerField = analysis.simulation.options.find((option) => option.id === runner.id);
  const flip = analysis.selectedFlip;
  const challenger = (flip && dossier.options.find((option) => option.id === flip.challengerId)) || runner;
  const challengerField = analysis.simulation.options.find((option) => option.id === challenger.id) ?? runnerField;

  return [
    {
      label: "Strong branch",
      quote: `${winner.name} survives the strongest draw at ${winnerField.p90.toFixed(1)} modeled utility, because its upside remains available without demanding perfect evidence.`,
      meta: `90th percentile · ${Math.round(winnerField.preferredProbability * 100)}% of draws prefer this path`,
    },
    {
      label: "Middle branch",
      quote: `At the median, ${winner.name} holds a ${analysis.scoreMargin.toFixed(1)}-point lead over ${runner.name}. The gap is useful only while the stated assumption remains intact.`,
      meta: `Current posture ${Math.round(dossier.riskPosture)} · state ${analysis.stateHash}`,
    },
    {
      label: "Dissenting branch",
      quote: flip
        ? `${challenger.name} becomes the better read when ${flip.optionName}’s ${flip.fieldLabel} ${flip.direction}s from ${Math.round(flip.from)}${flip.unit} to ${Math.round(flip.to)}${flip.unit}. That is the fact to hunt.`
        : `${runner.name} still leads in ${Math.round(runnerField.preferredProbability * 100)}% of draws, but no single bounded input overturns the current read.`,
      meta: `${Math.round(challengerField.preferredProbability * 100)}% of draws prefer ${displayName(challenger)}`,
    },
  ];
}

function renderDispatch() {
  dispatches = buildDispatches();
  state.dispatchIndex = clamp(state.dispatchIndex, 0, dispatches.length - 1);
  const dispatch = dispatches[state.dispatchIndex];
  $("#dispatch-label").textContent = dispatch.label;
  $("#dispatch-quote").textContent = dispatch.quote;
  $("#dispatch-meta").textContent = dispatch.meta;
  $("#dispatch-count").textContent = `${state.dispatchIndex + 1} / ${dispatches.length}`;
  $$(".branch-portraits > span").forEach((portrait, index) => {
    const activeDistance = (index - state.dispatchIndex + dispatches.length) % dispatches.length;
    portrait.style.transform = `translateX(${activeDistance * 5}px) scale(${activeDistance === 0 ? 1.08 : 0.94})`;
    portrait.style.opacity = activeDistance === 0 ? "1" : "0.56";
    portrait.style.zIndex = String(dispatches.length - activeDistance);
  });
}

class HeroField {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.width = 0;
    this.height = 0;
    this.analysis = null;
    this.dossier = null;
    this.dots = [];
    this.palette = this.readPalette();
    this.visible = true;
    this.rafId = 0;
    this.motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
    this.reducedMotion = this.motionQuery.matches;
    this.motionQuery.addEventListener?.("change", (event) => {
      this.reducedMotion = event.matches;
      if (this.reducedMotion) {
        this.stop();
        this.renderFrame(0);
      } else if (this.visible && !document.hidden) {
        this.start();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.stop();
      } else if (this.visible && !this.reducedMotion) {
        this.start();
      }
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.visibilityObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) {
        if (this.reducedMotion) this.renderFrame(0);
        else if (!document.hidden) this.start();
      } else {
        this.stop();
      }
    });
    this.visibilityObserver.observe(canvas);
    this.resize();
  }

  readPalette() {
    return {
      colors: OPTION_COLORS.map((_, index) => optionColor(index)),
      paper: cssColor("--paper"),
      ink: cssColor("--ink"),
      acid: cssColor("--acid"),
    };
  }

  rebuildDots() {
    if (!this.analysis || !this.dossier) {
      this.dots = [];
      return;
    }
    const random = mulberry32(this.analysis.simulation.seed);
    const optionIndex = new Map(this.dossier.options.map((option, index) => [option.id, index]));
    this.dots = this.analysis.simulation.samples.slice(0, 210).map((sample, index) => {
      const branch = optionIndex.get(sample.winnerId) ?? 0;
      return {
        branch,
        baseTheta: index * 2.399963 + random() * 0.34,
        radiusRatio: 0.38 + branch * 0.19 + (random() - 0.5) * 0.14,
        ellipse: 0.34 + branch * 0.035,
        dot: 0.7 + Math.min(2.2, Math.max(0, sample.margin) * 0.045),
        alpha: 0.18 + Math.min(0.58, Math.abs(sample.margin) * 0.012),
      };
    });
  }

  update(nextAnalysis, dossier) {
    this.analysis = nextAnalysis;
    this.dossier = dossier;
    this.rebuildDots();
    if (this.reducedMotion) {
      this.stop();
      if (this.visible) this.renderFrame(0);
    } else if (this.visible && !document.hidden) {
      this.start();
    }
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.width = Math.max(1, bounds.width);
    this.height = Math.max(1, bounds.height);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.palette = this.readPalette();
    if (this.visible && this.analysis && this.dossier) {
      this.renderFrame(this.reducedMotion ? 0 : performance.now());
    }
  }

  start() {
    if (this.rafId || this.reducedMotion || !this.visible || document.hidden) return;
    const tick = (time) => {
      this.rafId = 0;
      if (!this.visible || this.reducedMotion || document.hidden) return;
      this.renderFrame(time);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (!this.rafId) return;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  renderFrame(time) {
    if (!this.analysis || !this.dossier) return;
    const context = this.context;
    const width = this.width;
    const height = this.height;
    const centerX = width * 0.56;
    const centerY = height * 0.52;
    const maxRadius = Math.min(width * 0.43, height * 0.43);
    const phase = this.reducedMotion ? 0 : time * 0.000035;
    const { colors, paper, ink, acid } = this.palette;
    context.clearRect(0, 0, width, height);

    context.save();
    context.translate(centerX, centerY);
    for (let ring = 0; ring < 6; ring += 1) {
      const radius = maxRadius * (0.28 + ring * 0.135);
      context.beginPath();
      context.ellipse(
        0,
        0,
        radius,
        radius * (0.32 + ring * 0.025),
        -0.48 + ring * 0.18 + phase * (ring % 2 ? -1 : 1),
        0,
        Math.PI * 2,
      );
      context.strokeStyle = `rgba(243, 239, 230, ${0.075 + ring * 0.014})`;
      context.lineWidth = 1;
      context.stroke();
    }
    context.restore();

    for (let i = 0; i < this.dots.length; i += 1) {
      const d = this.dots[i];
      const theta = d.baseTheta + phase * (d.branch + 1) * 2;
      const radius = maxRadius * d.radiusRatio;
      const x = centerX + Math.cos(theta) * radius;
      const y = centerY + Math.sin(theta) * radius * d.ellipse;
      context.beginPath();
      context.arc(x, y, d.dot, 0, Math.PI * 2);
      context.globalAlpha = d.alpha;
      context.fillStyle = colors[d.branch];
      context.fill();
    }
    context.globalAlpha = 1;

    const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, 48);
    glow.addColorStop(0, paper);
    glow.addColorStop(0.12, acid);
    glow.addColorStop(0.28, "rgba(217, 255, 99, 0.18)");
    glow.addColorStop(1, "rgba(217, 255, 99, 0)");
    context.fillStyle = glow;
    context.beginPath();
    context.arc(centerX, centerY, 48, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = ink;
    context.beginPath();
    context.arc(centerX, centerY, 3, 0, Math.PI * 2);
    context.fill();
  }
}

const heroField = new HeroField($("#hero-field"));

function refreshAnalysis({ save = true } = {}) {
  const dossier = currentDossier();
  analysis = analyzeDossier(dossier, { runs: RUNS, seed: currentSeed() });
  $("#state-hash").textContent = `State ${analysis.stateHash}`;
  $("#footer-version").textContent = `${MODEL_VERSION} · ${analysis.stateHash}`;
  renderFrontier();
  renderDecision();
  renderDispatch();
  heroField.update(analysis, dossier);
  if (save) scheduleSave();
}

function scheduleAnalysisRefresh() {
  if (analysisRaf) return;
  analysisRaf = requestAnimationFrame(() => {
    analysisRaf = 0;
    refreshAnalysis();
  });
}

function refreshTextOnly({ updateNames = false } = {}) {
  const dossier = currentDossier();
  if (!analysis) {
    refreshAnalysis();
    return;
  }
  analysis.stateHash = stableHash(dossier);
  $("#state-hash").textContent = `State ${analysis.stateHash}`;
  $("#footer-version").textContent = `${MODEL_VERSION} · ${analysis.stateHash}`;
  if (updateNames) {
    const byId = new Map(dossier.options.map((option) => [option.id, option]));
    analysis.simulation.options.forEach((simOpt) => {
      const current = byId.get(simOpt.id);
      if (current) {
        simOpt.name = current.name;
        simOpt.shortName = current.shortName;
      }
    });
    analysis.flips.forEach((flip) => {
      const current = byId.get(flip.optionId);
      if (current) flip.optionName = current.name;
    });
    renderFrontier();
    renderDecision();
  }
  renderDispatch();
  scheduleSave();
}

function renderAll({ save = true } = {}) {
  renderDossierShell();
  refreshAnalysis({ save });
}

function downloadFile(filename, contents, type) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBrief() {
  const brief = buildDecisionBrief(currentDossier(), analysis);
  downloadFile(
    `orrery-${state.activePresetId}-${analysis.stateHash}.md`,
    brief,
    "text/markdown;charset=utf-8",
  );
  showToast("Decision brief exported with reproduction details.");
}

function exportSnapshot() {
  const snapshot = {
    format: "orrery-snapshot",
    version: MODEL_VERSION,
    exportedAt: new Date().toISOString(),
    stateHash: analysis.stateHash,
    seed: currentSeed(),
    runs: RUNS,
    dossier: currentDossier(),
  };
  downloadFile(
    `orrery-${state.activePresetId}-${analysis.stateHash}.json`,
    `${JSON.stringify(snapshot, null, 2)}\n`,
    "application/json;charset=utf-8",
  );
  showToast("Complete local snapshot downloaded.");
}

async function copyText(text, okMessage, fallbackMessage) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
    await navigator.clipboard.writeText(text);
    showToast(okMessage);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    showToast(copied ? okMessage : fallbackMessage);
  }
}

async function copyBrief() {
  const brief = buildDecisionBrief(currentDossier(), analysis);
  await copyText(brief, "Decision brief copied.", "Copy unavailable. Export the brief instead.");
}

async function copyShareLink() {
  const encoded = encodeSharePayload({
    p: state.activePresetId,
    s: currentSeed(),
    d: currentDossier(),
  });
  const nextHash = `#state=${encoded}`;
  try {
    history.replaceState(null, "", nextHash);
  } catch {
    window.location.hash = nextHash;
  }
  await copyText(
    window.location.href,
    "Offline shareable link copied.",
    "Share link written to the address bar.",
  );
}

async function importSnapshotFile(file) {
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!applyImportedPayload(state, raw)) {
      throw new Error("Invalid snapshot format");
    }
    renderAll();
    showToast("Snapshot imported.");
  } catch {
    showToast("Could not import snapshot. Select a valid ORRERY JSON file.");
  }
}

$$('[data-preset]').forEach((button) => {
  button.addEventListener("click", () => {
    state.activePresetId = button.dataset.preset;
    state.dispatchIndex = 0;
    renderAll();
  });
});

$("#option-accordion").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-option-tab]");
  if (!tab) return;
  state.activeOptions[state.activePresetId] = tab.dataset.optionTab;
  setActiveOptionTab(tab.dataset.optionTab);
  scheduleSave();
});

$("#option-accordion").addEventListener("input", (event) => {
  const input = event.target.closest("[data-option-field]");
  if (!input) return;
  const option = currentDossier().options.find((candidate) => candidate.id === input.dataset.optionId);
  if (!option) return;
  const field = input.dataset.optionField;
  if (field === "name") {
    option.name = input.value.slice(0, 64);
    const presetOption = PRESETS.find((p) => p.id === state.activePresetId)
      ?.options.find((o) => o.id === option.id);
    option.shortName = presetOption && option.name === presetOption.name ? presetOption.shortName : "";
    const slice = input.closest(".option-slice");
    $(".option-tab-name", slice).textContent = displayName(option);
    refreshTextOnly({ updateNames: true });
    return;
  }
  option[field] = Number(input.value);
  const output = input.closest(".range-field").querySelector("output");
  output.textContent = `${Math.round(option[field])}${FIELD_META[field].unit}`;
  const optionIndex = currentDossier().options.indexOf(option);
  applyRangeProgress(input, optionColor(optionIndex));
  scheduleAnalysisRefresh();
});

$("#dossier-title").addEventListener("input", (event) => {
  currentDossier().title = event.target.value.slice(0, 120);
  refreshTextOnly();
});

$("#dossier-assumption").addEventListener("input", (event) => {
  currentDossier().assumption = event.target.value.slice(0, 180);
  refreshTextOnly();
});

$("#dossier-falsifier").addEventListener("input", (event) => {
  currentDossier().falsifier = event.target.value.slice(0, 180);
  refreshTextOnly();
});

$("#risk-posture").addEventListener("input", (event) => {
  currentDossier().riskPosture = Number(event.target.value);
  $("#risk-posture-value").textContent = `${event.target.value}%`;
  applyRangeProgress(event.target);
  scheduleAnalysisRefresh();
});

$("#urgency").addEventListener("input", (event) => {
  currentDossier().urgency = Number(event.target.value);
  $("#urgency-value").textContent = `${event.target.value}%`;
  applyRangeProgress(event.target, cssColor("--cobalt"));
  scheduleAnalysisRefresh();
});

$("#reset-dossier").addEventListener("click", () => {
  $("#reset-dialog").showModal();
});

$("#confirm-reset").addEventListener("click", () => {
  state.dossiers[state.activePresetId] = clonePreset(state.activePresetId);
  state.seeds[state.activePresetId] = 156;
  state.activeOptions[state.activePresetId] = currentDossier().options[0].id;
  renderAll();
  showToast("Dossier reset.");
});

$("#rerun-field").addEventListener("click", () => {
  state.seeds[state.activePresetId] = (currentSeed() + 7919) >>> 0;
  refreshAnalysis();
  showToast("Field rerun with a new deterministic seed.");
});

$("#copy-brief").addEventListener("click", copyBrief);
$("#download-brief").addEventListener("click", exportBrief);
$("#download-json").addEventListener("click", exportSnapshot);
$("#import-json").addEventListener("click", () => $("#import-json-input").click());
$("#import-json-input").addEventListener("change", async (event) => {
  const input = event.target;
  await importSnapshotFile(input.files?.[0]);
  input.value = "";
});
$("#copy-share-link").addEventListener("click", copyShareLink);

window.addEventListener("hashchange", () => {
  const shared = parseLocationHashState();
  if (shared && applyImportedPayload(state, shared)) {
    renderAll();
    showToast("Loaded shared field from link.");
  }
});

$("#dispatch-previous").addEventListener("click", () => {
  state.dispatchIndex = (state.dispatchIndex - 1 + dispatches.length) % dispatches.length;
  renderDispatch();
  scheduleSave();
});

$("#dispatch-next").addEventListener("click", () => {
  state.dispatchIndex = (state.dispatchIndex + 1) % dispatches.length;
  renderDispatch();
  scheduleSave();
});

document.addEventListener("keydown", (event) => {
  const editing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "");
  if (editing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key.toLowerCase() === "r") {
    event.preventDefault();
    $("#rerun-field").click();
  }
  if (event.key.toLowerCase() === "e") {
    event.preventDefault();
    exportBrief();
  }
});

const revealObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("is-visible");
      revealObserver.unobserve(entry.target);
    });
  },
  { threshold: 0.14 },
);

$$('.reveal').forEach((element) => revealObserver.observe(element));

const methodObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => entry.target.classList.toggle("is-current", entry.isIntersecting));
  },
  { rootMargin: "-24% 0px -30%", threshold: 0.32 },
);

$$('.dispatch-card').forEach((element) => methodObserver.observe(element));

$$('.magnetic').forEach((element) => {
  element.addEventListener("pointermove", (event) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bounds = element.getBoundingClientRect();
    const x = (event.clientX - bounds.left - bounds.width / 2) * 0.08;
    const y = (event.clientY - bounds.top - bounds.height / 2) * 0.12;
    element.style.transform = `translate(${x}px, ${y}px)`;
  });
  element.addEventListener("pointerleave", () => {
    element.style.transform = "";
  });
});

window.addEventListener("beforeunload", () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    return;
  }
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (analysis) renderFrontier();
  }, 120);
});

renderAll({ save: false });
