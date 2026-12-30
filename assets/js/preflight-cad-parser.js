/* ==========================================================================
 * Pixel2Path Studio — Pure-Browser Pre-CAD Topology & 25.4x Scale-Drift X-Ray
 * (assets/js/preflight-cad-parser.js — Wave 0D v40.5)
 *
 * 100% Client-Side Browser & Node ES Module (0 MB Server RAM, 0 External CDNs):
 *  - .3MF : ZIP Central Directory reader supporting STORE (0) + DEFLATE (8) via
 *           DecompressionStream('deflate-raw') (bit-3 streaming data-descriptor
 *           safe), <model unit="...">, <p:path> sub-models, 3x4 affine transforms,
 *           extruder count, and exact 3F == 2E watertight 2-manifold verification.
 *  - .STL : Binary (header-solid safe) & ASCII TypedArray parser + 3F == 2E check.
 *  - .STEP: ISO 10303-21 AP214/AP203 dual solid parser supporting BOTH
 *           MANIFOLD_SOLID_BREP / BREP_WITH_VOIDS (CLOSED_SHELL + ORIENTED_EDGE
 *           .T./.F. pairing) AND EXTRUDED_AREA_SOLID prismatic solids, plus
 *           CONVERSION_BASED_UNIT('INCH', ...) / SI_UNIT(.CENTI./.MILLI./$) units.
 *  - .SVG : Zero-XSS DOMParser / attribute path scanner, unit/viewBox mm check,
 *           closed 'Z' subpaths, CENTERLINE_SCORE & 50mm REF detection.
 *  - .DXF : $INSUNITS (0..6), LWPOLYLINE closure (flag 70 & 1), code 42 bulge arcs.
 *  - Zero-XSS Orthographic <canvas> CAD X-Ray Renderer & 25.4x Scale-Drift Detector.
 * ========================================================================== */

export const MAX_CAD_ARCHIVE_BYTES = 128 * 1024 * 1024; // 128 MB hard browser cap
export const MAX_CAD_TRIANGLES = 2500000;               // 2.5M triangles hard cap

const VERTEX_FAST_RE = /<vertex\b[^>]*?\bx\s*=\s*["']([^"']+)["'][^>]*?\by\s*=\s*["']([^"']+)["'][^>]*?\bz\s*=\s*["']([^"']+)["'][^>]*?\/?>/gi;
const TRI_FAST_RE = /<triangle\b[^>]*?\bv1\s*=\s*["'](\d+)["'][^>]*?\bv2\s*=\s*["'](\d+)["'][^>]*?\bv3\s*=\s*["'](\d+)["']([^>]*?)\/?>/gi;

const THREE_MF_UNIT_TO_MM = {
  micron: 0.001,
  millimeter: 1.0,
  centimeter: 10.0,
  inch: 25.4,
  foot: 304.8,
  meter: 1000.0
};

const DXF_INSUNITS_TO_MM = {
  0: { scale: 1.0, name: 'unitless', declared: false },
  1: { scale: 25.4, name: 'inch', declared: true },
  2: { scale: 304.8, name: 'foot', declared: true },
  3: { scale: 1609344.0, name: 'mile', declared: true },
  4: { scale: 1.0, name: 'millimeter', declared: true },
  5: { scale: 10.0, name: 'centimeter', declared: true },
  6: { scale: 1000.0, name: 'meter', declared: true },
  14: { scale: 100.0, name: 'decimeter', declared: true }
};

export function isCadFilename(filename = '') {
  return /\.(3mf|stl|step|stp|svg|dxf)$/i.test(String(filename || '').trim());
}

export function detectCadFormat(filename = '', uint8 = null) {
  const lower = String(filename || '').trim().toLowerCase();
  if (lower.endsWith('.3mf')) return '3mf';
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'step';
  if (lower.endsWith('.svg')) return 'svg';
  if (lower.endsWith('.dxf')) return 'dxf';

  if (uint8 && uint8.byteLength >= 4) {
    if (uint8[0] === 0x50 && uint8[1] === 0x4b && uint8[2] === 0x03 && uint8[3] === 0x04) return '3mf';
    const head = new TextDecoder('utf-8', { fatal: false }).decode(uint8.subarray(0, Math.min(512, uint8.byteLength))).trimStart();
    if (head.startsWith('ISO-10303-21')) return 'step';
    if (/<svg[\s>]/i.test(head)) return 'svg';
    if (/^0\r?\nSECTION/i.test(head) || /\nHEADER\r?\n/i.test(head)) return 'dxf';
    return 'stl';
  }
  return '';
}

