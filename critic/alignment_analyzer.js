/**
 * Runs inside headless Chrome Canvas 2D to perform fast pixel-exact alignment
 * analysis between:
 *   - 2D ground-truth architectural plan (plan-colored.png solid wall fills + plan-cad.png)
 *   - 3D rendered ortho-BEV critic-mask (magenta walls, cyan openings, yellow stairs)
 *
 * Returns quantitative metrics (Recall, Precision, IoU at 0px & 2px tolerance,
 * top 1m x 1m mismatch grid hotspots in meters) plus base64 PNGs for:
 *   - alignment_diff.png (Green=match, Red=missing 2D wall, Blue=extra 3D wall + meter grid)
 *   - cad_wall_mask_debug.png (extracted 2D ground-truth wall mask overlaid on plan-cad.png)
 */

window.__RUN_ALIGNMENT_ANALYSIS__ = async function ({
  cadUrl,
  coloredUrl,
  criticMaskDataUrl,
  worldBounds,
  wallColorConfig,
}) {
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error("Failed to load image: " + src));
      img.src = src;
    });
  }

  const [cadImg, coloredImg, maskImg] = await Promise.all([
    loadImage(cadUrl),
    loadImage(coloredUrl),
    loadImage(criticMaskDataUrl),
  ]);

  const W = maskImg.width;
  const H = maskImg.height;
  const N = W * H;

  function rasterize(img, w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }

  const cadData = rasterize(cadImg, W, H);
  const colData = rasterize(coloredImg, W, H);
  const mskData = rasterize(maskImg, W, H);

  // --- 1. Extract 3D rendered masks from critic-mask ---
  // Magenta (#ff00ff): walls
  // Cyan (#00ffff): openings / window & door frames
  // Yellow (#ffff00): stairs
  const wall3D = new Uint8Array(N);
  const open3D = new Uint8Array(N);
  const stair3D = new Uint8Array(N);

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const r = mskData[o],
      g = mskData[o + 1],
      b = mskData[o + 2];
    if (r > 150 && b > 150 && g < 110) {
      wall3D[i] = 1;
    } else if (g > 150 && b > 150 && r < 110) {
      open3D[i] = 1;
    } else if (r > 150 && g > 150 && b < 110) {
      stair3D[i] = 1;
    }
  }

  // --- 2. Extract 2D ground-truth structural wall mask ---
  // Calibrated from plan-colored.png: every structural wall (exterior, interior,
  // Mamad, columns, shafts) is filled with exact solid dark brown RGB ~(84, 52, 24).
  // Restrict to the red-dashed building envelope (or ROI around 3D walls) so yard trees
  // outside the building envelope are excluded.
  const cfg = wallColorConfig || {};
  const targetR = cfg.targetR ?? 84;
  const targetG = cfg.targetG ?? 52;
  const targetB = cfg.targetB ?? 24;

  // Detect red-dashed building envelope bounding box from plan-cad.png (pure vivid red)
  let envMinX = W,
    envMaxX = 0,
    envMinY = H,
    envMaxY = 0,
    redCount = 0;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const o = (row + x) * 4;
      const r = cadData[o],
        g = cadData[o + 1],
        b = cadData[o + 2];
      if (r > 190 && g < 60 && b < 60) {
        if (x < envMinX) envMinX = x;
        if (x > envMaxX) envMaxX = x;
        if (y < envMinY) envMinY = y;
        if (y > envMaxY) envMaxY = y;
        redCount++;
      }
    }
  }

  const pxPerMeterX = W / (worldBounds.maxX - worldBounds.minX);
  const pxPerMeterZ = H / (worldBounds.maxZ - worldBounds.minZ);
  let roiMinX = 0,
    roiMaxX = W - 1,
    roiMinY = 0,
    roiMaxY = H - 1;
  if (redCount > 200) {
    const pad = Math.round(0.25 * Math.max(pxPerMeterX, pxPerMeterZ));
    roiMinX = Math.max(0, envMinX - pad);
    roiMaxX = Math.min(W - 1, envMaxX + pad);
    roiMinY = Math.max(0, envMinY - pad);
    roiMaxY = Math.min(H - 1, envMaxY + pad);
  }

  // Detect solid brown wall fill pixels in plan-colored.png inside building envelope
  const rawWall2D = new Uint8Array(N);
  let brownCount = 0;
  for (let y = roiMinY; y <= roiMaxY; y++) {
    for (let x = roiMinX; x <= roiMaxX; x++) {
      const i = y * W + x;
      const o = i * 4;
      const r = colData[o],
        g = colData[o + 1],
        b = colData[o + 2];
      // Tight match around solid wall brown (84, 52, 24) including anti-aliased wall edges
      const dr = Math.abs(r - targetR);
      const dg = Math.abs(g - targetG);
      const db = Math.abs(b - targetB);
      if (dr <= 28 && dg <= 24 && db <= 22 && r > g + 14 && g > b + 12) {
        rawWall2D[i] = 1;
        brownCount++;
      }
    }
  }

  // Include immediate 1px dark black CAD wall outline pixels touching the brown wall fill
  // (only pixels that are dark in plan-cad.png or plan-colored.png, never white interior space)
  const rawWithBorder = new Uint8Array(rawWall2D);
  for (let y = Math.max(1, roiMinY); y < Math.min(H - 1, roiMaxY); y++) {
    const row = y * W;
    for (let x = Math.max(1, roiMinX); x < Math.min(W - 1, roiMaxX); x++) {
      const i = row + x;
      if (rawWall2D[i]) continue;
      const o = i * 4;
      const cadLum = (cadData[o] + cadData[o + 1] + cadData[o + 2]) / 3;
      const colLum = (colData[o] + colData[o + 1] + colData[o + 2]) / 3;
      if (cadLum < 185 || colLum < 150) {
        if (
          rawWall2D[i - 1] ||
          rawWall2D[i + 1] ||
          rawWall2D[i - W] ||
          rawWall2D[i + W]
        ) {
          rawWithBorder[i] = 1;
        }
      }
    }
  }

  // Morphological opening (erode 1px then dilate 1px) to strip 1px anti-aliased outlines
  // / tree twigs / thin furniture borders while preserving >= 8cm structural walls!
  function erode(src, radius) {
    const dst = new Uint8Array(N);
    for (let y = radius; y < H - radius; y++) {
      for (let x = radius; x < W - radius; x++) {
        let ok = 1;
        for (let dy = -radius; dy <= radius && ok; dy++) {
          const row = (y + dy) * W;
          for (let dx = -radius; dx <= radius; dx++) {
            if (!src[row + x + dx]) {
              ok = 0;
              break;
            }
          }
        }
        dst[y * W + x] = ok;
      }
    }
    return dst;
  }

  function dilate(src, radius) {
    const dst = new Uint8Array(N);
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(H - 1, y + radius);
      for (let x = 0; x < W; x++) {
        if (!src[y * W + x]) continue;
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(W - 1, x + radius);
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * W;
          for (let xx = x0; xx <= x1; xx++) {
            dst[row + xx] = 1;
          }
        }
      }
    }
    return dst;
  }

  // Clean noise: 1px open on brown core + keep touching dark CAD border pixels
  const opened = dilate(erode(rawWall2D, 1), 1);
  const openedDil = dilate(opened, 3);
  const wall2D = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (rawWithBorder[i] && openedDil[i]) wall2D[i] = 1;
  }

  // Remove small connected components (< 25 px, e.g. stray dots or tree leaf tips)
  const visited = new Uint8Array(N);
  const queue = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!wall2D[i] || visited[i]) continue;
    let qh = 0,
      qt = 0;
    queue[qt++] = i;
    visited[i] = 1;
    while (qh < qt) {
      const cur = queue[qh++];
      const cx = cur % W;
      const cy = (cur - cx) / W;
      const nbrs = [];
      if (cx > 0) nbrs.push(cur - 1);
      if (cx < W - 1) nbrs.push(cur + 1);
      if (cy > 0) nbrs.push(cur - W);
      if (cy < H - 1) nbrs.push(cur + W);
      for (const nb of nbrs) {
        if (wall2D[nb] && !visited[nb]) {
          visited[nb] = 1;
          queue[qt++] = nb;
        }
      }
    }
    if (qt < 25) {
      for (let k = 0; k < qt; k++) wall2D[queue[k]] = 0;
    }
  }

  // --- 3. Compute exact (0px) and tolerant (2px ~ 2-3cm) metrics ---
  let cadPx = 0,
    renPx = 0,
    matchExact = 0,
    unionExact = 0;
  let openPx = 0,
    stairPx = 0;

  for (let i = 0; i < N; i++) {
    const a = wall2D[i];
    const b = wall3D[i];
    if (a) cadPx++;
    if (b) renPx++;
    if (a && b) matchExact++;
    if (a || b) unionExact++;
    if (open3D[i]) openPx++;
    if (stair3D[i]) stairPx++;
  }

  const wall2DDil2 = dilate(wall2D, 2);
  const wall3DDil2 = dilate(wall3D, 2);
  let matchRec2 = 0,
    matchPrec2 = 0;
  for (let i = 0; i < N; i++) {
    if (wall2D[i] && wall3DDil2[i]) matchRec2++;
    if (wall3D[i] && wall2DDil2[i]) matchPrec2++;
  }

  const recall = cadPx > 0 ? matchExact / cadPx : 0;
  const precision = renPx > 0 ? matchExact / renPx : 0;
  const iou = unionExact > 0 ? matchExact / unionExact : 0;

  const recall2px = cadPx > 0 ? matchRec2 / cadPx : 0;
  const precision2px = renPx > 0 ? matchPrec2 / renPx : 0;
  const iou2px =
    recall2px + precision2px > 0
      ? (recall2px * precision2px) / (recall2px + precision2px - recall2px * precision2px)
      : 0;

  // --- 4. Regional 1m x 1m error hotspots in world meters ---
  const cellStats = new Map();
  const wMeters = worldBounds.maxX - worldBounds.minX;
  const hMeters = worldBounds.maxZ - worldBounds.minZ;
  for (let y = 0; y < H; y++) {
    const wz = worldBounds.minZ + ((y + 0.5) / H) * hMeters;
    const cz = Math.floor(wz);
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x;
      const a = wall2D[i];
      const b = wall3D[i];
      if (a === b) continue;
      const wx = worldBounds.minX + ((x + 0.5) / W) * wMeters;
      const cx = Math.floor(wx);
      const key = `${cx},${cz}`;
      let st = cellStats.get(key);
      if (!st) {
        st = { xMin: cx, xMax: cx + 1, zMin: cz, zMax: cz + 1, missing2D: 0, extra3D: 0 };
        cellStats.set(key, st);
      }
      if (a && !b) st.missing2D++;
      if (b && !a) st.extra3D++;
    }
  }
  const hotspots = Array.from(cellStats.values())
    .map((s) => ({ ...s, totalError: s.missing2D + s.extra3D }))
    .sort((a, b) => b.totalError - a.totalError)
    .slice(0, 12);

  // --- 5. Render high-contrast alignment_diff.png with labeled 1m grid ---
  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = W;
  diffCanvas.height = H;
  const dctx = diffCanvas.getContext("2d");
  const diffImg = dctx.createImageData(W, H);
  const dd = diffImg.data;

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    // Soft washed-out grayscale plan-cad background so dimension text stays readable
    const lum = Math.round(0.299 * cadData[o] + 0.587 * cadData[o + 1] + 0.114 * cadData[o + 2]);
    let r = Math.round(255 - (255 - lum) * 0.45);
    let g = r;
    let b = r;

    const a = wall2D[i];
    const bw = wall3D[i];

    if (a && bw) {
      // Matched wall -> vivid green
      r = 20;
      g = 200;
      b = 65;
    } else if (a && !bw) {
      // Missing 2D wall (not modeled in 3D) -> vivid red
      r = 240;
      g = 28;
      b = 28;
    } else if (!a && bw) {
      // Extra / misaligned 3D wall -> vivid blue
      r = 30;
      g = 100;
      b = 255;
    } else if (open3D[i]) {
      // 3D opening/frame -> cyan tint
      r = Math.round(r * 0.45);
      g = Math.min(255, Math.round(g * 0.45 + 140));
      b = Math.min(255, Math.round(b * 0.45 + 150));
    } else if (stair3D[i]) {
      // 3D stair -> amber/yellow tint
      r = Math.min(255, Math.round(r * 0.45 + 145));
      g = Math.min(255, Math.round(g * 0.45 + 120));
      b = Math.round(b * 0.35);
    }

    dd[o] = r;
    dd[o + 1] = g;
    dd[o + 2] = b;
    dd[o + 3] = 255;
  }
  dctx.putImageData(diffImg, 0, 0);

  // Draw 1-meter grid + coordinate labels
  dctx.save();
  dctx.font = "bold 12px monospace";
  const xStart = Math.ceil(worldBounds.minX);
  const xEnd = Math.floor(worldBounds.maxX);
  for (let mx = xStart; mx <= xEnd; mx++) {
    const px = ((mx - worldBounds.minX) / wMeters) * W;
    dctx.strokeStyle = mx === 0 ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.16)";
    dctx.lineWidth = mx === 0 ? 1.5 : 1;
    dctx.beginPath();
    dctx.moveTo(px, 0);
    dctx.lineTo(px, H);
    dctx.stroke();

    dctx.fillStyle = "rgba(255,255,255,0.85)";
    dctx.fillRect(px - 14, 34, 28, 15);
    dctx.fillStyle = "#111";
    dctx.fillText(`${mx}m`, px - 12, 46);
  }

  const zStart = Math.ceil(worldBounds.minZ);
  const zEnd = Math.floor(worldBounds.maxZ);
  for (let mz = zStart; mz <= zEnd; mz++) {
    const py = ((mz - worldBounds.minZ) / hMeters) * H;
    dctx.strokeStyle = mz === 0 ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.16)";
    dctx.lineWidth = mz === 0 ? 1.5 : 1;
    dctx.beginPath();
    dctx.moveTo(0, py);
    dctx.lineTo(W, py);
    dctx.stroke();

    dctx.fillStyle = "rgba(255,255,255,0.85)";
    dctx.fillRect(4, py - 8, 32, 15);
    dctx.fillStyle = "#111";
    dctx.fillText(`${mz}m`, 6, py + 4);
  }

  // Legend & metrics banner
  dctx.fillStyle = "rgba(15, 20, 28, 0.88)";
  dctx.fillRect(0, 0, W, 30);
  dctx.fillStyle = "#ffffff";
  dctx.font = "bold 13px monospace";
  const banner =
    `ALIGNMENT DIFF | IoU: ${(iou * 100).toFixed(1)}% (2px tol: ${(iou2px * 100).toFixed(1)}%) | ` +
    `Recall: ${(recall * 100).toFixed(1)}% | Precision: ${(precision * 100).toFixed(1)}% | ` +
    `GREEN=Match  RED=Missing 2D  BLUE=Extra 3D  CYAN=Openings  YELLOW=Stairs`;
  dctx.fillText(banner, 10, 20);
  dctx.restore();

  // --- 6. Render cad_wall_mask_debug.png so critic can audit 2D mask extraction ---
  const dbgCanvas = document.createElement("canvas");
  dbgCanvas.width = W;
  dbgCanvas.height = H;
  const gctx = dbgCanvas.getContext("2d");
  const dbgImg = gctx.createImageData(W, H);
  const gd = dbgImg.data;
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    if (wall2D[i]) {
      gd[o] = 255;
      gd[o + 1] = 40;
      gd[o + 2] = 180;
      gd[o + 3] = 255;
    } else {
      gd[o] = cadData[o];
      gd[o + 1] = cadData[o + 1];
      gd[o + 2] = cadData[o + 2];
      gd[o + 3] = 255;
    }
  }
  gctx.putImageData(dbgImg, 0, 0);

  return {
    width: W,
    height: H,
    pxPerMeterX: Number(pxPerMeterX.toFixed(2)),
    pxPerMeterZ: Number(pxPerMeterZ.toFixed(2)),
    counts: {
      cadWallPx: cadPx,
      rendered3DWallPx: renPx,
      matchedExactPx: matchExact,
      rendered3DOpeningPx: openPx,
      rendered3DStairPx: stairPx,
      rawBrownPx: brownCount,
    },
    metrics: {
      wallRecall: Number(recall.toFixed(4)),
      wallPrecision: Number(precision.toFixed(4)),
      wallIoU: Number(iou.toFixed(4)),
      wallRecall2px: Number(recall2px.toFixed(4)),
      wallPrecision2px: Number(precision2px.toFixed(4)),
      wallIoU2px: Number(iou2px.toFixed(4)),
    },
    hotspots,
    diffPngDataUrl: diffCanvas.toDataURL("image/png"),
    debugMaskPngDataUrl: dbgCanvas.toDataURL("image/png"),
  };
};
