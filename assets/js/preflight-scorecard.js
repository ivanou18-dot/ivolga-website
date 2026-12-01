/* ==========================================================================
 * Pixel2Path Studio — Borderless 300 DPI Resized .PNG (with pHYs Chunk)
 * + Optional Non-Overlapping X-Ray Summary Card Exporter
 * ========================================================================== */

const DPI_TARGET = 300;
const MM_PER_INCH = 25.4;
const MAX_EXPORT_EDGE_PX = 4096;

/* Precompute IEEE 802.3 CRC32 lookup table for PNG chunks */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes, start = 0, end = bytes.length) {
  let crc = 0xFFFFFFFF;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function writeUint32BE(buf, offset, value) {
  const v = value >>> 0;
  buf[offset]     = (v >>> 24) & 0xFF;
  buf[offset + 1] = (v >>> 16) & 0xFF;
  buf[offset + 2] = (v >>> 8) & 0xFF;
  buf[offset + 3] = v & 0xFF;
}

function readUint32BE(buf, offset) {
  return (
    ((buf[offset] << 24) >>> 0) +
    ((buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3])
  ) >>> 0;
}

/* Injects a valid 21-byte PNG pHYs chunk immediately after IHDR (stripping any existing pHYs) */
export function injectPngPhysChunk(pngBytes, pxPerMeterX, pxPerMeterY) {
  const PNG_SIG = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  if (!pngBytes || pngBytes.length < 33) return pngBytes;
  for (let i = 0; i < 8; i++) {
    if (pngBytes[i] !== PNG_SIG[i]) return pngBytes;
  }

  // Build 21-byte pHYs chunk: [len=9 (4B)] ['pHYs' (4B)] [ppuX (4B)] [ppuY (4B)] [unit=1 (1B)] [CRC32 (4B)]
  const physChunk = new Uint8Array(21);
  writeUint32BE(physChunk, 0, 9);
  physChunk[4] = 0x70; // 'p'
  physChunk[5] = 0x48; // 'H'
  physChunk[6] = 0x59; // 'Y'
  physChunk[7] = 0x73; // 's'
  writeUint32BE(physChunk, 8, Math.max(1, Math.round(pxPerMeterX)));
  writeUint32BE(physChunk, 12, Math.max(1, Math.round(pxPerMeterY)));
  physChunk[16] = 1; // 1 = meter
  const crc = computeCrc32(physChunk, 4, 17);
  writeUint32BE(physChunk, 17, crc);

  // Walk original chunks: keep IHDR first, insert pHYs right after IHDR, skip any browser-emitted pHYs
  const chunks = [pngBytes.subarray(0, 8)];
  let offset = 8;
  let insertedPhys = false;

  while (offset + 8 <= pngBytes.length) {
    const dataLen = readUint32BE(pngBytes, offset);
    const totalChunkLen = 4 + 4 + dataLen + 4;
    if (offset + totalChunkLen > pngBytes.length) {
      chunks.push(pngBytes.subarray(offset));
      break;
    }
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );

    if (type === 'pHYs') {
      // Skip existing pHYs so our exact physical density chunk is authoritative
      offset += totalChunkLen;
      continue;
    }

    chunks.push(pngBytes.subarray(offset, offset + totalChunkLen));
    if (type === 'IHDR' && !insertedPhys) {
      chunks.push(physChunk);
      insertedPhys = true;
    }
    offset += totalChunkLen;
  }

  if (!insertedPhys) return pngBytes;

  let totalLen = 0;
  for (let i = 0; i < chunks.length; i++) totalLen += chunks[i].length;
  const out = new Uint8Array(totalLen);
  let writePos = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], writePos);
    writePos += chunks[i].length;
  }
  return out;
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  const rMean = (r1 + r2) * 0.5;
  return (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
}