export function escapeTextSafe(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ==========================================================================
 * 1. ZIP CENTRAL DIRECTORY READER (`STORE` 0 + `DEFLATE` 8, Bit-3 Safe)
 * ========================================================================== */

async function inflateRawBytes(compressedU8, expectedUncompressedSize = 0) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser DecompressionStream("deflate-raw") is required to inspect compressed .3MF archives.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  // Write and close without awaiting before draining readable so large streams never backpressure-deadlock
  const writePromise = writer.write(compressedU8).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.byteLength) {
      total += value.byteLength;
      if (total > MAX_CAD_ARCHIVE_BYTES * 2) {
        throw new Error('Decompressed .3MF XML exceeded safe browser memory ceiling.');
      }
      chunks.push(value);
    }
  }
  await writePromise;
  const out = new Uint8Array(expectedUncompressedSize > 0 && expectedUncompressedSize === total ? expectedUncompressedSize : total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

export function readZipCentralDirectory(uint8) {
  const len = uint8.byteLength;
  if (len < 22) {
    throw new Error('Archive is too small to be a valid .3MF ZIP container.');
  }
  const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  const maxCommentScan = Math.max(0, len - 65557);
  let eocdPos = -1;
  for (let pos = len - 22; pos >= maxCommentScan; pos--) {
    if (dv.getUint32(pos, true) === 0x06054b50) {
      eocdPos = pos;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('ZIP End-of-Central-Directory signature not found in .3MF file.');
  }

  const entryCount = dv.getUint16(eocdPos + 10, true);
  const cdSize = dv.getUint32(eocdPos + 12, true);
  const cdOffset = dv.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > len) {
    throw new Error('Corrupt .3MF ZIP Central Directory bounds.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries = new Map();
  let ptr = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < entryCount && ptr + 46 <= cdEnd; i++) {
    const sig = dv.getUint32(ptr, true);
    if (sig !== 0x02014b50) {
      throw new Error('Invalid Central Directory entry header in .3MF archive.');
    }
    const flags = dv.getUint16(ptr + 8, true);
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const uncompSize = dv.getUint32(ptr + 24, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localHdrOffset = dv.getUint32(ptr + 42, true);

    const rawName = decoder.decode(uint8.subarray(ptr + 46, ptr + 46 + nameLen));
    const normName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    entries.set(normName, {
      name: normName,
      flags,
      method,
      compSize,
      uncompSize,
      localHdrOffset
    });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export async function extractZipEntryBytes(uint8, entry) {
  const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  const loc = entry.localHdrOffset;
  if (loc + 30 > uint8.byteLength || dv.getUint32(loc, true) !== 0x04034b50) {
    throw new Error(`Invalid local ZIP header for ${entry.name}`);
  }
  const locNameLen = dv.getUint16(loc + 26, true);
  const locExtraLen = dv.getUint16(loc + 28, true);
  const dataStart = loc + 30 + locNameLen + locExtraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > uint8.byteLength) {
    throw new Error(`Truncated ZIP payload for ${entry.name}`);
  }
  const slice = uint8.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    return slice;
  }
  if (entry.method === 8) {
    return await inflateRawBytes(slice, entry.uncompSize);
  }
  throw new Error(`Unsupported .3MF ZIP compression method (${entry.method}) in ${entry.name}; expected STORE (0) or DEFLATE (8).`);
}

/* ==========================================================================
 * 2. SHARED 3F == 2E WATERTIGHT 2-MANIFOLD TOPOLOGY VERIFIER
 * ========================================================================== */

class GrowableTriangleBuffer {
  constructor(initialTris = 4096) {
    const cap = Math.max(256, initialTris);
    this.tris = new Float32Array(cap * 9);
    this.colors = new Uint8Array(cap);
    this.count = 0;
  }

  ensureCapacity(extraTris) {
    const needed = this.count + extraTris;
    if (needed <= this.colors.length) return;
    let nextCap = Math.max(256, this.colors.length);
    while (nextCap < needed) nextCap *= 2;
    const nextTris = new Float32Array(nextCap * 9);
    nextTris.set(this.tris.subarray(0, this.count * 9));
    const nextColors = new Uint8Array(nextCap);
    nextColors.set(this.colors.subarray(0, this.count));
    this.tris = nextTris;
    this.colors = nextColors;
  }

  push(x0, y0, z0, x1, y1, z1, x2, y2, z2, colorIdx = 0) {
    if (this.count >= this.colors.length) this.ensureCapacity(1);
    const b = this.count * 9;
    const t = this.tris;
    t[b] = x0; t[b + 1] = y0; t[b + 2] = z0;
    t[b + 3] = x1; t[b + 4] = y1; t[b + 5] = z1;
    t[b + 6] = x2; t[b + 7] = y2; t[b + 8] = z2;
    this.colors[this.count] = colorIdx & 0xff;
    this.count += 1;
  }

  finalize() {
    return {
      tris: this.tris.subarray(0, this.count * 9),
      colors: this.colors.subarray(0, this.count),
      count: this.count
    };
  }
}

class TopologyAccumulator {
  constructor({ triBuffer = null, colorIdx = 0 } = {}) {
    this.vertexMap = new Map();
    this.vertexCoords = []; // flat [x0, y0, x1, y1, ...] for defect segment endpoints
    this.nextVid = 0;
    this.undirectedEdges = new Map(); // integer key (or string fallback) -> packed counts or { f, r, u, v }
    this.totalFaces = 0;
    this.degenerateFaces = 0;
    this.collinearFaces = 0;
    this.minX = Infinity; this.minY = Infinity; this.minZ = Infinity;
    this.maxX = -Infinity; this.maxY = -Infinity; this.maxZ = -Infinity;
    this.signedVolume6 = 0;
    this.seenTris = 0;
    this.triBuffer = triBuffer;
    this.colorIdx = colorIdx;
  }

  weldVertex(x, y, z) {
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (z < this.minZ) this.minZ = z;
    if (x > this.maxX) this.maxX = x;
    if (y > this.maxY) this.maxY = y;
    if (z > this.maxZ) this.maxZ = z;

    const fx = Math.fround(x) || 0;
    const fy = Math.fround(y) || 0;
    const fz = Math.fround(z) || 0;
    const key = `${fx},${fy},${fz}`;
    let vid = this.vertexMap.get(key);
    if (vid === undefined) {
      vid = this.nextVid++;
      this.vertexMap.set(key, vid);
      this.vertexCoords.push(fx, fy);
    }
    return vid;
  }

  addDirectedEdge(u, v) {
    const isForward = u < v;
    const lo = isForward ? u : v;
    const hi = isForward ? v : u;
    const key = hi < 4194304 ? (lo * 4194304 + hi) : `${lo}_${hi}`;
    let rec = this.undirectedEdges.get(key);
    if (rec === undefined) {
      rec = { f: 0, r: 0, lo, hi };
      this.undirectedEdges.set(key, rec);
    }
    if (isForward) rec.f += 1;
    else rec.r += 1;
  }

  addTriangle(x0, y0, z0, x1, y1, z1, x2, y2, z2, overrideColorIdx = -1) {
    this.seenTris += 1;
    if (this.seenTris > MAX_CAD_TRIANGLES) {
      const err = new Error(`Mesh exceeds safe in-browser limit of ${MAX_CAD_TRIANGLES.toLocaleString()} triangles.`);
      err.code = 'TRIANGLE_CAP_EXCEEDED';
      throw err;
    }

    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const area2Sq = cx * cx + cy * cy + cz * cz;

    const v0 = this.weldVertex(x0, y0, z0);
    const v1 = this.weldVertex(x1, y1, z1);
    const v2 = this.weldVertex(x2, y2, z2);

    if (v0 === v1 || v1 === v2 || v2 === v0) {
      this.degenerateFaces += 1;
      return;
    }
    if (area2Sq <= 1.0e-20) {
      this.collinearFaces += 1;
    }

    this.totalFaces += 1;
    this.signedVolume6 += x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2);

    this.addDirectedEdge(v0, v1);
    this.addDirectedEdge(v1, v2);
    this.addDirectedEdge(v2, v0);

    if (this.triBuffer) {
      this.triBuffer.push(
        x0, y0, z0, x1, y1, z1, x2, y2, z2,
        overrideColorIdx >= 0 ? overrideColorIdx : this.colorIdx
      );
    }
  }

  finalize() {
    const distinctUndirectedEdges = this.undirectedEdges.size;
    let pairedEdgeSlots = 0;
    let openBoundaryEdges = 0;
    let nonManifoldEdges = 0;
    let windingFlipEdges = 0;
    let pinchPairedEdges = 0;
    const openEdgeSegments = [];
    const nonManifoldEdgeSegments = [];
    const coords = this.vertexCoords;

    const pushSeg = (arr, lo, hi) => {
      if (arr.length < 450) {
        arr.push([coords[lo * 2], coords[lo * 2 + 1], coords[hi * 2], coords[hi * 2 + 1]]);
      }
    };

    for (const rec of this.undirectedEdges.values()) {
      const tot = rec.f + rec.r;
      if (tot === 1) {
        openBoundaryEdges += 1;
        pairedEdgeSlots += 1;
        pushSeg(openEdgeSegments, rec.lo, rec.hi);
      } else if (tot === 2) {
        pairedEdgeSlots += 1;
        if (rec.f !== 1 || rec.r !== 1) {
          windingFlipEdges += 1;
          pushSeg(nonManifoldEdgeSegments, rec.lo, rec.hi);
        }
      } else if (rec.f === rec.r && (tot % 2) === 0) {
        // Two closed lobes of the same solid touching along a pinched corner edge (1-to-1 opposing half-edges, 0 open gaps)
        pinchPairedEdges += 1;
        pairedEdgeSlots += rec.f;
      } else {
        // Unbalanced T-junction fin / duplicate overlapping triangles
        nonManifoldEdges += 1;
        pairedEdgeSlots += 1;
        pushSeg(nonManifoldEdgeSegments, rec.lo, rec.hi);
      }
    }

    const hasFaces = this.totalFaces >= 4;
    const exact3fEq2e = hasFaces && (3 * this.totalFaces === 2 * pairedEdgeSlots);
    const isWatertight2Manifold = Boolean(
      exact3fEq2e &&
      openBoundaryEdges === 0 &&
      nonManifoldEdges === 0 &&
      windingFlipEdges === 0 &&
      this.degenerateFaces === 0
    );

    const spanX = hasFaces ? Math.max(0, this.maxX - this.minX) : 0;
    const spanY = hasFaces ? Math.max(0, this.maxY - this.minY) : 0;
    const spanZ = hasFaces ? Math.max(0, this.maxZ - this.minZ) : 0;
    const finalizedBuf = this.triBuffer ? this.triBuffer.finalize() : { tris: new Float32Array(0), colors: new Uint8Array(0), count: 0 };

    return {
      vertexCount: this.nextVid,
      totalFaces: this.totalFaces,
      totalEdges: pairedEdgeSlots,
      distinctUndirectedEdges,
      pinchPairedEdges,
      threeFEqTwoE: exact3fEq2e,
      isWatertight2Manifold,
      openBoundaryEdges,
      nonManifoldEdges,
      windingFlipEdges,
      degenerateFaces: this.degenerateFaces,
      volumeMm3: Math.abs(this.signedVolume6 / 6.0),
      bboxMin: hasFaces ? [this.minX, this.minY, this.minZ] : [0, 0, 0],
      bboxMax: hasFaces ? [this.maxX, this.maxY, this.maxZ] : [0, 0, 0],
      spanXyz: [spanX, spanY, spanZ],
      renderTris: finalizedBuf.tris,
      renderTriColors: finalizedBuf.colors,
      previewTris: finalizedBuf.tris,
      openEdgeSegments,
      nonManifoldEdgeSegments,
      defectEdgeSegments: [...openEdgeSegments, ...nonManifoldEdgeSegments]
    };
  }
}

/* ==========================================================================
 * 3. PURE-BROWSER .3MF PARSER (Sub-Models, Unit Scale & Affine Transforms)
 * ========================================================================== */

function parse3x4AffineTransform(str) {
  if (!str) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const nums = String(str).trim().split(/\s+/).map(Number);
  if (nums.length !== 12 || nums.some((n) => !Number.isFinite(n))) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  }
  return nums;
}

function multiply3x4Affine(parentM, childM) {
  // 3MF row-vector convention: p' = p * R + t, where M = [m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz]
  // Combined: p'' = (p * Rc + tc) * Rp + tp = p * (Rc * Rp) + (tc * Rp + tp)
  const [c00, c01, c02, c10, c11, c12, c20, c21, c22, ctx, cty, ctz] = childM;
  const [p00, p01, p02, p10, p11, p12, p20, p21, p22, ptx, pty, ptz] = parentM;
  return [
    c00 * p00 + c01 * p10 + c02 * p20,
    c00 * p01 + c01 * p11 + c02 * p21,
    c00 * p02 + c01 * p12 + c02 * p22,

    c10 * p00 + c11 * p10 + c12 * p20,
    c10 * p01 + c11 * p11 + c12 * p21,
    c10 * p02 + c11 * p12 + c12 * p22,

    c20 * p00 + c21 * p10 + c22 * p20,
    c20 * p01 + c21 * p11 + c22 * p21,
    c20 * p02 + c21 * p12 + c22 * p22,

    ctx * p00 + cty * p10 + ctz * p20 + ptx,
    ctx * p01 + cty * p11 + ctz * p21 + pty,
    ctx * p02 + cty * p12 + ctz * p22 + ptz
  ];
}

function apply3x4Point(m, x, y, z, scale) {
  const nx = (x * m[0] + y * m[3] + z * m[6] + m[9]) * scale;
  const ny = (x * m[1] + y * m[4] + z * m[7] + m[10]) * scale;
  const nz = (x * m[2] + y * m[5] + z * m[8] + m[11]) * scale;
  return [nx, ny, nz];
}

function extractXmlAttr(attrText, name) {
  const re = new RegExp(`(?:^|\\s)(?:[A-Za-z0-9_]+:)?${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = re.exec(attrText);
  return m ? m[1] : '';
}

function parseSingle3mfModelXml(xmlText, modelPath) {
  const unitMatch = /<model\b([^>]*)>/i.exec(xmlText);
  const rawUnit = unitMatch ? (extractXmlAttr(unitMatch[1], 'unit') || 'millimeter').toLowerCase().trim() : 'millimeter';
  const unitScale = THREE_MF_UNIT_TO_MM[rawUnit] || 1.0;

  const objects = new Map();
  const hexColors = [];

  // Extract <base name="..." displaycolor="#RRGGBBAA"/> or color attributes
  const colorRe = /\bdisplaycolor\s*=\s*["'](#[0-9A-Fa-f]{6,8})["']/gi;
  let cm;
  while ((cm = colorRe.exec(xmlText)) !== null) {
    const hx = cm[1].slice(0, 7).toUpperCase();
    if (!hexColors.includes(hx)) hexColors.push(hx);
  }

  // Scan <object ...>...</object> blocks cleanly with precompiled fast regexes (zero per-vertex RegExp allocations!)
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
  let om;
  while ((om = objRe.exec(xmlText)) !== null) {
    const attrs = om[1];
    const body = om[2];
    const id = extractXmlAttr(attrs, 'id');
    if (!id) continue;
    const name = extractXmlAttr(attrs, 'name') || `Object_${id}`;
    const pindexRaw = extractXmlAttr(attrs, 'pindex');
    const pindex = pindexRaw !== '' ? parseInt(pindexRaw, 10) : -1;

    let verts = null;
    let tris = null;
    let triMatIdx = null;
    const meshMatch = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/i.exec(body);
    if (meshMatch) {
      const meshXml = meshMatch[1];
      const vList = [];
      VERTEX_FAST_RE.lastIndex = 0;
      let vm;
      while ((vm = VERTEX_FAST_RE.exec(meshXml)) !== null) {
        vList.push(parseFloat(vm[1]) || 0, parseFloat(vm[2]) || 0, parseFloat(vm[3]) || 0);
      }
      if (vList.length === 0 && /<vertex\b/i.test(meshXml)) {
        const vFallbackRe = /<vertex\b([^>]*)\/>/gi;
        while ((vm = vFallbackRe.exec(meshXml)) !== null) {
          const va = vm[1];
          vList.push(
            parseFloat(extractXmlAttr(va, 'x')) || 0,
            parseFloat(extractXmlAttr(va, 'y')) || 0,
            parseFloat(extractXmlAttr(va, 'z')) || 0
          );
        }
      }

      const tList = [];
      const mList = [];
      let anyTriMat = false;
      TRI_FAST_RE.lastIndex = 0;
      let tm;
      while ((tm = TRI_FAST_RE.exec(meshXml)) !== null) {
        tList.push(parseInt(tm[1], 10) || 0, parseInt(tm[2], 10) || 0, parseInt(tm[3], 10) || 0);
        const tail = tm[4] || '';
        const p1m = /\bp1\s*=\s*["'](\d+)["']/i.exec(tail);
        if (p1m) {
          anyTriMat = true;
          mList.push(parseInt(p1m[1], 10) || 0);
        } else {
          mList.push(255);
        }
      }
      if (tList.length === 0 && /<triangle\b/i.test(meshXml)) {
        const tFallbackRe = /<triangle\b([^>]*)\/>/gi;
        while ((tm = tFallbackRe.exec(meshXml)) !== null) {
          const ta = tm[1];
          tList.push(
            parseInt(extractXmlAttr(ta, 'v1'), 10) || 0,
            parseInt(extractXmlAttr(ta, 'v2'), 10) || 0,
            parseInt(extractXmlAttr(ta, 'v3'), 10) || 0
          );
          mList.push(255);
        }
      }
      verts = new Float32Array(vList);
      tris = new Uint32Array(tList);
      if (anyTriMat) triMatIdx = new Uint8Array(mList);
    }

    const components = [];
    const compRe = /<component\b([^>]*)\/>/gi;
    let cpm;
    while ((cpm = compRe.exec(body)) !== null) {
      const ca = cpm[1];
      const childId = extractXmlAttr(ca, 'objectid');
      const childPathRaw = extractXmlAttr(ca, 'path');
      const childPath = childPathRaw ? childPathRaw.replace(/\\/g, '/').replace(/^\/+/, '') : modelPath;
      const transform = parse3x4AffineTransform(extractXmlAttr(ca, 'transform'));
      if (childId) components.push({ objectId: childId, modelPath: childPath, transform });
    }

    objects.set(id, { id, name, pindex, verts, tris, triMatIdx, components });
  }

  const buildItems = [];
  const buildMatch = /<build\b[^>]*>([\s\S]*?)<\/build>/i.exec(xmlText);
  if (buildMatch) {
    const itemRe = /<item\b([^>]*)\/?>(?:<\/item>)?/gi;
    let im;
    while ((im = itemRe.exec(buildMatch[1])) !== null) {
      const ia = im[1];
      const objId = extractXmlAttr(ia, 'objectid');
      const itemPathRaw = extractXmlAttr(ia, 'path');
      const itemPath = itemPathRaw ? itemPathRaw.replace(/\\/g, '/').replace(/^\/+/, '') : modelPath;
      const transform = parse3x4AffineTransform(extractXmlAttr(ia, 'transform'));
      if (objId) buildItems.push({ objectId: objId, modelPath: itemPath, transform });
    }
  }

  return { modelPath, rawUnit, unitScale, objects, buildItems, hexColors };
}

export async function parse3mfBytes(uint8, filename = 'model.3mf') {
  if (uint8.byteLength > MAX_CAD_ARCHIVE_BYTES) {
    return {
      valid: false,
      format: '3mf',
      filename,
      errorCode: 'FILE_TOO_LARGE',
      error: `Archive is ${(uint8.byteLength / (1024 * 1024)).toFixed(1)} MB (exceeds safe 128 MB in-browser limit).`
    };
  }

  let entries;
  try {
    entries = readZipCentralDirectory(uint8);
  } catch (err) {
    return { valid: false, format: '3mf', filename, errorCode: 'BAD_ZIP', error: err.message || String(err) };
  }

  const modelPaths = [];
  for (const name of entries.keys()) {
    if (name.toLowerCase().endsWith('.model')) modelPaths.push(name);
  }
  if (!modelPaths.length) {
    return { valid: false, format: '3mf', filename, errorCode: 'NO_MODEL_XML', error: 'No 3D/*.model XML payload found inside .3MF archive.' };
  }

  modelPaths.sort((a, b) => {
    const aRoot = a.toLowerCase() === '3d/3dmodel.model' ? 0 : 1;
    const bRoot = b.toLowerCase() === '3d/3dmodel.model' ? 0 : 1;
    return aRoot - bRoot || a.localeCompare(b);
  });

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const modelsByPath = new Map();
  const hexColors = [];
  let hasUvTexture = false;

  for (const name of entries.keys()) {
    if (/^3d\/textures\/.+\.(png|jpe?g)$/i.test(name)) hasUvTexture = true;
  }

  try {
    for (const mp of modelPaths) {
      const xmlBytes = await extractZipEntryBytes(uint8, entries.get(mp));
      const parsedModel = parseSingle3mfModelXml(decoder.decode(xmlBytes), mp);
      modelsByPath.set(mp, parsedModel);
      for (const hx of parsedModel.hexColors) {
        if (!hexColors.includes(hx)) hexColors.push(hx);
      }
    }
  } catch (err) {
    return { valid: false, format: '3mf', filename, errorCode: err.code || 'DECOMPRESS_ERROR', error: err.message || String(err) };
  }

  // Parse Bambu / Prusa / Orca extruder metadata & project filament colors in exact slot order
  const extruderSet = new Set();
  const partExtruderMap = new Map(); // object/part id -> 1-based extruder slot
  const msEntry = entries.get('Metadata/model_settings.config');
  if (msEntry) {
    try {
      const msTxt = decoder.decode(await extractZipEntryBytes(uint8, msEntry));
      const exRe = /key\s*=\s*["']extruder["']\s+value\s*=\s*["'](\d+)["']/gi;
      let em;
      while ((em = exRe.exec(msTxt)) !== null) extruderSet.add(parseInt(em[1], 10));

      // Map <part id="N">...<metadata key="extruder" value="E"/>...</part>
      const partBlockRe = /<part\b([^>]*)>([\s\S]*?)<\/part>/gi;
      let pm;
      while ((pm = partBlockRe.exec(msTxt)) !== null) {
        const pid = extractXmlAttr(pm[1], 'id');
        const pExM = /key\s*=\s*["']extruder["']\s+value\s*=\s*["'](\d+)["']/i.exec(pm[2]);
        if (pid && pExM) partExtruderMap.set(String(pid), Math.max(1, parseInt(pExM[1], 10)));
      }
      // Also check top-level <object id="N"> blocks without <part> children
      const objBlockRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
      let obm;
      while ((obm = objBlockRe.exec(msTxt)) !== null) {
        const oid = extractXmlAttr(obm[1], 'id');
        if (oid && !partExtruderMap.has(String(oid))) {
          const headOnly = obm[2].split(/<part\b/i)[0] || '';
          const oExM = /key\s*=\s*["']extruder["']\s+value\s*=\s*["'](\d+)["']/i.exec(headOnly);
          if (oExM) partExtruderMap.set(String(oid), Math.max(1, parseInt(oExM[1], 10)));
        }
      }
    } catch (_) {}
  }

  const orderedFilamentHexes = [];
  const psEntry = entries.get('Metadata/project_settings.config');
  if (psEntry) {
    try {
      const psObj = JSON.parse(decoder.decode(await extractZipEntryBytes(uint8, psEntry)));
      const filCols = psObj.filament_colour || psObj.filament_colors || [];
      if (Array.isArray(filCols)) {
        for (const c of filCols) {
          if (typeof c === 'string' && /^#[0-9A-Fa-f]{6}/.test(c)) {
            const hx = c.slice(0, 7).toUpperCase();
            orderedFilamentHexes.push(hx);
            if (!hexColors.includes(hx)) hexColors.push(hx);
          }
        }
      }
    } catch (_) {}
  }

  const paletteHexes = orderedFilamentHexes.length > 0
    ? orderedFilamentHexes.slice(0, 16)
    : (hexColors.length > 0 ? hexColors.slice(0, 16) : ['#DFD7C8', '#2C3545', '#D97706', '#2E7D5B']);

  const rootModel = modelsByPath.get(modelPaths[0]);
  const rootUnit = rootModel.rawUnit;
  const rootScale = rootModel.unitScale;

  // Estimate triangle count upfront so GrowableTriangleBuffer allocates once
  let approxTris = 0;
  for (const mdl of modelsByPath.values()) {
    for (const obj of mdl.objects.values()) {
      if (obj.tris) approxTris += Math.floor(obj.tris.length / 3);
    }
  }
  const sharedTriBuffer = new GrowableTriangleBuffer(Math.min(MAX_CAD_TRIANGLES, Math.max(1024, approxTris)));

  // Per-<mesh> object topology verification (prevents false non-manifold alarms on shared conformal AMS seams!)
  const partReports = [];
  let meshPartCount = 0;
  let componentRefCount = 0;
  let seenTotalTris = 0;

  // Track conformal inter-body shared mating edges across distinct <mesh> objects
  const globalVertexMap = new Map();
  let nextGlobalVid = 0;
  const globalEdgeOwner = new Map(); // edgeKey -> firstPartIdx
  const sharedInterBodySeamSet = new Set();

  function getGlobalVid(x, y, z) {
    const k = `${Math.fround(x) || 0},${Math.fround(y) || 0},${Math.fround(z) || 0}`;
    let g = globalVertexMap.get(k);
    if (g === undefined) {
      g = nextGlobalVid++;
      globalVertexMap.set(k, g);
    }
    return g;
  }

  function traverseObject(modelPath, objectId, affineM, depth, inheritedExtruder = 0) {
    if (depth > 16) return;
    let mdl = modelsByPath.get(modelPath);
    if (!mdl) {
      for (const [k, v] of modelsByPath.entries()) {
        if (k.toLowerCase() === modelPath.toLowerCase()) { mdl = v; break; }
      }
    }
    if (!mdl) return;
    const obj = mdl.objects.get(String(objectId));
    if (!obj) return;

    const assignedExt = partExtruderMap.get(String(obj.id)) || inheritedExtruder || 0;
    const effScale = mdl.unitScale || rootScale;

    if (obj.verts && obj.tris && obj.tris.length >= 3) {
      const partIdx = meshPartCount++;
      const fallbackSlot = Math.min(paletteHexes.length - 1, partIdx % paletteHexes.length);
      const baseColorIdx = assignedExt >= 1
        ? Math.min(paletteHexes.length - 1, assignedExt - 1)
        : (obj.pindex >= 0 ? Math.min(paletteHexes.length - 1, obj.pindex) : fallbackSlot);

      const partTopo = new TopologyAccumulator({ triBuffer: sharedTriBuffer, colorIdx: baseColorIdx });
      const v = obj.verts;
      const t = obj.tris;
      const tmIdx = obj.triMatIdx;
      const nVerts = v.length / 3;
      const nPartTris = Math.floor(t.length / 3);

      // Pre-transform all vertices of this <mesh> once in O(V) instead of 3x per triangle!
      const tvx = new Float32Array(nVerts);
      const tvy = new Float32Array(nVerts);
      const tvz = new Float32Array(nVerts);
      for (let vi = 0; vi < nVerts; vi++) {
        const x = v[vi * 3], y = v[vi * 3 + 1], z = v[vi * 3 + 2];
        tvx[vi] = (x * affineM[0] + y * affineM[3] + z * affineM[6] + affineM[9]) * effScale;
        tvy[vi] = (x * affineM[1] + y * affineM[4] + z * affineM[7] + affineM[10]) * effScale;
        tvz[vi] = (x * affineM[2] + y * affineM[5] + z * affineM[8] + affineM[11]) * effScale;
      }

      for (let ti = 0; ti < nPartTris; ti++) {
        seenTotalTris += 1;
        if (seenTotalTris > MAX_CAD_TRIANGLES) {
          const err = new Error(`Mesh exceeds safe in-browser limit of ${MAX_CAD_TRIANGLES.toLocaleString()} triangles.`);
          err.code = 'TRIANGLE_CAP_EXCEEDED';
          throw err;
        }
        const b = ti * 3;
        const i0 = t[b], i1 = t[b + 1], i2 = t[b + 2];
        if (i0 >= nVerts || i1 >= nVerts || i2 >= nVerts) continue;
        const triC = (tmIdx && tmIdx[ti] !== 255)
          ? Math.min(paletteHexes.length - 1, tmIdx[ti])
          : baseColorIdx;
        partTopo.addTriangle(
          tvx[i0], tvy[i0], tvz[i0],
          tvx[i1], tvy[i1], tvz[i1],
          tvx[i2], tvy[i2], tvz[i2],
          triC
        );
      }

      // Measure inter-body conformal seam edges cleanly across distinct mesh bodies
      if (approxTris <= 900000) {
        const localToGlobal = new Int32Array(partTopo.nextVid);
        for (const [vKey, lVid] of partTopo.vertexMap.entries()) {
          let g = globalVertexMap.get(vKey);
          if (g === undefined) {
            g = nextGlobalVid++;
            globalVertexMap.set(vKey, g);
          }
          localToGlobal[lVid] = g;
        }
        for (const rec of partTopo.undirectedEdges.values()) {
          const ga = localToGlobal[rec.lo];
          const gb = localToGlobal[rec.hi];
          const glo = ga < gb ? ga : gb;
          const ghi = ga < gb ? gb : ga;
          const gKey = ghi < 4194304 ? (glo * 4194304 + ghi) : `${glo}_${ghi}`;
          const prevOwner = globalEdgeOwner.get(gKey);
          if (prevOwner === undefined) {
            globalEdgeOwner.set(gKey, partIdx);
          } else if (prevOwner !== partIdx) {
            sharedInterBodySeamSet.add(gKey);
          }
        }
      }

      const ptf = partTopo.finalize();
      partReports.push({
        id: obj.id,
        name: obj.name,
        extruder: assignedExt || (baseColorIdx + 1),
        hexColor: paletteHexes[baseColorIdx] || '#DFD7C8',
        ...ptf
      });
    }

    for (const comp of obj.components) {
      componentRefCount += 1;
      const nextM = multiply3x4Affine(affineM, comp.transform);
      const compExt = partExtruderMap.get(String(comp.objectId)) || assignedExt;
      traverseObject(comp.modelPath || modelPath, comp.objectId, nextM, depth + 1, compExt);
    }
  }

  try {
    if (rootModel.buildItems.length > 0) {
      for (const item of rootModel.buildItems) {
        traverseObject(item.modelPath || rootModel.modelPath, item.objectId, item.transform, 0, partExtruderMap.get(String(item.objectId)) || 0);
      }
    } else {
      const idM = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
      for (const mdl of modelsByPath.values()) {
        for (const obj of mdl.objects.values()) {
          if (obj.verts && obj.tris && obj.tris.length >= 3) {
            traverseObject(mdl.modelPath, obj.id, idM, 0, partExtruderMap.get(String(obj.id)) || 0);
          }
        }
      }
    }
  } catch (err) {
    return { valid: false, format: '3mf', filename, errorCode: err.code || 'MESH_OVERFLOW', error: err.message || String(err) };
  }

  let totalFaces = 0;
  let totalEdges = 0;
  let totalVertices = 0;
  let openBoundaryEdges = 0;
  let nonManifoldEdges = 0;
  let windingFlipEdges = 0;
  let degenerateFaces = 0;
  let totalVolumeMm3 = 0;
  let allPartsManifold = partReports.length > 0;
  let allThreeFEqTwoE = partReports.length > 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const openEdgeSegments = [];
  const nonManifoldEdgeSegments = [];

  for (const pr of partReports) {
    if (pr.totalFaces <= 0) continue;
    totalFaces += pr.totalFaces;
    totalEdges += pr.totalEdges;
    totalVertices += pr.vertexCount;
    openBoundaryEdges += pr.openBoundaryEdges;
    nonManifoldEdges += pr.nonManifoldEdges;
    windingFlipEdges += pr.windingFlipEdges;
    degenerateFaces += pr.degenerateFaces;
    totalVolumeMm3 += pr.volumeMm3;
    if (!pr.isWatertight2Manifold) allPartsManifold = false;
    if (!pr.threeFEqTwoE) allThreeFEqTwoE = false;
    if (pr.bboxMin[0] < minX) minX = pr.bboxMin[0];
    if (pr.bboxMin[1] < minY) minY = pr.bboxMin[1];
    if (pr.bboxMin[2] < minZ) minZ = pr.bboxMin[2];
    if (pr.bboxMax[0] > maxX) maxX = pr.bboxMax[0];
    if (pr.bboxMax[1] > maxY) maxY = pr.bboxMax[1];
    if (pr.bboxMax[2] > maxZ) maxZ = pr.bboxMax[2];
    for (const s of pr.openEdgeSegments) {
      if (openEdgeSegments.length < 450) openEdgeSegments.push(s);
    }
    for (const s of pr.nonManifoldEdgeSegments) {
      if (nonManifoldEdgeSegments.length < 450) nonManifoldEdgeSegments.push(s);
    }
  }

  if (totalFaces <= 0) {
    return { valid: false, format: '3mf', filename, errorCode: 'EMPTY_MESH', error: 'No valid 3D mesh triangles found in .3MF archive.' };
  }

  const finalizedTriBuf = sharedTriBuffer.finalize();
  const spanXyzMm = [Math.max(0, maxX - minX), Math.max(0, maxY - minY), Math.max(0, maxZ - minZ)];
  const rawSpanXyz = [
    spanXyzMm[0] / Math.max(1e-9, rootScale),
    spanXyzMm[1] / Math.max(1e-9, rootScale),
    spanXyzMm[2] / Math.max(1e-9, rootScale)
  ];
  const usedColorSet = new Set();
  for (let i = 0; i < finalizedTriBuf.count; i++) usedColorSet.add(finalizedTriBuf.colors[i]);
  const extruderCount = Math.max(
    1,
    extruderSet.size || usedColorSet.size || Math.min(4, orderedFilamentHexes.length || hexColors.length) || 1
  );
  const zMinMm = minZ;
  const sharedInterBodySeamEdges = sharedInterBodySeamSet.size;

  const report = {
    valid: true,
    format: '3mf',
    is3d: true,
    filename,
    byteLength: uint8.byteLength,
    declaredUnit: rootUnit,
    unitDeclaredExplicit: true,
    unitScaleToMm: rootScale,
    rawSpanXyz,
    spanXyzMm,
    bboxMinMm: [minX, minY, minZ],
    bboxMaxMm: [maxX, maxY, maxZ],
    zMinMm,
    floatingAboveBed: zMinMm > 0.12,
    objectCount: Math.max(1, meshPartCount),
    componentCount: componentRefCount,
    modelFileCount: modelPaths.length,
    extruderCount,
    hasUvTexture,
    hexColors: paletteHexes.slice(0, 8),
    paletteHexes,
    totalFaces,
    totalEdges,
    vertexCount: nextGlobalVid || totalVertices,
    threeFEqTwoE: allThreeFEqTwoE,
    isManifoldClosed: allPartsManifold,
    openBoundaryEdges,
    nonManifoldEdges,
    windingFlipEdges,
    degenerateFaces,
    sharedInterBodySeamEdges,
    volumeMm3: totalVolumeMm3,
    renderTris: finalizedTriBuf.tris,
    renderTriColors: finalizedTriBuf.colors,
    previewTris: finalizedTriBuf.tris,
    openEdgeSegments,
    nonManifoldEdgeSegments,
    defectEdgeSegments: [...openEdgeSegments, ...nonManifoldEdgeSegments]
  };
  report.scaleDrift = detectCadScaleDrift(report, 1.0);
  return report;
}

/* ==========================================================================
 * 4. PURE-BROWSER .STL PARSER (Binary & ASCII, Header-"solid" Safe)
 * ========================================================================== */

function isLikelyBinaryStl(uint8) {
  if (uint8.byteLength < 84) return false;
  const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  const triCount = dv.getUint32(80, true);
  const expected = 84 + triCount * 50;
  if (triCount > 0 && (expected === uint8.byteLength || expected + 2 === uint8.byteLength)) {
    return true;
  }
  // Check for non-text binary bytes in first 512 bytes after 80-byte header
  const probeEnd = Math.min(uint8.byteLength, 512);
  for (let i = 84; i < probeEnd; i++) {
    const b = uint8[i];
    if (b === 0) return true;
  }
  return false;
}

export function parseStlBytes(uint8, filename = 'model.stl') {
  if (uint8.byteLength > MAX_CAD_ARCHIVE_BYTES) {
    return {
      valid: false,
      format: 'stl',
      filename,
      errorCode: 'FILE_TOO_LARGE',
      error: `STL file is ${(uint8.byteLength / (1024 * 1024)).toFixed(1)} MB (exceeds safe 128 MB in-browser limit).`
    };
  }
  if (uint8.byteLength < 15) {
    return { valid: false, format: 'stl', filename, errorCode: 'EMPTY_STL', error: 'STL file is empty or truncated.' };
  }

  const stlTriGuess = isLikelyBinaryStl(uint8)
    ? Math.min(MAX_CAD_TRIANGLES, Math.max(256, Math.floor((uint8.byteLength - 84) / 50)))
    : 4096;
  const stlTriBuf = new GrowableTriangleBuffer(stlTriGuess);
  const topo = new TopologyAccumulator({ triBuffer: stlTriBuf, colorIdx: 0 });
  let encoding = 'binary';

  try {
    if (isLikelyBinaryStl(uint8)) {
      const dv = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
      const triCount = dv.getUint32(80, true);
      if (triCount > MAX_CAD_TRIANGLES) {
        return {
          valid: false,
          format: 'stl',
          filename,
          errorCode: 'TRIANGLE_CAP_EXCEEDED',
          error: `STL contains ${triCount.toLocaleString()} triangles (exceeds safe 2.5M browser cap).`
        };
      }
      const maxReadable = Math.min(triCount, Math.floor((uint8.byteLength - 84) / 50));
      for (let i = 0; i < maxReadable; i++) {
        const off = 84 + i * 50 + 12; // skip 12-byte facet normal
        topo.addTriangle(
          dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true),
          dv.getFloat32(off + 12, true), dv.getFloat32(off + 16, true), dv.getFloat32(off + 20, true),
          dv.getFloat32(off + 24, true), dv.getFloat32(off + 28, true), dv.getFloat32(off + 32, true)
        );
      }
    } else {
      encoding = 'ascii';
      const txt = new TextDecoder('utf-8', { fatal: false }).decode(uint8);
      const vRe = /vertex\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/gi;
      const buf = [];
      let m;
      while ((m = vRe.exec(txt)) !== null) {
        buf.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
        if (buf.length === 9) {
          topo.addTriangle(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7], buf[8]);
          buf.length = 0;
        }
      }
    }
  } catch (err) {
    return { valid: false, format: 'stl', filename, errorCode: err.code || 'STL_PARSE_ERROR', error: err.message || String(err) };
  }

  const tf = topo.finalize();
  if (tf.totalFaces <= 0) {
    return { valid: false, format: 'stl', filename, errorCode: 'EMPTY_MESH', error: 'No valid triangles found in .STL file.' };
  }

  const zMinMm = tf.bboxMin[2];
  const report = {
    valid: true,
    format: 'stl',
    stlEncoding: encoding,
    is3d: true,
    filename,
    byteLength: uint8.byteLength,
    declaredUnit: 'unitless (assumed mm)',
    unitDeclaredExplicit: false,
    unitScaleToMm: 1.0,
    rawSpanXyz: tf.spanXyz.slice(),
    spanXyzMm: tf.spanXyz,
    bboxMinMm: tf.bboxMin,
    bboxMaxMm: tf.bboxMax,
    zMinMm,
    floatingAboveBed: zMinMm > 0.12 && zMinMm < 50.0 && tf.bboxMax[2] > zMinMm,
    objectCount: 1,
    extruderCount: 1,
    hexColors: ['#D8CFC0'],
    paletteHexes: ['#D8CFC0'],
    totalFaces: tf.totalFaces,
    totalEdges: tf.totalEdges,
    vertexCount: tf.vertexCount,
    threeFEqTwoE: tf.threeFEqTwoE,
    isManifoldClosed: tf.isWatertight2Manifold,
    openBoundaryEdges: tf.openBoundaryEdges,
    nonManifoldEdges: tf.nonManifoldEdges,
    windingFlipEdges: tf.windingFlipEdges,
    degenerateFaces: tf.degenerateFaces,
    sharedInterBodySeamEdges: 0,
    volumeMm3: tf.volumeMm3,
    renderTris: tf.renderTris,
    renderTriColors: tf.renderTriColors,
    previewTris: tf.previewTris,
    openEdgeSegments: tf.openEdgeSegments,
    nonManifoldEdgeSegments: tf.nonManifoldEdgeSegments,
    defectEdgeSegments: tf.defectEdgeSegments
  };
  report.scaleDrift = detectCadScaleDrift(report, 1.0);
  return report;
}

/* ==========================================================================
 * 5. PURE-BROWSER ISO 10303-21 AP214 / AP203 .STEP PARSER
 *    (Supports BOTH MANIFOLD_SOLID_BREP/BREP_WITH_VOIDS & EXTRUDED_AREA_SOLID!)
 * ========================================================================== */

export function parseStepBytes(uint8, filename = 'part.step') {
  if (uint8.byteLength > MAX_CAD_ARCHIVE_BYTES) {
    return {
      valid: false,
      format: 'step',
      filename,
      errorCode: 'FILE_TOO_LARGE',
      error: `STEP file is ${(uint8.byteLength / (1024 * 1024)).toFixed(1)} MB (exceeds safe 128 MB browser limit).`
    };
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(uint8);
  if (!/ISO-10303-21/i.test(rawText.slice(0, 1024))) {
    return { valid: false, format: 'step', filename, errorCode: 'NOT_STEP', error: 'Missing ISO-10303-21 header in .STEP/.STP file.' };
  }

  // Strip block comments safely so entity scanners never trip on commented text
  const cleanText = rawText.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const schemaMatch = /FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i.exec(cleanText);
  const stepSchema = schemaMatch ? schemaMatch[1] : 'AP214';

  // 1. Unit Detection: SI_UNIT & CONVERSION_BASED_UNIT('INCH' / 'FOOT', #ref)
  let unitScaleToMm = 1.0;
  let declaredUnit = 'millimeter';
  let unitDeclaredExplicit = false;

  if (/CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(cleanText)) {
    unitScaleToMm = 25.4;
    declaredUnit = 'inch';
    unitDeclaredExplicit = true;
  } else if (/CONVERSION_BASED_UNIT\s*\(\s*'FOOT'/i.test(cleanText)) {
    unitScaleToMm = 304.8;
    declaredUnit = 'foot';
    unitDeclaredExplicit = true;
  } else {
    const convMatch = /CONVERSION_BASED_UNIT\s*\(\s*'([^']+)'\s*,\s*#(\d+)\s*\)/i.exec(cleanText);
    if (convMatch) {
      const uLbl = convMatch[1].toLowerCase();
      const refId = convMatch[2];
      const lmRe = new RegExp(`#${refId}\\s*=\\s*LENGTH_MEASURE_WITH_UNIT\\s*\\(\\s*LENGTH_MEASURE\\s*\\(\\s*([-+]?[0-9.eE+-]+)\\s*\\)`, 'i');
      const lm = lmRe.exec(cleanText);
      if (lm) {
        const val = parseFloat(lm[1]);
        if (Number.isFinite(val) && val > 0) {
          const baseSi = /SI_UNIT\s*\(\s*\$?\s*,\s*\.METRE\.\s*\)/i.test(cleanText) && !/\.MILLI\./i.test(cleanText) ? 1000.0 : 1.0;
          unitScaleToMm = val * baseSi;
          declaredUnit = uLbl;
          unitDeclaredExplicit = true;
        }
      }
    }
    if (!unitDeclaredExplicit) {
      if (/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/i.test(cleanText)) {
        unitScaleToMm = 1.0;
        declaredUnit = 'millimeter';
        unitDeclaredExplicit = true;
      } else if (/SI_UNIT\s*\(\s*\.CENTI\.\s*,\s*\.METRE\.\s*\)/i.test(cleanText)) {
        unitScaleToMm = 10.0;
        declaredUnit = 'centimeter';
        unitDeclaredExplicit = true;
      } else if (/SI_UNIT\s*\(\s*\.MICRO\.\s*,\s*\.METRE\.\s*\)/i.test(cleanText)) {
        unitScaleToMm = 0.001;
        declaredUnit = 'micron';
        unitDeclaredExplicit = true;
      } else if (/SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\.\s*\)/i.test(cleanText)) {
        unitScaleToMm = 1000.0;
        declaredUnit = 'meter';
        unitDeclaredExplicit = true;
      }
    }
  }

  // 2. Index Cartesian Points, Directions, Axis2 Placements, Circles, Polylines & Solid Entities
  const points = new Map();     // id -> [x, y, z] (raw file units)
  const directions = new Map(); // id -> [dx, dy, dz]
  const axes = new Map();       // id -> { locId, zDirId, xDirId }
  const circles = new Map();    // id -> { axisId, r }
  const polylines = [];         // arrays of point IDs
  const hexColors = [];
  const cylinderRadiiRaw = [];

  let manifoldSolidCount = 0;
  let brepWithVoidsCount = 0;
  let extrudedAreaSolidCount = 0;
  let closedShellCount = 0;
  let openShellCount = 0;
  let advancedFaceCount = 0;
  const extrusions = []; // { dirId, depth }
  const orientedEdgeCounts = new Map(); // edgeCurveId -> { t: 0, f: 0 }

  const stmtRe = /#(\d+)\s*=\s*([^;]+);/g;
  let sm;
  while ((sm = stmtRe.exec(cleanText)) !== null) {
    const id = parseInt(sm[1], 10);
    const rhs = sm[2].trim();
    const uRhs = rhs.toUpperCase();

    if (uRhs.startsWith('CARTESIAN_POINT')) {
      const pm = /\(\s*'[^']*'\s*,\s*\(\s*([-+]?[0-9.eE+-]+)\s*,\s*([-+]?[0-9.eE+-]+)(?:\s*,\s*([-+]?[0-9.eE+-]+))?\s*\)\s*\)/.exec(rhs);
      if (pm) {
        points.set(id, [parseFloat(pm[1]) || 0, parseFloat(pm[2]) || 0, pm[3] !== undefined ? (parseFloat(pm[3]) || 0) : 0]);
      }
    } else if (uRhs.startsWith('DIRECTION')) {
      const dm = /\(\s*'[^']*'\s*,\s*\(\s*([-+]?[0-9.eE+-]+)\s*,\s*([-+]?[0-9.eE+-]+)(?:\s*,\s*([-+]?[0-9.eE+-]+))?\s*\)\s*\)/.exec(rhs);
      if (dm) {
        directions.set(id, [parseFloat(dm[1]) || 0, parseFloat(dm[2]) || 0, dm[3] !== undefined ? (parseFloat(dm[3]) || 0) : 0]);
      }
    } else if (uRhs.startsWith('AXIS2_PLACEMENT_3D') || uRhs.startsWith('AXIS2_PLACEMENT_2D')) {
      const am = /\(\s*'[^']*'\s*,\s*#(\d+)(?:\s*,\s*(?:#(\d+)|\$))?(?:\s*,\s*(?:#(\d+)|\$))?/.exec(rhs);
      if (am) {
        axes.set(id, {
          locId: parseInt(am[1], 10),
          zDirId: am[2] ? parseInt(am[2], 10) : 0,
          xDirId: am[3] ? parseInt(am[3], 10) : 0
        });
      }
    } else if (uRhs.startsWith('CIRCLE')) {
      const cm = /\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*([-+]?[0-9.eE+-]+)\s*\)/.exec(rhs);
      if (cm) {
        circles.set(id, { axisId: parseInt(cm[1], 10), r: Math.abs(parseFloat(cm[2]) || 0) });
      }
    } else if (uRhs.startsWith('CYLINDRICAL_SURFACE')) {
      const cym = /\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*([-+]?[0-9.eE+-]+)\s*\)/.exec(rhs);
      if (cym) {
        const rad = Math.abs(parseFloat(cym[2]) || 0);
        if (rad > 0) cylinderRadiiRaw.push(rad);
      }
    } else if (uRhs.startsWith('POLYLINE')) {
      const inner = /\(\s*'[^']*'\s*,\s*\(([^)]+)\)\s*\)/.exec(rhs);
      if (inner) {
        const pids = [];
        const pRefRe = /#(\d+)/g;
        let pr;
        while ((pr = pRefRe.exec(inner[1])) !== null) pids.push(parseInt(pr[1], 10));
        if (pids.length >= 2 && polylines.length < 2500) polylines.push(pids);
      }
    } else if (uRhs.startsWith('MANIFOLD_SOLID_BREP')) {
      manifoldSolidCount += 1;
    } else if (uRhs.startsWith('BREP_WITH_VOIDS')) {
      brepWithVoidsCount += 1;
    } else if (uRhs.startsWith('EXTRUDED_AREA_SOLID')) {
      extrudedAreaSolidCount += 1;
      const em = /\(\s*'[^']*'\s*,\s*#\d+\s*,\s*#\d+\s*,\s*#(\d+)\s*,\s*([-+]?[0-9.eE+-]+)\s*\)/.exec(rhs);
      if (em) extrusions.push({ dirId: parseInt(em[1], 10), depth: parseFloat(em[2]) || 0 });
    } else if (uRhs.startsWith('CLOSED_SHELL')) {
      closedShellCount += 1;
    } else if (uRhs.startsWith('OPEN_SHELL') || uRhs.startsWith('SHELL_BASED_SURFACE_MODEL')) {
      openShellCount += 1;
    } else if (uRhs.startsWith('ADVANCED_FACE') || uRhs.startsWith('FACE_SURFACE')) {
      advancedFaceCount += 1;
    } else if (uRhs.startsWith('ORIENTED_EDGE')) {
      const oem = /ORIENTED_EDGE\s*\(\s*'[^']*'\s*,\s*[^,]+,\s*[^,]+,\s*#(\d+)\s*,\s*\.(T|F)\.\s*\)/i.exec(rhs);
      if (oem) {
        const ecId = parseInt(oem[1], 10);
        const sense = oem[2].toUpperCase();
        let rec = orientedEdgeCounts.get(ecId);
        if (!rec) { rec = { t: 0, f: 0 }; orientedEdgeCounts.set(ecId, rec); }
        if (sense === 'T') rec.t += 1;
        else rec.f += 1;
      }
    } else if (uRhs.startsWith('COLOUR_RGB')) {
      const rgbm = /\(\s*'[^']*'\s*,\s*([-+]?[0-9.eE+-]+)\s*,\s*([-+]?[0-9.eE+-]+)\s*,\s*([-+]?[0-9.eE+-]+)\s*\)/.exec(rhs);
      if (rgbm) {
        const r = Math.max(0, Math.min(255, Math.round((parseFloat(rgbm[1]) || 0) * 255)));
        const g = Math.max(0, Math.min(255, Math.round((parseFloat(rgbm[2]) || 0) * 255)));
        const b = Math.max(0, Math.min(255, Math.round((parseFloat(rgbm[3]) || 0) * 255)));
        const hx = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
        if (!hexColors.includes(hx)) hexColors.push(hx);
      }
    }
  }

  if (points.size === 0) {
    return { valid: false, format: 'step', filename, errorCode: 'NO_GEOMETRY', error: 'No CARTESIAN_POINT geometry found in .STEP file.' };
  }

  // Filter out pure origin / unit-axis placement points when computing physical part bbox if geometric vertices exist
  const axisLocIds = new Set();
  for (const ax of axes.values()) axisLocIds.add(ax.locId);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const geomPointCount = points.size - axisLocIds.size;

  for (const [pid, pt] of points.entries()) {
    if (geomPointCount >= 4 && axisLocIds.has(pid)) continue;
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[2] < minZ) minZ = pt[2];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
    if (pt[2] > maxZ) maxZ = pt[2];
  }

  // Include CIRCLE cardinal extrema (crucial for EXTRUDED_AREA_SOLID circular medallions & tap bores!)
  const previewPolylines = [];
  for (const cir of circles.values()) {
    const ax = axes.get(cir.axisId);
    if (!ax) continue;
    const ctr = points.get(ax.locId);
    if (!ctr || cir.r <= 0) continue;
    const zDir = directions.get(ax.zDirId) || [0, 0, 1];
    // Horizontal XY plane circle when |zDir[2]| >= 0.98
    if (Math.abs(zDir[2]) >= 0.95) {
      if (ctr[0] - cir.r < minX) minX = ctr[0] - cir.r;
      if (ctr[0] + cir.r > maxX) maxX = ctr[0] + cir.r;
      if (ctr[1] - cir.r < minY) minY = ctr[1] - cir.r;
      if (ctr[1] + cir.r > maxY) maxY = ctr[1] + cir.r;
      if (ctr[2] < minZ) minZ = ctr[2];
      if (ctr[2] > maxZ) maxZ = ctr[2];
      if (previewPolylines.length < 1800) {
        const ring = [];
        for (let s = 0; s <= 36; s++) {
          const ang = (s / 36) * Math.PI * 2;
          ring.push([
            (ctr[0] + cir.r * Math.cos(ang)) * unitScaleToMm,
            (ctr[1] + cir.r * Math.sin(ang)) * unitScaleToMm
          ]);
        }
        previewPolylines.push({ pts: ring, layer: 'BREP_CIRCLE', closed: true });
      }
    }
  }

  // Propagate EXTRUDED_AREA_SOLID extrusion vectors so Z thickness on swept 2D profiles is exact!
  if (extrusions.length > 0 && Number.isFinite(minZ)) {
    const baseMinZ = minZ;
    const baseMaxZ = maxZ;
    for (const ex of extrusions) {
      const dir = directions.get(ex.dirId) || [0, 0, 1];
      const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const dz = (dir[2] / dLen) * ex.depth;
      if (dz >= 0) maxZ = Math.max(maxZ, baseMinZ + dz, baseMaxZ);
      else minZ = Math.min(minZ, baseMaxZ + dz, baseMinZ);
    }
  }

  for (const pids of polylines) {
    const poly = [];
    for (let i = 0; i < pids.length; i++) {
      const p = points.get(pids[i]);
      if (p) poly.push([p[0] * unitScaleToMm, p[1] * unitScaleToMm]);
    }
    if (poly.length >= 2) {
      const first = poly[0], last = poly[poly.length - 1];
      const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-3;
      previewPolylines.push({ pts: poly, layer: 'STEP_BREP', closed });
    }
  }

  // Fallback preview scatter segments if B-Rep uses BSPLINE/LINE without POLYLINE entities
  if (previewPolylines.length === 0) {
    const cloud = [];
    let stride = Math.max(1, Math.floor(points.size / 1200));
    let idx = 0;
    for (const [pid, pt] of points.entries()) {
      if (geomPointCount >= 4 && axisLocIds.has(pid)) continue;
      if ((idx++ % stride) === 0) cloud.push([pt[0] * unitScaleToMm, pt[1] * unitScaleToMm]);
    }
    if (cloud.length >= 2) previewPolylines.push({ pts: cloud, layer: 'STEP_POINTS', closed: false, isPointCloud: true });
  }

  // Evaluate dual B-Rep closure parity (Safeguard 1):
  //  - Faceted/Analytical MANIFOLD_SOLID_BREP / BREP_WITH_VOIDS: check CLOSED_SHELL >= 1, OPEN_SHELL == 0, and ORIENTED_EDGE .T./.F. balance
  //  - Prismatic EXTRUDED_AREA_SOLID: valid analytical swept solid by construction when depth > 0
  const totalSolidBodies = manifoldSolidCount + brepWithVoidsCount + extrudedAreaSolidCount;
  let unmatchedOrientedEdges = 0;
  let nonManifoldOrientedEdges = 0;
  for (const rec of orientedEdgeCounts.values()) {
    const tot = rec.t + rec.f;
    if (tot === 1) unmatchedOrientedEdges += 1;
    else if (tot > 2 && (rec.t !== rec.f)) nonManifoldOrientedEdges += 1;
    else if (tot === 2 && (rec.t !== 1 || rec.f !== 1)) unmatchedOrientedEdges += 1;
  }

  const hasValidManifoldBrep = (manifoldSolidCount + brepWithVoidsCount) > 0 &&
    closedShellCount > 0 &&
    openShellCount === 0 &&
    unmatchedOrientedEdges === 0 &&
    nonManifoldOrientedEdges === 0;
  const hasValidExtrudedSolid = extrudedAreaSolidCount > 0 && openShellCount === 0;
  const isClosedBrep = Boolean((hasValidManifoldBrep || hasValidExtrudedSolid) && totalSolidBodies > 0);

  const rawSpanXyz = [
    Number.isFinite(minX) ? Math.max(0, maxX - minX) : 0,
    Number.isFinite(minY) ? Math.max(0, maxY - minY) : 0,
    Number.isFinite(minZ) ? Math.max(0, maxZ - minZ) : 0
  ];
  const spanXyzMm = [
    rawSpanXyz[0] * unitScaleToMm,
    rawSpanXyz[1] * unitScaleToMm,
    rawSpanXyz[2] * unitScaleToMm
  ];
  const bboxMinMm = [
    (Number.isFinite(minX) ? minX : 0) * unitScaleToMm,
    (Number.isFinite(minY) ? minY : 0) * unitScaleToMm,
    (Number.isFinite(minZ) ? minZ : 0) * unitScaleToMm
  ];
  const bboxMaxMm = [
    (Number.isFinite(maxX) ? maxX : 0) * unitScaleToMm,
    (Number.isFinite(maxY) ? maxY : 0) * unitScaleToMm,
    (Number.isFinite(maxZ) ? maxZ : 0) * unitScaleToMm
  ];

  const cylinderDiametersMm = Array.from(
    new Set(cylinderRadiiRaw.map((r) => Number((2.0 * r * unitScaleToMm).toFixed(2))))
  ).sort((a, b) => a - b);

  const report = {
    valid: true,
    format: 'step',
    stepSchema,
    is3d: true,
    filename,
    byteLength: uint8.byteLength,
    declaredUnit,
    unitDeclaredExplicit,
    unitScaleToMm,
    rawSpanXyz,
    spanXyzMm,
    bboxMinMm,
    bboxMaxMm,
    zMinMm: bboxMinMm[2],
    floatingAboveBed: bboxMinMm[2] > 0.12 && spanXyzMm[2] > 0,
    solidBodyCount: totalSolidBodies,
    manifoldSolidCount,
    brepWithVoidsCount,
    extrudedAreaSolidCount,
    closedShellCount,
    openShellCount,
    advancedFaceCount,
    orientedEdgeCurveCount: orientedEdgeCounts.size,
    openBoundaryEdges: unmatchedOrientedEdges,
    nonManifoldEdges: nonManifoldOrientedEdges,
    isManifoldClosed: isClosedBrep,
    cylinderDiametersMm,
    objectCount: Math.max(1, totalSolidBodies),
    extruderCount: Math.max(1, Math.min(4, hexColors.length || 1)),
    hexColors: hexColors.length ? hexColors.slice(0, 8) : ['#22D3EE'],
    previewPolylines
  };
  report.scaleDrift = detectCadScaleDrift(report, 1.0);
  return report;
}

