/* ==========================================================================
 * Pixel2Path Studio — Browser-Local Reversed-Logic Pre-Flight Gate & X-Ray Worker
 * 1) Audits whether the uploaded image is Browser X-Ray Compatible (clean flat
 *    emblem, crisp text, silhouette, or solid 2-4 color sticker/logo) vs.
 *    Needs Studio Pre-Conditioning (camera photo, busy background, fake PNG
 *    checkerboard / shadowed paper, or blurry < 450x350 px).
 * 2) When xrayCompatible === true: runs exact 2D distance field + medial ridge
 *    thickness propagation + perceptual ΔE < 16 solid-color merging.
 * ========================================================================== */

'use strict';

const MACHINE_PROFILES = {
  '3d_nozzle04': { id: '3d',      label: '3D Print (0.4mm)', minWallMm: 0.45, minGapMm: 0.52, defaultBedMm: 256 },
  '3d_nozzle02': { id: '3d',      label: '3D Print (0.2mm)', minWallMm: 0.24, minGapMm: 0.30, defaultBedMm: 256 },
  '3d_clay':     { id: '3d',      label: 'Clay Cutter',      minWallMm: 0.42, minGapMm: 0.70, defaultBedMm: 150 },
  'laser':       { id: 'laser',   label: 'Laser',            minWallMm: 0.12, minGapMm: 0.35, defaultBedMm: 350 },
  'vinyl':       { id: 'vinyl',   label: 'Vinyl',            minWallMm: 0.75, minGapMm: 0.75, defaultBedMm: 300 },
  'clicker':     { id: 'clicker', label: 'Clicker Die',      minWallMm: 0.71, minGapMm: 0.85, defaultBedMm: 198 },
  'cnc':         { id: 'cnc',     label: 'CNC / Brass',      minWallMm: 0.38, minGapMm: 0.44, defaultBedMm: 220 }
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

const INF = 1e12;
const HIST_BINS = 128;

let cachedState = null;

function rgbToHex(r, g, b) {
  const to2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return ('#' + to2(r) + to2(g) + to2(b)).toUpperCase();
}

/* Internal sRGB -> Perceptual L*a*b* conversion for clean ΔE < 16 cluster merging */
function rgbToLab(r, g, b) {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;
  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  let x = (sr * 0.4124 + sg * 0.3576 + sb * 0.1805) / 0.95047;
  let y = (sr * 0.2126 + sg * 0.7152 + sb * 0.0722) / 1.00000;
  let z = (sr * 0.0193 + sg * 0.1192 + sb * 0.9505) / 1.08883;

  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : (7.787 * t) + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return {
    L: (116 * fy) - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz)
  };
}

function deltaE76(lab1, lab2) {
  const dL = lab1.L - lab2.L;
  const da = lab1.a - lab2.a;
  const db = lab1.b - lab2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

const NAMED_SPOOLS_LAB = NAMED_SPOOLS.map((s) => ({
  ...s,
  lab: rgbToLab(s.r, s.g, s.b)
}));

function assignUniqueSpoolName(r, g, b, usedNames) {
  const targetLab = rgbToLab(r, g, b);
  const ranked = NAMED_SPOOLS_LAB
    .map((s) => ({ name: s.name, d: deltaE76(targetLab, s.lab) }))
    .sort((a, b2) => a.d - b2.d);

  for (let i = 0; i < ranked.length; i++) {
    if (!usedNames.has(ranked[i].name)) {
      usedNames.add(ranked[i].name);
      return ranked[i].name;
    }
  }
  return ranked[0].name;
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const rMean = (r1 + r2) * 0.5;
  return (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
}

/* Exact 1D Squared Distance Transform */
function edt1d(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function computeEDT2D(mask, w, h, padOpenBorder = false) {
  if (padOpenBorder) {
    const pad = 24;
    const pw = w + pad * 2;
    const ph = h + pad * 2;
    const pMask = new Uint8Array(pw * ph);
    pMask.fill(1);
    for (let y = 0; y < h; y++) {
      const srcRow = y * w;
      const dstRow = (y + pad) * pw + pad;
      for (let x = 0; x < w; x++) {
        pMask[dstRow + x] = mask[srcRow + x];
      }
    }
    const pEdt = computeEDT2D(pMask, pw, ph, false);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const dstRow = y * w;
      const srcRow = (y + pad) * pw + pad;
      for (let x = 0; x < w; x++) {
        out[dstRow + x] = pEdt[srcRow + x];
      }
    }
    return out;
  }

  const n = w * h;
  const grid = new Float32Array(n);
  for (let i = 0; i < n; i++) grid[i] = mask[i] ? INF : 0;

  const maxDim = Math.max(w, h);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) f[x] = grid[rowOff + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) {
      grid[rowOff + x] = d[x] > 0 ? Math.sqrt(d[x]) : 0;
    }
  }
  return grid;
}

