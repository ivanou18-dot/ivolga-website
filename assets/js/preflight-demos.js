/* ==========================================================================
 * Pixel2Path Studio — 3 Starter Demo Generators ("Will My Image Print or Cut?")
 * 1) 🌿 Crisp Holly Emblem (Passes X-Ray + 2-Tone Material Preview) -> loads
 *    /samples/sample-holly-emblem.jpg (with crisp botanical vector fallback).
 * 2) ☕ 4-Color Cocoa Sticker (Passes X-Ray + 4 Spools) -> flat 4-color graphic
 *    demonstrating X-Ray + live 4-Spool Color Print Mockup swapping.
 * 3) 🐕 Camera Pet Photo (Tests Photo Gate) -> /proof-raw.jpg cropped cleanly
 *    (zero "1. Raw Photo" bottom label) demonstrating the Pre-Flight Gate.
 * ========================================================================== */

export function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load starter image: ' + url));
    img.src = url;
  });
}

/* 1) 🌿 Crisp Holly Emblem (Passes X-Ray + 2-Tone Print / Material Preview) */
export async function loadHollyEmblemImage() {
  const img = await loadImageFromUrl('/samples/sample-holly-emblem.jpg');
  return {
    img,
    label: 'Crisp Holly Emblem',
    demoId: 'holly',
    defaultWidthMm: 50
  };
}

export const createCrispEmblemImage = loadHollyEmblemImage;

/* 2) ☕ 4-Color Cocoa Sticker (Passes X-Ray + Spools) */
export async function createCocoaStickerImage() {
  const size = 900;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  const RED = '#C82333';
  const GREEN = '#1F7A3F';
  const BROWN = '#643821';
  const GOLD = '#F5BE38';

  const drawRoundedRect = (x, y, w, h, r) => {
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
  };

  ctx.save();
  ctx.strokeStyle = BROWN;
  ctx.lineWidth = 6.0;
  ctx.lineCap = 'round';
  [
    [335, 255, 305, 205, 360, 165, 330, 110],
    [435, 240, 405, 185, 465, 145, 432, 88],
    [530, 258, 505, 210, 555, 170, 528, 118]
  ].forEach(([x0, y0, cx1, cy1, cx2, cy2, x1, y1]) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    ctx.stroke();
  });
  ctx.restore();

  ctx.save();
  ctx.translate(548, 285);
  ctx.rotate(0.32);
  ctx.lineCap = 'round';
  ctx.lineWidth = 42;
  ctx.strokeStyle = RED;
  ctx.beginPath();
  ctx.moveTo(0, 95);
  ctx.lineTo(0, -55);
  ctx.arc(-44, -55, 44, 0, Math.PI, true);
  ctx.stroke();

  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 14;
  for (let sy = -45; sy <= 75; sy += 34) {
    ctx.beginPath();
    ctx.moveTo(-19, sy);
    ctx.lineTo(19, sy - 12);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.lineWidth = 48;
  ctx.strokeStyle = RED;
  ctx.beginPath();
  ctx.arc(625, 495, 96, -Math.PI * 0.46, Math.PI * 0.46, false);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(365, 315, 62, 0, Math.PI * 2);
  ctx.arc(445, 292, 74, 0, Math.PI * 2);
  ctx.arc(520, 320, 56, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = BROWN;
  ctx.beginPath();
  ctx.ellipse(445, 356, 192, 42, 0, 0, Math.PI * 2);
  ctx.fill();

  drawRoundedRect(248, 354, 394, 316, 72);
  ctx.fillStyle = RED;
  ctx.fill();

  ctx.fillStyle = GREEN;
  ctx.fillRect(248, 438, 394, 68);

  const drawHollyLeaf = (cx, cy, angle) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = GREEN;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(38, -36, 78, -14);
    ctx.quadraticCurveTo(96, 0, 118, 0);
    ctx.quadraticCurveTo(96, 0, 78, 14);
    ctx.quadraticCurveTo(38, 36, 0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawHollyLeaf(445, 558, -0.35);
  drawHollyLeaf(445, 558, Math.PI + 0.35);
  drawHollyLeaf(445, 558, 0.42);
  drawHollyLeaf(445, 558, Math.PI - 0.42);

  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(445, 472, 24, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = RED;
  [[432, 548], [458, 548], [445, 570]].forEach(([bx, by]) => {
    ctx.beginPath();
    ctx.arc(bx, by, 15, 0, Math.PI * 2);
    ctx.fill();
  });

  drawRoundedRect(210, 682, 470, 36, 18);
  ctx.fillStyle = BROWN;
  ctx.fill();

  ctx.strokeStyle = BROWN;
  ctx.lineWidth = 5.8;
  ctx.beginPath();
  ctx.moveTo(235, 748);
  ctx.lineTo(655, 748);
  ctx.stroke();

  ctx.fillStyle = BROWN;
  ctx.font = '800 36px "Segoe UI", system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('COZY COCOA BAR • 2026', 445, 796);

  const img = await loadImageFromUrl(canvas.toDataURL('image/png'));
  return {
    img,
    label: '4-Color Cocoa Sticker',
    demoId: 'cocoa',
    defaultWidthMm: 50
  };
}

/* 3) 🐕 Camera Pet Photo (Tests Photo Gate) -> Cleanly cropped /proof-raw.jpg */
export async function loadDogDemoImage() {
  const rawImg = await loadImageFromUrl('/proof-raw.jpg');
  const srcW = rawImg.naturalWidth || rawImg.width;
  const srcH = rawImg.naturalHeight || rawImg.height;

  // Crop strictly the top 81.5% onto a pure #FFFFFF square canvas (zero "1. Raw Photo" text)
  const cropH = Math.floor(srcH * 0.815);
  const outSize = 1000;
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outSize, outSize);

  const sx = Math.floor(srcW * 0.09);
  const sy = Math.floor(srcH * 0.04);
  const sw = Math.floor(srcW * 0.82);
  const sh = Math.max(100, cropH - sy);

  const scale = Math.min((outSize * 0.88) / sw, (outSize * 0.88) / sh);
  const dw = Math.round(sw * scale);
  const dh = Math.round(sh * scale);
  const dx = Math.round((outSize - dw) * 0.5);
  const dy = Math.round((outSize - dh) * 0.5);

  ctx.drawImage(rawImg, sx, sy, sw, sh, dx, dy, dw, dh);

  const cleanImg = await loadImageFromUrl(canvas.toDataURL('image/jpeg', 0.95));
  return {
    img: cleanImg,
    label: 'Camera Pet Photo (LUNA)',
    demoId: 'dog',
    defaultWidthMm: 50
  };
}