/* ==========================================================================
 * 6. ZERO-XSS .SVG & .DXF 2D CAD VECTOR PARSERS
 * ========================================================================== */

function parseSvgLengthUnit(rawAttr) {
  const s = String(rawAttr || '').trim();
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([a-zA-Z%]*)$/.exec(s);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;
  const unitMap = {
    mm: { scale: 1.0, declared: true, unit: 'millimeter' },
    cm: { scale: 10.0, declared: true, unit: 'centimeter' },
    in: { scale: 25.4, declared: true, unit: 'inch' },
    pt: { scale: 25.4 / 72.0, declared: true, unit: 'pt (1/72 in)' },
    pc: { scale: 25.4 / 6.0, declared: true, unit: 'pc (1/6 in)' },
    px: { scale: 25.4 / 96.0, declared: false, unit: 'px (96 DPI CSS)' },
    '': { scale: 1.0, declared: false, unit: 'unitless user-units' }
  };
  const info = unitMap[unit] || { scale: 1.0, declared: false, unit: unit || 'unitless' };
  return { value: val, mm: val * info.scale, ...info };
}

function sampleSvgPathData(dStr) {
  const tokens = String(dStr || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return { subpaths: [], bezierCount: 0 };

  const subpaths = [];
  let curPts = [];
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let prevCtrlX = 0, prevCtrlY = 0;
  let cmd = '';
  let idx = 0;
  let bezierCount = 0;

  const nextNum = () => (idx < tokens.length ? parseFloat(tokens[idx++]) : 0);
  const hasNum = () => idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]);

  while (idx < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[idx])) {
      cmd = tokens[idx++];
    }
    if (!cmd) break;

    if (cmd === 'M' || cmd === 'm') {
      if (curPts.length >= 2) subpaths.push({ pts: curPts, closed: false });
      const nx = nextNum(), ny = nextNum();
      cx = cmd === 'm' ? cx + nx : nx;
      cy = cmd === 'm' ? cy + ny : ny;
      sx = cx; sy = cy;
      curPts = [[cx, cy]];
      prevCtrlX = cx; prevCtrlY = cy;
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      while (hasNum()) {
        const nx = nextNum(), ny = nextNum();
        cx = cmd === 'l' ? cx + nx : nx;
        cy = cmd === 'l' ? cy + ny : ny;
        curPts.push([cx, cy]);
        prevCtrlX = cx; prevCtrlY = cy;
      }
    } else if (cmd === 'H' || cmd === 'h') {
      while (hasNum()) {
        const nx = nextNum();
        cx = cmd === 'h' ? cx + nx : nx;
        curPts.push([cx, cy]);
        prevCtrlX = cx; prevCtrlY = cy;
      }
    } else if (cmd === 'V' || cmd === 'v') {
      while (hasNum()) {
        const ny = nextNum();
        cy = cmd === 'v' ? cy + ny : ny;
        curPts.push([cx, cy]);
        prevCtrlX = cx; prevCtrlY = cy;
      }
    } else if (cmd === 'C' || cmd === 'c') {
      while (hasNum()) {
        const x1 = cmd === 'c' ? cx + nextNum() : nextNum();
        const y1 = cmd === 'c' ? cy + nextNum() : nextNum();
        const x2 = cmd === 'c' ? cx + nextNum() : nextNum();
        const y2 = cmd === 'c' ? cy + nextNum() : nextNum();
        const x3 = cmd === 'c' ? cx + nextNum() : nextNum();
        const y3 = cmd === 'c' ? cy + nextNum() : nextNum();
        for (let s = 1; s <= 6; s++) {
          const t = s / 6, mt = 1 - t;
          const px = mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
          const py = mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
          curPts.push([px, py]);
        }
        cx = x3; cy = y3;
        prevCtrlX = x2; prevCtrlY = y2;
        bezierCount += 1;
      }
    } else if (cmd === 'S' || cmd === 's') {
      while (hasNum()) {
        const x1 = 2 * cx - prevCtrlX;
        const y1 = 2 * cy - prevCtrlY;
        const x2 = cmd === 's' ? cx + nextNum() : nextNum();
        const y2 = cmd === 's' ? cy + nextNum() : nextNum();
        const x3 = cmd === 's' ? cx + nextNum() : nextNum();
        const y3 = cmd === 's' ? cy + nextNum() : nextNum();
        for (let s = 1; s <= 6; s++) {
          const t = s / 6, mt = 1 - t;
          curPts.push([
            mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
            mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3
          ]);
        }
        cx = x3; cy = y3;
        prevCtrlX = x2; prevCtrlY = y2;
        bezierCount += 1;
      }
    } else if (cmd === 'Q' || cmd === 'q') {
      while (hasNum()) {
        const x1 = cmd === 'q' ? cx + nextNum() : nextNum();
        const y1 = cmd === 'q' ? cy + nextNum() : nextNum();
        const x2 = cmd === 'q' ? cx + nextNum() : nextNum();
        const y2 = cmd === 'q' ? cy + nextNum() : nextNum();
        for (let s = 1; s <= 5; s++) {
          const t = s / 5, mt = 1 - t;
          curPts.push([mt * mt * cx + 2 * mt * t * x1 + t * t * x2, mt * mt * cy + 2 * mt * t * y1 + t * t * y2]);
        }
        cx = x2; cy = y2;
        prevCtrlX = x1; prevCtrlY = y1;
        bezierCount += 1;
      }
    } else if (cmd === 'A' || cmd === 'a') {
      while (hasNum()) {
        nextNum(); nextNum(); nextNum(); nextNum(); nextNum();
        const x2 = cmd === 'a' ? cx + nextNum() : nextNum();
        const y2 = cmd === 'a' ? cy + nextNum() : nextNum();
        curPts.push([x2, y2]);
        cx = x2; cy = y2;
      }
    } else if (cmd === 'Z' || cmd === 'z') {
      if (curPts.length >= 2) {
        curPts.push([sx, sy]);
        subpaths.push({ pts: curPts, closed: true });
      }
      curPts = [];
      cx = sx; cy = sy;
      cmd = '';
    } else {
      idx += 1;
    }
  }
  if (curPts.length >= 2) subpaths.push({ pts: curPts, closed: false });
  return { subpaths, bezierCount };
}

