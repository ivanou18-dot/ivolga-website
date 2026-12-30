/* ==========================================================================
 * Pixel2Path Studio — "Will My Image Print or Cut?" Cockpit Controller (v8)
 * Combines HEAD's signature jewel-toned contours, warm amber-gold / cyan pill
 * hierarchy, and 3-pill Step 3 export stack (borderless 300-DPI .PNG first)
 * with the compact intro, 3-word beginner subtitles, Readiness Verdict banner,
 * live X-Ray tolerance caption, collapsible Advanced Settings drawer, and
 * mobile touch ergonomics.
 * ========================================================================== */

import { loadHollyEmblemImage, createCocoaStickerImage, loadDogDemoImage } from './preflight-demos.js?v=9';
import { exportBorderlessResizedPng, exportXRaySummaryCardPng } from './preflight-scorecard.js?v=9';
import {
  isCadFilename,
  parseCadFileBytes,
  detectCadScaleDrift,
  evaluateCadFor5Machines,
  renderCadXRayToCanvas
} from './preflight-cad-parser.js?v=11';

const MM_PER_INCH = 25.4;
const MIN_MM = 5;
const MAX_WALL_MM = 1260;
const WORK_MAX_DIM = 420;

const MACHINE_META = {
  '3d':      { label: '3D Printer',      short: '3D Printer',      defaultBed: 256 },
  'laser':   { label: 'Laser Engraver',  short: 'Laser (350mm)',   defaultBed: 350 },
  'vinyl':   { label: 'Vinyl Plotter',   short: 'Vinyl (300mm)',   defaultBed: 300 },
  'clicker': { label: 'Clicker Die',     short: 'Clicker (198mm)', defaultBed: 198 },
  'cnc':     { label: 'CNC / Brass Die', short: 'CNC (220mm)',     defaultBed: 220 }
};

/* Exact machine & nozzle tolerances synchronized 1:1 with preflight-xray-worker.js */
const MACHINE_TOLERANCES = {
  '3d_nozzle04': { minWallMm: 0.45, minGapMm: 0.52, fullLabel: '3D Printer · 0.4mm Nozzle' },
  '3d_nozzle02': { minWallMm: 0.24, minGapMm: 0.30, fullLabel: '3D Printer · 0.2mm Fine' },
  '3d_clay':     { minWallMm: 0.42, minGapMm: 0.70, fullLabel: '3D Printer · Clay Cutter' },
  'laser':       { minWallMm: 0.12, minGapMm: 0.35, fullLabel: 'Laser Engraver' },
  'vinyl':       { minWallMm: 0.75, minGapMm: 0.75, fullLabel: 'Vinyl Plotter' },
  'clicker':     { minWallMm: 0.71, minGapMm: 0.85, fullLabel: 'Clicker Die' },
  'cnc':         { minWallMm: 0.38, minGapMm: 0.44, fullLabel: 'CNC / Brass Die' }
};

const NAMED_SPOOLS = [
  { name: 'Snow White',        r: 248, g: 250, b: 252 },
  { name: 'Warm Ivory',        r: 245, g: 238, b: 220 },
  { name: 'Marshmallow Cream', r: 252, g: 243, b: 207 },
  { name: 'Light Silver',      r: 203, g: 213, b: 225 },
  { name: 'Slate Gray',        r: 100, g: 116, b: 139 },
  { name: 'Charcoal Black',    r: 30,  g: 33,  b: 38  },
  { name: 'Jet Black',         r: 15,  g: 17,  b: 21  },
  { name: 'Espresso Brown',    r: 48,  g: 32,  b: 24  },
  { name: 'Cocoa Brown',       r: 107, g: 62,  b: 38  },
  { name: 'Saddle Tan',        r: 184, g: 118, b: 60  },
  { name: 'Caramel Gold',      r: 212, g: 152, b: 84  },
  { name: 'Honey Gold',        r: 246, g: 196, b: 69  },
  { name: 'Sunburst Yellow',   r: 250, g: 204, b: 21  },
  { name: 'Tangerine Orange',  r: 249, g: 115, b: 22  },
  { name: 'Warm Terracotta',   r: 205, g: 92,  b: 58  },
  { name: 'Berry Red',         r: 200, g: 35,  b: 51  },
  { name: 'Crimson Red',       r: 220, g: 38,  b: 38  },
  { name: 'Coral Pink',        r: 228, g: 118, b: 132 },
  { name: 'Bubblegum Pink',    r: 244, g: 114, b: 182 },
  { name: 'Magenta Berry',     r: 192, g: 38,  b: 211 },
  { name: 'Royal Purple',      r: 126, g: 34,  b: 206 },
  { name: 'Soft Lavender',     r: 196, g: 181, b: 253 },
  { name: 'Navy Blue',         r: 30,  g: 58,  b: 138 },
  { name: 'Cobalt Blue',       r: 37,  g: 99,  b: 235 },
  { name: 'Sky Cyan',          r: 34,  g: 211, b: 238 },
  { name: 'Mint Teal',         r: 45,  g: 212, b: 191 },
  { name: 'Emerald Green',     r: 16,  g: 185, b: 129 },
  { name: 'Holly Green',       r: 31,  g: 122, b: 63  },
  { name: 'Forest Pine',       r: 20,  g: 83,  b: 45  },
  { name: 'Lime Green',        r: 132, g: 204, b: 22  },
  { name: 'Olive Moss',        r: 101, g: 124, b: 58  }
];

const SVG_PALETTE = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a10 10 0 0 0 0 20 2 2 0 0 0 2-2v-1a2 2 0 0 1 2-2h2a4 4 0 0 0 4-4c0-5.5-4.5-11-10-11z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/></svg>';
const SVG_EYE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';

const state = {
  hasImage: false,
  isCadMode: false,
  cadReport: null,
  cadPreviewMultiplier: 1.0,
  sourceImg: null,
  imageLabel: '',
  demoId: '',
  srcWidth: 0,
  srcHeight: 0,
  aspectRatio: 1,
  workWidth: 0,
  workHeight: 0,
  rgbaCopy: null,

  dispWidth: 0,
  dispHeight: 0,
  baseDispRgba: null,
  colorMode: 'none',    // 'none' | 'two_tone' | 'multi_color'
  twoToneInkCov: null,  // 0..255 smooth ink alpha for 1-color 2-Tone Material preview
  dispSpoolMap: null,   // 0..3 solid spool region, 255 = clean background/plaque base
  dispEdgeAlpha: null,  // 0..255 coverage for crisp anti-aliased Color Mockup edges
  swatches: [],
  highlightedSpool: -1, // -1 = all layers, 0..3 = Solo layer view
  downloadColorChoice: 'custom', // 'original' | 'custom'

  viewMode: 'xray',     // 'xray' | 'mockup' (when xrayCompatible === true)
  showRawBwOverride: false,

  machineId: '3d',
  printerMode: 'nozzle04',
  printerBedMm: 256,

  unit: 'mm',
  widthMm: 50,
  wipePct: 50,
  didFirstNudge: false,

  invert: false,
  contrastOffset: 0,

  jobCounter: 0,
  latestFullJobSent: 0,
  latestAnalysis: null,
  pendingSizeUpdate: false
};

let worker = null;
const els = {};

function $(id) {
  return document.getElementById(id);
}

export function supportsMultiTileWall() {
  return state.machineId === '3d' && (state.printerMode === 'nozzle04' || state.printerMode === 'nozzle02');
}

function getActiveBedMm() {
  if (state.machineId === '3d') {
    if (state.printerMode === 'clay') return 150;
    return state.printerBedMm;
  }
  return MACHINE_META[state.machineId].defaultBed;
}

function getSliderMaxMm() {
  if (supportsMultiTileWall()) return MAX_WALL_MM;
  return getActiveBedMm();
}

function getInputMaxMm() {
  if (supportsMultiTileWall()) return MAX_WALL_MM;
  return Math.round(getActiveBedMm() * 1.4);
}

export function sliderPosToMm(pos) {
  const p = Math.max(0, Math.min(1000, Number(pos) || 0));
  if (supportsMultiTileWall()) {
    if (p <= 750) return Math.round(10 + (p / 750) * 240);
    return Math.round(250 + ((p - 750) / 250) * (MAX_WALL_MM - 250));
  }
  const maxBed = getSliderMaxMm();
  return Math.round(10 + (p / 1000) * (maxBed - 10));
}