/* Exact Union of Euclidean Discs: max(2 * edt[c]) over all c in mask with ||p - c|| <= edt[c] */
function computeExactBallDiameter(edt, mask, w, h, capR = 24) {
  const n = w * h;
  const ballDiam = new Float32Array(n);
  const maxIntR = Math.ceil(capR) + 1;

  const diskOffsets = new Array(maxIntR + 1);
  for (let r = 0; r <= maxIntR; r++) {
    const pts = [];
    const r2 = (r + 0.25) * (r + 0.25);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r2) {
          pts.push(dx, dy, Math.sqrt(dx * dx + dy * dy));
        }
      }
    }
    diskOffsets[r] = pts;
  }

  const numBuckets = maxIntR * 4 + 4;
  const buckets = new Array(numBuckets);
  for (let b = 0; b < numBuckets; b++) buckets[b] = [];

  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const r = edt[i];
    if (r <= 0) continue;
    const x = i % w;
    const y = (i - x) / w;

    if (r >= capR) {
      ballDiam[i] = capR * 2;
      if (
        (x > 0 && edt[i - 1] < capR) ||
        (x < w - 1 && edt[i + 1] < capR) ||
        (y > 0 && edt[i - w] < capR) ||
        (y < h - 1 && edt[i + w] < capR)
      ) {
        buckets[numBuckets - 1].push(i);
      }
      continue;
    }

    // Triangle inequality: skip centers strictly enclosed by an adjacent 4-neighbor's disc
    if (
      (x > 0 && edt[i - 1] >= r + 0.99) ||
      (x < w - 1 && edt[i + 1] >= r + 0.99) ||
      (y > 0 && edt[i - w] >= r + 0.99) ||
      (y < h - 1 && edt[i + w] >= r + 0.99)
    ) {
      continue;
    }
    const b = Math.min(numBuckets - 2, Math.max(0, Math.round(r * 4)));
    buckets[b].push(i);
  }

  for (let b = numBuckets - 1; b >= 0; b--) {
    const list = buckets[b];
    for (let k = 0; k < list.length; k++) {
      const idx = list[k];
      const rawR = Math.min(capR, edt[idx]);
      const diam = rawR * 2;
      const cx = idx % w;
      const cy = (idx - cx) / w;
      const ir = Math.min(maxIntR, Math.ceil(rawR));
      const pts = diskOffsets[ir];
      const rLimit = rawR + 0.15;
      for (let p = 0; p < pts.length; p += 3) {
        if (pts[p + 2] > rLimit) continue;
        const nx = cx + pts[p];
        const ny = cy + pts[p + 1];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (mask[nIdx] && diam > ballDiam[nIdx]) ballDiam[nIdx] = diam;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (mask[i] && ballDiam[i] === 0) ballDiam[i] = edt[i] * 2;
  }
  return ballDiam;
}

/* Reconstructs compliant Euclidean-disc core + 1.35 * minMm corner/taper-tip reach
 * (clearing supported sharp tips & < 4px JPEG noise while keeping real thin strokes, necks & tight grooves) */
function buildTipReconstructedDefectMask(domainMask, ballArr, w, h, reqPx) {
  const n = w * h;
  const safe = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (domainMask[i] && ballArr[i] >= reqPx) safe[i] = 1;
  }

  const visited = new Uint8Array(n);
  const defect = new Uint8Array(n);
  const q = new Int32Array(n);
  const distFromSafe = new Float32Array(n);
  distFromSafe.fill(-1);

  const tipReachPx = 1.35 * reqPx + 0.75;
  let dHead = 0;
  let dTail = 0;

  for (let i = 0; i < n; i++) {
    if (!domainMask[i] || safe[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    let bestStart = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (safe[ni]) {
          const step = (dx !== 0 && dy !== 0) ? 1.4142 : 1.0;
          const surplus = Math.min(0.85, Math.max(0, (ballArr[ni] - reqPx) * 0.5));
          const sDist = Math.max(0.15, step - surplus);
          if (sDist < bestStart) bestStart = sDist;
        }
      }
    }
    if (bestStart < Infinity) {
      distFromSafe[i] = bestStart;
      q[dTail++] = i;
    }
  }

  while (dHead < dTail) {
    const cur = q[dHead++];
    const curD = distFromSafe[cur];
    if (curD >= tipReachPx + 1) continue;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (!domainMask[ni] || safe[ni]) continue;
        const step = (dx !== 0 && dy !== 0) ? 1.4142 : 1.0;
        const nd = curD + step;
        if (distFromSafe[ni] < 0 || nd < distFromSafe[ni]) {
          distFromSafe[ni] = nd;
          q[dTail++] = ni;
        }
      }
    }
  }

  const compBuf = new Int32Array(n);
  const rootPixels = [];
  let defectCount = 0;

  for (let i = 0; i < n; i++) {
    if (!domainMask[i] || safe[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    compBuf[tail++] = i;
    visited[i] = 1;
    let allReached = true;
    rootPixels.length = 0;

    while (head < tail) {
      const cur = compBuf[head++];
      const dVal = distFromSafe[cur];
      if (dVal < 0 || dVal > tipReachPx) allReached = false;
      if (dVal > 0 && dVal <= 1.5) rootPixels.push(cur);

      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = ny * w + nx;
          if (domainMask[ni] && !safe[ni] && !visited[ni]) {
            visited[ni] = 1;
            compBuf[tail++] = ni;
          }
        }
      }
    }

    // Ignore microscopic < 4 px JPEG/grid staircase specks
    if (tail < 4) continue;

    let isSingleSupportedTip = false;
    if (allReached && rootPixels.length > 0) {
      const rVis = new Uint8Array(rootPixels.length);
      const rq = [0];
      rVis[0] = 1;
      let rCount = 1;
      while (rq.length > 0) {
        const ri = rq.pop();
        const p1 = rootPixels[ri];
        const x1 = p1 % w;
        const y1 = (p1 - x1) / w;
        for (let j = 0; j < rootPixels.length; j++) {
          if (rVis[j]) continue;
          const p2 = rootPixels[j];
          const x2 = p2 % w;
          const y2 = (p2 - x2) / w;
          if (Math.abs(x1 - x2) <= 2 && Math.abs(y1 - y2) <= 2) {
            rVis[j] = 1;
            rCount++;
            rq.push(j);
          }
        }
      }
      if (rCount === rootPixels.length) isSingleSupportedTip = true;
    }

    if (!isSingleSupportedTip) {
      for (let k = 0; k < tail; k++) defect[compBuf[k]] = 1;
      defectCount += tail;
    }
  }

  return { mask: defect, count: defectCount };
}