export function parseSvgText(svgText, filename = 'vectors.svg', byteLength = 0) {
  const txt = String(svgText || '');
  if (!/<svg[\s>]/i.test(txt)) {
    return { valid: false, format: 'svg', filename, errorCode: 'NOT_SVG', error: 'File does not contain a root <svg> element.' };
  }

  let svgAttrs = '';
  const pathElements = [];

  // Use safe browser DOMParser('image/svg+xml') when available (never attached to live DOM -> zero XSS!)
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
    const parserErr = doc.querySelector && doc.querySelector('parsererror');
    const root = doc.documentElement;
    if (!parserErr && root && root.tagName && root.tagName.toLowerCase().endsWith('svg')) {
      svgAttrs = `width="${root.getAttribute('width') || ''}" height="${root.getAttribute('height') || ''}" viewBox="${root.getAttribute('viewBox') || ''}"`;
      const nodes = root.querySelectorAll('path, rect, circle, ellipse, polygon, polyline');
      nodes.forEach((el) => {
        const tag = el.tagName.toLowerCase();
        const id = el.getAttribute('id') || '';
        const stroke = el.getAttribute('stroke') || '';
        const fill = el.getAttribute('fill') || '';
        if (tag === 'path') {
          pathElements.push({ id, stroke, fill, d: el.getAttribute('d') || '' });
        } else if (tag === 'rect') {
          const x = parseFloat(el.getAttribute('x')) || 0;
          const y = parseFloat(el.getAttribute('y')) || 0;
          const w = parseFloat(el.getAttribute('width')) || 0;
          const h = parseFloat(el.getAttribute('height')) || 0;
          if (w > 0 && h > 0) {
            pathElements.push({ id, stroke, fill, d: `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z` });
          }
        } else if (tag === 'circle' || tag === 'ellipse') {
          const cx = parseFloat(el.getAttribute('cx')) || 0;
          const cy = parseFloat(el.getAttribute('cy')) || 0;
          const rx = tag === 'circle' ? (parseFloat(el.getAttribute('r')) || 0) : (parseFloat(el.getAttribute('rx')) || 0);
          const ry = tag === 'circle' ? rx : (parseFloat(el.getAttribute('ry')) || 0);
          if (rx > 0 && ry > 0) {
            let d = '';
            for (let s = 0; s <= 32; s++) {
              const a = (s / 32) * Math.PI * 2;
              d += `${s === 0 ? 'M' : ' L'} ${(cx + rx * Math.cos(a)).toFixed(4)} ${(cy + ry * Math.sin(a)).toFixed(4)}`;
            }
            pathElements.push({ id, stroke, fill, d: d + ' Z' });
          }
        } else if (tag === 'polygon' || tag === 'polyline') {
          const nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
          if (nums.length >= 4) {
            let d = `M ${nums[0]} ${nums[1]}`;
            for (let i = 2; i + 1 < nums.length; i += 2) d += ` L ${nums[i]} ${nums[i + 1]}`;
            if (tag === 'polygon') d += ' Z';
            pathElements.push({ id, stroke, fill, d });
          }
        }
      });
    }
  }

  // Headless Node / fallback attribute scanner (also zero DOM/innerHTML evaluation, quoted-'>' safe)
  if (!svgAttrs) {
    const sm = /<svg\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/i.exec(txt);
    svgAttrs = sm ? sm[1] : '';
    const cleanNoScripts = txt.replace(/<script[\s\S]*?<\/script>/gi, '');
    const pRe = /<path\b((?:"[^"]*"|'[^']*'|[^>"'])*)\/?>/gi;
    let pm;
    while ((pm = pRe.exec(cleanNoScripts)) !== null) {
      const a = pm[1];
      pathElements.push({
        id: extractXmlAttr(a, 'id'),
        stroke: extractXmlAttr(a, 'stroke'),
        fill: extractXmlAttr(a, 'fill'),
        d: extractXmlAttr(a, 'd')
      });
    }
    const rRe = /<rect\b((?:"[^"]*"|'[^']*'|[^>"'])*)\/?>/gi;
    let rm;
    while ((rm = rRe.exec(cleanNoScripts)) !== null) {
      const a = rm[1];
      const x = parseFloat(extractXmlAttr(a, 'x')) || 0;
      const y = parseFloat(extractXmlAttr(a, 'y')) || 0;
      const w = parseFloat(extractXmlAttr(a, 'width')) || 0;
      const h = parseFloat(extractXmlAttr(a, 'height')) || 0;
      if (w > 0 && h > 0) {
        pathElements.push({
          id: extractXmlAttr(a, 'id'),
          stroke: extractXmlAttr(a, 'stroke'),
          fill: extractXmlAttr(a, 'fill'),
          d: `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
        });
      }
    }
  }

  const wParsed = parseSvgLengthUnit(extractXmlAttr(svgAttrs, 'width'));
  const vbRaw = extractXmlAttr(svgAttrs, 'viewBox');
  const vbNums = vbRaw ? vbRaw.trim().split(/[\s,]+/).map(Number) : [];
  let userUnitToMm = 1.0;
  let declaredUnit = 'unitless user-units';
  let unitDeclaredExplicit = false;

  if (wParsed) {
    declaredUnit = wParsed.unit;
    unitDeclaredExplicit = wParsed.declared;
    if (vbNums.length === 4 && vbNums[2] > 0) {
      userUnitToMm = wParsed.mm / vbNums[2];
    } else {
      userUnitToMm = wParsed.scale;
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let closedLoopCount = 0;
  let openPathCount = 0;
  let centerlineOpenCount = 0;
  let totalBezierSegments = 0;
  let hasScaleRef50mm = false;
  const previewPolylines = [];
  const hexColors = [];

  for (const el of pathElements) {
    const idUp = String(el.id || '').toUpperCase();
    const stUp = String(el.stroke || '').toUpperCase();
    const flUp = String(el.fill || '').toUpperCase();
    const isScaleRef = idUp.includes('SCALE_REF') || stUp === '#00A859' || flUp === '#00A859';
    const isCenterline = idUp.includes('CENTERLINE') || stUp === '#0066FF';

    for (const c of [stUp, flUp]) {
      if (/^#[0-9A-F]{6}$/.test(c) && !isScaleRef && !hexColors.includes(c)) hexColors.push(c);
    }

    const { subpaths, bezierCount } = sampleSvgPathData(el.d);
    totalBezierSegments += bezierCount;

    for (const sp of subpaths) {
      // Check if an un-flagged rect/path is the 50x50mm calibration square
      let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
      const scaledPts = [];
      for (let i = 0; i < sp.pts.length; i++) {
        const px = sp.pts[i][0] * userUnitToMm;
        const py = sp.pts[i][1] * userUnitToMm;
        if (px < sMinX) sMinX = px;
        if (py < sMinY) sMinY = py;
        if (px > sMaxX) sMaxX = px;
        if (py > sMaxY) sMaxY = py;
        scaledPts.push([px, py]);
      }

      const sw = sMaxX - sMinX, sh = sMaxY - sMinY;
      const is50Box = isScaleRef || (stUp === '#00A859' && Math.abs(sw - 50.0) <= 0.25);
      if (is50Box) {
        hasScaleRef50mm = true;
        if (sp.closed) closedLoopCount += 1;
        if (previewPolylines.length < 2500) previewPolylines.push({ pts: scaledPts, layer: 'SCALE_REF_50MM', closed: sp.closed });
        continue;
      }

      if (sp.closed) {
        closedLoopCount += 1;
      } else if (isCenterline) {
        centerlineOpenCount += 1;
      } else {
        openPathCount += 1;
      }

      if (sMinX < minX) minX = sMinX;
      if (sMinY < minY) minY = sMinY;
      if (sMaxX > maxX) maxX = sMaxX;
      if (sMaxY > maxY) maxY = sMaxY;

      if (previewPolylines.length < 2500) {
        const layer = isCenterline ? 'CENTERLINE_SCORE' : (idUp || (flUp === '#000000' ? 'OUTER_BORDER_CUT' : 'LASER_OR_CUT_PATHS'));
        previewPolylines.push({ pts: scaledPts, layer, closed: sp.closed });
      }
    }
  }

  if (!Number.isFinite(minX)) {
    if (wParsed) {
      minX = 0; minY = 0;
      maxX = wParsed.mm;
      const hP = parseSvgLengthUnit(extractXmlAttr(svgAttrs, 'height'));
      maxY = hP ? hP.mm : wParsed.mm;
    } else {
      return { valid: false, format: 'svg', filename, errorCode: 'EMPTY_SVG', error: 'No vector path geometry found in .SVG file.' };
    }
  }

  const spanXyzMm = [Math.max(0, maxX - minX), Math.max(0, maxY - minY), 0];
  const rawSpanXyz = [spanXyzMm[0] / Math.max(1e-9, userUnitToMm), spanXyzMm[1] / Math.max(1e-9, userUnitToMm), 0];

  const report = {
    valid: true,
    format: 'svg',
    is3d: false,
    filename,
    byteLength: byteLength || txt.length,
    declaredUnit,
    unitDeclaredExplicit,
    unitScaleToMm: userUnitToMm,
    rawSpanXyz,
    spanXyzMm,
    bboxMinMm: [minX, minY, 0],
    bboxMaxMm: [maxX, maxY, 0],
    closedLoopCount,
    openPathCount,
    centerlineOpenCount,
    totalBezierSegments,
    hasScaleRef50mm,
    isManifoldClosed: openPathCount === 0 && closedLoopCount > 0,
    openBoundaryEdges: openPathCount,
    nonManifoldEdges: 0,
    objectCount: closedLoopCount + centerlineOpenCount,
    extruderCount: Math.max(1, hexColors.length || 1),
    hexColors: hexColors.length ? hexColors.slice(0, 8) : ['#FF5252'],
    previewPolylines
  };
  report.scaleDrift = detectCadScaleDrift(report, 1.0);
  return report;
}

function sampleBulgeSegment(x0, y0, x1, y1, bulge) {
  if (!bulge || Math.abs(bulge) < 1e-6) return [[x1, y1]];
  const dx = x1 - x0, dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [[x1, y1]];
  const theta = 4.0 * Math.atan(bulge);
  const sinHalf = Math.sin(theta * 0.5);
  if (Math.abs(sinHalf) < 1e-7) return [[x1, y1]];
  const r = chord / (2.0 * Math.abs(sinHalf));
  const sag = bulge * chord * 0.5;
  const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
  const nx = -dy / chord, ny = dx / chord;
  const distToCenter = (chord * 0.5) * ((1 - bulge * bulge) / (2 * bulge));
  const cx = mx + nx * distToCenter;
  const cy = my + ny * distToCenter;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const pts = [];
  const steps = Math.max(4, Math.min(16, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
  for (let s = 1; s <= steps; s++) {
    const a = a0 + (theta * s) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  void sag;
  return pts;
}

export function parseDxfText(dxfText, filename = 'vectors.dxf', byteLength = 0) {
  const lines = String(dxfText || '').split(/\r?\n/);
  if (lines.length < 8) {
    return { valid: false, format: 'dxf', filename, errorCode: 'NOT_DXF', error: 'DXF file is empty or invalid.' };
  }

  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push([code, lines[i + 1].trim()]);
  }

  let section = '';
  let acadVer = 'AC1024';
  let insUnitsCode = 0;
  let lastHeaderVar = '';

  const entities = [];
  let curEnt = null;

  for (let i = 0; i < pairs.length; i++) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      if (i + 1 < pairs.length && pairs[i + 1][0] === 2) {
        section = pairs[i + 1][1].toUpperCase();
        i += 1;
      }
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      if (curEnt) { entities.push(curEnt); curEnt = null; }
      section = '';
      continue;
    }

    if (section === 'HEADER') {
      if (code === 9) lastHeaderVar = val.toUpperCase();
      else if (lastHeaderVar === '$INSUNITS' && code === 70) insUnitsCode = parseInt(val, 10) || 0;
      else if (lastHeaderVar === '$ACADVER' && code === 1) acadVer = val;
    } else if (section === 'ENTITIES') {
      if (code === 0) {
        if (curEnt) entities.push(curEnt);
        if (val === 'LWPOLYLINE' || val === 'LINE' || val === 'CIRCLE' || val === 'ARC') {
          curEnt = { type: val, layer: '0', flag70: 0, verts: [], curV: null, props: {} };
        } else {
          curEnt = null;
        }
      } else if (curEnt) {
        if (code === 8) curEnt.layer = val;
        else if (curEnt.type === 'LWPOLYLINE') {
          if (code === 70) curEnt.flag70 = parseInt(val, 10) || 0;
          else if (code === 10) {
            curEnt.curV = { x: parseFloat(val) || 0, y: 0, bulge: 0 };
            curEnt.verts.push(curEnt.curV);
          } else if (code === 20 && curEnt.curV) curEnt.curV.y = parseFloat(val) || 0;
          else if (code === 42 && curEnt.curV) curEnt.curV.bulge = parseFloat(val) || 0;
        } else {
          curEnt.props[code] = parseFloat(val) || 0;
        }
      }
    }
  }
  if (curEnt) entities.push(curEnt);

  const unitInfo = DXF_INSUNITS_TO_MM[insUnitsCode] || { scale: 1.0, name: `INSUNITS=${insUnitsCode}`, declared: false };
  const scale = unitInfo.scale;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let closedLoopCount = 0;
  let openPathCount = 0;
  let centerlineOpenCount = 0;
  let bulgeArcCount = 0;
  let maxAbsBulge = 0;
  let hasScaleRef50mm = false;
  const layerCounts = {};
  const previewPolylines = [];

  for (const ent of entities) {
    const layer = String(ent.layer || '0');
    const layerUp = layer.toUpperCase();
    layerCounts[layer] = (layerCounts[layer] || 0) + 1;
    const isScaleRef = layerUp.includes('SCALE_REF');
    const isCenterline = layerUp.includes('CENTERLINE');

    let pts = [];
    let closed = false;

    if (ent.type === 'LWPOLYLINE' && ent.verts.length >= 2) {
      closed = (ent.flag70 & 1) === 1;
      const vs = ent.verts;
      const first = vs[0], last = vs[vs.length - 1];
      if (!closed && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-4) closed = true;

      pts.push([first.x * scale, first.y * scale]);
      const segCount = closed ? vs.length : vs.length - 1;
      for (let i = 0; i < segCount; i++) {
        const v0 = vs[i];
        const v1 = vs[(i + 1) % vs.length];
        const b = v0.bulge || 0;
        if (Math.abs(b) > 1e-6) {
          bulgeArcCount += 1;
          if (Math.abs(b) > maxAbsBulge) maxAbsBulge = Math.abs(b);
          const arcPts = sampleBulgeSegment(v0.x * scale, v0.y * scale, v1.x * scale, v1.y * scale, b);
          for (const ap of arcPts) pts.push(ap);
        } else {
          pts.push([v1.x * scale, v1.y * scale]);
        }
      }
    } else if (ent.type === 'LINE') {
      pts = [
        [(ent.props[10] || 0) * scale, (ent.props[20] || 0) * scale],
        [(ent.props[11] || 0) * scale, (ent.props[21] || 0) * scale]
      ];
      closed = false;
    } else if (ent.type === 'CIRCLE') {
      const cx = (ent.props[10] || 0) * scale, cy = (ent.props[20] || 0) * scale, r = Math.abs(ent.props[40] || 0) * scale;
      if (r > 0) {
        closed = true;
        for (let s = 0; s <= 32; s++) {
          const a = (s / 32) * Math.PI * 2;
          pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
      }
    } else if (ent.type === 'ARC') {
      const cx = (ent.props[10] || 0) * scale, cy = (ent.props[20] || 0) * scale, r = Math.abs(ent.props[40] || 0) * scale;
      let a0 = ((ent.props[50] || 0) * Math.PI) / 180;
      let a1 = ((ent.props[51] || 360) * Math.PI) / 180;
      if (a1 < a0) a1 += Math.PI * 2;
      if (r > 0) {
        for (let s = 0; s <= 16; s++) {
          const a = a0 + ((a1 - a0) * s) / 16;
          pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
      }
    }

    if (pts.length < 2) continue;

    if (isScaleRef) {
      hasScaleRef50mm = true;
      if (closed) closedLoopCount += 1;
      if (previewPolylines.length < 2500) previewPolylines.push({ pts, layer, closed });
      continue;
    }

    if (closed) closedLoopCount += 1;
    else if (isCenterline) centerlineOpenCount += 1;
    else openPathCount += 1;

    for (let i = 0; i < pts.length; i++) {
      const [px, py] = pts[i];
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }

    if (previewPolylines.length < 2500) {
      previewPolylines.push({ pts, layer, closed });
    }
  }

  if (!Number.isFinite(minX)) {
    return { valid: false, format: 'dxf', filename, errorCode: 'EMPTY_DXF', error: 'No 2D vector entities (LWPOLYLINE/LINE/CIRCLE/ARC) found in .DXF.' };
  }

  const spanXyzMm = [Math.max(0, maxX - minX), Math.max(0, maxY - minY), 0];
  const rawSpanXyz = [spanXyzMm[0] / Math.max(1e-9, scale), spanXyzMm[1] / Math.max(1e-9, scale), 0];
  const layers = Object.keys(layerCounts);

  const report = {
    valid: true,
    format: 'dxf',
    acadVer,
    insUnitsCode,
    is3d: false,
    filename,
    byteLength: byteLength || dxfText.length,
    declaredUnit: unitInfo.name,
    unitDeclaredExplicit: unitInfo.declared,
    unitScaleToMm: scale,
    rawSpanXyz,
    spanXyzMm,
    bboxMinMm: [minX, minY, 0],
    bboxMaxMm: [maxX, maxY, 0],
    layers,
    layerCounts,
    hasSteelRuleLayer: layers.some((l) => l.toUpperCase() === 'STEEL_RULE_CUT'),
    closedLoopCount,
    openPathCount,
    centerlineOpenCount,
    bulgeArcCount,
    maxAbsBulge: Number(maxAbsBulge.toFixed(5)),
    isZeroBulgeVinylSafe: bulgeArcCount === 0,
    hasScaleRef50mm,
    isManifoldClosed: openPathCount === 0 && closedLoopCount > 0,
    openBoundaryEdges: openPathCount,
    nonManifoldEdges: 0,
    objectCount: closedLoopCount + centerlineOpenCount,
    extruderCount: 1,
    hexColors: ['#22D3EE'],
    previewPolylines
  };
  report.scaleDrift = detectCadScaleDrift(report, 1.0);
  return report;
}

/* ==========================================================================
 * 7. UNIFIED ENTRYPOINT, 25.4x SCALE-DRIFT DETECTOR & 5-MACHINE SCORECARD
 * ========================================================================== */

export async function parseCadFileBytes(inputBufferOrU8, filename = '') {
  const uint8 = inputBufferOrU8 instanceof Uint8Array
    ? inputBufferOrU8
    : new Uint8Array(inputBufferOrU8);
  const fmt = detectCadFormat(filename, uint8);
  if (fmt === '3mf') return await parse3mfBytes(uint8, filename);
  if (fmt === 'stl') return parseStlBytes(uint8, filename);
  if (fmt === 'step') return parseStepBytes(uint8, filename);
  if (fmt === 'svg') {
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(uint8);
    return parseSvgText(txt, filename, uint8.byteLength);
  }
  if (fmt === 'dxf') {
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(uint8);
    return parseDxfText(txt, filename, uint8.byteLength);
  }
  return { valid: false, format: fmt || 'unknown', filename, errorCode: 'UNSUPPORTED_FORMAT', error: `Unsupported CAD format: ${filename}` };
}

export function detectCadScaleDrift(report, previewMultiplier = 1.0) {
  const mult = Number(previewMultiplier) > 0 ? Number(previewMultiplier) : 1.0;
  const baseSpan = report.spanXyzMm || [0, 0, 0];
  const sx = baseSpan[0] * mult;
  const sy = baseSpan[1] * mult;
  const sz = baseSpan[2] * mult;
  const maxXY = Math.max(sx, sy);
  const maxAll = Math.max(sx, sy, sz);

  const fmt3 = (arr) => arr.map((v) => Number(v.toFixed(2)));
  const pred25_4 = fmt3([sx * 25.4, sy * 25.4, sz * 25.4]);
  const pred10 = fmt3([sx * 10.0, sy * 10.0, sz * 10.0]);
  const pred1000 = fmt3([sx * 1000.0, sy * 1000.0, sz * 1000.0]);
  const predDiv25_4 = fmt3([sx / 25.4, sy / 25.4, sz / 25.4]);

  // 1. Micro / Unitless Inch-or-Meter Drift (< 8.0 mm max span — classic Meshy/Tripo/Blender/CAD export trap!)
  if (maxAll > 0 && maxXY < 8.0) {
    const likelyMeter = maxAll <= 0.45;
    return {
      driftDetected: true,
      severity: 'severe',
      driftCode: 'micro_inch_or_meter_unit_drift',
      recommendedMultiplier: likelyMeter ? 1000.0 : 25.4,
      headline: likelyMeter
        ? `🚨 1000× Meter-to-mm Scale Drift Detected (${sx.toFixed(2)} × ${sy.toFixed(2)}${report.is3d ? ' × ' + sz.toFixed(2) : ''} mm)`
        : `🚨 25.4× Inch-to-mm Scale Drift Detected (${sx.toFixed(2)} × ${sy.toFixed(2)}${report.is3d ? ' × ' + sz.toFixed(2) : ''} mm)`,
      explanation: likelyMeter
        ? `External AI-mesh generators (Meshy / Tripo / Blender) export unitless meters that slicers read as sub-millimeter specks. At ×1000 (m→mm), your part is ${pred1000[0]} × ${pred1000[1]} × ${pred1000[2]} mm.`
        : `Inches saved without a unit header import 25.4× too small into Bambu Studio, LightBurn & Cura. At ×25.4 (in→mm), your part is ${pred25_4[0]} × ${pred25_4[1]}${report.is3d ? ' × ' + pred25_4[2] : ''} mm (or ${pred10[0]} × ${pred10[1]} mm at ×10 cm→mm).`,
      measuredMm: fmt3([sx, sy, sz]),
      predictedInchToMm: pred25_4,
      predictedCmToMm: pred10,
      predictedMeterToMm: pred1000,
      predictedMmToInchDiv: predDiv25_4
    };
  }

  // 2. Oversized > 1000 mm Reverse Unit Drift (mm exported as meters/inches or 3.779x 96-DPI inflation)
  if (maxXY > 1000.0) {
    return {
      driftDetected: true,
      severity: 'warning',
      driftCode: 'oversized_reverse_unit_drift',
      recommendedMultiplier: 1.0 / 25.4,
      headline: `⚠️ Oversized ${Math.round(sx)} × ${Math.round(sy)} mm Span (> 1,000 mm — Check Reverse ×25.4 / DPI Scale)`,
      explanation: `Exceeds single-piece machine beds. If exported with a reverse ×25.4 inch multiplier, ÷25.4 restores ${predDiv25_4[0]} × ${predDiv25_4[1]} mm; otherwise use Pixel2Path Multi-Tile Wall .ZIP splitting (up to 36 interlocking tiles).`,
      measuredMm: fmt3([sx, sy, sz]),
      predictedInchToMm: pred25_4,
      predictedCmToMm: pred10,
      predictedMeterToMm: pred1000,
      predictedMmToInchDiv: predDiv25_4
    };
  }

  // 3. Declared Non-Millimeter Unit Auto-Converted (e.g. .3MF unit="inch", .STEP INCH, .DXF $INSUNITS=1)
  if (mult === 1.0 && Math.abs((report.unitScaleToMm || 1.0) - 1.0) > 1e-4 && report.unitDeclaredExplicit) {
    const raw = report.rawSpanXyz || [0, 0, 0];
    return {
      driftDetected: true,
      severity: 'info',
      driftCode: 'declared_non_mm_unit_converted',
      recommendedMultiplier: 1.0,
      headline: `ℹ️ Declared "${report.declaredUnit}" Units Auto-Converted (×${Number(report.unitScaleToMm.toFixed(4))} → ${sx.toFixed(1)} × ${sy.toFixed(1)} mm)`,
      explanation: `Raw coordinates (${raw[0].toFixed(2)} × ${raw[1].toFixed(2)}) declare ${report.declaredUnit} units. Slicers or laser tools that ignore unit headers will import this at ${raw[0].toFixed(2)} mm instead of ${sx.toFixed(1)} mm!`,
      measuredMm: fmt3([sx, sy, sz]),
      predictedInchToMm: pred25_4,
      predictedCmToMm: pred10,
      predictedMeterToMm: pred1000,
      predictedMmToInchDiv: predDiv25_4
    };
  }

  // 4. Unitless DXF ($INSUNITS=0) or Pixel SVG (96 DPI) Warning
  if (mult === 1.0 && !report.unitDeclaredExplicit && (report.format === 'dxf' || report.format === 'svg')) {
    return {
      driftDetected: true,
      severity: 'info',
      driftCode: 'ambiguous_2d_unit_header',
      recommendedMultiplier: 1.0,
      headline: report.format === 'dxf'
        ? `⚠️ Unitless DXF Header ($INSUNITS = 0) — Currently ${sx.toFixed(1)} × ${sy.toFixed(1)} mm`
        : `⚠️ Pixel / Unitless SVG (${report.declaredUnit}) — Risk of 3.779× LightBurn / Cricut DPI Shift`,
      explanation: report.format === 'dxf'
        ? `DXF lacks $INSUNITS = 4 (mm), so LightBurn/AutoCAD may guess inches vs. mm. Pixel2Path locks $INSUNITS = 4 automatically.`
        : `SVG lacks explicit width="...mm" physical lock (72 DPI Illustrator vs 96 DPI Inkscape causes 1.333× / 3.779× scale drift).`,
      measuredMm: fmt3([sx, sy, sz]),
      predictedInchToMm: pred25_4,
      predictedCmToMm: pred10,
      predictedMeterToMm: pred1000,
      predictedMmToInchDiv: predDiv25_4
    };
  }

  // 5. Single-Bed Overflow (> 256 mm) — Multi-Tile Wall Kit Eligible
  if (maxXY > 256.0) {
    return {
      driftDetected: false,
      severity: 'info',
      driftCode: 'exceeds_standard_256mm_bed',
      recommendedMultiplier: 1.0,
      headline: `🧱 ${sx.toFixed(1)} × ${sy.toFixed(1)} mm — Exceeds 256 mm Standard Bed (350/420 mm or Multi-Tile Wall Kit)`,
      explanation: `Fits 350–420 mm large-format beds or splits into interlocking Cinch-Bowtie wall tiles in Pixel2Path Studio.`,
      measuredMm: fmt3([sx, sy, sz]),
      predictedInchToMm: pred25_4,
      predictedCmToMm: pred10,
      predictedMeterToMm: pred1000,
      predictedMmToInchDiv: predDiv25_4
    };
  }

  return {
    driftDetected: false,
    severity: 'ok',
    driftCode: 'nominal_mm_scale',
    recommendedMultiplier: 1.0,
    headline: `✅ True 1:1 Millimeter Scale (${sx.toFixed(2)} × ${sy.toFixed(2)}${report.is3d ? ' × ' + sz.toFixed(2) : ''} mm)`,
    explanation: `Dimensions sit cleanly inside standard desktop workshop build envelopes with zero 25.4× inch or 1000× meter drift.`,
    measuredMm: fmt3([sx, sy, sz]),
    predictedInchToMm: pred25_4,
    predictedCmToMm: pred10,
    predictedMeterToMm: pred1000,
    predictedMmToInchDiv: predDiv25_4
  };
}

export function evaluateCadFor5Machines(report, previewMultiplier = 1.0, activeBedMm = 256) {
  const mult = Number(previewMultiplier) > 0 ? Number(previewMultiplier) : 1.0;
  const sx = (report.spanXyzMm[0] || 0) * mult;
  const sy = (report.spanXyzMm[1] || 0) * mult;
  const sz = (report.spanXyzMm[2] || 0) * mult;
  const maxXY = Math.max(sx, sy);
  const minXY = Math.min(sx, sy);
  const closedOk = Boolean(report.isManifoldClosed);
  const microDrift = maxXY < 8.0;
  const fmt = String(report.format || '').toLowerCase();

  const is3dFile = Boolean(report.is3d);
  const bed3d = Math.max(180, Number(activeBedMm) || 256);

  const m3dOk = is3dFile
    ? (closedOk && !microDrift && sz >= 0.42 && !report.floatingAboveBed)
    : false;
  const mLaserOk = !is3dFile && closedOk && !microDrift && maxXY <= 350.0;
  const mVinylOk = !is3dFile && closedOk && !microDrift && maxXY <= 300.0 && (fmt !== 'dxf' || report.isZeroBulgeVinylSafe);
  const mClickerOk = !is3dFile && closedOk && !microDrift && maxXY <= 198.0;
  const isCncNative3d = fmt === 'stl' || fmt === 'step';
  const mCncOk = is3dFile
    ? (isCncNative3d && closedOk && !microDrift && maxXY <= 300.0)
    : (closedOk && !microDrift && maxXY <= 300.0);

  const footprintStr = `${Math.round(sx)}×${Math.round(sy)}mm`;

  return [
    {
      id: '3d',
      icon: '🧊',
      name: '3D Printer',
      floorSpec: '≥0.45mm (0.42 cutter)',
      crisp: m3dOk && maxXY <= bed3d,
      wallKitEligible: m3dOk && maxXY > bed3d,
      statusKind: !is3dFile
        ? (closedOk && !microDrift && minXY >= 10.0 ? 'format_mismatch' : 'warn')
        : (m3dOk ? (maxXY <= bed3d ? 'ready' : 'wall_kit') : 'warn'),
      badgeLabel: !is3dFile
        ? (closedOk && !microDrift ? '3D (.3MF/.STL)' : '⚠️ Check')
        : (m3dOk ? (maxXY <= bed3d ? '✅ Ready' : '🧱 Wall Kit') : '⚠️ Check'),
      note: !is3dFile
        ? '2D vector — extrude to 1:1 .3MF/.STL/.STEP in Pixel2Path Studio'
        : (!closedOk
          ? `${report.openBoundaryEdges} open / ${report.nonManifoldEdges} non-manifold edges`
          : (microDrift
            ? '25.4× / 1000× scale drift — apply unit multiplier'
            : (report.floatingAboveBed
              ? `Floating Z_min=${report.zMinMm.toFixed(2)}mm (>0.12mm)`
              : (maxXY > bed3d ? `Multi-Tile Wall Kit (> ${bed3d}mm)` : '3F==2E Watertight'))))
    },
    {
      id: 'laser',
      icon: '⚡',
      name: 'Laser',
      floorSpec: '0.09mm kerf',
      crisp: mLaserOk,
      statusKind: is3dFile
        ? (!microDrift ? 'format_mismatch' : 'warn')
        : (mLaserOk ? 'ready' : 'warn'),
      badgeLabel: is3dFile
        ? (!microDrift ? '2D (.SVG/.DXF)' : '⚠️ Scale')
        : (mLaserOk ? '✅ Ready' : '⚠️ Check'),
      note: is3dFile
        ? `3D mesh (${footprintStr} projected footprint) — requires 2D .SVG/.DXF laser paths`
        : (!closedOk ? `${report.openPathCount} unclosed path(s)` : (maxXY > 350.0 ? `Exceeds 350mm laser bed (${Math.round(maxXY)}mm)` : 'Closed 1:1 laser paths'))
    },
    {
      id: 'vinyl',
      icon: '✂️',
      name: 'Vinyl',
      floorSpec: '≥0.75mm blade',
      crisp: mVinylOk,
      statusKind: is3dFile
        ? (!microDrift ? 'format_mismatch' : 'warn')
        : (mVinylOk ? 'ready' : 'warn'),
      badgeLabel: is3dFile
        ? (!microDrift ? '2D (.SVG/.DXF)' : '⚠️ Scale')
        : (mVinylOk ? '✅ Ready' : '⚠️ Check'),
      note: is3dFile
        ? `3D mesh (${footprintStr} projected footprint) — requires 2D .SVG/.DXF cut vectors`
        : (fmt === 'dxf' && !report.isZeroBulgeVinylSafe
          ? `${report.bulgeArcCount} bulge arcs (bows in Silhouette Basic)`
          : (closedOk ? '0-bulge drag-knife OK' : 'Unclosed cut path'))
    },
    {
      id: 'clicker',
      icon: '🗜️',
      name: 'Clicker',
      floorSpec: '≥0.65mm · ≤198mm',
      crisp: mClickerOk,
      statusKind: is3dFile
        ? (!microDrift ? 'format_mismatch' : 'warn')
        : (mClickerOk ? 'ready' : 'warn'),
      badgeLabel: is3dFile
        ? (!microDrift ? '2D (.DXF/.SVG)' : '⚠️ Scale')
        : (mClickerOk ? '✅ Ready' : '⚠️ Check'),
      note: is3dFile
        ? `3D mesh (${footprintStr} projected footprint) — requires 2D STEEL_RULE_CUT .DXF`
        : (maxXY > 198.0 ? `Exceeds 198mm die press (${Math.round(maxXY)}mm)` : (closedOk ? 'Closed die loop OK' : 'Open rule loop'))
    },
    {
      id: 'cnc',
      icon: '🔩',
      name: 'CNC / Brass',
      floorSpec: '≥0.38mm · .STEP/.STL',
      crisp: mCncOk,
      statusKind: mCncOk
        ? 'ready'
        : (fmt === '3mf' && closedOk && !microDrift ? 'format_mismatch' : 'warn'),
      badgeLabel: mCncOk
        ? '✅ Ready'
        : (fmt === '3mf' && closedOk && !microDrift ? 'Use .STEP/.STL' : '⚠️ Check'),
      note: fmt === 'step'
        ? (closedOk ? `Closed ${report.stepSchema} B-Rep ready for CAM` : 'Open shell warning')
        : (fmt === '3mf'
          ? `Slicer .3MF (${footprintStr}) — export AP214 .STEP or .STL in Studio for CNC CAM`
          : (closedOk ? 'Ready for CNC toolpathing' : 'Topology repair needed'))
    }
  ];
}

/* ==========================================================================
 * 8. TYPEDARRAY SOFTWARE Z-BUFFER & ZERO-XSS ORTHOGRAPHIC <canvas> RENDERER
 * ========================================================================== */

function hexToRgbTriplet(hexStr, fallback = [216, 207, 192]) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(hexStr || '').trim());
  if (!m) return fallback;
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function rasterizeMeshZBufferRgba(report, w, h, pad, drawW, drawH, sc, offX, offY, flipY, mode) {
  const tris = report.renderTris || report.previewTris;
  const nTri = Math.floor(tris.length / 9);
  const colorsIdx = report.renderTriColors;
  const paletteSrc = (report.paletteHexes && report.paletteHexes.length > 0)
    ? report.paletteHexes
    : ((report.hexColors && report.hexColors.length > 0) ? report.hexColors : ['#D8CFC0']);
  const paletteRgb = paletteSrc.map((hx) => hexToRgbTriplet(hx, [216, 207, 192]));

  const minX = report.bboxMinMm[0], minY = report.bboxMinMm[1], minZ = report.bboxMinMm[2] || 0;
  const maxY = report.bboxMaxMm[1], maxZ = report.bboxMaxMm[2] || (minZ + 1);
  const spanZ = Math.max(1e-4, maxZ - minZ);
  const floorCutoffZ = minZ + 0.015 * spanZ;

  const npix = w * h;
  const zBuf = new Float32Array(npix);
  zBuf.fill(-1.0e30);
  const cBuf = new Uint8Array(npix);
  cBuf.fill(255);
  const nBuf = new Uint8Array(npix);

  // 315° NW studio light for shaded view, 22° grazing raking light for X-Ray view
  const lx = mode === 'xray' ? -0.655 : -0.40;
  const ly = mode === 'xray' ? 0.655 : 0.44;
  const lz = mode === 'xray' ? 0.377 : 0.804;

  for (let i = 0; i < nTri; i++) {
    const b = i * 9;
    const x0 = tris[b], y0 = tris[b + 1], z0 = tris[b + 2];
    const x1 = tris[b + 3], y1 = tris[b + 4], z1 = tris[b + 5];
    const x2 = tris[b + 6], y2 = tris[b + 7], z2 = tris[b + 8];

    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen <= 1.0e-12) continue;
    const invN = 1.0 / nLen;
    nx *= invN; ny *= invN; nz *= invN;

    // Cull downward Z=zMin bottom-plate triangles so top relief rasterizes ~2x faster with zero floor bleed
    if (nz < -0.5 && z0 <= floorCutoffZ && z1 <= floorCutoffZ && z2 <= floorCutoffZ) continue;

    const sx0 = offX + (x0 - minX) * sc;
    const sy0 = flipY ? (offY + (maxY - y0) * sc) : (offY + (y0 - minY) * sc);
    const sx1 = offX + (x1 - minX) * sc;
    const sy1 = flipY ? (offY + (maxY - y1) * sc) : (offY + (y1 - minY) * sc);
    const sx2 = offX + (x2 - minX) * sc;
    const sy2 = flipY ? (offY + (maxY - y2) * sc) : (offY + (y2 - minY) * sc);

    const area2 = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
    if (Math.abs(area2) < 1.0e-5) continue;

    const minSX = sx0 < sx1 ? (sx0 < sx2 ? sx0 : sx2) : (sx1 < sx2 ? sx1 : sx2);
    const maxSX = sx0 > sx1 ? (sx0 > sx2 ? sx0 : sx2) : (sx1 > sx2 ? sx1 : sx2);
    const minSY = sy0 < sy1 ? (sy0 < sy2 ? sy0 : sy2) : (sy1 < sy2 ? sy1 : sy2);
    const maxSY = sy0 > sy1 ? (sy0 > sy2 ? sy0 : sy2) : (sy1 > sy2 ? sy1 : sy2);

    const ix0 = Math.max(0, Math.floor(minSX));
    const ix1 = Math.min(w - 1, Math.floor(maxSX));
    const iy0 = Math.max(0, Math.floor(minSY));
    const iy1 = Math.min(h - 1, Math.floor(maxSY));
    if (ix0 > ix1 || iy0 > iy1) continue;

    const ndotl = Math.max(0.06, Math.min(1.0, nx * lx + ny * ly + Math.abs(nz) * lz));
    const qNdotl = Math.round(ndotl * 255);
    const cIdx = (colorsIdx && i < colorsIdx.length) ? (colorsIdx[i] % paletteRgb.length) : 0;

    const invA = 1.0 / area2;
    const e12x = sx2 - sx1, e12y = sy2 - sy1;
    const e20x = sx0 - sx2, e20y = sy0 - sy2;

    for (let py = iy0; py <= iy1; py++) {
      const cy = py + 0.5;
      const rowOff = py * w;
      for (let px = ix0; px <= ix1; px++) {
        const cx = px + 0.5;
        const w0 = ((cx - sx1) * e12y - (cy - sy1) * e12x) * (-invA);
        if (w0 < -1.5e-3) continue;
        const w1 = ((cx - sx2) * e20y - (cy - sy2) * e20x) * (-invA);
        if (w1 < -1.5e-3) continue;
        const w2 = 1.0 - w0 - w1;
        if (w2 < -1.5e-3) continue;

        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const pIdx = rowOff + px;
        if (z > zBuf[pIdx]) {
          zBuf[pIdx] = z;
          cBuf[pIdx] = cIdx;
          nBuf[pIdx] = qNdotl;
        }
      }
    }
  }

  // Compose RGBA output with blueprint grid background + screen-space raking bevel & silhouette rim
  const rgba = new Uint8ClampedArray(npix * 4);
  const bgR = mode === 'xray' ? 9 : 14;
  const bgG = mode === 'xray' ? 13 : 19;
  const bgB = mode === 'xray' ? 22 : 32;
  const gridR = mode === 'xray' ? 14 : 24;
  const gridG = mode === 'xray' ? 30 : 32;
  const gridB = mode === 'xray' ? 44 : 46;
  const gridStep = Math.max(24, Math.round(Math.min(w, h) / 12));

  const mmPerPx = 1.0 / Math.max(1e-4, sc);
  const rimRgb = report.isManifoldClosed ? [52, 211, 153] : [255, 82, 82];

  for (let py = 0; py < h; py++) {
    const rowOff = py * w;
    const onGridY = (py > 0) && ((py % gridStep) === 0);
    for (let px = 0; px < w; px++) {
      const pIdx = rowOff + px;
      const outOff = pIdx * 4;
      const z = zBuf[pIdx];

      if (z <= -1.0e20) {
        const onGrid = onGridY || ((px > 0) && ((px % gridStep) === 0));
        rgba[outOff] = onGrid ? gridR : bgR;
        rgba[outOff + 1] = onGrid ? gridG : bgG;
        rgba[outOff + 2] = onGrid ? gridB : bgB;
        rgba[outOff + 3] = 255;
        continue;
      }

      // Check 4-neighborhood for exterior silhouette rim & inter-spool seam bevel
      const zL = px > 0 ? zBuf[pIdx - 1] : -1.0e30;
      const zR = px + 1 < w ? zBuf[pIdx + 1] : -1.0e30;
      const zU = py > 0 ? zBuf[pIdx - w] : -1.0e30;
      const zD = py + 1 < h ? zBuf[pIdx + w] : -1.0e30;
      const isSilhouetteEdge = (zL <= -1.0e20 || zR <= -1.0e20 || zU <= -1.0e20 || zD <= -1.0e20);

      if (mode === 'xray' && isSilhouetteEdge) {
        rgba[outOff] = rimRgb[0];
        rgba[outOff + 1] = rimRgb[1];
        rgba[outOff + 2] = rimRgb[2];
        rgba[outOff + 3] = 255;
        continue;
      }

      const effZL = zL > -1.0e20 ? zL : z;
      const effZR = zR > -1.0e20 ? zR : z;
      const effZU = zU > -1.0e20 ? zU : z;
      const effZD = zD > -1.0e20 ? zD : z;
      // Screen-space raking height gradient (highlights 0.20..2.0mm flat-sign layer steps!)
      const dzDx = (effZR - effZL) / (2.0 * mmPerPx);
      const dzDy = (effZU - effZD) / (2.0 * mmPerPx);
      const ssRaking = Math.max(-0.34, Math.min(0.38, (-dzDx * 0.65 + dzDy * 0.65) * 0.42));

      const cIdx = cBuf[pIdx];
      const isSpoolBoundary = (
        (zR > -1.0e20 && cBuf[pIdx + 1] !== cIdx) ||
        (zD > -1.0e20 && cBuf[pIdx + w] !== cIdx)
      );

      const triNdotl = nBuf[pIdx] / 255.0;
      const zNorm = Math.max(0, Math.min(1, (z - minZ) / spanZ));

      if (mode === 'xray') {
        if (isSpoolBoundary) {
          rgba[outOff] = 56;
          rgba[outOff + 1] = 224;
          rgba[outOff + 2] = 248;
          rgba[outOff + 3] = 255;
        } else {
          const rake = Math.max(0.10, Math.min(1.0, triNdotl * 0.78 + 0.22 + ssRaking * 0.85));
          rgba[outOff] = Math.min(255, Math.round(14 + 135 * Math.pow(zNorm, 1.35) * rake));
          rgba[outOff + 1] = Math.min(255, Math.round(42 + 152 * rake + 55 * zNorm));
          rgba[outOff + 2] = Math.min(255, Math.round(78 + 146 * rake + 24 * (1.0 - zNorm)));
          rgba[outOff + 3] = 255;
        }
      } else {
        const baseCol = paletteRgb[cIdx] || [216, 207, 192];
        const light = Math.max(0.24, Math.min(1.14, 0.34 + 0.70 * triNdotl + ssRaking * 0.65 + 0.08 * zNorm));
        const seamAtten = isSpoolBoundary ? 0.82 : (isSilhouetteEdge ? 0.76 : 1.0);
        const spec = Math.max(0, triNdotl - 0.82) * 38.0;
        rgba[outOff] = Math.max(0, Math.min(255, Math.round((baseCol[0] * light + spec) * seamAtten)));
        rgba[outOff + 1] = Math.max(0, Math.min(255, Math.round((baseCol[1] * light + spec) * seamAtten)));
        rgba[outOff + 2] = Math.max(0, Math.min(255, Math.round((baseCol[2] * light + spec) * seamAtten)));
        rgba[outOff + 3] = 255;
      }
    }
  }
  void pad; void drawW; void drawH;
  return rgba;
}

export function renderCadXRayToCanvas(canvas, report, options = {}) {
  if (!canvas || !report || !report.valid) return;
  const mode = options.mode || 'xray'; // 'shaded' (left stage) | 'xray' (right stage)
  const mult = Number(options.multiplier) > 0 ? Number(options.multiplier) : 1.0;
  const w = canvas.width || 640;
  const h = canvas.height || 520;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  // Dark engineering blueprint background (#0B0D13)
  ctx.fillStyle = mode === 'xray' ? '#090D16' : '#0E1320';
  ctx.fillRect(0, 0, w, h);

  // Subtle millimeter calibration grid
  ctx.strokeStyle = mode === 'xray' ? 'rgba(34, 211, 238, 0.08)' : 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  const gridStep = Math.max(24, Math.round(Math.min(w, h) / 12));
  for (let gx = gridStep; gx < w; gx += gridStep) {
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
  }
  for (let gy = gridStep; gy < h; gy += gridStep) {
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
  }

  const minX = report.bboxMinMm[0], minY = report.bboxMinMm[1], minZ = report.bboxMinMm[2] || 0;
  const maxX = report.bboxMaxMm[0], maxY = report.bboxMaxMm[1], maxZ = report.bboxMaxMm[2] || 1;
  const spanX = Math.max(1e-4, maxX - minX);
  const spanY = Math.max(1e-4, maxY - minY);
  const spanZ = Math.max(1e-4, maxZ - minZ);

  const pad = Math.round(Math.min(w, h) * 0.11);
  const drawW = Math.max(32, w - 2 * pad);
  const drawH = Math.max(32, h - 2 * pad - 22);
  const sc = Math.min(drawW / spanX, drawH / spanY);
  const offX = pad + (drawW - spanX * sc) * 0.5;
  const offY = pad + (drawH - spanY * sc) * 0.5;

  // SVG uses top-down Y; 3MF/STL/STEP/DXF use Cartesian bottom-up Y
  const flipY = report.format !== 'svg';
  const toScreen = (x, y) => [
    offX + (x - minX) * sc,
    flipY ? (offY + (maxY - y) * sc) : (offY + (y - minY) * sc)
  ];

  // A. 3D Mesh Triangles (.3MF & .STL): Full-coverage TypedArray Software Z-Buffer Rasterizer!
  const meshTris = report.renderTris || report.previewTris;
  if (meshTris && meshTris.length >= 9) {
    const rasterH = Math.max(64, h - 28);
    if (typeof ctx.putImageData === 'function') {
      const rgba = rasterizeMeshZBufferRgba(report, w, rasterH, pad, drawW, drawH, sc, offX, offY, flipY, mode);
      const imgObj = (typeof ImageData !== 'undefined')
        ? new ImageData(rgba, w, rasterH)
        : (typeof ctx.createImageData === 'function' ? (() => { const id = ctx.createImageData(w, rasterH); id.data.set(rgba); return id; })() : { width: w, height: rasterH, data: rgba });
      ctx.putImageData(imgObj, 0, 0);
    }

    // Highlight ONLY true intra-object open boundary edges (#FF5252) & non-manifold T-junctions (#22D3EE) in X-Ray mode!
    if (mode === 'xray') {
      const openSegs = report.openEdgeSegments || [];
      if (openSegs.length > 0) {
        ctx.strokeStyle = '#FF5252';
        ctx.lineWidth = 2.4;
        for (const seg of openSegs) {
          const [ax, ay] = toScreen(seg[0], seg[1]);
          const [bx, by] = toScreen(seg[2], seg[3]);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
      const nonManSegs = report.nonManifoldEdgeSegments || [];
      if (nonManSegs.length > 0) {
        ctx.strokeStyle = '#22D3EE';
        ctx.lineWidth = 2.2;
        for (const seg of nonManSegs) {
          const [ax, ay] = toScreen(seg[0], seg[1]);
          const [bx, by] = toScreen(seg[2], seg[3]);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }
  }

  // B. 2D Vector Toolpaths & STEP Analytical Wireframes (.SVG, .DXF, .STEP)
  if (report.previewPolylines && report.previewPolylines.length > 0) {
    for (const pl of report.previewPolylines) {
      const layerUp = String(pl.layer || '').toUpperCase();
      if (pl.isPointCloud) {
        ctx.fillStyle = mode === 'xray' ? '#22D3EE' : '#FBBF24';
        for (const pt of pl.pts) {
          const [px, py] = toScreen(pt[0], pt[1]);
          ctx.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
        }
        continue;
      }

      if (layerUp.includes('SCALE_REF')) {
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 1.6;
      } else if (layerUp.includes('CENTERLINE')) {
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.8;
      } else if (layerUp.includes('STITCH')) {
        ctx.strokeStyle = '#60A5FA';
        ctx.lineWidth = 1.5;
      } else if (layerUp.includes('OUTER_BORDER') || layerUp.includes('STEEL_RULE') || layerUp.includes('BASEPLATE')) {
        ctx.strokeStyle = mode === 'xray' ? '#FFB300' : '#F8FAFC';
        ctx.lineWidth = 2.1;
      } else if (!pl.closed && mode === 'xray') {
        ctx.strokeStyle = '#FF5252';
        ctx.lineWidth = 2.2;
      } else {
        ctx.strokeStyle = mode === 'xray' ? '#22D3EE' : '#34D399';
        ctx.lineWidth = 1.65;
      }

      ctx.beginPath();
      for (let i = 0; i < pl.pts.length; i++) {
        const [px, py] = toScreen(pl.pts[i][0], pl.pts[i][1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  // C. Dimension & Topology Callout Footer Bar (Pure Canvas fillText — Zero XSS)
  const effX = ((report.spanXyzMm[0] || 0) * mult).toFixed(2);
  const effY = ((report.spanXyzMm[1] || 0) * mult).toFixed(2);
  const effZ = ((report.spanXyzMm[2] || 0) * mult).toFixed(2);
  const dimLabel = report.is3d ? `${effX} × ${effY} × ${effZ} mm` : `${effX} × ${effY} mm`;
  const topoLabel = report.format === 'step'
    ? (report.isManifoldClosed ? `${report.stepSchema} CLOSED B-REP (${report.solidBodyCount} Solid)` : `OPEN SHELL WARNING`)
    : (report.is3d
      ? (report.isManifoldClosed ? `3F == 2E PASS (${report.totalFaces.toLocaleString()} Tris)` : `NON-MANIFOLD (${report.openBoundaryEdges} open / ${report.nonManifoldEdges} non-man)`)
      : (report.isManifoldClosed ? `${report.closedLoopCount} Closed Loops` : `${report.openPathCount} Unclosed Cut Path(s)`));

  ctx.fillStyle = 'rgba(11, 13, 19, 0.90)';
  ctx.fillRect(0, h - 28, w, 28);
  ctx.font = '700 11.5px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FDE68A';
  ctx.fillText(`${report.format.toUpperCase()} · ${dimLabel}`, 12, h - 14);

  ctx.textAlign = 'right';
  ctx.fillStyle = report.isManifoldClosed ? '#34D399' : '#FF5252';
  ctx.fillText(topoLabel, w - 12, h - 14);

  ctx.restore();
}