export function mmToSliderPos(mm) {
  if (supportsMultiTileWall()) {
    const clamped = Math.max(MIN_MM, Math.min(MAX_WALL_MM, Number(mm) || 50));
    if (clamped <= 10) return 0;
    if (clamped <= 250) return Math.round(((clamped - 10) / 240) * 750);
    return Math.round(750 + ((clamped - 250) / (MAX_WALL_MM - 250)) * 250);
  }
  const maxBed = getSliderMaxMm();
  const clamped = Math.max(10, Math.min(maxBed, Number(mm) || 50));
  return Math.round(((clamped - 10) / Math.max(1, maxBed - 10)) * 1000);
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  const rMean = (r1 + r2) * 0.5;
  return (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  if (!m) return { r: 255, g: 255, b: 255 };
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

function closestSpoolName(r, g, b, excludeNames = new Set()) {
  let best = NAMED_SPOOLS[0].name;
  let bestDist = Infinity;
  for (let i = 0; i < NAMED_SPOOLS.length; i++) {
    const s = NAMED_SPOOLS[i];
    if (excludeNames.has(s.name)) continue;
    const d = colorDistSq(r, g, b, s.r, s.g, s.b);
    if (d < bestDist) {
      bestDist = d;
      best = s.name;
    }
  }
  return best;
}

function getMachineWorkerKey() {
  if (state.machineId === '3d') return '3d_' + state.printerMode;
  return state.machineId;
}

function getActiveToleranceSpec() {
  return MACHINE_TOLERANCES[getMachineWorkerKey()] || MACHINE_TOLERANCES['3d_nozzle04'];
}

function formatUnitVal(mm, decimalsIn = 2) {
  if (state.unit === 'in') return Number((mm / MM_PER_INCH).toFixed(decimalsIn));
  return Math.round(mm * 10) / 10;
}

function showToast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.add('is-visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove('is-visible'), 2100);
}

function getStudioDeepLinkUrl(tilePlanActive = false, isMultiColorFlat = false) {
  const currentW = Math.max(MIN_MM, Math.round(state.widthMm));
  const presetMap = { '3d': 'stamp', laser: 'laser', vinyl: 'vinyl', clicker: 'clicker', cnc: 'cnc' };
  let activePreset = presetMap[state.machineId] || 'stamp';

  if (state.machineId === '3d') {
    if (state.printerMode === 'clay') {
      activePreset = 'clay';
    } else if ((supportsMultiTileWall() && tilePlanActive) || isMultiColorFlat) {
      activePreset = 'magnet';
    } else {
      activePreset = 'stamp';
    }
  }
  return `https://app.ivolgaco.com/?preset=${activePreset}&w=${currentW}`;
}

function updateXRayThresholdCaption() {
  if (!els.xrayThresholdCaption) return;
  const wMm = Math.max(MIN_MM, Math.round(state.widthMm));
  const hMm = Math.max(MIN_MM, Math.round(state.widthMm * state.aspectRatio));
  const tol = getActiveToleranceSpec();
  const minWallStr = tol.minWallMm.toFixed(2);
  const minGapStr = tol.minGapMm.toFixed(2);

  if (els.verdictMachineTag) {
    els.verdictMachineTag.textContent = tol.fullLabel;
  }

  const isGated = Boolean(state.latestAnalysis && !state.latestAnalysis.xrayCompatible && !state.showRawBwOverride);
  if (isGated) {
    els.xrayThresholdCaption.innerHTML =
      `Inspecting minimum wall (<strong>&ge; ${minWallStr} mm</strong>) and gap (<strong>&ge; ${minGapStr} mm</strong>) tolerances at <strong>${wMm} &times; ${hMm} mm</strong> (${tol.fullLabel}) &middot; X-Ray paused for camera photo.`;
    return;
  }

  els.xrayThresholdCaption.innerHTML =
    `Inspecting minimum wall (<strong>&ge; ${minWallStr} mm</strong>) and gap (<strong>&ge; ${minGapStr} mm</strong>) tolerances at <strong>${wMm} &times; ${hMm} mm</strong> (${tol.fullLabel}).`;
}

function syncMachineModeVisibility() {
  const allowWall = supportsMultiTileWall();
  const bedLimit = getActiveBedMm();

  if (els.giantWallPresetBtn) els.giantWallPresetBtn.hidden = !allowWall;

  if (els.fourthZoneSeg) {
    if (allowWall) {
      els.fourthZoneSeg.textContent = '🧱 Multi-Tile Wall Sign';
      els.fourthZoneSeg.classList.add('zone-cyan');
      els.fourthZoneSeg.classList.remove('zone-purple');
    } else {
      els.fourthZoneSeg.textContent = '🟣 Larger Than Machine Bed';
      els.fourthZoneSeg.classList.remove('zone-cyan');
      els.fourthZoneSeg.classList.add('zone-purple');
    }
  }

  if (els.printerBedGroup) {
    els.printerBedGroup.hidden = (state.machineId !== '3d' || state.printerMode === 'clay');
  }

  if (els.sliderTickMid && els.sliderTickBed && els.sliderTickEnd) {
    if (allowWall) {
      els.sliderTickMid.style.left = '25%';
      els.sliderTickMid.textContent = '90mm';
      els.sliderTickBed.hidden = false;
      els.sliderTickBed.style.left = '75%';
      els.sliderTickBed.textContent = '250mm Bed';
      els.sliderTickEnd.textContent = '1,260mm Wall';
    } else {
      const midMm = Math.round(10 + (bedLimit - 10) * 0.5);
      els.sliderTickMid.style.left = '50%';
      els.sliderTickMid.textContent = `${midMm}mm`;
      els.sliderTickBed.hidden = true;
      els.sliderTickEnd.textContent = (state.printerMode === 'clay' && state.machineId === '3d')
        ? '150mm Cutter Max'
        : `${bedLimit}mm Max`;
    }
  }

  if (!allowWall && state.widthMm > bedLimit) {
    state.widthMm = Math.min(bedLimit, Math.max(50, Math.round(bedLimit * 0.6)));
  }

  if (!allowWall) {
    if (els.wallSignCard) els.wallSignCard.hidden = true;
    if (els.puzzleOverlayCanvas) els.puzzleOverlayCanvas.hidden = true;
  }

  syncDimensionInputsFromMm();
  updateXRayThresholdCaption();
}

/* ==========================================================================
 * 2-Tone Material & 3-4 Spool Mockup Builder + Live Layer Renderer
 * ========================================================================== */
function buildDisplaySpoolMap(rawSwatches, bgRgb, colorMode) {
  state.colorMode = colorMode || 'none';
  state.swatches = (rawSwatches || []).map((sw) => ({
    role: sw.role || 'spool',
    roleLabel: sw.roleLabel || '',
    origName: sw.name,
    origHex: sw.hex,
    origR: sw.r,
    origG: sw.g,
    origB: sw.b,
    hex: sw.hex,
    r: sw.r,
    g: sw.g,
    b: sw.b,
    name: sw.name,
    isCustom: false
  }));
  state.highlightedSpool = -1;

  const w = state.dispWidth;
  const h = state.dispHeight;
  const src = state.baseDispRgba;
  if (!w || !h || !src || state.swatches.length < 2) {
    state.twoToneInkCov = null;
    state.dispSpoolMap = null;
    state.dispEdgeAlpha = null;
    return;
  }

  const n = w * h;

  if (state.colorMode === 'two_tone') {
    const sBack = state.swatches[0];
    const sInk = state.swatches[1];
    const covArr = new Uint8Array(n);
    const dR = sInk.origR - sBack.origR;
    const dG = sInk.origG - sBack.origG;
    const dB = sInk.origB - sBack.origB;
    const vecLenSq = Math.max(1, dR * dR + dG * dG + dB * dB);

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = src[p], g = src[p + 1], b = src[p + 2];
      let t = ((r - sBack.origR) * dR + (g - sBack.origG) * dG + (b - sBack.origB) * dB) / vecLenSq;
      if (state.invert) t = 1 - t;
      if (t <= 0.045) t = 0;
      else if (t >= 0.955) t = 1;
      else t = (t - 0.045) / 0.91;
      covArr[i] = Math.max(0, Math.min(255, Math.round(t * 255)));
    }
    state.twoToneInkCov = covArr;
    state.dispSpoolMap = null;
    state.dispEdgeAlpha = null;
    return;
  }

  state.twoToneInkCov = null;
  const map = new Uint8Array(n);
  const edgeAlpha = new Uint8Array(n);
  const pureMask = new Uint8Array(n);

  const bR = bgRgb ? bgRgb.r : 255;
  const bG = bgRgb ? bgRgb.g : 255;
  const bB = bgRgb ? bgRgb.b : 255;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = src[p], g = src[p + 1], b = src[p + 2];
    const distBg = Math.sqrt(colorDistSq(r, g, b, bR, bG, bB));
    if (distBg <= 26) {
      map[i] = 255;
      edgeAlpha[i] = 0;
      continue;
    }

    let bestK = 0;
    let bestD = Infinity;
    for (let k = 0; k < state.swatches.length; k++) {
      const sw = state.swatches[k];
      const d = colorDistSq(r, g, b, sw.origR, sw.origG, sw.origB);
      if (d < bestD) {
        bestD = d;
        bestK = k;
      }
    }
    map[i] = bestK;
    if (bestD <= 550 && distBg >= 85) pureMask[i] = 1;
    edgeAlpha[i] = distBg >= 85 ? 255 : Math.round(((distBg - 26) / 59) * 255);
  }

  const refined = new Uint8Array(map);
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const i = row + x;
      if (map[i] === 255 || pureMask[i]) continue;
      let neighborMask = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const nr = (y + dy) * w;
        for (let dx = -2; dx <= 2; dx++) {
          const ni = nr + x + dx;
          if (pureMask[ni] && map[ni] < 8) neighborMask |= (1 << map[ni]);
        }
      }
      if (neighborMask !== 0 && (neighborMask & (1 << map[i])) === 0) {
        const p = i * 4;
        const r = src[p], g = src[p + 1], b = src[p + 2];
        let bestLocalK = map[i];
        let bestLocalD = Infinity;
        for (let k = 0; k < state.swatches.length; k++) {
          if ((neighborMask & (1 << k)) === 0) continue;
          const sw = state.swatches[k];
          const d = colorDistSq(r, g, b, sw.origR, sw.origG, sw.origB);
          if (d < bestLocalD) {
            bestLocalD = d;
            bestLocalK = k;
          }
        }
        refined[i] = bestLocalK;
      }
    }
  }

  state.dispSpoolMap = refined;
  state.dispEdgeAlpha = edgeAlpha;
}

function renderTwoToneBuffer(w, h, hl) {
  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  const covArr = state.twoToneInkCov;
  const sBack = state.swatches[0];
  const sInk = state.swatches[1];

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const cov = covArr[i] / 255;

    if (hl === 0) {
      const backWeight = 1 - cov;
      out[p]     = Math.round(sBack.r * backWeight + 18 * cov);
      out[p + 1] = Math.round(sBack.g * backWeight + 24 * cov);
      out[p + 2] = Math.round(sBack.b * backWeight + 38 * cov);
      out[p + 3] = 255;
    } else if (hl === 1) {
      out[p]     = Math.round(sInk.r * cov + 18 * (1 - cov));
      out[p + 1] = Math.round(sInk.g * cov + 24 * (1 - cov));
      out[p + 2] = Math.round(sInk.b * cov + 38 * (1 - cov));
      out[p + 3] = 255;
    } else {
      out[p]     = Math.round(sBack.r * (1 - cov) + sInk.r * cov);
      out[p + 1] = Math.round(sBack.g * (1 - cov) + sInk.g * cov);
      out[p + 2] = Math.round(sBack.b * (1 - cov) + sInk.b * cov);
      out[p + 3] = 255;
    }
  }
  return out;
}

function renderLeftStageCanvas() {
  if (!els.origCanvas || !state.baseDispRgba) return;
  const w = state.dispWidth;
  const h = state.dispHeight;
  const src = state.baseDispRgba;
  const ctx = els.origCanvas.getContext('2d');

  const data = state.latestAnalysis;
  const xrayCompatible = Boolean(data && data.xrayCompatible);

  updateXRayThresholdCaption();

  if (!xrayCompatible) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(src), w, h), 0, 0);
    const showOverride = Boolean(state.showRawBwOverride);
    if (els.xrayCanvas) els.xrayCanvas.hidden = !showOverride;
    if (els.wipeDivider) els.wipeDivider.hidden = !showOverride;
    if (els.xrayLegend) els.xrayLegend.hidden = true;
    if (els.stageTagLeft) els.stageTagLeft.textContent = 'ORIGINAL UPLOAD';
    if (els.stageTagRight) {
      els.stageTagRight.hidden = !showOverride;
      els.stageTagRight.textContent = 'RAW B&W THRESHOLD';
    }
    if (els.gateStageBadge) {
      els.gateStageBadge.hidden = showOverride;
      const topReason = (data && data.gateReasons && data.gateReasons[0])
        ? data.gateReasons[0].badge
        : 'Needs Cleanup Before Cutting';
      els.gateStageBadge.textContent = `🟠 Pre-Flight Gate: ${topReason}`;
    }
    return;
  }

  if (els.gateStageBadge) els.gateStageBadge.hidden = true;

  if (state.viewMode === 'mockup' && state.swatches.length >= 2) {
    if (els.xrayCanvas) els.xrayCanvas.hidden = true;
    if (els.wipeDivider) els.wipeDivider.hidden = true;
    if (els.xrayLegend) els.xrayLegend.hidden = true;
    if (els.stageTagLeft) {
      els.stageTagLeft.textContent = state.highlightedSpool >= 0
        ? `SOLO LAYER: ${state.swatches[state.highlightedSpool].name.toUpperCase()}`
        : (state.colorMode === 'two_tone' ? '2-TONE MATERIAL MOCKUP' : 'COLOR PRINT / STICKER MOCKUP');
    }
    if (els.stageTagRight) els.stageTagRight.hidden = true;

    if (state.colorMode === 'two_tone' && state.twoToneInkCov) {
      const out = renderTwoToneBuffer(w, h, state.highlightedSpool);
      ctx.putImageData(new ImageData(out, w, h), 0, 0);
      return;
    }

    if (state.dispSpoolMap) {
      const n = w * h;
      const out = new Uint8ClampedArray(n * 4);
      const map = state.dispSpoolMap;
      const alphaArr = state.dispEdgeAlpha;
      const hl = state.highlightedSpool;

      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const k = map[i];

        if (k === 255) {
          if (hl >= 0) {
            out[p] = 18; out[p + 1] = 24; out[p + 2] = 38; out[p + 3] = 255;
          } else {
            out[p] = 248; out[p + 1] = 250; out[p + 2] = 252; out[p + 3] = 255;
          }
          continue;
        }

        const sw = state.swatches[k];
        const cov = alphaArr[i] / 255;

        if (hl >= 0 && k !== hl) {
          out[p]     = Math.round(sw.r * 0.16 + 18 * 0.84);
          out[p + 1] = Math.round(sw.g * 0.16 + 24 * 0.84);
          out[p + 2] = Math.round(sw.b * 0.16 + 38 * 0.84);
          out[p + 3] = 255;
        } else {
          const baseBgR = hl >= 0 ? 18 : 248;
          const baseBgG = hl >= 0 ? 24 : 250;
          const baseBgB = hl >= 0 ? 38 : 252;
          out[p]     = Math.round(sw.r * cov + baseBgR * (1 - cov));
          out[p + 1] = Math.round(sw.g * cov + baseBgG * (1 - cov));
          out[p + 2] = Math.round(sw.b * cov + baseBgB * (1 - cov));
          out[p + 3] = 255;
        }
      }

      ctx.putImageData(new ImageData(out, w, h), 0, 0);
      return;
    }
  }

  // Standard Thickness X-Ray Wipe Mode
  if (els.xrayCanvas) els.xrayCanvas.hidden = false;
  if (els.wipeDivider) els.wipeDivider.hidden = false;
  if (els.xrayLegend) els.xrayLegend.hidden = false;
  if (els.stageTagLeft) els.stageTagLeft.textContent = 'ORIGINAL';
  if (els.stageTagRight) {
    els.stageTagRight.hidden = false;
    els.stageTagRight.textContent = 'LIVE X-RAY';
  }

  const anyCustom = state.swatches.some((s) => s.isCustom);
  if (!anyCustom) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(src), w, h), 0, 0);
    return;
  }

  if (state.colorMode === 'two_tone' && state.twoToneInkCov) {
    const out = renderTwoToneBuffer(w, h, -1);
    ctx.putImageData(new ImageData(out, w, h), 0, 0);
    return;
  }

  if (!state.dispSpoolMap) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(src), w, h), 0, 0);
    return;
  }

  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  const map = state.dispSpoolMap;
  const alphaArr = state.dispEdgeAlpha;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const k = map[i];
    if (k < state.swatches.length && state.swatches[k].isCustom) {
      const sw = state.swatches[k];
      const cov = alphaArr[i] / 255;
      out[p]     = Math.round(sw.r * cov + src[p] * (1 - cov));
      out[p + 1] = Math.round(sw.g * cov + src[p + 1] * (1 - cov));
      out[p + 2] = Math.round(sw.b * cov + src[p + 2] * (1 - cov));
      out[p + 3] = 255;
    } else {
      out[p] = src[p]; out[p + 1] = src[p + 1]; out[p + 2] = src[p + 2]; out[p + 3] = 255;
    }
  }
  ctx.putImageData(new ImageData(out, w, h), 0, 0);
}