function computeZeroDefectSafeWidths(cleanFg, invFg, fgBall, bgBall, w, h) {
  // Find maximum safe pixel threshold reqPx where 0 defects exist (10-step binary search)
  const findMaxSafeReqPx = (domainMask, ballArr) => {
    let lo = 0.2;
    let hi = 44.0;
    if (buildTipReconstructedDefectMask(domainMask, ballArr, w, h, hi).count === 0) return hi;
    for (let iter = 0; iter < 11; iter++) {
      const mid = (lo + hi) * 0.5;
      if (buildTipReconstructedDefectMask(domainMask, ballArr, w, h, mid).count === 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  const maxSafeWallPx = findMaxSafeReqPx(cleanFg, fgBall);
  const maxSafeGapPx = findMaxSafeReqPx(invFg, bgBall);

  const safeMap = {};
  for (const key of Object.keys(MACHINE_PROFILES)) {
    const prof = MACHINE_PROFILES[key];
    const safeByWall = Math.ceil((prof.minWallMm / Math.max(0.2, maxSafeWallPx)) * w);
    const safeByGap = Math.ceil((prof.minGapMm / Math.max(0.2, maxSafeGapPx)) * w);
    let safeMm = Math.max(15, Math.min(250, Math.max(safeByWall, safeByGap)));

    // Exact integer verification so at widthMm == safeMm, redCount === 0 && yellowCount === 0 is 100% locked!
    while (safeMm < 250) {
      const mmPerPx = safeMm / w;
      const rCnt = buildTipReconstructedDefectMask(cleanFg, fgBall, w, h, prof.minWallMm / mmPerPx).count;
      const yCnt = buildTipReconstructedDefectMask(invFg, bgBall, w, h, prof.minGapMm / mmPerPx).count;
      if (rCnt === 0 && yCnt === 0) break;
      safeMm++;
    }
    safeMap[key] = safeMm;
  }
  return safeMap;
}

function analyzeTopology(fgMask, w, h) {
  const n = w * h;
  const visited = new Uint8Array(n);
  const cleanFg = new Uint8Array(fgMask);
  const queue = new Int32Array(n);

  let islandCount = 0;
  let speckCount = 0;

  for (let i = 0; i < n; i++) {
    if (!fgMask[i] || visited[i]) continue;
    let head = 0, tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = ny * w + nx;
          if (fgMask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }
    if (tail <= 5) {
      speckCount++;
      for (let k = 0; k < tail; k++) cleanFg[queue[k]] = 0;
    } else {
      islandCount++;
    }
  }

  const bgVisited = new Uint8Array(n);
  const exteriorBg = new Uint8Array(n);
  let head = 0, tail = 0;
  const pushBg = (idx) => {
    if (!cleanFg[idx] && !bgVisited[idx]) {
      bgVisited[idx] = 1;
      exteriorBg[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) { pushBg(x); pushBg((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { pushBg(y * w); pushBg(y * w + (w - 1)); }
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;
    if (cx > 0)     pushBg(cur - 1);
    if (cx < w - 1) pushBg(cur + 1);
    if (cy > 0)     pushBg(cur - w);
    if (cy < h - 1) pushBg(cur + w);
  }

  let holeCount = 0;
  for (let i = 0; i < n; i++) {
    if (cleanFg[i] || bgVisited[i]) continue;
    let hHead = 0, hTail = 0;
    queue[hTail++] = i;
    bgVisited[i] = 1;
    while (hHead < hTail) {
      const cur = queue[hHead++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx > 0     && !cleanFg[cur - 1] && !bgVisited[cur - 1]) { bgVisited[cur - 1] = 1; queue[hTail++] = cur - 1; }
      if (cx < w - 1 && !cleanFg[cur + 1] && !bgVisited[cur + 1]) { bgVisited[cur + 1] = 1; queue[hTail++] = cur + 1; }
      if (cy > 0     && !cleanFg[cur - w] && !bgVisited[cur - w]) { bgVisited[cur - w] = 1; queue[hTail++] = cur - w; }
      if (cy < h - 1 && !cleanFg[cur + w] && !bgVisited[cur + w]) { bgVisited[cur + w] = 1; queue[hTail++] = cur + w; }
    }
    if (hTail >= 5) holeCount++;
  }

  return { cleanFg, exteriorBg, islandCount, speckCount, holeCount };
}

/* Detect Fake Checkerboards, Shadowed Paper, Textured Borders & Blurry Pixels */
function detectUploadTraps(rgba, w, h, srcWidth, srcHeight) {
  const maxDim = Math.max(srcWidth, srcHeight);
  const minDim = Math.min(srcWidth, srcHeight);
  // Trap (d): < 450 x 350 px (non-banner: allow wide crisp text banners >= 650px wide if height >= 180px)
  const isTinyBlurry =
    (srcWidth < 450 && srcHeight < 350) ||
    (maxDim < 450 && minDim < 350) ||
    (srcWidth * srcHeight < 157500 && maxDim < 650);
  const isMediumLowRes = !isTinyBlurry && (srcWidth < 800 || srcHeight < 800);

  let opaqueBorder = 0;
  let totalBorder = 0;
  let neutralGrayCount = 0;
  let neutralWhiteCount = 0;
  let altTransitions = 0;
  let prevWasGray = -1;

  const bandX = Math.max(6, Math.round(w * 0.06));
  const bandY = Math.max(6, Math.round(h * 0.06));

  let topLumaSum = 0, topCnt = 0;
  let botLumaSum = 0, botCnt = 0;
  let leftLumaSum = 0, leftCnt = 0;
  let rightLumaSum = 0, rightCnt = 0;

  let borderLumaSum = 0;
  let borderLumaSqSum = 0;
  let borderGradSum = 0;
  let prevBorderLuma = -1;

  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const onBorder = x < bandX || x >= w - bandX || y < bandY || y >= h - bandY;
      if (!onBorder) continue;
      totalBorder++;
      const p = (y * w + x) * 4;
      const a = rgba[p + 3];
      if (a < 240) continue;
      opaqueBorder++;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      borderLumaSum += luma;
      borderLumaSqSum += luma * luma;
      if (prevBorderLuma >= 0) borderGradSum += Math.abs(luma - prevBorderLuma);
      prevBorderLuma = luma;

      if (sat <= 16) {
        if (luma >= 235) {
          neutralWhiteCount++;
          if (prevWasGray === 1) altTransitions++;
          prevWasGray = 0;
        } else if (luma >= 165 && luma <= 226) {
          neutralGrayCount++;
          if (prevWasGray === 0) altTransitions++;
          prevWasGray = 1;
        }
      }

      if (y < bandY) { topLumaSum += luma; topCnt++; }
      if (y >= h - bandY) { botLumaSum += luma; botCnt++; }
      if (x < bandX) { leftLumaSum += luma; leftCnt++; }
      if (x >= w - bandX) { rightLumaSum += luma; rightCnt++; }
    }
  }

  let hasCheckerboard = false;
  let hasPaperShadow = false;
  let borderTextureStd = 0;
  let borderGradMean = 0;

  if (opaqueBorder > 20) {
    const meanL = borderLumaSum / opaqueBorder;
    borderTextureStd = Math.sqrt(Math.max(0, borderLumaSqSum / opaqueBorder - meanL * meanL));
    borderGradMean = borderGradSum / Math.max(1, opaqueBorder - 1);
  }

  if (opaqueBorder > totalBorder * 0.75 && opaqueBorder > 60) {
    const grayShare = neutralGrayCount / opaqueBorder;
    const whiteShare = neutralWhiteCount / opaqueBorder;
    const altRate = altTransitions / opaqueBorder;
    if (grayShare > 0.18 && whiteShare > 0.18 && (grayShare + whiteShare) > 0.68 && altRate > 0.06) {
      hasCheckerboard = true;
    }
    if (!hasCheckerboard && borderGradMean < 12 && topCnt > 10 && botCnt > 10 && leftCnt > 10 && rightCnt > 10) {
      const means = [topLumaSum / topCnt, botLumaSum / botCnt, leftLumaSum / leftCnt, rightLumaSum / rightCnt];
      const maxM = Math.max(...means);
      const minM = Math.min(...means);
      const avgM = (means[0] + means[1] + means[2] + means[3]) * 0.25;
      if (avgM > 115 && avgM < 224 && (maxM - minM) > 26) {
        hasPaperShadow = true;
      }
    }
  }

  return {
    isBlurry: isTinyBlurry,
    isMediumLowRes,
    hasCheckerboard,
    hasPaperShadow,
    borderTextureStd,
    borderGradMean
  };
}

/* Segment Artwork + Audit Photo Shading + Perceptual ΔE < 16 Solid Color Merging */
function segmentAndAnalyzeColors(rgba, w, h, invert, contrastOffset, borderTextureStd, borderGradMean) {
  const n = w * h;
  const lumaArr = new Float32Array(n);
  let transparentCount = 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (rgba[p + 3] < 110) transparentCount++;
    lumaArr[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  const hasRealAlpha = transparentCount > n * 0.08;
  const hasTexturedSceneBorder = !hasRealAlpha && (borderTextureStd > 14 || borderGradMean > 5.5);

  let bgR = 255, bgG = 255, bgB = 255, bgCnt = 0;
  if (!hasRealAlpha) {
    let sr = 0, sg = 0, sb = 0;
    const step = Math.max(1, Math.floor(Math.min(w, h) / 40));
    for (let x = 0; x < w; x += step) {
      const pTop = x * 4, pBot = ((h - 1) * w + x) * 4;
      sr += rgba[pTop] + rgba[pBot];
      sg += rgba[pTop + 1] + rgba[pBot + 1];
      sb += rgba[pTop + 2] + rgba[pBot + 2];
      bgCnt += 2;
    }
    for (let y = 0; y < h; y += step) {
      const pL = (y * w) * 4, pR = (y * w + (w - 1)) * 4;
      sr += rgba[pL] + rgba[pR];
      sg += rgba[pL + 1] + rgba[pR + 1];
      sb += rgba[pL + 2] + rgba[pR + 2];
      bgCnt += 2;
    }
    if (bgCnt > 0) { bgR = sr / bgCnt; bgG = sg / bgCnt; bgB = sb / bgCnt; }
  }
  const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  const hist = new Int32Array(256);
  let activeCount = 0;
  for (let i = 0; i < n; i++) {
    if (hasRealAlpha && rgba[i * 4 + 3] < 110) continue;
    hist[Math.min(255, Math.max(0, Math.round(lumaArr[i])))]++;
    activeCount++;
  }

  let totalSum = 0;
  for (let t = 0; t < 256; t++) totalSum += t * hist[t];
  let sumB = 0, wB = 0, maxVar = -1, autoThresh = 155;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = activeCount - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (totalSum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) { maxVar = between; autoThresh = t; }
  }
  const thresh = Math.min(242, Math.max(18, autoThresh + (contrastOffset || 0)));

  const fgMask = new Uint8Array(n);
  const subjectMask = new Uint8Array(n);
  const darkBackground = !hasRealAlpha && !hasTexturedSceneBorder && bgLuma < 115;

  let subjCount = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = rgba[p + 3];
    if (hasRealAlpha) {
      if (a >= 110) { subjectMask[i] = 1; subjCount++; }
    } else if (hasTexturedSceneBorder) {
      subjectMask[i] = 1;
      subjCount++;
    } else {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const distBg = Math.sqrt(colorDistSq(r, g, b, bgR, bgG, bgB));
      if (distBg > 38 || (darkBackground ? lumaArr[i] > thresh : lumaArr[i] < thresh)) {
        subjectMask[i] = 1;
        subjCount++;
      }
    }
  }

  // 1. Camera Photo / Continuous Shading Audit inside subjectMask
  let smoothGradPixels = 0;
  let interiorSubjPixels = 0;
  const binCounts = new Int32Array(4096);
  const binSumR = new Float64Array(4096);
  const binSumG = new Float64Array(4096);
  const binSumB = new Float64Array(4096);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (!subjectMask[idx]) continue;
      const p = idx * 4;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];

      // Skip anti-aliased transition boundary pixels when building solid color clusters!
      const isInterior =
        subjectMask[idx - 1] && subjectMask[idx + 1] && subjectMask[idx - w] && subjectMask[idx + w];
      if (isInterior) {
        interiorSubjPixels++;
        const gx = Math.abs(lumaArr[idx + 1] - lumaArr[idx - 1]) * 0.5;
        const gy = Math.abs(lumaArr[idx + w] - lumaArr[idx - w]) * 0.5;
        const gMag = Math.max(gx, gy);
        if (gMag >= 1.8 && gMag <= 28.0) smoothGradPixels++;

        // Only accumulate interior flat pixels (low local gradient) for ultra-clean solid color swatches
        if (gMag <= 10.0) {
          const bIdx = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          binCounts[bIdx]++;
          binSumR[bIdx] += r;
          binSumG[bIdx] += g;
          binSumB[bIdx] += b;
        }
      }
    }
  }

  let populatedBins = 0;
  const sampleDenom = Math.max(1, interiorSubjPixels);
  const minBinPixels = Math.max(3, Math.floor(sampleDenom * 0.0007));
  let rawClusters = [];

  for (let b = 0; b < 4096; b++) {
    const c = binCounts[b];
    if (c >= minBinPixels) populatedBins++;
    if (c >= Math.max(5, Math.floor(sampleDenom * 0.002))) {
      const mr = binSumR[b] / c;
      const mg = binSumG[b] / c;
      const mb = binSumB[b] / c;
      rawClusters.push({
        count: c,
        r: mr, g: mg, b: mb,
        lab: rgbToLab(mr, mg, mb)
      });
    }
  }

  // Also check total populated bins across all subject pixels for photo shading score
  let allSubjPopBins = 0;
  const allBins = new Int32Array(4096);
  for (let i = 0; i < n; i++) {
    if (!subjectMask[i]) continue;
    const p = i * 4;
    allBins[((rgba[p] >> 4) << 8) | ((rgba[p + 1] >> 4) << 4) | (rgba[p + 2] >> 4)]++;
  }
  const allMin = Math.max(3, Math.floor(Math.max(1, subjCount) * 0.0006));
  for (let b = 0; b < 4096; b++) if (allBins[b] >= allMin) allSubjPopBins++;

  const smoothGradRatio = interiorSubjPixels > 60 ? (smoothGradPixels / interiorSubjPixels) : 0;
  const isPhoto = smoothGradRatio > 0.24 && allSubjPopBins >= 36;

  // Build fgMask (flat graphics capture all ink & vivid color fills; raw B&W fallback for curious override)
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = rgba[p + 3];
    if (hasRealAlpha) {
      if (a >= 110) {
        const isDarkOrColored = lumaArr[i] < 236 || (Math.max(rgba[p], rgba[p + 1], rgba[p + 2]) - Math.min(rgba[p], rgba[p + 1], rgba[p + 2]) > 24);
        fgMask[i] = isDarkOrColored ? 1 : 0;
      }
    } else {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const distBg = Math.sqrt(colorDistSq(r, g, b, bgR, bgG, bgB));
      const fg = darkBackground
        ? (lumaArr[i] > thresh)
        : (lumaArr[i] < thresh || (!isPhoto && distBg > 80 && Math.max(r, g, b) - Math.min(r, g, b) > 38));
      fgMask[i] = fg ? 1 : 0;
    }
    if (invert) fgMask[i] = fgMask[i] ? 0 : 1;
  }

  let fgSum = 0;
  for (let i = 0; i < n; i++) fgSum += fgMask[i];
  if (hasRealAlpha && fgSum < 30) {
    for (let i = 0; i < n; i++) fgMask[i] = subjectMask[i];
  }

  // 2. Merge near-duplicate solid color clusters strictly with perceptual ΔE < 16!
  rawClusters.sort((a, b) => b.count - a.count);
  const merged = [];
  for (let i = 0; i < rawClusters.length; i++) {
    const cl = rawClusters[i];
    let target = null;
    let bestDe = 16.0; // Strict ΔE < 16 merge threshold!
    for (let j = 0; j < merged.length; j++) {
      const de = deltaE76(cl.lab, merged[j].lab);
      if (de < bestDe) {
        bestDe = de;
        target = merged[j];
      }
    }
    if (target) {
      const tot = target.count + cl.count;
      target.r = (target.r * target.count + cl.r * cl.count) / tot;
      target.g = (target.g * target.count + cl.g * cl.count) / tot;
      target.b = (target.b * target.count + cl.b * cl.count) / tot;
      target.lab = rgbToLab(target.r, target.g, target.b);
      target.count = tot;
    } else {
      merged.push({ ...cl });
    }
  }

  // Second pass to merge any clusters that drifted within ΔE < 16 after centroid updates
  merged.sort((a, b) => b.count - a.count);
  const distinctSolid = [];
  const bgLab = rgbToLab(bgR, bgG, bgB);
  for (let i = 0; i < merged.length; i++) {
    const m = merged[i];
    // Exclude background bleed clusters
    if (!hasRealAlpha && deltaE76(m.lab, bgLab) < 14) continue;
    // Require meaningful solid region (>= 0.45% of interior subject)
    if (m.count < Math.max(8, interiorSubjPixels * 0.0045)) continue;

    let dup = null;
    for (let j = 0; j < distinctSolid.length; j++) {
      if (deltaE76(m.lab, distinctSolid[j].lab) < 16.0) {
        dup = distinctSolid[j];
        break;
      }
    }
    if (dup) {
      const tot = dup.count + m.count;
      dup.r = (dup.r * dup.count + m.r * m.count) / tot;
      dup.g = (dup.g * dup.count + m.g * m.count) / tot;
      dup.b = (dup.b * dup.count + m.b * m.count) / tot;
      dup.lab = rgbToLab(dup.r, dup.g, dup.b);
      dup.count = tot;
    } else {
      distinctSolid.push(m);
    }
  }

  distinctSolid.sort((a, b) => b.count - a.count);

  // Drop minor neutral anti-aliased gray edge clusters when dark ink + light backing exist
  const hasDarkInk = distinctSolid.some((c) => (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) <= 52);
  const filteredSolid = distinctSolid.filter((c) => {
    const chroma = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
    const luma = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    const share = c.count / Math.max(1, interiorSubjPixels);
    if (hasDarkInk && chroma < 20 && luma > 55 && luma < 215 && share < 0.08) return false;
    return true;
  });

  // Detect 1-Color Line Art / Silhouette (never invent fake anti-aliased gray spools!)
  const isOneColorGraphic =
    filteredSolid.length <= 1 ||
    filteredSolid.every((c) => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) < 24);

  const usedNames = new Set();
  const solidSwatches = filteredSolid.slice(0, 4).map((sw) => {
    const r = Math.round(sw.r);
    const g = Math.round(sw.g);
    const b = Math.round(sw.b);
    return {
      role: 'spool',
      roleLabel: '',
      hex: rgbToHex(r, g, b),
      r, g, b,
      name: assignUniqueSpoolName(r, g, b, usedNames),
      isBase: false,
      sharePct: Math.max(1, Math.round((sw.count / Math.max(1, interiorSubjPixels)) * 100))
    };
  });

  // Clean 2-Tone Backing + Design/Ink pair for 1-color graphics (e.g. 🌿 Crisp Holly Emblem)
  const twoToneNames = new Set();
  const rawBgR = Math.round(bgR), rawBgG = Math.round(bgG), rawBgB = Math.round(bgB);
  const bgChroma = Math.max(rawBgR, rawBgG, rawBgB) - Math.min(rawBgR, rawBgG, rawBgB);
  const bgLumaVal = 0.299 * rawBgR + 0.587 * rawBgG + 0.114 * rawBgB;
  let cleanBgR = rawBgR, cleanBgG = rawBgG, cleanBgB = rawBgB;
  if (hasRealAlpha || (bgLumaVal >= 232 && bgChroma < 20)) {
    cleanBgR = 255; cleanBgG = 255; cleanBgB = 255;
  } else if (bgLumaVal <= 32 && bgChroma < 20) {
    cleanBgR = 17; cleanBgG = 24; cleanBgB = 39;
  }
  const backingName = assignUniqueSpoolName(cleanBgR, cleanBgG, cleanBgB, twoToneNames);

  let cleanInkR = darkBackground ? 255 : 20;
  let cleanInkG = darkBackground ? 255 : 25;
  let cleanInkB = darkBackground ? 255 : 35;
  if (filteredSolid.length > 0) {
    const topInk = filteredSolid[0];
    const ir = Math.round(topInk.r), ig = Math.round(topInk.g), ib = Math.round(topInk.b);
    const iChroma = Math.max(ir, ig, ib) - Math.min(ir, ig, ib);
    const iLuma = 0.299 * ir + 0.587 * ig + 0.114 * ib;
    if (iLuma <= 48 && iChroma < 24) {
      cleanInkR = 20; cleanInkG = 25; cleanInkB = 35;
    } else if (iLuma >= 225 && iChroma < 24) {
      cleanInkR = 255; cleanInkG = 255; cleanInkB = 255;
    } else {
      cleanInkR = ir; cleanInkG = ig; cleanInkB = ib;
    }
  }
  const designName = assignUniqueSpoolName(cleanInkR, cleanInkG, cleanInkB, twoToneNames);

  const twoToneSwatches = [
    {
      role: 'backing',
      roleLabel: '1. Backing / Surface Color',
      hex: rgbToHex(cleanBgR, cleanBgG, cleanBgB),
      r: cleanBgR, g: cleanBgG, b: cleanBgB,
      name: backingName,
      isBase: true,
      sharePct: 50
    },
    {
      role: 'design',
      roleLabel: '2. Design / Ink Color',
      hex: rgbToHex(cleanInkR, cleanInkG, cleanInkB),
      r: cleanInkR, g: cleanInkG, b: cleanInkB,
      name: designName,
      isBase: false,
      sharePct: 50
    }
  ];

  // 3. Touching Colors with Similar Brightness ("Why Colors Blob")
  let isoLumaTouchingPairs = 0;
  if (!isPhoto) {
    const stride = 2;
    for (let y = 2; y < h - 3; y++) {
      const row = y * w;
      for (let x = 2; x < w - 3; x++) {
        const i1 = row + x;
        if (!subjectMask[i1]) continue;
        const p1 = i1 * 4;
        const r1 = rgba[p1], g1 = rgba[p1 + 1], b1 = rgba[p1 + 2];
        if (Math.max(r1, g1, b1) - Math.min(r1, g1, b1) < 35) continue;

        const neighbors = [i1 + stride, i1 + stride * w];
        for (let k = 0; k < 2; k++) {
          const i2 = neighbors[k];
          if (!subjectMask[i2]) continue;
          const p2 = i2 * 4;
          const r2 = rgba[p2], g2 = rgba[p2 + 1], b2 = rgba[p2 + 2];
          if (Math.max(r2, g2, b2) - Math.min(r2, g2, b2) < 35) continue;
          const cDist = Math.sqrt(colorDistSq(r1, g1, b1, r2, g2, b2));
          if (cDist > 165 && Math.abs(lumaArr[i1] - lumaArr[i2]) <= 16) {
            isoLumaTouchingPairs++;
          }
        }
      }
    }
  }

  return {
    fgMask,
    isOneColorGraphic,
    twoToneSwatches,
    solidSwatches,
    isPhoto,
    hasTexturedSceneBorder,
    smoothGradRatio,
    hasTouchingSameBrightness: !isPhoto && !isOneColorGraphic && isoLumaTouchingPairs >= 24,
    bgRgb: { r: Math.round(bgR), g: Math.round(bgG), b: Math.round(bgB), hasRealAlpha }
  };
}

