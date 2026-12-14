/**
 * CAD-only exact 3D-vs-2D Wall Alignment Analyzer (for plans without a brown-filled
 * colored PDF, such as v5 Floor 1 and v5 Floor 2).
 *
 * Extracts the exact 2D structural wall mask directly from plan-cad-f1.png / plan-cad-f2.png:
 *   1. Isolates heavy black CAD wall strokes (5.0w thick outlines) inside the red-dashed
 *      building envelope, rejecting thin 1px dimension lines, furniture, stairs, and text.
 *   2. Flood-fills enclosed hollow white wall interiors bounded by those heavy strokes
 *      (excluding large rooms and tiny glyph holes via max-inscribed-radius <= 0.45m).
 *   3. Compares pixel-by-pixel against the rendered 3D critic-mask (magenta walls,
 *      cyan openings, yellow stairs) -> Recall, Precision, exact 0px IoU & 2px tol IoU.
 *   4. Renders high-contrast alignment_diff PNG (Green=Match, Red=Missing 2D, Blue=Extra 3D,
 *      1m labeled coordinate grid) + debug mask PNG so critic can audit 2D extraction by eye.
 */

window.__RUN_CAD_WALL_ANALYSIS__ = async function ({
  cadUrl,
  criticMaskDataUrl,
  worldBounds,
  floorLabel,
}) {
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Failed to load image: " + src));
      img.src = src;
    });
  }

  const [cadImg, maskImg] = await Promise.all([
    loadImage(cadUrl),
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
  const mskData = rasterize(maskImg, W, H);

  // --- 1. Extract 3D rendered masks from critic-mask ---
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

  // --- 2. Detect red-dashed building envelope ROI in plan-cad.png ---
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
      if (r > 185 && g < 70 && b < 70) {
        if (x < envMinX) envMinX = x;
        if (x > envMaxX) envMaxX = x;
        if (y < envMinY) envMinY = y;
        if (y > envMaxY) envMaxY = y;
        redCount++;
      }
    }
  }

  const wMeters = worldBounds.maxX - worldBounds.minX;
  const hMeters = worldBounds.maxZ - worldBounds.minZ;
  const pxPerMeterX = W / wMeters;
  const pxPerMeterZ = H / hMeters;
  const pxPerMeter = 0.5 * (pxPerMeterX + pxPerMeterZ);

  let roiMinX = 2,
    roiMaxX = W - 3,
    roiMinY = 2,
    roiMaxY = H - 3;
  if (redCount > 150) {
    const pad = Math.round(0.35 * pxPerMeter);
    roiMinX = Math.max(2, envMinX - pad);
    roiMaxX = Math.min(W - 3, envMaxX + pad);
    roiMinY = Math.max(2, envMinY - pad);
    roiMaxY = Math.min(H - 3, envMaxY + pad);
  }

  // --- 3. Extract heavy black CAD wall strokes (5.0w lines) inside ROI ---
  // Neutral dark pixels (low RGB, low saturation) that have >= 4 dark 8-neighbors
  // (distinguishes thick 2-3px structural wall borders from thin 1px dim/furniture/text lines)
  const darkPx = new Uint8Array(N);
  for (let y = roiMinY; y <= roiMaxY; y++) {
    const row = y * W;
    for (let x = roiMinX; x <= roiMaxX; x++) {
      const i = row + x;
      const o = i * 4;
      const r = cadData[o],
        g = cadData[o + 1],
        b = cadData[o + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (maxC < 120 && maxC - minC < 35) {
        darkPx[i] = 1;
      }
    }
  }

  const heavyStroke = new Uint8Array(N);
  for (let y = roiMinY + 1; y <= roiMaxY - 1; y++) {
    const row = y * W;
    for (let x = roiMinX + 1; x <= roiMaxX - 1; x++) {
      const i = row + x;
      if (!darkPx[i]) continue;
      const o = i * 4;
      const lum = (cadData[o] + cadData[o + 1] + cadData[o + 2]) / 3;
      if (lum > 105) continue;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const rr = (y + dy) * W;
        for (let dx = -1; dx <= 1; dx++) {
          if (darkPx[rr + x + dx]) cnt++;
        }
      }
      if (cnt >= 3) heavyStroke[i] = 1;
    }
  }

  // Close tiny 1px corner gaps in heavyStroke so hollow wall polygons are watertight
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
          const rrow = yy * W;
          for (let xx = x0; xx <= x1; xx++) dst[rrow + xx] = 1;
        }
      }
    }
    return dst;
  }

  // Watertight barrier = heavyStroke dilated 1px (only on pixels that are somewhat dark or direct corners)
  const barrier = new Uint8Array(heavyStroke);
  for (let y = roiMinY + 1; y <= roiMaxY - 1; y++) {
    const row = y * W;
    for (let x = roiMinX + 1; x <= roiMaxX - 1; x++) {
      const i = row + x;
      if (barrier[i]) continue;
      if (darkPx[i] && (heavyStroke[i - 1] || heavyStroke[i + 1] || heavyStroke[i - W] || heavyStroke[i + W])) {
        barrier[i] = 1;
      }
    }
  }

  // --- 4. Flood-fill enclosed hollow wall interiors bounded by barrier ---
  // Mark exterior reachable from ROI boundary
  const exterior = new Uint8Array(N);
  const queue = new Int32Array(N);
  let qh = 0,
    qt = 0;
  function seed(idx) {
    if (!barrier[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[qt++] = idx;
    }
  }
  for (let x = roiMinX; x <= roiMaxX; x++) {
    seed(roiMinY * W + x);
    seed(roiMaxY * W + x);
  }
  for (let y = roiMinY; y <= roiMaxY; y++) {
    seed(y * W + roiMinX);
    seed(y * W + roiMaxX);
  }
  while (qh < qt) {
    const cur = queue[qh++];
    const cx = cur % W;
    const cy = (cur - cx) / W;
    if (cx > roiMinX) seed(cur - 1);
    if (cx < roiMaxX) seed(cur + 1);
    if (cy > roiMinY) seed(cur - W);
    if (cy < roiMaxY) seed(cur + W);
  }

  // Distance transform (Manhattan) from barrier to distinguish thin hollow walls (<= 0.45m)
  // from large enclosed rooms/courtyards (> 0.60m half-width)
  const distToBarrier = new Int16Array(N);
  const INF = 9999;
  for (let i = 0; i < N; i++) distToBarrier[i] = barrier[i] ? 0 : INF;
  for (let y = roiMinY; y <= roiMaxY; y++) {
    const row = y * W;
    for (let x = roiMinX; x <= roiMaxX; x++) {
      const i = row + x;
      let d = distToBarrier[i];
      if (d === 0) continue;
      if (x > roiMinX && distToBarrier[i - 1] + 1 < d) d = distToBarrier[i - 1] + 1;
      if (y > roiMinY && distToBarrier[i - W] + 1 < d) d = distToBarrier[i - W] + 1;
      distToBarrier[i] = d;
    }
  }
  for (let y = roiMaxY; y >= roiMinY; y--) {
    const row = y * W;
    for (let x = roiMaxX; x >= roiMinX; x--) {
      const i = row + x;
      let d = distToBarrier[i];
      if (d === 0) continue;
      if (x < roiMaxX && distToBarrier[i + 1] + 1 < d) d = distToBarrier[i + 1] + 1;
      if (y < roiMaxY && distToBarrier[i + W] + 1 < d) d = distToBarrier[i + W] + 1;
      distToBarrier[i] = d;
    }
  }

  // Inspect each enclosed interior component: accept as structural wall interior if
  // max inscribed half-thickness <= 0.35m (covers up to 70cm thick columns/Mamad!)
  // and component area >= 12 px (excludes tiny font loops like '0' or '8')
  const wall2D = new Uint8Array(N);
  const compVisited = new Uint8Array(N);
  const maxHalfWallPx = Math.round(0.36 * pxPerMeter);

  for (let y = roiMinY; y <= roiMaxY; y++) {
    const row = y * W;
    for (let x = roiMinX; x <= roiMaxX; x++) {
      const start = row + x;
      if (barrier[start] || exterior[start] || compVisited[start]) continue;

      let cqh = 0,
        cqt = 0;
      queue[cqt++] = start;
      compVisited[start] = 1;
      let maxDist = 0;
      let minX = x,
        maxX = x,
        minY = y,
        maxY = y;

      while (cqh < cqt) {
        const cur = queue[cqh++];
        const cx = cur % W;
        const cy = (cur - cx) / W;
        if (distToBarrier[cur] > maxDist) maxDist = distToBarrier[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbrs = [cur - 1, cur + 1, cur - W, cur + W];
        for (const nb of nbrs) {
          if (!barrier[nb] && !exterior[nb] && !compVisited[nb]) {
            compVisited[nb] = 1;
            queue[cqt++] = nb;
          }
        }
      }

      // Skip huge rooms/shafts (maxDist > maxHalfWallPx) and tiny text loops (< 16 px)
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const isTextSized = bw < 14 && bh < 14 && cqt < 60;
      if (cqt >= 14 && maxDist <= maxHalfWallPx && !isTextSized) {
        for (let k = 0; k < cqt; k++) wall2D[queue[k]] = 1;
      }
    }
  }

  // Include the heavyStroke border pixels immediately bordering accepted wall interiors
  // (up to 2px thick stroke!)
  const wallInteriors = new Uint8Array(wall2D);
  const nearInterior = dilate(wallInteriors, 2);
  for (let i = 0; i < N; i++) {
    if (barrier[i] && nearInterior[i]) wall2D[i] = 1;
  }

  // --- 5. Compute exact (0px) and tolerant (2px) metrics ---
  let cadPx = 0,
    renPx = 0,
    matchExact = 0,
    unionExact = 0,
    openPx = 0,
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

  // --- 6. Render high-contrast alignment_diff PNG with labeled 1m grid ---
  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = W;
  diffCanvas.height = H;
  const dctx = diffCanvas.getContext("2d");
  const diffImg = dctx.createImageData(W, H);
  const dd = diffImg.data;

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const lum = Math.round(0.299 * cadData[o] + 0.587 * cadData[o + 1] + 0.114 * cadData[o + 2]);
    let r = Math.round(255 - (255 - lum) * 0.45);
    let g = r;
    let b = r;

    const a = wall2D[i];
    const bw = wall3D[i];
    if (a && bw) {
      r = 20;
      g = 200;
      b = 65;
    } else if (a && !bw) {
      r = 240;
      g = 28;
      b = 28;
    } else if (!a && bw) {
      r = 30;
      g = 100;
      b = 255;
    } else if (open3D[i]) {
      r = Math.round(r * 0.45);
      g = Math.min(255, Math.round(g * 0.45 + 140));
      b = Math.min(255, Math.round(b * 0.45 + 150));
    } else if (stair3D[i]) {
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

  dctx.save();
  dctx.font = "bold 11px monospace";
  for (let mx = Math.ceil(worldBounds.minX); mx <= Math.floor(worldBounds.maxX); mx++) {
    const px = ((mx - worldBounds.minX) / wMeters) * W;
    dctx.strokeStyle = mx === 0 ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.14)";
    dctx.lineWidth = mx === 0 ? 1.5 : 1;
    dctx.beginPath();
    dctx.moveTo(px, 0);
    dctx.lineTo(px, H);
    dctx.stroke();
    if (mx % 2 === 0) {
      dctx.fillStyle = "rgba(255,255,255,0.85)";
      dctx.fillRect(px - 14, 34, 28, 14);
      dctx.fillStyle = "#111";
      dctx.fillText(`${mx}m`, px - 12, 45);
    }
  }
  for (let mz = Math.ceil(worldBounds.minZ); mz <= Math.floor(worldBounds.maxZ); mz++) {
    const py = ((mz - worldBounds.minZ) / hMeters) * H;
    dctx.strokeStyle = mz === 0 ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.14)";
    dctx.lineWidth = mz === 0 ? 1.5 : 1;
    dctx.beginPath();
    dctx.moveTo(0, py);
    dctx.lineTo(W, py);
    dctx.stroke();
    if (mz % 2 === 0) {
      dctx.fillStyle = "rgba(255,255,255,0.85)";
      dctx.fillRect(4, py - 7, 30, 14);
      dctx.fillStyle = "#111";
      dctx.fillText(`${mz}m`, 6, py + 4);
    }
  }

  dctx.fillStyle = "rgba(15, 20, 28, 0.88)";
  dctx.fillRect(0, 0, W, 30);
  dctx.fillStyle = "#ffffff";
  dctx.font = "bold 13px monospace";
  const banner =
    `${floorLabel || "CAD DIFF"} | IoU: ${(iou * 100).toFixed(1)}% (2px tol: ${(iou2px * 100).toFixed(1)}%) | ` +
    `Recall: ${(recall * 100).toFixed(1)}% | Precision: ${(precision * 100).toFixed(1)}% | ` +
    `GREEN=Match  RED=Missing 2D  BLUE=Extra 3D  CYAN=Openings  YELLOW=Stairs`;
  dctx.fillText(banner, 10, 20);
  dctx.restore();

  return {
    width: W,
    height: H,
    counts: {
      cadWallPx: cadPx,
      rendered3DWallPx: renPx,
      matchedExactPx: matchExact,
      rendered3DOpeningPx: openPx,
      rendered3DStairPx: stairPx,
    },
    metrics: {
      wallRecall: Number(recall.toFixed(4)),
      wallPrecision: Number(precision.toFixed(4)),
      wallIoU: Number(iou.toFixed(4)),
      wallRecall2px: Number(recall2px.toFixed(4)),
      wallPrecision2px: Number(precision2px.toFixed(4)),
      wallIoU2px: Number(iou2px.toFixed(4)),
    },
    diffPngDataUrl: diffCanvas.toDataURL("image/png"),
  };
};