function syncViewModeChrome() {
  const xrayCompatible = Boolean(state.latestAnalysis && state.latestAnalysis.xrayCompatible);
  const count = state.swatches.length;
  const isMockup = xrayCompatible && state.viewMode === 'mockup' && count >= 2;

  if (els.btnViewXray && els.btnViewMockup) {
    els.btnViewXray.classList.toggle('is-active', !isMockup);
    els.btnViewMockup.classList.toggle('is-active', isMockup);
    els.btnViewXray.setAttribute('aria-pressed', String(!isMockup));
    els.btnViewMockup.setAttribute('aria-pressed', String(isMockup));
    els.btnViewMockup.textContent = (count <= 2)
      ? '🎨 2-Tone Mockup & Palette →'
      : `🎨 ${count}-Color Mockup & Palette →`;
  }

  if (els.spoolCardHeading) {
    els.spoolCardHeading.textContent = (count <= 2)
      ? '🎨 2-Tone Print / Material Preview'
      : `🎨 ${count}-Color Spool & Palette Preview`;
  }

  if (els.colorPreviewCard) {
    els.colorPreviewCard.classList.toggle('is-mockup-active', isMockup);
  }
  if (els.mockupActiveBadge) {
    els.mockupActiveBadge.hidden = !isMockup;
  }
  if (els.btnCard2CanvasToggle) {
    els.btnCard2CanvasToggle.classList.toggle('is-to-mockup', !isMockup);
    els.btnCard2CanvasToggle.classList.toggle('is-to-xray', isMockup);
    els.btnCard2CanvasToggle.textContent = isMockup
      ? '🔬 Back to X-Ray'
      : '👁️ Show Color Mockup';
  }
}

function scrollColorCardIntoViewIfNeeded() {
  if (state.viewMode !== 'mockup' || !els.colorPreviewCard || els.colorPreviewCard.hidden) return;
  const rect = els.colorPreviewCard.getBoundingClientRect();
  if (rect.bottom > window.innerHeight || rect.top < 72) {
    els.colorPreviewCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function setViewMode(mode, scrollCard2 = false) {
  state.viewMode = (mode === 'mockup') ? 'mockup' : 'xray';
  syncViewModeChrome();
  renderLeftStageCanvas();

  if (scrollCard2 && state.viewMode === 'mockup') {
    scrollColorCardIntoViewIfNeeded();
  }
}

function renderSpoolPillsUI() {
  if (!els.spoolSwatchesGrid) return;
  const hl = state.highlightedSpool;
  const count = state.swatches.length;
  const hasCustomColors = state.swatches.some((s) => s.isCustom);

  if (els.spoolCardHeading) {
    els.spoolCardHeading.textContent = (count <= 2)
      ? '🎨 2-Tone Print / Material Preview'
      : `🎨 ${count}-Color Spool & Palette Preview`;
  }

  els.spoolSwatchesGrid.innerHTML = state.swatches.map((sw, idx) => {
    const isSelected = hl === idx;
    const isDimmed = hl >= 0 && hl !== idx;
    const pillCls = `spool-swatch-pill ${isSelected ? 'is-highlighted' : ''} ${isDimmed ? 'is-dimmed' : ''}`;
    const labelTarget = sw.roleLabel || sw.name;
    return `
      <div class="${pillCls}" data-spool-idx="${idx}" role="button" tabindex="0" aria-pressed="${isSelected}" title="Click to preview ${sw.name} on Color Print Mockup">
        <label class="spool-color-dot" title="Pick custom color for ${labelTarget}" style="background:${sw.hex};">
          <input type="color" class="spool-color-input" data-color-idx="${idx}" value="${sw.hex}" aria-label="Change color for ${labelTarget}" />
          <span class="spool-dot-badge">${SVG_PALETTE}</span>
        </label>
        <div class="spool-meta">
          ${sw.roleLabel ? `<span class="spool-role-kicker">${sw.roleLabel}</span>` : ''}
          <strong class="spool-name">${sw.name}</strong>
          <code class="spool-hex">${sw.hex}</code>
        </div>
        <div class="spool-actions">
          <button type="button" class="spool-spot-btn ${isSelected ? 'is-on' : ''}" data-spot-idx="${idx}" title="Solo ${sw.name} layer">${SVG_EYE}<span>${isSelected ? 'Solo On' : 'Solo'}</span></button>
          <button type="button" class="spool-copy-btn" data-copy-hex="${sw.hex}" aria-label="Copy ${sw.hex}" title="Copy ${sw.hex} to clipboard">📋</button>
        </div>
      </div>
    `;
  }).join('');

  if (els.btnResetColors) {
    els.btnResetColors.hidden = !hasCustomColors;
  }
  if (els.btnShowAllColors) {
    els.btnShowAllColors.hidden = (hl < 0);
  }
  syncDownloadColorChoiceUI();
}

function syncDownloadColorChoiceUI() {
  const hasCustom = Boolean(
    state.latestAnalysis &&
    state.latestAnalysis.xrayCompatible &&
    state.swatches.some((s) => s.isCustom)
  );
  if (els.downloadColorChoiceRow) {
    els.downloadColorChoiceRow.hidden = !hasCustom;
  }
  if (els.chipDlOriginal && els.chipDlCustom) {
    const useOrig = state.downloadColorChoice === 'original';
    els.chipDlOriginal.classList.toggle('is-active', useOrig);
    els.chipDlCustom.classList.toggle('is-active', !useOrig);
    els.chipDlOriginal.setAttribute('aria-pressed', String(useOrig));
    els.chipDlCustom.setAttribute('aria-pressed', String(!useOrig));
  }
}

function resetAllSpoolColors() {
  state.swatches.forEach((sw) => {
    sw.hex = sw.origHex;
    sw.r = sw.origR;
    sw.g = sw.origG;
    sw.b = sw.origB;
    sw.name = sw.origName;
    sw.isCustom = false;
  });
  state.downloadColorChoice = 'custom';
  renderLeftStageCanvas();
  renderSpoolPillsUI();
}

/* ==========================================================================
 * Worker Communication
 * ========================================================================== */
function initWorker() {
  worker = new Worker('/assets/js/preflight-xray-worker.js?v=9');
  worker.onerror = (err) => {
    console.error('Preflight Worker Error:', err.message, err.filename, err.lineno);
  };
  worker.onmessage = (e) => {
    const data = e.data || {};
    if (data.type !== 'ANALYSIS_RESULT') return;
    if (data.fullAnalysis && data.jobId < state.latestFullJobSent) return;
    if (!data.fullAnalysis && data.jobId < state.jobCounter) return;
    state.latestAnalysis = data;
    document.body.setAttribute('data-analysis-job', String(data.jobId));
    if (!state.pendingSizeUpdate && data.jobId >= state.jobCounter) {
      document.body.setAttribute('data-busy', '0');
    }
    if (data.fullAnalysis) {
      document.body.setAttribute('data-full-job', String(data.jobId));
      state.viewMode = 'xray';
      state.showRawBwOverride = false;
      if (els.rawBwToggle) els.rawBwToggle.checked = false;

      if (data.xrayCompatible && Array.isArray(data.swatches) && data.swatches.length >= 2) {
        buildDisplaySpoolMap(data.swatches, data.bgRgb, data.colorMode || 'two_tone');
      } else {
        state.colorMode = 'none';
        state.twoToneInkCov = null;
        state.swatches = [];
        state.dispSpoolMap = null;
        state.highlightedSpool = -1;
      }
    }
    renderXRayCanvas(data.xrayBuffer, data.xrayWidth, data.xrayHeight);
    renderCockpitUI();
    renderLeftStageCanvas();
  };
}

function renderXRayCanvas(buffer, w, h) {
  if (!els.xrayCanvas || !buffer) return;
  if (els.xrayCanvas.width !== w || els.xrayCanvas.height !== h) {
    els.xrayCanvas.width = w;
    els.xrayCanvas.height = h;
  }
  const ctx = els.xrayCanvas.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), w, h), 0, 0);
}

function sendFullAnalysis() {
  if (!state.rgbaCopy || !worker) return;
  const jobId = ++state.jobCounter;
  state.latestFullJobSent = jobId;
  document.body.setAttribute('data-busy', '1');
  const copyBuf = state.rgbaCopy.slice().buffer;
  worker.postMessage({
    type: 'ANALYZE_IMAGE',
    jobId,
    width: state.workWidth,
    height: state.workHeight,
    srcWidth: state.srcWidth,
    srcHeight: state.srcHeight,
    rgbaBuffer: copyBuf,
    invert: state.invert,
    contrastOffset: state.contrastOffset,
    widthMm: state.widthMm,
    machineKey: getMachineWorkerKey(),
    bedMm: getActiveBedMm()
  }, [copyBuf]);
}

function scheduleSizeEvaluation() {
  if (!state.hasImage || !worker) return;
  document.body.setAttribute('data-busy', '1');
  if (state.pendingSizeUpdate) return;
  state.pendingSizeUpdate = true;
  requestAnimationFrame(() => {
    state.pendingSizeUpdate = false;
    const jobId = ++state.jobCounter;
    worker.postMessage({
      type: 'UPDATE_SIZE',
      jobId,
      widthMm: state.widthMm,
      machineKey: getMachineWorkerKey(),
      bedMm: getActiveBedMm()
    });
  });
}

function setWipePercent(pct) {
  state.wipePct = Math.max(4, Math.min(96, pct));
  if (els.xrayCanvas) els.xrayCanvas.style.clipPath = `inset(0 0 0 ${state.wipePct}%)`;
  if (els.wipeDivider) els.wipeDivider.style.left = `${state.wipePct}%`;
  if (els.wipeKnob) els.wipeKnob.setAttribute('aria-valuenow', String(Math.round(state.wipePct)));
}

function runGentleWipeNudgeOnce() {
  if (state.didFirstNudge) {
    setWipePercent(50);
    return;
  }
  state.didFirstNudge = true;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setWipePercent(50);
    return;
  }
  const start = performance.now();
  const duration = 700;
  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const offset = Math.sin(t * Math.PI * 2) * 7 * (1 - t * 0.5);
    setWipePercent(50 + offset);
    if (t < 1) requestAnimationFrame(step);
    else setWipePercent(50);
  }
  requestAnimationFrame(step);
}

async function ingestImageElement(img, label, demoId = '', initialWidthMm = 50) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) return;

  state.sourceImg = img;
  state.isCadMode = false;
  state.cadReport = null;
  state.cadPreviewMultiplier = 1.0;
  if (els.cadXrayCard) els.cadXrayCard.hidden = true;
  if (els.rasterSizeCard) els.rasterSizeCard.hidden = false;
  if (els.btnSaveCheckCard) els.btnSaveCheckCard.hidden = false;
  if (els.btnResetImage) els.btnResetImage.textContent = '📤 Upload Your Own Image';
  if (els.step3BannerTitle) els.step3BannerTitle.textContent = 'Download Resized .PNG or Open in Studio';
  if (els.btnSaveSummaryCard) els.btnSaveSummaryCard.textContent = '📊 Save X-Ray Summary Card';
  if (els.mobileJumpStep3Btn) els.mobileJumpStep3Btn.textContent = 'Step 3: .PNG / Studio ↓';
  if (els.primaryStudioCta) {
    els.primaryStudioCta.textContent = '🚀 Need Real 3D .STL/.3MF/.STEP or .SVG/.DXF Cut Paths? Open in Pixel2Path Studio →';
  }
  if (els.step3HelperNote) {
    els.step3HelperNote.hidden = false;
    els.step3HelperNote.textContent = '';
    els.step3HelperNote.appendChild(document.createTextNode('Exports a clean, borderless '));
    const b1 = document.createElement('strong');
    b1.textContent = '300 DPI .PNG';
    els.step3HelperNote.appendChild(b1);
    els.step3HelperNote.appendChild(document.createTextNode(' scaled to your exact '));
    const bSize = document.createElement('strong');
    bSize.id = 'step3SizeSpan';
    bSize.textContent = '50 × 50 mm';
    els.step3SizeSpan = bSize;
    els.step3HelperNote.appendChild(bSize);
    els.step3HelperNote.appendChild(document.createTextNode(' physical dimensions (zero cropping needed).'));
  }
  state.srcWidth = natW;
  state.srcHeight = natH;
  state.aspectRatio = natH / natW;
  state.imageLabel = label || 'Uploaded Image';
  state.demoId = demoId || '';
  state.invert = false;
  state.contrastOffset = 0;
  state.highlightedSpool = -1;
  state.downloadColorChoice = 'custom';
  state.viewMode = 'xray';
  state.showRawBwOverride = false;
  state.widthMm = Math.max(MIN_MM, Math.min(getSliderMaxMm(), initialWidthMm || 50));

  if (els.invertToggle) els.invertToggle.checked = false;
  if (els.contrastSlider) els.contrastSlider.value = '0';
  if (els.contrastValLabel) els.contrastValLabel.textContent = 'Auto (0)';
  closeAllInfoPopovers();

  const scale = Math.min(1, WORK_MAX_DIM / Math.max(natW, natH));
  const workW = Math.max(32, Math.round(natW * scale));
  const workH = Math.max(32, Math.round(natH * scale));
  state.workWidth = workW;
  state.workHeight = workH;

  const dispScale = Math.min(1, 680 / Math.max(natW, natH));
  const dispW = Math.max(32, Math.round(natW * dispScale));
  const dispH = Math.max(32, Math.round(natH * dispScale));
  state.dispWidth = dispW;
  state.dispHeight = dispH;
  els.origCanvas.width = dispW;
  els.origCanvas.height = dispH;
  const oCtx = els.origCanvas.getContext('2d', { willReadFrequently: true });
  oCtx.clearRect(0, 0, dispW, dispH);
  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, dispW, dispH);
  oCtx.drawImage(img, 0, 0, dispW, dispH);
  state.baseDispRgba = new Uint8ClampedArray(oCtx.getImageData(0, 0, dispW, dispH).data);

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const wCtx = workCanvas.getContext('2d', { willReadFrequently: true });
  wCtx.clearRect(0, 0, workW, workH);
  wCtx.drawImage(img, 0, 0, workW, workH);
  state.rgbaCopy = new Uint8ClampedArray(wCtx.getImageData(0, 0, workW, workH).data);

  state.hasImage = true;
  if (els.uploadStage) els.uploadStage.hidden = true;
  if (els.cockpitWrap) els.cockpitWrap.hidden = false;
  if (els.mobileStickyBar) els.mobileStickyBar.classList.add('is-ready');
  document.body.classList.add('has-mobile-bar');

  if (els.activeFileBadge) {
    els.activeFileBadge.textContent = `${state.imageLabel} (${natW}×${natH} px) · Drop or Ctrl+V`;
  }

  document.querySelectorAll('[data-starter-pill]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-starter-pill') === demoId);
  });

  syncDimensionInputsFromMm();
  updateXRayThresholdCaption();
  setWipePercent(50);
  sendFullAnalysis();
  runGentleWipeNudgeOnce();
}