function evaluateSizeAndBuildXRay(state, widthMm, machineKey, bedMm) {
  const { w, h, cleanFg, invFg, fgBall, bgBall, safeMap, totalCleanFg } = state;
  const activeKey = MACHINE_PROFILES[machineKey] ? machineKey : '3d_nozzle04';
  const profile = MACHINE_PROFILES[activeKey];
  const mmPerPx = Math.max(0.001, widthMm / w);
  const safeWidthMm = (safeMap && safeMap[activeKey]) ? safeMap[activeKey] : 50;

  const active3dKey = machineKey && machineKey.startsWith('3d_') && MACHINE_PROFILES[machineKey] ? machineKey : '3d_nozzle04';
  const machineStrip = [
    { id: '3d',      icon: '🧊', name: '3D Print', safeMm: (safeMap && safeMap[active3dKey]) || 50 },
    { id: 'laser',   icon: '⚡', name: 'Laser',    safeMm: (safeMap && safeMap['laser'])     || 25 },
    { id: 'vinyl',   icon: '✂️', name: 'Vinyl',    safeMm: (safeMap && safeMap['vinyl'])     || 75 },
    { id: 'clicker', icon: '❖',  name: 'Clicker',  safeMm: (safeMap && safeMap['clicker'])   || 75 },
    { id: 'cnc',     icon: '🔩', name: 'CNC',      safeMm: (safeMap && safeMap['cnc'])       || 50 }
  ].map((m) => ({
    ...m,
    crisp: state.xrayCompatible && widthMm >= m.safeMm - 0.5
  }));

  const n = w * h;
  const xray = new Uint8ClampedArray(n * 4);
  const minWallMm = profile.minWallMm;
  const minGapMm = profile.minGapMm;

  let thinPixels = 0;
  let tightGapPixels = 0;

  if (!state.xrayCompatible) {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const v = cleanFg[i] ? 24 : 242;
      xray[o] = v; xray[o + 1] = v; xray[o + 2] = v; xray[o + 3] = 255;
    }
  } else {
    const redRes = buildTipReconstructedDefectMask(cleanFg, fgBall, w, h, minWallMm / mmPerPx);
    const yellowRes = buildTipReconstructedDefectMask(invFg, bgBall, w, h, minGapMm / mmPerPx);
    const redMask = redRes.mask;
    const yellowMask = yellowRes.mask;
    thinPixels = redRes.count;
    tightGapPixels = yellowRes.count;

    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (cleanFg[i]) {
        if (redMask[i]) {
          xray[o] = 244; xray[o + 1] = 63; xray[o + 2] = 94; xray[o + 3] = 255;
        } else {
          xray[o] = 34; xray[o + 1] = 197; xray[o + 2] = 94; xray[o + 3] = 255;
        }
      } else if (yellowMask[i]) {
        xray[o] = 250; xray[o + 1] = 204; xray[o + 2] = 21; xray[o + 3] = 255;
      } else {
        const x = i % w;
        const y = (i - x) / w;
        const isGrid = (x % 20 === 0) || (y % 20 === 0);
        xray[o] = isGrid ? 21 : 11;
        xray[o + 1] = isGrid ? 29 : 15;
        xray[o + 2] = isGrid ? 45 : 26;
        xray[o + 3] = 255;
      }
    }
  }

  const thinShare = totalCleanFg > 0 ? (thinPixels / totalCleanFg) : 0;
  const hasVisualDefects = (thinPixels > 0 || tightGapPixels > 0);
  const needsSnap = state.xrayCompatible && (hasVisualDefects || widthMm < safeWidthMm - 0.5);

  const heightMm = widthMm * (h / w);
  const activeBed = bedMm || profile.defaultBedMm;
  let zone = 'sweet_spot';
  if (!state.xrayCompatible) {
    zone = 'needs_conditioning';
  } else if (widthMm > activeBed || heightMm > activeBed) {
    zone = 'wall_sign';
  } else if (hasVisualDefects && (widthMm < safeWidthMm * 0.78 || thinPixels >= 80)) {
    zone = 'too_small';
  } else if (hasVisualDefects || widthMm < safeWidthMm - 0.5) {
    zone = 'tight';
  }

  return {
    xrayBuffer: xray.buffer,
    xrayWidth: w,
    xrayHeight: h,
    safeWidthMm,
    needsSnap,
    zone,
    thinPixels,
    tightGapPixels,
    thinShare: Math.round(thinShare * 100),
    machineStrip,
    minWallMm,
    minGapMm
  };
}