function applyCustomPaletteAtExportScale(ctx, outW, outH, colorMode, swatches, bgRgb, invert) {
  if (!Array.isArray(swatches) || swatches.length < 2) return;
  const imgData = ctx.getImageData(0, 0, outW, outH);
  const d = imgData.data;
  const n = outW * outH;

  if (colorMode === 'two_tone') {
    const sBack = swatches[0];
    const sInk = swatches[1];
    const dR = sInk.origR - sBack.origR;
    const dG = sInk.origG - sBack.origG;
    const dB = sInk.origB - sBack.origB;
    const vecLenSq = Math.max(1, dR * dR + dG * dG + dB * dB);

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const a = d[p + 3];
      // Composite semi-transparent pixels cleanly onto original backing first before 2-tone recolor
      const alphaNorm = a / 255;
      const r = d[p] * alphaNorm + sBack.origR * (1 - alphaNorm);
      const g = d[p + 1] * alphaNorm + sBack.origG * (1 - alphaNorm);
      const b = d[p + 2] * alphaNorm + sBack.origB * (1 - alphaNorm);

      let t = ((r - sBack.origR) * dR + (g - sBack.origG) * dG + (b - sBack.origB) * dB) / vecLenSq;
      if (invert) t = 1 - t;
      if (t <= 0.045) t = 0;
      else if (t >= 0.955) t = 1;
      else t = (t - 0.045) / 0.91;

      d[p]     = Math.round(sBack.r * (1 - t) + sInk.r * t);
      d[p + 1] = Math.round(sBack.g * (1 - t) + sInk.g * t);
      d[p + 2] = Math.round(sBack.b * (1 - t) + sInk.b * t);
      d[p + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  // Multi-Color (3-4 Spools) Custom Palette Recolor at full export resolution
  const bR = bgRgb ? bgRgb.r : 255;
  const bG = bgRgb ? bgRgb.g : 255;
  const bB = bgRgb ? bgRgb.b : 255;
  const hasRealAlpha = Boolean(bgRgb && bgRgb.hasRealAlpha);

  const map = new Uint8Array(n);
  const edgeAlpha = new Uint8Array(n);
  const pureMask = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = d[p + 3];
    if (hasRealAlpha && a < 20) {
      map[i] = 255;
      edgeAlpha[i] = 0;
      continue;
    }
    const r = d[p], g = d[p + 1], b = d[p + 2];
    const distBg = hasRealAlpha ? 255 : Math.sqrt(colorDistSq(r, g, b, bR, bG, bB));
    if (!hasRealAlpha && distBg <= 26) {
      map[i] = 255;
      edgeAlpha[i] = 0;
      continue;
    }

    let bestK = 0;
    let bestD = Infinity;
    for (let k = 0; k < swatches.length; k++) {
      const sw = swatches[k];
      const dist = colorDistSq(r, g, b, sw.origR, sw.origG, sw.origB);
      if (dist < bestD) {
        bestD = dist;
        bestK = k;
      }
    }
    map[i] = bestK;
    if (bestD <= 550 && distBg >= 85) pureMask[i] = 1;
    edgeAlpha[i] = hasRealAlpha
      ? a
      : (distBg >= 85 ? 255 : Math.round(((distBg - 26) / 59) * 255));
  }

  // Clean 1-2px anti-aliased transitions between touching colors
  for (let y = 2; y < outH - 2; y++) {
    const row = y * outW;
    for (let x = 2; x < outW - 2; x++) {
      const i = row + x;
      if (map[i] === 255 || pureMask[i]) continue;
      let neighborMask = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const nr = (y + dy) * outW;
        for (let dx = -2; dx <= 2; dx++) {
          const ni = nr + x + dx;
          if (pureMask[ni] && map[ni] < 8) neighborMask |= (1 << map[ni]);
        }
      }
      if (neighborMask !== 0 && (neighborMask & (1 << map[i])) === 0) {
        const p = i * 4;
        const r = d[p], g = d[p + 1], b = d[p + 2];
        let bestLocalK = map[i];
        let bestLocalD = Infinity;
        for (let k = 0; k < swatches.length; k++) {
          if ((neighborMask & (1 << k)) === 0) continue;
          const sw = swatches[k];
          const dist = colorDistSq(r, g, b, sw.origR, sw.origG, sw.origB);
          if (dist < bestLocalD) {
            bestLocalD = dist;
            bestLocalK = k;
          }
        }
        map[i] = bestLocalK;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    const k = map[i];
    if (k < swatches.length && swatches[k].isCustom) {
      const p = i * 4;
      const sw = swatches[k];
      if (hasRealAlpha) {
        d[p] = sw.r;
        d[p + 1] = sw.g;
        d[p + 2] = sw.b;
      } else {
        const cov = edgeAlpha[i] / 255;
        d[p]     = Math.round(sw.r * cov + d[p] * (1 - cov));
        d[p + 1] = Math.round(sw.g * cov + d[p + 1] * (1 - cov));
        d[p + 2] = Math.round(sw.b * cov + d[p + 2] * (1 - cov));
        d[p + 3] = 255;
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function triggerBinaryPngDownload(pngBytes, fileName) {
  const blob = new Blob([pngBytes], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

/* ==========================================================================
 * 1) PRIMARY DOWNLOAD: 100% Borderless, Exact-Scale 300 DPI .PNG + pHYs Chunk
 * ========================================================================== */
export async function exportBorderlessResizedPng(opts) {
  const {
    sourceImg,
    fallbackCanvas,
    widthMm,
    heightMm,
    imageLabel,
    useCustomColors,
    colorMode,
    swatches,
    bgRgb,
    invert
  } = opts;

  const exactWmm = Math.max(0.2, Number(widthMm) || 50);
  const exactHmm = Math.max(0.2, Number(heightMm) || 50);

  const idealPxW = Math.max(1, Math.round((exactWmm / MM_PER_INCH) * DPI_TARGET));
  const idealPxH = Math.max(1, Math.round((exactHmm / MM_PER_INCH) * DPI_TARGET));
  const maxIdeal = Math.max(idealPxW, idealPxH);
  const capScale = maxIdeal > MAX_EXPORT_EDGE_PX ? (MAX_EXPORT_EDGE_PX / maxIdeal) : 1;

  const outPxW = Math.max(1, Math.round(idealPxW * capScale));
  const outPxH = Math.max(1, Math.round(idealPxH * capScale));

  const c = document.createElement('canvas');
  c.width = outPxW;
  c.height = outPxH;
  const ctx = c.getContext('2d', { willReadFrequently: Boolean(useCustomColors) });
  ctx.clearRect(0, 0, outPxW, outPxH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const drawSrc = sourceImg || fallbackCanvas;
  if (drawSrc) {
    ctx.drawImage(drawSrc, 0, 0, outPxW, outPxH);
  }

  if (useCustomColors && Array.isArray(swatches) && swatches.some((s) => s.isCustom)) {
    applyCustomPaletteAtExportScale(ctx, outPxW, outPxH, colorMode, swatches, bgRgb, Boolean(invert));
  }

  const rawBlob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  if (!rawBlob) return null;

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const pxPerMeterX = Math.max(1, Math.round((outPxW / exactWmm) * 1000));
  const pxPerMeterY = Math.max(1, Math.round((outPxH / exactHmm) * 1000));
  const finalBytes = injectPngPhysChunk(rawBytes, pxPerMeterX, pxPerMeterY);

  const cleanSlug = String(imageLabel || 'image')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'image';

  const wLabel = Math.round(exactWmm);
  const hLabel = Math.round(exactHmm);
  const fileName = `${cleanSlug}-${wLabel}x${hLabel}mm.png`;

  triggerBinaryPngDownload(finalBytes, fileName);
  return { outPxW, outPxH, pxPerMeterX, pxPerMeterY, fileName };
}

/* ==========================================================================
 * 2) OPTIONAL REPORT CARD: Non-Overlapping X-Ray Summary Card (Reddit / FB)
 *    Status & specs sit strictly in the bottom footer — ZERO overlap on art!
 * ========================================================================== */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function exportXRaySummaryCardPng(opts) {
  const {
    origCanvas,
    xrayCanvas,
    xrayCompatible,
    imageLabel,
    machineLabel,
    widthMm,
    heightMm,
    safeWidthMm,
    statusBadgeText,
    statusColor,
    swatches
  } = opts;

  const wMm = Math.max(5, Math.round(Number(widthMm) || 50));
  const hMm = Math.max(5, Math.round(Number(heightMm) || 50));
  const wIn = (wMm / MM_PER_INCH).toFixed(2);
  const hIn = (hMm / MM_PER_INCH).toFixed(2);
  const safeMm = Math.max(5, Math.round(Number(safeWidthMm) || 50));

  const aspect = Math.max(0.45, Math.min(1.8, hMm / Math.max(1, wMm)));
  const panelW = 520;
  const panelH = Math.round(panelW * aspect);
  const gap = 24;
  const padSide = 36;
  const padTop = 52;
  const specStripH = 166;

  const showTwoPanels = Boolean(xrayCompatible && xrayCanvas);
  const W = showTwoPanels ? (padSide * 2 + panelW * 2 + gap) : Math.max(920, panelW + padSide * 2 + 220);
  const H = padTop + panelH + 28 + specStripH;

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  // Dark Carbon Background
  ctx.fillStyle = '#0B0D13';
  ctx.fillRect(0, 0, W, H);

  ctx.font = '800 13px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';

  if (showTwoPanels) {
    // Left Panel: Clean Unobstructed Artwork
    const leftX = padSide;
    ctx.fillStyle = '#E2E8F0';
    ctx.fillText('ORIGINAL / PALETTE PREVIEW', leftX + panelW * 0.5, padTop - 14);
    roundRectPath(ctx, leftX, padTop, panelW, panelH, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.save();
    ctx.clip();
    if (origCanvas) ctx.drawImage(origCanvas, leftX, padTop, panelW, panelH);
    ctx.restore();
    roundRectPath(ctx, leftX, padTop, panelW, panelH, 14);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Right Panel: Separate Non-Overlapping X-Ray View
    const rightX = padSide + panelW + gap;
    ctx.fillStyle = '#22D3EE';
    ctx.fillText('LIVE THICKNESS X-RAY', rightX + panelW * 0.5, padTop - 14);
    roundRectPath(ctx, rightX, padTop, panelW, panelH, 14);
    ctx.fillStyle = '#0E1320';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.drawImage(xrayCanvas, rightX, padTop, panelW, panelH);
    ctx.restore();
    roundRectPath(ctx, rightX, padTop, panelW, panelH, 14);
    ctx.strokeStyle = 'rgba(255, 179, 0, 0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    // Single Clean Unobstructed Artwork Panel (Zero stamps or badges over art!)
    const singleX = Math.round((W - panelW) * 0.5);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillText('UPLOADED IMAGE', singleX + panelW * 0.5, padTop - 14);
    roundRectPath(ctx, singleX, padTop, panelW, panelH, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.save();
    ctx.clip();
    if (origCanvas) ctx.drawImage(origCanvas, singleX, padTop, panelW, panelH);
    ctx.restore();
    roundRectPath(ctx, singleX, padTop, panelW, panelH, 14);
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Bottom Footer Bar (ALL status text strictly in bottom footer!)
  const stripY = H - specStripH;
  ctx.fillStyle = '#121725';
  ctx.fillRect(0, stripY, W, specStripH);
  ctx.strokeStyle = '#FFB300';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, stripY); ctx.lineTo(W, stripY); ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 19px system-ui, -apple-system, sans-serif';
  const cleanMachine = String(machineLabel || '3D Printer').trim();
  const line1 = xrayCompatible
    ? `Planned Size: ${wMm} × ${hMm} mm (${wIn}" × ${hIn}")  •  ${cleanMachine}  •  Safe Min: ${safeMm} mm`
    : `Target Size: ${wMm} × ${hMm} mm (${wIn}" × ${hIn}")  •  ${cleanMachine}  •  Needs Cleanup Before Cutting`;
  ctx.fillText(line1, 28, stripY + 38);

  ctx.fillStyle = statusColor || '#22C55E';
  ctx.font = '800 15.5px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Status: ${statusBadgeText || 'Reference Check'}  (${imageLabel || 'Artwork'})`, 28, stripY + 68);

  const swList = xrayCompatible ? (swatches || []).slice(0, 4) : [];
  if (swList.length > 0) {
    let sx = 28;
    const sy = stripY + 104;
    ctx.font = '800 13.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    swList.forEach((sw) => {
      ctx.fillStyle = sw.hex;
      ctx.beginPath(); ctx.arc(sx + 10, sy - 5, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = '#E2E8F0';
      const prefix = sw.role === 'backing' ? 'Backing: ' : sw.role === 'design' ? 'Design: ' : '';
      const txt = `${prefix}${sw.name} ${sw.hex}`;
      ctx.fillText(txt, sx + 26, sy);
      sx += 34 + ctx.measureText(txt).width + 16;
    });
  } else {
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '700 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      xrayCompatible
        ? 'Flat Geometry Ready  •  Export 1:1 CAD Paths in Pixel2Path Studio (app.ivolgaco.com)'
        : 'Requires manual cleaning — use Pixel2Path Studio (app.ivolgaco.com) to automate image processing',
      28,
      stripY + 104
    );
  }

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(28, stripY + 124); ctx.lineTo(W - 28, stripY + 124); ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFB300';
  ctx.font = '800 13.5px system-ui, -apple-system, sans-serif';
  ctx.fillText('X-Ray Pre-Flight Summary Card', 28, stripY + 146);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 13.5px system-ui, -apple-system, sans-serif';
  ctx.fillText('ivolgaco.com/preflight', W - 28, stripY + 146);

  c.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixel2path-xray-summary-${wMm}x${hMm}mm.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
  }, 'image/png');
}