function renderCadCockpitUI() {
  const rep = state.cadReport;
  if (!rep || !rep.valid) return;
  const mult = state.cadPreviewMultiplier || 1.0;
  const sx = (rep.spanXyzMm[0] || 0) * mult;
  const sy = (rep.spanXyzMm[1] || 0) * mult;
  const sz = (rep.spanXyzMm[2] || 0) * mult;
  state.widthMm = Math.max(MIN_MM, Math.min(MAX_WALL_MM, sx || 50));
  state.aspectRatio = sx > 1e-4 ? (sy / sx) : 1.0;

  if (els.cadXrayCard) els.cadXrayCard.hidden = false;
  if (els.rasterSizeCard) els.rasterSizeCard.hidden = true;
  if (els.spoolCard) els.spoolCard.hidden = true;
  if (els.viewToggleBar) els.viewToggleBar.hidden = true;
  if (els.gateStageBadge) els.gateStageBadge.hidden = true;
  if (els.xrayLegend) els.xrayLegend.hidden = true;
  if (els.btnSaveCheckCard) els.btnSaveCheckCard.hidden = true;
  if (els.downloadColorChoiceRow) els.downloadColorChoiceRow.hidden = true;
  if (els.btnResetImage) els.btnResetImage.textContent = '📤 Load Another Image or CAD';
  if (els.step3BannerTitle) els.step3BannerTitle.textContent = 'Save Pre-CAD X-Ray Card or Open in Studio';
  if (els.btnSaveSummaryCard) els.btnSaveSummaryCard.textContent = '📊 Save Pre-CAD X-Ray Summary Card (.PNG)';
  if (els.mobileJumpStep3Btn) els.mobileJumpStep3Btn.textContent = 'Step 3: X-Ray Card / Studio ↓';
  if (els.primaryStudioCta) {
    els.primaryStudioCta.textContent = '🚀 Generate or Convert 1:1 .3MF, .STL, AP214 .STEP, .SVG & .DXF in Pixel2Path Studio →';
  }
  if (els.step3HelperNote) {
    const cadDimSummary = rep.is3d
      ? `${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm`
      : `${sx.toFixed(1)} × ${sy.toFixed(1)} mm`;
    els.step3HelperNote.hidden = false;
    els.step3HelperNote.textContent =
      `Inspected ${rep.format.toUpperCase()} geometry (${cadDimSummary}) 100% locally in your browser (0 server upload). Save the X-Ray inspection card below or open Pixel2Path Studio to generate multi-spool .3MF, .STL, AP214 .STEP, .SVG & .DXF toolpaths.`;
  }

  // Zero-XSS Orthographic Canvas Rendering (Shaded Left + Wireframe/Raking X-Ray Right)
  const dispW = 640, dispH = 500;
  state.dispWidth = dispW;
  state.dispHeight = dispH;
  if (els.origCanvas) {
    els.origCanvas.width = dispW;
    els.origCanvas.height = dispH;
    renderCadXRayToCanvas(els.origCanvas, rep, { mode: 'shaded', multiplier: mult });
  }
  if (els.xrayCanvas) {
    els.xrayCanvas.hidden = false;
    els.xrayCanvas.width = dispW;
    els.xrayCanvas.height = dispH;
    renderCadXRayToCanvas(els.xrayCanvas, rep, { mode: 'xray', multiplier: mult });
  }
  if (els.wipeDivider) els.wipeDivider.hidden = false;
  if (els.stageTagLeft) els.stageTagLeft.textContent = rep.is3d ? 'SHADED ELEVATION' : 'CAD LAYERS';
  if (els.stageTagRight) {
    els.stageTagRight.hidden = false;
    els.stageTagRight.textContent = 'TOPOLOGY & SCALE X-RAY';
  }

  if (els.cadFormatPill) {
    els.cadFormatPill.textContent = `${rep.format.toUpperCase()} · ${rep.declaredUnit}`;
  }

  if (els.cadTopologyBanner) {
    let bannerTxt = '';
    let ok = Boolean(rep.isManifoldClosed);
    if (rep.format === '3mf' || rep.format === 'stl') {
      if (ok && !rep.floatingAboveBed) {
        const seamTag = (rep.sharedInterBodySeamEdges || 0) > 0
          ? ` · ${rep.sharedInterBodySeamEdges.toLocaleString()} conformal multi-color seam edges`
          : '';
        bannerTxt = `✅ 3F == 2E Watertight 2-Manifold (${rep.totalFaces.toLocaleString()} faces · ${rep.totalEdges.toLocaleString()} edges${seamTag})`;
      } else if (ok && rep.floatingAboveBed) {
        ok = false;
        bannerTxt = `⚠️ Watertight Mesh, but Floating Above Bed (Z_min = ${rep.zMinMm.toFixed(2)} mm > 0.12 mm)`;
      } else {
        bannerTxt = `🚨 Non-Manifold Mesh: ${rep.openBoundaryEdges} open boundary edges · ${rep.nonManifoldEdges} non-manifold edges · ${rep.degenerateFaces} zero-area faces`;
      }
    } else if (rep.format === 'step') {
      bannerTxt = ok
        ? `✅ Closed ISO 10303-21 ${rep.stepSchema} B-Rep (${rep.solidBodyCount} solid${rep.solidBodyCount === 1 ? '' : 's'})`
        : `⚠️ Open Shell / Unpaired Oriented-Edge Warning (${rep.openBoundaryEdges} unmatched edges)`;
    } else {
      bannerTxt = ok
        ? `✅ ${rep.closedLoopCount} Closed 1:1 Cut Loops (${rep.openPathCount} unclosed cut paths)`
        : `⚠️ ${rep.openPathCount} Unclosed Cut Path(s) Detected (${rep.closedLoopCount} closed loops)`;
    }
    els.cadTopologyBanner.textContent = bannerTxt;
    els.cadTopologyBanner.style.borderColor = ok ? 'rgba(52, 211, 153, 0.55)' : 'rgba(255, 82, 82, 0.65)';
    els.cadTopologyBanner.style.color = ok ? '#6EE7B7' : '#FCA5A5';
  }

  // Populate Metrics List strictly via createElement + textContent (Zero innerHTML / Zero XSS!)
  if (els.cadMetricsList) {
    els.cadMetricsList.textContent = '';
    const rows = [];
    const dimStr = rep.is3d
      ? `${sx.toFixed(2)} × ${sy.toFixed(2)} × ${sz.toFixed(2)} mm (${(sx / MM_PER_INCH).toFixed(2)} × ${(sy / MM_PER_INCH).toFixed(2)} in)`
      : `${sx.toFixed(2)} × ${sy.toFixed(2)} mm (${(sx / MM_PER_INCH).toFixed(2)} × ${(sy / MM_PER_INCH).toFixed(2)} in)`;
    rows.push(['Measured XYZ Span:', dimStr]);

    if (rep.format === '3mf') {
      rows.push(['Objects / Spools:', `${rep.objectCount} mesh solid(s) (per-solid 3F==2E) · ${rep.extruderCount} AMS extruder slot(s)${rep.hasUvTexture ? ' · UV Texture' : ''}`]);
      if ((rep.sharedInterBodySeamEdges || 0) > 0) {
        rows.push(['Conformal Color Seams:', `${rep.sharedInterBodySeamEdges.toLocaleString()} shared inter-body mating edges (0 gaps)`]);
      }
      rows.push(['Bed Grounding:', rep.floatingAboveBed ? `Floating (Z_min = ${rep.zMinMm.toFixed(2)} mm)` : `Grounded (Z_min = ${rep.zMinMm.toFixed(2)} mm)`]);
    } else if (rep.format === 'stl') {
      rows.push(['STL Encoding & Volume:', `${rep.stlEncoding.toUpperCase()} · ${rep.vertexCount.toLocaleString()} welded vertices · ${Math.round(rep.volumeMm3).toLocaleString()} mm³`]);
    } else if (rep.format === 'step') {
      const brepDetail = `${rep.manifoldSolidCount + rep.brepWithVoidsCount} B-Rep + ${rep.extrudedAreaSolidCount} Extruded Solid(s) · ${rep.hexColors.length} colour(s)`;
      rows.push(['STEP Solid Entities:', brepDetail]);
      if (rep.cylinderDiametersMm && rep.cylinderDiametersMm.length > 0) {
        rows.push(['Cylindrical Bores:', rep.cylinderDiametersMm.map((d) => `Ø${d.toFixed(2)} mm`).join(', ')]);
      }
    } else if (rep.format === 'svg') {
      rows.push(['SVG Paths & Calibration:', `${rep.closedLoopCount} closed · ${rep.centerlineOpenCount} 1-line score · ${rep.totalBezierSegments} Beziers${rep.hasScaleRef50mm ? ' · 50mm REF ✓' : ''}`]);
    } else if (rep.format === 'dxf') {
      rows.push(['DXF Header & Bulges:', `${rep.acadVer} · $INSUNITS=${rep.insUnitsCode} (${rep.declaredUnit}) · ${rep.bulgeArcCount} bulge arcs`]);
      rows.push(['DXF Layers:', rep.layers.slice(0, 5).join(', ') || '0']);
    }

    for (const [k, v] of rows) {
      const li = document.createElement('li');
      const st = document.createElement('strong');
      st.textContent = k + ' ';
      const sp = document.createElement('span');
      sp.className = 'diy-val';
      sp.textContent = v;
      li.appendChild(st);
      li.appendChild(sp);
      els.cadMetricsList.appendChild(li);
    }
  }

  // Scale-Drift Box & Active Multiplier Pills
  const drift = detectCadScaleDrift(rep, mult);
  if (els.cadDriftHeadline) els.cadDriftHeadline.textContent = drift.headline;
  if (els.cadDriftExplanation) els.cadDriftExplanation.textContent = drift.explanation;
  if (els.cadScaleDriftBox) {
    els.cadScaleDriftBox.style.borderColor = drift.severity === 'severe'
      ? 'rgba(255, 82, 82, 0.72)'
      : (drift.driftDetected ? 'rgba(255, 179, 0, 0.58)' : 'rgba(52, 211, 153, 0.45)');
  }
  document.querySelectorAll('[data-cad-mult]').forEach((btn) => {
    const bm = parseFloat(btn.getAttribute('data-cad-mult')) || 1;
    const act = Math.abs(bm - mult) < 1e-4;
    btn.classList.toggle('is-active', act);
  });

  // 5-Machine Readiness Strip (Zero innerHTML! Distinguishes ✅ Ready vs 2D/3D Format Info vs ⚠️ Defect)
  const machs = evaluateCadFor5Machines(rep, mult, getActiveBedMm());
  if (els.cadMachineCompatStrip) {
    els.cadMachineCompatStrip.textContent = '';
    for (const m of machs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const toneCls = (m.crisp || m.wallKitEligible)
        ? 'is-crisp'
        : (m.statusKind === 'format_mismatch' ? 'is-info' : 'is-warn');
      btn.className = `compat-badge ${toneCls} ${m.id === state.machineId ? 'is-selected' : ''}`;
      btn.title = m.note;
      btn.addEventListener('click', () => {
        selectMachine(m.id);
        renderCadCockpitUI();
      });
      const nm = document.createElement('span');
      nm.className = 'compat-name';
      nm.textContent = `${m.icon} ${m.name}`;
      const st = document.createElement('span');
      st.className = 'compat-state';
      st.textContent = m.badgeLabel || (m.crisp ? '✅ Ready' : (m.wallKitEligible ? '🧱 Wall Kit' : '⚠️ Check'));
      btn.appendChild(nm);
      btn.appendChild(st);
      if (m.statusKind === 'format_mismatch') {
        const sub = document.createElement('span');
        sub.className = 'compat-subnote';
        sub.textContent = `${Math.round(sx)}×${Math.round(sy)}mm proj.`;
        btn.appendChild(sub);
      }
      els.cadMachineCompatStrip.appendChild(btn);
    }
  }

  // Giant Multi-Tile Wall Calculator if 3D > bed
  const tilePlan = computeTilePlan(sx, sy, getActiveBedMm(), rep.extruderCount >= 2);
  if (els.wallSignCard) {
    const showWall = supportsMultiTileWall() && tilePlan.active;
    els.wallSignCard.hidden = !showWall;
    if (showWall) {
      els.diyTilesVal.textContent = `${tilePlan.cols} × ${tilePlan.rows} = ${tilePlan.total} tiles (${tilePlan.tileW} × ${tilePlan.tileH} mm each)`;
      els.diyClipsVal.textContent = `${tilePlan.clips} hidden seam clips + 4 wall stand-offs`;
      els.diyLedVal.textContent = `${tilePlan.ledMeters} m (${tilePlan.ledFeet} ft) around the back perimeter`;
    }
  }
  drawPuzzleGridOverlay(tilePlan, true);

  if (els.xrayThresholdCaption) {
    els.xrayThresholdCaption.textContent =
      `Inspecting ${rep.filename} (${rep.format.toUpperCase()}) at ${sx.toFixed(2)} × ${sy.toFixed(2)}${rep.is3d ? ' × ' + sz.toFixed(2) : ''} mm · 100% browser-local (0 server upload).`;
  }
  updateStep3SizeAndStudioLinks();
  setMobileStickySummary(
    rep.isManifoldClosed && !drift.driftDetected ? 'safe' : 'caution',
    `${rep.format.toUpperCase()} · ${Math.round(sx)} × ${Math.round(sy)} mm`
  );
}