/* Clean box-averaged worker downsampler so sliders stay 60fps instant even on large uploads */
function downsampleRgbaIfNeeded(srcRgba, srcW, srcH, maxDim = 420) {
  if (Math.max(srcW, srcH) <= maxDim) {
    return { rgba: srcRgba, w: srcW, h: srcH };
  }
  const scale = maxDim / Math.max(srcW, srcH);
  const dstW = Math.max(32, Math.round(srcW * scale));
  const dstH = Math.max(32, Math.round(srcH * scale));
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor(dy * yRatio);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((dy + 1) * yRatio)));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor(dx * xRatio);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.ceil((dx + 1) * xRatio)));
      let rSum = 0, gSum = 0, bSum = 0, aSum = 0, cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx++) {
          const p = (rowOff + sx) * 4;
          rSum += srcRgba[p];
          gSum += srcRgba[p + 1];
          bSum += srcRgba[p + 2];
          aSum += srcRgba[p + 3];
          cnt++;
        }
      }
      const outP = (dy * dstW + dx) * 4;
      dst[outP] = Math.round(rSum / cnt);
      dst[outP + 1] = Math.round(gSum / cnt);
      dst[outP + 2] = Math.round(bSum / cnt);
      dst[outP + 3] = Math.round(aSum / cnt);
    }
  }
  return { rgba: dst, w: dstW, h: dstH };
}

self.onmessage = function (e) {
  const msg = e.data || {};
  if (msg.type === 'ANALYZE_IMAGE') {
    const {
      jobId, width: rawW, height: rawH, srcWidth, srcHeight,
      rgbaBuffer, invert, contrastOffset, widthMm, machineKey, bedMm
    } = msg;

    const rawRgba = new Uint8ClampedArray(rgbaBuffer);
    const { rgba, w, h } = downsampleRgbaIfNeeded(rawRgba, rawW, rawH, 420);

    const traps = detectUploadTraps(rgba, w, h, srcWidth, srcHeight);
    const seg = segmentAndAnalyzeColors(
      rgba, w, h, Boolean(invert), Number(contrastOffset) || 0,
      traps.borderTextureStd, traps.borderGradMean
    );
    const topo = analyzeTopology(seg.fgMask, w, h);

    // Measure outer 5% border foreground touch ratio
    const bX = Math.max(4, Math.round(w * 0.05));
    const bY = Math.max(4, Math.round(h * 0.05));
    let borderPix = 0, borderFgPix = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (x < bX || x >= w - bX || y < bY || y >= h - bY) {
          borderPix++;
          if (seg.fgMask[row + x]) borderFgPix++;
        }
      }
    }
    const borderFgRatio = borderPix > 0 ? (borderFgPix / borderPix) : 0;
    const scatteredPieces = Math.max(topo.islandCount, topo.islandCount + topo.speckCount);

    // =========================================================================
    // REVERSED-LOGIC PRE-FLIGHT CAPABILITY GATE (4 Traps — Universal Plain English)
    // =========================================================================
    const gateReasons = [];
    const excessiveClutter = topo.islandCount > 85 || topo.speckCount > 60 || topo.holeCount > 180;
    const unremovedPhotoBorder = borderFgRatio > 0.28 && (traps.borderTextureStd > 12 || traps.borderGradMean > 5.0);
    const hasBusyBg = Boolean(unremovedPhotoBorder || excessiveClutter);

    // c) Fake PNG Checkerboard or Stained/Shadowed Paper
    if (traps.hasCheckerboard || traps.hasPaperShadow) {
      gateReasons.push({
        code: 'dirty_background',
        badge: traps.hasCheckerboard ? 'Fake PNG Checkerboard Detected' : 'Shadowed / Stained Paper Detected',
        prefixHtml: 'Baked-in gray/white grid or paper shadows will trace as junk squares'
      });
    }

    // b) Busy Unremoved Background / Scattered Clutter
    if (hasBusyBg) {
      gateReasons.push({
        code: 'busy_background',
        badge: `Busy Unremoved Background (${scatteredPieces} scattered pieces)`,
        prefixHtml: `Unremoved background texture breaks into <strong>${scatteredPieces} scattered pieces</strong>`
      });
    }

    // a) Camera Photo / Continuous Shading
    if (seg.isPhoto) {
      gateReasons.push({
        code: 'camera_photo',
        badge: 'Camera Photo / Continuous Shading Detected',
        prefixHtml: 'Camera photos &amp; soft fur shadows turn into flat blobs in basic tracers'
      });
    }

    // d) Too Blurry / Tiny Pixels (< 450 x 350 px, non-banner)
    if (traps.isBlurry) {
      gateReasons.push({
        code: 'blurry_pixels',
        badge: `Low Pixel Resolution (${srcWidth}×${srcHeight} px)`,
        prefixHtml: `Low pixel count (<strong>${srcWidth}×${srcHeight} px</strong>) will stair-step into jagged paths`
      });
    }

    const xrayCompatible = (gateReasons.length === 0);

    // Smart Color Mode: 2-Tone Material/Ink on 1-color line art, 3-4 Spools on multi-color flat art, none on gated photos
    let colorMode = 'none';
    let activeSwatches = [];
    if (xrayCompatible) {
      if (seg.isOneColorGraphic || seg.solidSwatches.length < 2) {
        colorMode = 'two_tone';
        activeSwatches = seg.twoToneSwatches;
      } else {
        colorMode = 'multi_color';
        activeSwatches = seg.solidSwatches;
      }
    }
    const isMultiColorFlat = (colorMode === 'multi_color');

    const invFg = new Uint8Array(w * h);
    let totalCleanFg = 0;
    for (let i = 0; i < w * h; i++) {
      if (topo.cleanFg[i]) {
        totalCleanFg++;
        invFg[i] = 0;
      } else {
        invFg[i] = 1;
      }
    }

    let fgBall = null;
    let bgBall = null;
    let safeMap = null;

    if (xrayCompatible) {
      const fgEDT = computeEDT2D(topo.cleanFg, w, h, false);
      const bgEDT = computeEDT2D(invFg, w, h, true);
      fgBall = computeExactBallDiameter(fgEDT, topo.cleanFg, w, h, 24);
      bgBall = computeExactBallDiameter(bgEDT, invFg, w, h, 24);
      safeMap = computeZeroDefectSafeWidths(topo.cleanFg, invFg, fgBall, bgBall, w, h);
    }

    cachedState = {
      w, h, srcWidth, srcHeight,
      xrayCompatible,
      gateReasons,
      colorMode,
      isMultiColorFlat,
      bgRgb: seg.bgRgb,
      cleanFg: topo.cleanFg,
      invFg,
      fgBall,
      bgBall,
      safeMap,
      totalCleanFg,
      islandCount: topo.islandCount,
      speckCount: topo.speckCount,
      holeCount: topo.holeCount,
      scatteredPieces,
      traps,
      swatches: activeSwatches,
      isPhoto: seg.isPhoto,
      hasBusyBg,
      hasTouchingSameBrightness: xrayCompatible && seg.hasTouchingSameBrightness
    };

    const sizeEval = evaluateSizeAndBuildXRay(cachedState, widthMm, machineKey, bedMm);

    self.postMessage({
      type: 'ANALYSIS_RESULT',
      jobId,
      fullAnalysis: true,
      xrayCompatible,
      gateReasons,
      colorMode,
      isMultiColorFlat,
      bgRgb: seg.bgRgb,
      traps,
      swatches: activeSwatches,
      isPhoto: seg.isPhoto,
      hasBusyBg,
      scatteredPieces,
      hasTouchingSameBrightness: cachedState.hasTouchingSameBrightness,
      islandCount: topo.islandCount,
      speckCount: topo.speckCount,
      holeCount: topo.holeCount,
      ...sizeEval
    }, [sizeEval.xrayBuffer]);
  } else if (msg.type === 'UPDATE_SIZE' && cachedState) {
    const { jobId, widthMm, machineKey, bedMm } = msg;
    const sizeEval = evaluateSizeAndBuildXRay(cachedState, widthMm, machineKey, bedMm);
    self.postMessage({
      type: 'ANALYSIS_RESULT',
      jobId,
      fullAnalysis: false,
      xrayCompatible: cachedState.xrayCompatible,
      gateReasons: cachedState.gateReasons,
      colorMode: cachedState.colorMode,
      isMultiColorFlat: cachedState.isMultiColorFlat,
      bgRgb: cachedState.bgRgb,
      traps: cachedState.traps,
      swatches: cachedState.swatches,
      isPhoto: cachedState.isPhoto,
      hasBusyBg: cachedState.hasBusyBg,
      scatteredPieces: cachedState.scatteredPieces,
      hasTouchingSameBrightness: cachedState.hasTouchingSameBrightness,
      islandCount: cachedState.islandCount,
      speckCount: cachedState.speckCount,
      holeCount: cachedState.holeCount,
      ...sizeEval
    }, [sizeEval.xrayBuffer]);
  }
};