async function ingestCadFileObject(file) {
  document.body.setAttribute('data-busy', '1');
  try {
    if (file.size > 128 * 1024 * 1024) {
      document.body.setAttribute('data-busy', '0');
      showToast('CAD file exceeds 128 MB safe browser limit.');
      return;
    }
    const buf = await file.arrayBuffer();
    const rep = await parseCadFileBytes(buf, file.name || 'model.stl');
    document.body.setAttribute('data-busy', '0');
    if (!rep || !rep.valid) {
      showToast((rep && rep.error) ? rep.error : 'Could not parse CAD file.');
      return;
    }

    state.hasImage = true;
    state.isCadMode = true;
    state.cadReport = rep;
    state.cadPreviewMultiplier = 1.0;
    state.imageLabel = (file.name || 'CAD Model').replace(/\.[^.]+$/, '');
    state.latestAnalysis = {
      xrayCompatible: true,
      safeWidthMm: Math.max(15, rep.spanXyzMm[0] || 50),
      thinPixels: 0,
      tightGapPixels: 0,
      machineStrip: []
    };

    if (els.uploadStage) els.uploadStage.hidden = true;
    if (els.cockpitWrap) els.cockpitWrap.hidden = false;
    if (els.mobileStickyBar) els.mobileStickyBar.classList.add('is-ready');
    document.body.classList.add('has-mobile-bar');
    if (els.activeFileBadge) {
      els.activeFileBadge.textContent = `${file.name} (${rep.format.toUpperCase()} · ${(file.size / 1024).toFixed(1)} KB) · Local CAD X-Ray`;
    }
    document.querySelectorAll('[data-starter-pill]').forEach((btn) => btn.classList.remove('is-active'));

    setWipePercent(50);
    renderCadCockpitUI();
    runGentleWipeNudgeOnce();
  } catch (err) {
    document.body.setAttribute('data-busy', '0');
    showToast(`CAD X-Ray error: ${err && err.message ? err.message : 'Unable to read file.'}`);
  }
}

function handleFileObject(file) {
  if (!file) return;
  if (isCadFilename(file.name || '') || /^image\/svg\+xml$/i.test(file.type || '')) {
    ingestCadFileObject(file);
    return;
  }
  const okType = /^image\/(png|jpeg|jpg|webp|bmp|gif)$/i.test(file.type) || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name || '');
  if (!okType) {
    showToast('Please choose a PNG/JPG/WEBP image or .3MF/.STL/.STEP/.SVG/.DXF CAD file.');
    return;
  }
  document.body.setAttribute('data-busy', '1');
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const cleanName = (file.name || 'Uploaded Image').replace(/\.[^.]+$/, '');
    ingestImageElement(img, cleanName, 'custom', Math.min(state.widthMm || 50, getSliderMaxMm()));
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    document.body.setAttribute('data-busy', '0');
    showToast('Could not read that image file. Try another PNG or JPG.');
  };
  img.src = url;
}

function syncDimensionInputsFromMm() {
  const heightMm = state.widthMm * state.aspectRatio;
  if (els.widthInput && document.activeElement !== els.widthInput) {
    els.widthInput.value = String(formatUnitVal(state.widthMm));
  }
  if (els.heightInput && document.activeElement !== els.heightInput) {
    els.heightInput.value = String(formatUnitVal(heightMm));
  }
  if (els.sizeSlider) {
    els.sizeSlider.value = String(mmToSliderPos(state.widthMm));
  }
  if (els.unitMmBtn && els.unitInBtn) {
    els.unitMmBtn.classList.toggle('is-active', state.unit === 'mm');
    els.unitInBtn.classList.toggle('is-active', state.unit === 'in');
    els.unitMmBtn.setAttribute('aria-pressed', String(state.unit === 'mm'));
    els.unitInBtn.setAttribute('aria-pressed', String(state.unit === 'in'));
  }

  const roundedMm = Math.round(state.widthMm);
  document.querySelectorAll('[data-size-mm]').forEach((btn) => {
    const pMm = Number(btn.getAttribute('data-size-mm'));
    btn.classList.toggle('is-active', Math.abs(roundedMm - pMm) <= 1);
  });

  updateStep3SizeAndStudioLinks();
  updateXRayThresholdCaption();
}

function updateStep3SizeAndStudioLinks() {
  const wMm = Math.max(MIN_MM, Math.round(state.widthMm));
  const hMm = Math.max(MIN_MM, Math.round(state.widthMm * state.aspectRatio));
  if (els.btnSaveCheckCard) {
    els.btnSaveCheckCard.textContent = `⬇️ Download Resized Image (.PNG — ${wMm} × ${hMm} mm)`;
  }
  if (els.step3SizeSpan) {
    els.step3SizeSpan.textContent = `${wMm} × ${hMm} mm`;
  }

  const isMultiColorFlat = Boolean(
    state.latestAnalysis &&
    state.latestAnalysis.xrayCompatible &&
    state.colorMode === 'multi_color' &&
    state.swatches.length >= 2
  );
  const bedMm = getActiveBedMm();
  const tileActive = supportsMultiTileWall() && (state.widthMm > bedMm || (state.widthMm * state.aspectRatio) > bedMm);
  const studioUrl = getStudioDeepLinkUrl(tileActive, isMultiColorFlat);

  if (els.primaryStudioCta) {
    els.primaryStudioCta.href = studioUrl;
  }
}

function setPlannedWidthMm(newWidthMm, fromTypedInput = false) {
  const maxAllowed = fromTypedInput ? getInputMaxMm() : getSliderMaxMm();
  state.widthMm = Math.max(MIN_MM, Math.min(maxAllowed, Number(newWidthMm) || 50));
  syncDimensionInputsFromMm();
  scheduleSizeEvaluation();
}

function computeTilePlan(widthMm, heightMm, bedMm, isMultiColor3D) {
  if (!supportsMultiTileWall()) {
    return { active: false, cols: 1, rows: 1, total: 1, tileW: Math.round(widthMm), tileH: Math.round(heightMm), clips: 0, ledMeters: '0.0', ledFeet: '0.0' };
  }
  const isGiant = widthMm > bedMm || heightMm > bedMm;
  if (!isGiant) {
    return { active: false, cols: 1, rows: 1, total: 1, tileW: Math.round(widthMm), tileH: Math.round(heightMm), clips: 0, ledMeters: '0.0', ledFeet: '0.0' };
  }
  const usableW = Math.max(80, bedMm - (isMultiColor3D ? 44 : 12));
  const usableH = Math.max(80, bedMm - 14);
  let cols = Math.max(1, Math.ceil(widthMm / usableW));
  let rows = Math.max(1, Math.ceil(heightMm / usableH));
  if (cols === 1 && rows === 1) {
    if (widthMm >= heightMm) cols = 2;
    else rows = 2;
  }
  const total = cols * rows;
  const tileW = Math.round(widthMm / cols);
  const tileH = Math.round(heightMm / rows);
  const internalSeams = (cols - 1) * rows + cols * (rows - 1);
  const clips = Math.max(2, internalSeams * 2);
  const perimMm = Math.max(400, 2 * (widthMm + heightMm) * 0.92);
  const ledMeters = (perimMm / 1000).toFixed(1);
  const ledFeet = (perimMm / 304.8).toFixed(1);
  return { active: true, cols, rows, total, tileW, tileH, clips, ledMeters, ledFeet };
}

function drawPuzzleGridOverlay(tilePlan, xrayCompatible) {
  const canvas = els.puzzleOverlayCanvas;
  if (!canvas || !els.origCanvas) return;
  if (!xrayCompatible || !tilePlan.active || !supportsMultiTileWall()) {
    canvas.hidden = true;
    return;
  }
  canvas.hidden = false;
  const w = els.origCanvas.width || 400;
  const h = els.origCanvas.height || 400;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const { cols, rows } = tilePlan;
  const cellW = w / cols;
  const cellH = h / rows;

  ctx.save();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.92)';
  ctx.lineWidth = Math.max(2, Math.round(w / 190));
  ctx.strokeRect(2, 2, w - 4, h - 4);

  ctx.setLineDash([8, 6]);
  for (let c = 1; c < cols; c++) {
    const x = Math.round(c * cellW);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    const y = Math.round(r * cellH);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  ctx.setLineDash([]);

  const fontSize = Math.max(11, Math.min(15, Math.round(Math.min(cellW, cellH) * 0.13)));
  ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let num = 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const label = `Tile ${num++}`;
      const tw = ctx.measureText(label).width;
      const bw = tw + 14;
      const bh = fontSize + 9;
      const topClear = (r === 0 && (c === 0 || c === cols - 1)) ? 48 : 10;
      const bx = c * cellW + 10;
      const by = r * cellH + topClear;
      const cx = bx + bw * 0.5;
      const cy = by + bh * 0.5;

      ctx.fillStyle = 'rgba(11, 13, 19, 0.88)';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 999);
      ctx.fill();
      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#22D3EE';
      ctx.fillText(label, cx, cy + 0.5);
    }
  }
  ctx.restore();
}

function computeBedFitBadge(widthMm, heightMm, isMultiColor) {
  const bed = getActiveBedMm();
  const exceedsBed = widthMm > bed || heightMm > bed;

  if (!supportsMultiTileWall()) {
    if (!exceedsBed) {
      if (state.machineId === '3d' && state.printerMode === 'clay') return { ok: true, text: '✅ Fits Cutter Span (≤ 150mm)' };
      return { ok: true, text: `✅ Fits ${MACHINE_META[state.machineId].short}` };
    }
    return { ok: false, text: `🟣 Exceeds ${bed}mm Max Span` };
  }

  const maxDim = Math.max(widthMm, heightMm);
  const minDim = Math.min(widthMm, heightMm);
  const towerPad = isMultiColor ? 38 : 0;

  if (!exceedsBed) {
    if (maxDim <= 180 && (minDim + towerPad) <= 180 && widthMm <= 142) {
      return { ok: true, text: '✅ Fits A1 Mini 180mm & 256mm Bed' };
    }
    if (state.printerBedMm === 180) return { ok: true, text: '✅ Fits A1 Mini 180mm' };
    if (state.printerBedMm === 256) {
      const amsFits256 = maxDim <= 250 && (minDim + towerPad) <= 256;
      return { ok: true, text: amsFits256 ? '✅ Fits Standard 256mm Bed' : '✅ Fits 256mm Bed (1-Color)' };
    }
    return { ok: true, text: `✅ Fits ${state.printerBedMm}mm Bed` };
  }
  return { ok: false, text: `🧱 Multi-Tile (> ${state.printerBedMm}mm Bed)` };
}

function clampInfoPopover(pillEl) {
  const pop = pillEl ? pillEl.querySelector('.info-popover') : null;
  if (!pop) return;
  const r = pillEl.getBoundingClientRect();
  const w = pop.offsetWidth || 300;
  const pad = 12;
  const cx = r.left + r.width * 0.5;
  let shift = 0;
  if (cx - w * 0.5 < pad) shift = pad - (cx - w * 0.5);
  else if (cx + w * 0.5 > window.innerWidth - pad) shift = (window.innerWidth - pad) - (cx + w * 0.5);
  pop.style.setProperty('--pop-shift', Math.round(shift) + 'px');
}

function closeAllInfoPopovers(exceptEl = null) {
  document.querySelectorAll('.info-pill.is-open').forEach((el) => {
    if (el === exceptEl) return;
    el.classList.remove('is-open');
    const btn = el.querySelector('.info-pill-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
}

function setMobileStickySummary(kind, mobileSummaryText) {
  const dotCls = kind === 'safe' ? 'dot-safe' : (kind === 'fail' ? 'dot-thin' : 'dot-tight');
  if (els.mobileStickyDot) {
    els.mobileStickyDot.className = `status-dot ${dotCls}`;
  }
  if (els.mobileStickyStatus) {
    els.mobileStickyStatus.textContent = mobileSummaryText;
  }
}

function formatBothUnits(mm) {
  return `${Math.round(mm)} mm / ${(mm / MM_PER_INCH).toFixed(1)}"`;
}

function renderMachineComparisonStrip(machineStrip, xrayCompatible) {
  if (!Array.isArray(machineStrip)) return;
  const passCount = xrayCompatible ? machineStrip.filter((m) => m.crisp).length : 0;

  if (els.advancedSettingsSummary) {
    els.advancedSettingsSummary.textContent = `⚙️ Advanced Settings & 5-Machine Comparison (${passCount}/5 Ready) ▾`;
  }
  if (els.machineCompatStrip) {
    els.machineCompatStrip.innerHTML = machineStrip.map((m) => {
      const isSelected = m.id === state.machineId;
      const isCrisp = Boolean(xrayCompatible && m.crisp);
      const statusTxt = !xrayCompatible
        ? '🟠 Cleanup'
        : (isCrisp ? '✅ Crisp' : `⚠️ ${m.safeMm}mm+`);
      const cls = `compat-badge ${isCrisp ? 'is-crisp' : 'is-warn'} ${isSelected ? 'is-selected' : ''}`;
      return `<button type="button" class="${cls}" data-switch-machine="${m.id}" title="Switch check to ${m.name}">
        <span class="compat-name">${m.icon} ${m.name}</span>
        <span class="compat-state">${statusTxt}</span>
      </button>`;
    }).join('');
  }
}

function renderCockpitUI() {
  const data = state.latestAnalysis;
  if (!data) return;

  const xrayCompatible = Boolean(data.xrayCompatible);
  const allowWall = supportsMultiTileWall();
  const widthMm = state.widthMm;
  const heightMm = widthMm * state.aspectRatio;
  const wMm = Math.max(MIN_MM, Math.round(widthMm));
  const hMm = Math.max(MIN_MM, Math.round(heightMm));
  const bedMm = getActiveBedMm();
  const exceedsBed = widthMm > bedMm || heightMm > bedMm;
  const hasSpoolPreview = Boolean(xrayCompatible && state.swatches.length >= 2);
  const isMultiColorFlat = Boolean(xrayCompatible && state.colorMode === 'multi_color' && state.swatches.length >= 2);
  const tilePlan = computeTilePlan(widthMm, heightMm, bedMm, allowWall && isMultiColorFlat);
  const tol = getActiveToleranceSpec();

  updateStep3SizeAndStudioLinks();
  updateXRayThresholdCaption();

  if (els.viewToggleBar) {
    els.viewToggleBar.hidden = !hasSpoolPreview;
  }
  syncViewModeChrome();

  // Sync 5-Machine Comparison inside unified Advanced Settings drawer
  renderMachineComparisonStrip(data.machineStrip, xrayCompatible);

  // =========================================================================
  // PATH B: PHOTO & BUSY-BACKGROUND GATE (xrayCompatible === false — NEVER SAFE!)
  // =========================================================================
  if (!xrayCompatible) {
    if (els.compatibleCheckBody) els.compatibleCheckBody.hidden = true;
    if (els.gateDiagnosisBox) els.gateDiagnosisBox.hidden = false;
    if (els.rawBwOverrideWrap) els.rawBwOverrideWrap.hidden = false;
    if (els.spoolCard) els.spoolCard.hidden = true;
    if (els.wallSignCard) els.wallSignCard.hidden = true;
    if (els.giantWallPresetBtn) els.giantWallPresetBtn.hidden = true;
    if (els.uploadTrapsBox) {
      els.uploadTrapsBox.hidden = true;
      els.uploadTrapsBox.innerHTML = '';
    }
    drawPuzzleGridOverlay(tilePlan, false);

    const studioUrl = getStudioDeepLinkUrl(false, false);
    const topCode = (data.gateReasons && data.gateReasons[0]) ? data.gateReasons[0].code : 'camera_photo';
    let gateHeadline = '🟠 NEEDS STUDIO CLEANUP — Camera Photo / Busy Background';
    if (!data.isPhoto && !data.hasBusyBg) {
      if (topCode === 'dirty_background') {
        gateHeadline = '🟠 NEEDS STUDIO CLEANUP — Checkerboard / Shadowed Background';
      } else if (topCode === 'blurry_pixels') {
        gateHeadline = `🟠 NEEDS STUDIO CLEANUP — Low Pixel Resolution (${state.srcWidth} × ${state.srcHeight} px)`;
      }
    }
    if (els.gateStatusHeadline) {
      els.gateStatusHeadline.textContent = gateHeadline;
    }

    const primaryPrefix = (data.gateReasons && data.gateReasons[0])
      ? data.gateReasons[0].prefixHtml
      : 'Camera photos &amp; soft fur shadows turn into flat blobs in basic tracers';
    if (els.gateMessageText) {
      els.gateMessageText.innerHTML =
        `${primaryPrefix} — requires manual cleaning. Use <a id="gateInlineStudioLink" href="${studioUrl}" class="gate-inline-studio-link">Pixel2Path Studio →</a> to automate image processing.`;
    }

    setMobileStickySummary('caution', `Needs Studio Cleanup · ${wMm} × ${hMm} mm`);
    return;
  }

  // =========================================================================
  // PATH A: BROWSER X-RAY COMPATIBLE (Clean Flat Emblem / Multi-Color Art)
  // =========================================================================
  if (els.compatibleCheckBody) els.compatibleCheckBody.hidden = false;
  if (els.gateDiagnosisBox) els.gateDiagnosisBox.hidden = true;
  if (els.rawBwOverrideWrap) els.rawBwOverrideWrap.hidden = true;
  if (els.giantWallPresetBtn) els.giantWallPresetBtn.hidden = !allowWall;

  const safeW = Math.round(data.safeWidthMm);
  const safeIn = (data.safeWidthMm / MM_PER_INCH).toFixed(1);
  const hasVisualDefects = Boolean((data.thinPixels || 0) > 0 || (data.tightGapPixels || 0) > 0);
  const needsLarger = hasVisualDefects || ((widthMm < safeW - 0.5) && data.needsSnap);

  // 1. Traffic-Light Size Bar & Live Pin + In-Card Readiness Verdict
  let pinPct = 58;
  let statusHeadline = '';
  let statusColor = '#22C55E';
  let activeZone = 'sweet_spot';

  if (needsLarger) {
    if (data.zone === 'too_small') {
      const ratio = Math.max(0.08, Math.min(0.95, widthMm / Math.max(1, safeW * 0.78)));
      pinPct = 4 + ratio * 20;
      activeZone = 'too_small';
      statusHeadline = `🔴 Too Small — delicate lines or grooves will fail below ${safeW} mm (${safeIn}").`;
      statusColor = '#F43F5E';
      setMobileStickySummary('fail', `Needs ${safeW} mm+ · Currently ${wMm} × ${hMm} mm`);
    } else {
      pinPct = 36;
      activeZone = 'tight';
      statusHeadline = (data.tightGapPixels || 0) > 0 && (data.thinPixels || 0) === 0
        ? `🟡 Tight Gaps — bump up to ${safeW} mm (${safeIn}") so inner veins & grooves stay clean.`
        : `🟡 Slightly Tight — bump up to ${safeW} mm (${safeIn}") so fine details stay crisp.`;
      statusColor = '#FACC15';
      setMobileStickySummary('caution', `Needs ${safeW} mm+ · Currently ${wMm} × ${hMm} mm`);
    }
  } else if (exceedsBed && !allowWall) {
    pinPct = 88;
    activeZone = 'wall_sign';
    statusHeadline = `🟣 Larger Than ${bedMm} mm Machine Limit — reduce size to ${bedMm} mm or smaller for single-piece cutting.`;
    statusColor = '#C084FC';
    setMobileStickySummary('caution', `Over ${bedMm} mm Bed · ${wMm} × ${hMm} mm`);
  } else if (exceedsBed && allowWall && tilePlan.active) {
    pinPct = 88;
    activeZone = 'wall_sign';
    statusHeadline = `🧱 Giant Multi-Tile Wall Sign (${tilePlan.cols} × ${tilePlan.rows} = ${tilePlan.total} interlocking bed tiles)`;
    statusColor = '#22D3EE';
    setMobileStickySummary('safe', `SAFE · ${wMm} × ${hMm} mm (${tilePlan.total} Tiles)`);
  } else {
    const span = Math.max(20, bedMm - safeW);
    const prog = Math.max(0, Math.min(1, (widthMm - safeW) / span));
    pinPct = 53 + prog * 20;
    activeZone = 'sweet_spot';
    statusHeadline = `🟢 Sweet Spot — sturdy walls & clean gaps at ${formatBothUnits(widthMm)} (${tol.fullLabel}).`;
    statusColor = '#22C55E';
    setMobileStickySummary('safe', `SAFE · ${wMm} × ${hMm} mm`);
  }

  if (els.trafficPin && els.trafficPinLabel) {
    els.trafficPin.style.left = `${pinPct.toFixed(1)}%`;
    els.trafficPinLabel.textContent = state.unit === 'in' ? `${(widthMm / MM_PER_INCH).toFixed(1)}"` : `${wMm}mm`;
  }
  if (els.sizeVerdictText) {
    els.sizeVerdictText.textContent = statusHeadline;
    els.sizeVerdictText.style.color = statusColor;
  }

  document.querySelectorAll('[data-zone-seg]').forEach((seg) => {
    seg.classList.toggle('is-current', seg.getAttribute('data-zone-seg') === activeZone);
  });

  // 2. Exact 3-State Safe-Minimum Pill
  if (els.btnSnapSafe) {
    els.btnSnapSafe.hidden = false;
    const diffRaw = widthMm - safeW;
    els.btnSnapSafe.classList.remove('is-needed', 'is-at-min', 'is-safe');

    if (hasVisualDefects || diffRaw < -0.5) {
      els.btnSnapSafe.classList.add('is-needed');
      els.btnSnapSafe.textContent = `✨ Snap to Smallest Safe Size (${safeW} mm / ${safeIn}")`;
    } else if (Math.abs(diffRaw) <= 0.5) {
      els.btnSnapSafe.classList.add('is-at-min');
      els.btnSnapSafe.textContent = `🎯 At Perfect Safe Minimum (${safeW} mm / ${safeIn}") — Smallest Clean Size!`;
    } else {
      const diffMm = Math.max(1, Math.round(diffRaw));
      els.btnSnapSafe.classList.add('is-safe');
      els.btnSnapSafe.textContent = `✅ Plenty of Margin (+${diffMm} mm) — Tap to Test ${safeW} mm Minimum`;
    }
  }

  // 3. Optional Medium-Low Resolution Info Pill (450-799 px)
  if (els.uploadTrapsBox) {
    if (data.traps && data.traps.isMediumLowRes) {
      els.uploadTrapsBox.hidden = false;
      els.uploadTrapsBox.innerHTML = `
        <div class="info-pill info-pill-warn">
          <button type="button" class="info-pill-btn" aria-expanded="false">⚠️ Medium-Low Pixel Resolution (${state.srcWidth}×${state.srcHeight} px) ⓘ</button>
          <div class="info-popover" role="tooltip">At ${state.srcWidth}×${state.srcHeight} px, fine edges may look slightly soft if scaled very large. <strong>Pixel2Path Studio</strong> smooths curves automatically.</div>
        </div>`;
    } else {
      els.uploadTrapsBox.hidden = true;
      els.uploadTrapsBox.innerHTML = '';
    }
  }

  // 4. Card 2: Smart 2-Tone Material OR 3-4 Color Spool Preview
  if (els.spoolCard) {
    els.spoolCard.hidden = !hasSpoolPreview;
    if (hasSpoolPreview) {
      renderSpoolPillsUI();
      const fitInfo = computeBedFitBadge(widthMm, heightMm, isMultiColorFlat);
      if (els.bedFitBadge) {
        els.bedFitBadge.textContent = fitInfo.text;
        els.bedFitBadge.classList.toggle('is-multi', !fitInfo.ok);
      }
      const showBlobWarn = Boolean(isMultiColorFlat && data.hasTouchingSameBrightness);
      if (els.colorBlobPillWrap) els.colorBlobPillWrap.hidden = !showBlobWarn;
      if (els.card2InfoRow) els.card2InfoRow.hidden = !showBlobWarn;
    }
  }

  // 5. Card 3: Dedicated 3D Giant Wall-Sign & LED Calculator (Strictly 3D 0.4/0.2mm > Bed)
  if (els.wallSignCard) {
    const showWallCard = allowWall && tilePlan.active;
    els.wallSignCard.hidden = !showWallCard;
    if (showWallCard) {
      els.diyTilesVal.textContent = `${tilePlan.cols} × ${tilePlan.rows} = ${tilePlan.total} tiles (${tilePlan.tileW} × ${tilePlan.tileH} mm each)`;
      els.diyClipsVal.textContent = `${tilePlan.clips} hidden seam clips + 4 wall stand-offs`;
      els.diyLedVal.textContent = `${tilePlan.ledMeters} m (${tilePlan.ledFeet} ft) around the back perimeter`;
    }
  }
  drawPuzzleGridOverlay(tilePlan, true);
}

function selectMachine(machineId) {
  if (!MACHINE_META[machineId]) return;
  state.machineId = machineId;

  document.querySelectorAll('[data-machine]').forEach((btn) => {
    const active = btn.getAttribute('data-machine') === machineId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  if (els.printerHelperBar) {
    els.printerHelperBar.hidden = (machineId !== '3d');
  }

  syncMachineModeVisibility();
  if (state.isCadMode && state.cadReport) {
    renderCadCockpitUI();
    return;
  }
  scheduleSizeEvaluation();
}

function toggleSpoolSolo(idx) {
  if (idx < 0 || idx >= state.swatches.length) {
    state.highlightedSpool = -1;
  } else {
    state.highlightedSpool = (state.highlightedSpool === idx) ? -1 : idx;
    state.viewMode = 'mockup';
  }
  syncViewModeChrome();
  renderLeftStageCanvas();
  renderSpoolPillsUI();
  scrollColorCardIntoViewIfNeeded();
}

function applySpoolRecolor(idx, newHex) {
  const sw = state.swatches[idx];
  if (!sw || !newHex) return;
  const hadCustomBefore = state.swatches.some((s) => s.isCustom);
  const rgb = hexToRgb(newHex);
  const otherNames = new Set(state.swatches.filter((_, i) => i !== idx).map((s) => s.name));
  sw.hex = newHex.toUpperCase();
  sw.r = rgb.r;
  sw.g = rgb.g;
  sw.b = rgb.b;
  sw.name = closestSpoolName(rgb.r, rgb.g, rgb.b, otherNames);
  sw.isCustom = (sw.hex.toUpperCase() !== sw.origHex.toUpperCase());

  if (!hadCustomBefore && sw.isCustom) {
    state.downloadColorChoice = 'custom';
  }

  state.viewMode = 'mockup';
  syncViewModeChrome();
  renderLeftStageCanvas();
  renderSpoolPillsUI();
  scrollColorCardIntoViewIfNeeded();
}

async function triggerResizedPngDownload() {
  if (!state.hasImage || !state.latestAnalysis) return;
  const data = state.latestAnalysis;
  const xrayCompatible = Boolean(data.xrayCompatible);
  const widthMm = state.widthMm;
  const heightMm = widthMm * state.aspectRatio;
  const hasCustom = xrayCompatible && state.swatches.some((s) => s.isCustom);
  const useCustomColors = Boolean(hasCustom && state.downloadColorChoice === 'custom');

  const res = await exportBorderlessResizedPng({
    sourceImg: state.sourceImg,
    fallbackCanvas: els.origCanvas,
    widthMm,
    heightMm,
    imageLabel: state.imageLabel,
    useCustomColors,
    colorMode: state.colorMode,
    swatches: state.swatches,
    bgRgb: data.bgRgb,
    invert: state.invert
  });

  if (res) {
    showToast(`⬇️ Downloaded borderless .PNG (${Math.round(widthMm)} × ${Math.round(heightMm)} mm · ${res.outPxW}×${res.outPxH} px)!`);
  }
}

function triggerSummaryCardDownload() {
  if (!state.hasImage) return;
  if (state.isCadMode && state.cadReport && state.cadReport.valid) {
    const rep = state.cadReport;
    const mult = state.cadPreviewMultiplier || 1.0;
    const sx = Math.max(1, (rep.spanXyzMm[0] || 50) * mult);
    const sy = Math.max(1, (rep.spanXyzMm[1] || 50) * mult);
    const drift = detectCadScaleDrift(rep, mult);
    const ok = Boolean(rep.isManifoldClosed && !rep.floatingAboveBed && !drift.driftDetected);
    const badgeTxt = ok
      ? `${rep.format.toUpperCase()} Watertight · ${sx.toFixed(1)} × ${sy.toFixed(1)} mm`
      : (drift.driftDetected ? drift.headline : `Check ${rep.format.toUpperCase()} Topology`);
    const cadSwatches = (rep.hexColors || []).slice(0, 4).map((hx, idx) => ({
      hex: hx,
      name: `Spool ${idx + 1}`
    }));
    exportXRaySummaryCardPng({
      origCanvas: els.origCanvas,
      xrayCanvas: els.xrayCanvas,
      xrayCompatible: true,
      imageLabel: state.imageLabel || rep.filename,
      machineLabel: `${rep.format.toUpperCase()} Pre-CAD X-Ray`,
      widthMm: sx,
      heightMm: sy,
      safeWidthMm: sx,
      statusBadgeText: badgeTxt,
      statusColor: ok ? '#22C55E' : '#FACC15',
      swatches: cadSwatches
    });
    showToast('📊 Saved Pre-CAD X-Ray Summary Card (.PNG)!');
    return;
  }
  if (!state.latestAnalysis) return;
  const data = state.latestAnalysis;
  const xrayCompatible = Boolean(data.xrayCompatible);
  const widthMm = state.widthMm;
  const heightMm = widthMm * state.aspectRatio;
  const bedMm = getActiveBedMm();
  const isMultiColor = state.colorMode === 'multi_color' && state.swatches.length >= 2;
  const tileInfo = computeTilePlan(widthMm, heightMm, bedMm, supportsMultiTileWall() && isMultiColor);

  let statusBadgeText = 'Crisp & Ready to Make';
  let statusColor = '#22C55E';

  if (!xrayCompatible) {
    statusBadgeText = (data.gateReasons && data.gateReasons[0])
      ? `Pre-Flight Gate: ${data.gateReasons[0].badge}`
      : 'Needs Cleanup Before Cutting';
    statusColor = '#FB923C';
  } else if (tileInfo.active) {
    statusBadgeText = `3D Multi-Tile Wall Sign (${tileInfo.cols}×${tileInfo.rows} Tiles)`;
    statusColor = '#22D3EE';
  } else if ((data.thinPixels || 0) > 0 || (data.tightGapPixels || 0) > 0 || (widthMm < data.safeWidthMm - 0.5 && data.needsSnap)) {
    statusBadgeText = `Needs ${Math.round(data.safeWidthMm)}mm+ for Fine Lines`;
    statusColor = '#FACC15';
  }

  exportXRaySummaryCardPng({
    origCanvas: els.origCanvas,
    xrayCanvas: els.xrayCanvas,
    xrayCompatible,
    imageLabel: state.imageLabel,
    machineLabel: getActiveToleranceSpec().fullLabel,
    widthMm,
    heightMm,
    safeWidthMm: data.safeWidthMm,
    statusBadgeText,
    statusColor,
    swatches: state.swatches
  });
  showToast('📊 Saved X-Ray Summary Card (.PNG)!');
}

function bindEvents() {
  // Step 1: 5 Machine Selector Cards
  document.querySelectorAll('[data-machine]').forEach((btn) => {
    btn.addEventListener('click', () => selectMachine(btn.getAttribute('data-machine')));
  });

  // 3D Printer Nozzle / Cutter Chips
  document.querySelectorAll('[data-printer-mode]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.printerMode = chip.getAttribute('data-printer-mode');
      document.querySelectorAll('[data-printer-mode]').forEach((c) => {
        const act = c === chip;
        c.classList.toggle('is-active', act);
        c.setAttribute('aria-pressed', String(act));
      });
      syncMachineModeVisibility();
      scheduleSizeEvaluation();
    });
  });

  // 3D Printer Bed Size Chips
  document.querySelectorAll('[data-bed-mm]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.printerBedMm = Number(chip.getAttribute('data-bed-mm')) || 256;
      document.querySelectorAll('[data-bed-mm]').forEach((c) => {
        const act = c === chip;
        c.classList.toggle('is-active', act);
        c.setAttribute('aria-pressed', String(act));
      });
      scheduleSizeEvaluation();
    });
  });

  // 3 Starter Sample Pills (Before & After Upload)
  document.querySelectorAll('[data-starter-pill]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const which = btn.getAttribute('data-starter-pill');
      document.body.setAttribute('data-busy', '1');
      try {
        if (which === 'holly' || which === 'emblem') {
          const demo = await loadHollyEmblemImage();
          await ingestImageElement(demo.img, demo.label, demo.demoId, demo.defaultWidthMm);
        } else if (which === 'cocoa') {
          const demo = await createCocoaStickerImage();
          await ingestImageElement(demo.img, demo.label, demo.demoId, demo.defaultWidthMm);
        } else if (which === 'dog') {
          const demo = await loadDogDemoImage();
          await ingestImageElement(demo.img, demo.label, demo.demoId, demo.defaultWidthMm);
        }
      } catch (_) {
        document.body.setAttribute('data-busy', '0');
        showToast('Could not load starter sample. Please try again.');
      }
    });
  });

  // 2 Stadium-Pill View Buttons (🔬 Thickness X-Ray | 🎨 2-Tone / N-Color Mockup & Palette →)
  if (els.btnViewXray) {
    els.btnViewXray.addEventListener('click', () => setViewMode('xray', false));
  }
  if (els.btnViewMockup) {
    els.btnViewMockup.addEventListener('click', () => setViewMode('mockup', true));
  }
  if (els.btnCard2CanvasToggle) {
    els.btnCard2CanvasToggle.addEventListener('click', () => {
      setViewMode(state.viewMode === 'mockup' ? 'xray' : 'mockup', true);
    });
  }

  // Raw B&W Threshold Override inside Advanced Settings
  if (els.rawBwToggle) {
    els.rawBwToggle.addEventListener('change', () => {
      state.showRawBwOverride = Boolean(els.rawBwToggle.checked);
      renderLeftStageCanvas();
    });
  }

  // Dropzone & File Input
  if (els.dropzoneCard && els.fileInput) {
    els.dropzoneCard.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      els.fileInput.click();
    });
    els.dropzoneCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener('change', () => {
      if (els.fileInput.files && els.fileInput.files[0]) {
        handleFileObject(els.fileInput.files[0]);
        els.fileInput.value = '';
      }
    });
  }
  if (els.btnResetImage && els.fileInput) {
    els.btnResetImage.addEventListener('click', () => els.fileInput.click());
  }

  // Global Drag & Drop + Ctrl+V Paste
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (els.dropzoneCard) els.dropzoneCard.classList.add('is-dragover');
    if (els.leftPreviewCol) els.leftPreviewCol.classList.add('is-dragover');
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) {
      if (els.dropzoneCard) els.dropzoneCard.classList.remove('is-dragover');
      if (els.leftPreviewCol) els.leftPreviewCol.classList.remove('is-dragover');
    }
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (els.dropzoneCard) els.dropzoneCard.classList.remove('is-dragover');
    if (els.leftPreviewCol) els.leftPreviewCol.classList.remove('is-dragover');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFileObject(f);
  });
  window.addEventListener('paste', (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          handleFileObject(file);
          showToast('📋 Pasted image from clipboard!');
          break;
        }
      }
    }
  });

  // Wipe Stage Dragging: Pointer Events + touch-action:none on 46x46px handle
  if (els.wipeViewport && els.wipeKnob) {
    let draggingWipe = false;
    let activePointerId = null;

    const updateFromClientX = (clientX) => {
      if (els.wipeDivider && els.wipeDivider.hidden) return;
      const rect = els.wipeViewport.getBoundingClientRect();
      if (!rect.width) return;
      setWipePercent(((clientX - rect.left) / rect.width) * 100);
    };

    els.wipeKnob.addEventListener('pointerdown', (e) => {
      if (els.wipeDivider && els.wipeDivider.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      draggingWipe = true;
      activePointerId = e.pointerId;
      try { els.wipeKnob.setPointerCapture(e.pointerId); } catch (_) {}
      updateFromClientX(e.clientX);
    });

    els.wipeKnob.addEventListener('pointermove', (e) => {
      if (!draggingWipe || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      e.preventDefault();
      updateFromClientX(e.clientX);
    });

    const stopKnobDrag = (e) => {
      if (activePointerId !== null && e && e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      draggingWipe = false;
      activePointerId = null;
    };
    els.wipeKnob.addEventListener('pointerup', stopKnobDrag);
    els.wipeKnob.addEventListener('pointercancel', stopKnobDrag);

    els.wipeKnob.addEventListener('touchstart', (e) => {
      if (els.wipeDivider && els.wipeDivider.hidden) return;
      if (e.touches && e.touches[0]) {
        e.preventDefault();
        draggingWipe = true;
        updateFromClientX(e.touches[0].clientX);
      }
    }, { passive: false });

    els.wipeKnob.addEventListener('touchmove', (e) => {
      if (!draggingWipe || !e.touches || !e.touches[0]) return;
      e.preventDefault();
      updateFromClientX(e.touches[0].clientX);
    }, { passive: false });

    els.wipeKnob.addEventListener('touchend', () => { draggingWipe = false; });

    els.wipeViewport.addEventListener('pointerdown', (e) => {
      if (e.target === els.wipeKnob || els.wipeKnob.contains(e.target)) return;
      if (e.pointerType && e.pointerType !== 'mouse') return;
      if (els.wipeDivider && els.wipeDivider.hidden) return;
      draggingWipe = true;
      activePointerId = e.pointerId;
      try { els.wipeViewport.setPointerCapture(e.pointerId); } catch (_) {}
      updateFromClientX(e.clientX);
    });

    els.wipeViewport.addEventListener('pointermove', (e) => {
      if (!draggingWipe || e.pointerType !== 'mouse') return;
      updateFromClientX(e.clientX);
    });
    els.wipeViewport.addEventListener('pointerup', stopKnobDrag);
    els.wipeViewport.addEventListener('pointercancel', stopKnobDrag);

    els.wipeKnob.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); setWipePercent(state.wipePct - 5); }
      if (e.key === 'ArrowRight') { e.preventDefault(); setWipePercent(state.wipePct + 5); }
    });
  }

  // Unit Toggle
  if (els.unitMmBtn && els.unitInBtn) {
    els.unitMmBtn.addEventListener('click', () => {
      state.unit = 'mm';
      syncDimensionInputsFromMm();
      renderCockpitUI();
    });
    els.unitInBtn.addEventListener('click', () => {
      state.unit = 'in';
      syncDimensionInputsFromMm();
      renderCockpitUI();
    });
  }

  // Width / Height / Slider
  if (els.widthInput) {
    els.widthInput.addEventListener('input', () => {
      const raw = parseFloat(els.widthInput.value);
      if (!Number.isFinite(raw) || raw <= 0) return;
      const mm = state.unit === 'in' ? raw * MM_PER_INCH : raw;
      state.widthMm = Math.max(MIN_MM, Math.min(getInputMaxMm(), mm));
      if (els.heightInput) els.heightInput.value = String(formatUnitVal(state.widthMm * state.aspectRatio));
      if (els.sizeSlider) els.sizeSlider.value = String(mmToSliderPos(state.widthMm));
      updateStep3SizeAndStudioLinks();
      updateXRayThresholdCaption();
      scheduleSizeEvaluation();
    });
    els.widthInput.addEventListener('change', () => syncDimensionInputsFromMm());
  }

  if (els.heightInput) {
    els.heightInput.addEventListener('input', () => {
      const raw = parseFloat(els.heightInput.value);
      if (!Number.isFinite(raw) || raw <= 0) return;
      const hMm = state.unit === 'in' ? raw * MM_PER_INCH : raw;
      const wMm = hMm / Math.max(0.05, state.aspectRatio);
      state.widthMm = Math.max(MIN_MM, Math.min(getInputMaxMm(), wMm));
      if (els.widthInput) els.widthInput.value = String(formatUnitVal(state.widthMm));
      if (els.sizeSlider) els.sizeSlider.value = String(mmToSliderPos(state.widthMm));
      updateStep3SizeAndStudioLinks();
      updateXRayThresholdCaption();
      scheduleSizeEvaluation();
    });
    els.heightInput.addEventListener('change', () => syncDimensionInputsFromMm());
  }

  if (els.sizeSlider) {
    els.sizeSlider.addEventListener('input', () => {
      setPlannedWidthMm(sliderPosToMm(Number(els.sizeSlider.value)), false);
    });
  }

  // Preset Size Pills
  document.querySelectorAll('[data-size-mm]').forEach((pill) => {
    pill.addEventListener('click', () => {
      const targetMm = Number(pill.getAttribute('data-size-mm')) || 50;
      const autoMode = pill.getAttribute('data-auto-mode');
      if (autoMode === 'clay' && state.machineId === '3d') {
        state.printerMode = 'clay';
        document.querySelectorAll('[data-printer-mode]').forEach((c) => {
          const act = c.getAttribute('data-printer-mode') === 'clay';
          c.classList.toggle('is-active', act);
          c.setAttribute('aria-pressed', String(act));
        });
        syncMachineModeVisibility();
      }
      setPlannedWidthMm(targetMm, false);
    });
  });

  // Safe Minimum Snap Pill
  if (els.btnSnapSafe) {
    els.btnSnapSafe.addEventListener('click', () => {
      if (state.latestAnalysis && state.latestAnalysis.safeWidthMm) {
        const safeW = Math.min(getSliderMaxMm(), Math.round(state.latestAnalysis.safeWidthMm));
        setPlannedWidthMm(safeW, false);
        showToast(`🎯 Set to exact safe minimum (${safeW} mm)!`);
      }
    });
  }

  // Machine Compare Strip inside Advanced Settings
  if (els.machineCompatStrip) {
    els.machineCompatStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-switch-machine]');
      if (btn) selectMachine(btn.getAttribute('data-switch-machine'));
    });
  }

  // Interactive 2-Tone & Multi-Color Swatch Pills -> Color Mockup + Solo / Recolor / Copy #HEX
  if (els.spoolSwatchesGrid) {
    els.spoolSwatchesGrid.addEventListener('click', async (e) => {
      const copyBtn = e.target.closest('[data-copy-hex]');
      if (copyBtn) {
        e.stopPropagation();
        const hex = copyBtn.getAttribute('data-copy-hex');
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(hex);
          }
        } catch (_) {}
        showToast(`📋 Copied ${hex} to clipboard!`);
        return;
      }

      if (e.target.closest('.spool-color-dot')) {
        e.stopPropagation();
        setViewMode('mockup', true);
        return;
      }

      const spotBtn = e.target.closest('[data-spot-idx]');
      if (spotBtn) {
        e.stopPropagation();
        toggleSpoolSolo(Number(spotBtn.getAttribute('data-spot-idx')));
        return;
      }

      const pill = e.target.closest('[data-spool-idx]');
      if (pill) {
        toggleSpoolSolo(Number(pill.getAttribute('data-spool-idx')));
      }
    });

    els.spoolSwatchesGrid.addEventListener('keydown', (e) => {
      if (e.target.matches('input, button')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        const pill = e.target.closest('[data-spool-idx]');
        if (pill) {
          e.preventDefault();
          toggleSpoolSolo(Number(pill.getAttribute('data-spool-idx')));
        }
      }
    });

    const handleColorChange = (e) => {
      const input = e.target.closest('[data-color-idx]');
      if (!input) return;
      applySpoolRecolor(Number(input.getAttribute('data-color-idx')), input.value);
    };
    els.spoolSwatchesGrid.addEventListener('input', handleColorChange);
    els.spoolSwatchesGrid.addEventListener('change', handleColorChange);
  }

  if (els.btnResetColors) {
    els.btnResetColors.addEventListener('click', () => {
      resetAllSpoolColors();
    });
  }

  if (els.btnShowAllColors) {
    els.btnShowAllColors.addEventListener('click', () => {
      state.highlightedSpool = -1;
      setViewMode('mockup');
      renderSpoolPillsUI();
    });
  }

  // Info Pills (ⓘ Popovers)
  document.addEventListener('mouseover', (e) => {
    const pill = e.target.closest('.info-pill');
    if (pill) clampInfoPopover(pill);
  });
  document.addEventListener('focusin', (e) => {
    const pill = e.target.closest('.info-pill');
    if (pill) clampInfoPopover(pill);
  });
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.info-pill-btn');
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      const pill = btn.closest('.info-pill');
      const willOpen = !pill.classList.contains('is-open');
      closeAllInfoPopovers(pill);
      pill.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) clampInfoPopover(pill);
      return;
    }
    if (!e.target.closest('.info-popover')) closeAllInfoPopovers();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllInfoPopovers();
  });

  // Advanced Settings: Contrast, Polarity & Manual Threshold
  if (els.invertToggle) {
    els.invertToggle.addEventListener('change', () => {
      state.invert = Boolean(els.invertToggle.checked);
      sendFullAnalysis();
    });
  }
  if (els.contrastSlider) {
    els.contrastSlider.addEventListener('input', () => {
      state.contrastOffset = Number(els.contrastSlider.value) || 0;
      if (els.contrastValLabel) {
        els.contrastValLabel.textContent = state.contrastOffset === 0
          ? 'Auto (0)'
          : (state.contrastOffset > 0 ? `+${state.contrastOffset}` : String(state.contrastOffset));
      }
      sendFullAnalysis();
    });
  }
  if (els.btnResetContrast) {
    els.btnResetContrast.addEventListener('click', () => {
      state.invert = false;
      state.contrastOffset = 0;
      if (els.invertToggle) els.invertToggle.checked = false;
      if (els.contrastSlider) els.contrastSlider.value = '0';
      if (els.contrastValLabel) els.contrastValLabel.textContent = 'Auto (0)';
      sendFullAnalysis();
    });
  }

  // Step 3 PNG Download Buttons + Custom Color Selector + X-Ray Summary Card
  document.querySelectorAll('[data-dl-colors]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.downloadColorChoice = chip.getAttribute('data-dl-colors') === 'original' ? 'original' : 'custom';
      syncDownloadColorChoiceUI();
    });
  });

  if (els.btnSaveCheckCard) {
    els.btnSaveCheckCard.addEventListener('click', triggerResizedPngDownload);
  }
  if (els.btnSaveSummaryCard) {
    els.btnSaveSummaryCard.addEventListener('click', triggerSummaryCardDownload);
  }

  // CAD Unit Scale Preview Multiplier Pills (1x, x25.4, x10, x1000, /25.4)
  document.querySelectorAll('[data-cad-mult]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = parseFloat(btn.getAttribute('data-cad-mult')) || 1.0;
      state.cadPreviewMultiplier = m;
      if (state.isCadMode && state.cadReport) {
        renderCadCockpitUI();
      }
    });
  });

  // Mobile Sticky Bottom Bar Jump to Step 3
  if (els.mobileJumpStep3Btn && els.step3Card) {
    els.mobileJumpStep3Btn.addEventListener('click', () => {
      els.step3Card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  [
    'printerHelperBar', 'printerBedGroup', 'uploadStage', 'dropzoneCard', 'fileInput',
    'cockpitWrap', 'cockpitGrid', 'leftPreviewCol', 'origCanvas', 'xrayCanvas', 'puzzleOverlayCanvas',
    'wipeViewport', 'wipeDivider', 'wipeKnob', 'xrayThresholdCaption', 'xrayLegend',
    'stageTagLeft', 'stageTagRight', 'gateStageBadge',
    'viewToggleBar', 'btnViewXray', 'btnViewMockup',
    'btnResetImage', 'activeFileBadge',
    'cadXrayCard', 'cadCardHeading', 'cadFormatPill', 'cadTopologyBanner', 'cadMetricsList',
    'cadScaleDriftBox', 'cadDriftHeadline', 'cadDriftExplanation', 'cadMachineCompatStrip',
    'rasterSizeCard',
    'unitMmBtn', 'unitInBtn', 'widthInput', 'heightInput', 'sizeSlider',
    'sliderTickMid', 'sliderTickBed', 'sliderTickEnd', 'giantWallPresetBtn', 'fourthZoneSeg',
    'compatibleCheckBody', 'trafficPin', 'trafficPinLabel', 'sizeVerdictText', 'btnSnapSafe',
    'gateDiagnosisBox', 'gateStatusHeadline', 'gateMessageText',
    'advancedSettingsDrawer', 'advancedSettingsSummary', 'machineCompatStrip',
    'uploadTrapsBox', 'invertToggle', 'contrastSlider', 'contrastValLabel', 'btnResetContrast',
    'rawBwOverrideWrap', 'rawBwToggle',
    'colorPreviewCard', 'spoolCardHeading', 'spoolHelperHint', 'spoolSwatchesGrid',
    'btnCard2CanvasToggle', 'mockupActiveBadge',
    'btnResetColors', 'btnShowAllColors', 'bedFitBadge',
    'card2InfoRow', 'colorBlobPillWrap',
    'wallSignCard', 'diyTilesVal', 'diyClipsVal', 'diyLedVal',
    'step3Card', 'step3BannerTitle', 'step3HelperNote', 'downloadColorChoiceRow', 'chipDlOriginal', 'chipDlCustom',
    'primaryStudioCta', 'btnSaveCheckCard', 'btnSaveSummaryCard', 'step3SizeSpan',
    'mobileStickyBar', 'mobileStickyDot', 'mobileStickyStatus', 'mobileJumpStep3Btn', 'toast'
  ].forEach((id) => {
    els[id] = $(id);
  });
  els.spoolCard = els.colorPreviewCard;

  initWorker();
  bindEvents();
  syncMachineModeVisibility();
});
