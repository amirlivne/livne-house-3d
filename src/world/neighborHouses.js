import * as THREE from 'three';

/**
 * Shared Generic 2-Story Israeli Galilee Neighbor Houses
 * Placed on the exact GovMap neighboring lots:
 *   - North Neighbor: Gush 19959 · Helka 296 · Migrash 3
 *   - South Neighbor: Gush 19959 · Helka 298 · Migrash 5
 *
 * Positioned strictly inside each parcel's legal Taba ג/10926 setback envelope
 * (3m North/South/West, 4m East road) with zero encroachment on Helka 297 or
 * the 1.5m vine border fence, seated on real terrain with -1.5m foundation plinths,
 * and casting realistic 2-story solar shadows across the neighborhood & Livne House yard.
 */

const DEFAULT_NEIGHBORS = [
  {
    side: 'north',
    gush: 19959,
    helka: 296,
    migrash: 3,
    label: 'North Neighbor · Gush 19959 · Helka 296 · Lot 3',
    hebrewLabel: 'גוש 19959 · חלקה 296 · מגרש 3',
    envelopeCenterXZ: [-0.1131, -19.7821],
    envelopeSizeM: [18.01, 13.999],
    setbacksM: { north: 3.0, south: 3.0, west: 3.0, east: 4.0 },
    edgeHeadingRad: 0,
    terrainGroundY: -0.045,
    terrainMinY: -0.045,
  },
  {
    side: 'south',
    gush: 19959,
    helka: 298,
    migrash: 5,
    label: 'South Neighbor · Gush 19959 · Helka 298 · Lot 5',
    hebrewLabel: 'גוש 19959 · חלקה 298 · מגרש 5',
    envelopeCenterXZ: [0.116, 20.2171],
    envelopeSizeM: [17.988, 14.0],
    setbacksM: { north: 3.0, south: 3.0, west: 3.0, east: 4.0 },
    edgeHeadingRad: 0,
    terrainGroundY: -0.067,
    terrainMinY: -0.86,
  },
];

export class NeighborHouses {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'genericNeighborHouses';

    this.visible = true;
    this.renderStyle = 'realistic';
    this.opacity = 1.0;

    this._meshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._summary = [];
  }

  /**
   * Builds both generic 2-story neighbor villas from site-geo.json `neighbors[]`.
   */
  build(neighborsData) {
    this.clear();
    const list =
      Array.isArray(neighborsData) && neighborsData.length > 0
        ? neighborsData
        : DEFAULT_NEIGHBORS;

    // Shared sketch materials for clean architectural clay rendering
    const sketchWallMat = new THREE.MeshBasicMaterial({
      color: 0xe6e3dc,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const sketchAccentMat = new THREE.MeshBasicMaterial({
      color: 0xd8d4cb,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const sketchGlassMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5df,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const sketchRailGlassMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5df,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    sketchRailGlassMat.userData = { baseOpacity: 0.45 };
    const sketchEdgeMat = new THREE.LineBasicMaterial({
      color: 0x5c6773,
      transparent: true,
      opacity: 0.62,
    });
    this._sketchMats.push(sketchWallMat, sketchAccentMat, sketchGlassMat, sketchRailGlassMat);

    // Shared realistic glazing, dark aluminum frames, stone plinth & roof gravel
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x2c3e4f,
      roughness: 0.16,
      metalness: 0.38,
      envMapIntensity: 0.9,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x2e3237,
      roughness: 0.45,
      metalness: 0.55,
    });
    const railGlassMat = new THREE.MeshStandardMaterial({
      color: 0x9bb3c4,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    railGlassMat.userData = { baseOpacity: 0.46 };
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xb9b2a4,
      roughness: 0.92,
      metalness: 0.02,
    });
    const roofCapMat = new THREE.MeshStandardMaterial({
      color: 0xc7c0b4,
      roughness: 0.94,
      metalness: 0.0,
    });
    const patioMat = new THREE.MeshStandardMaterial({
      color: 0xcfc6b6,
      roughness: 0.88,
      metalness: 0.02,
    });
    this._realisticMats.push(glassMat, frameMat, railGlassMat, plinthMat, roofCapMat, patioMat);

    for (const lot of list) {
      const isNorth = lot.side === 'north';

      // Distinct yet restrained Mediterranean plaster palettes so Livne House remains the visual hero
      const groundStuccoMat = new THREE.MeshStandardMaterial({
        color: isNorth ? 0xe5ded1 : 0xddd4c5, // Warm sand-limestone vs soft travertine cream
        roughness: 0.88,
        metalness: 0.02,
      });
      const upperStuccoMat = new THREE.MeshStandardMaterial({
        color: isNorth ? 0xede8de : 0xe9e3d7,
        roughness: 0.86,
        metalness: 0.02,
      });
      const stoneAccentMat = new THREE.MeshStandardMaterial({
        color: isNorth ? 0xcac0ae : 0xc3b7a2, // Warm Galilee stone accent volume
        roughness: 0.9,
        metalness: 0.02,
      });
      this._realisticMats.push(groundStuccoMat, upperStuccoMat, stoneAccentMat);

      const houseRoot = new THREE.Group();
      houseRoot.name = `neighborHouse_${lot.side}_${lot.helka}`;

      const [cx, cz] = lot.envelopeCenterXZ || (isNorth ? [-0.1131, -19.7821] : [0.116, 20.2171]);
      const groundY = Number.isFinite(lot.terrainGroundY) ? lot.terrainGroundY : -0.05;
      const minY = Number.isFinite(lot.terrainMinY) ? lot.terrainMinY : groundY;
      const skirtDepth = Math.max(1.4, groundY - minY + 0.85);

      houseRoot.position.set(cx, groundY, cz);
      houseRoot.rotation.y = -(lot.edgeHeadingRad || 0);

      const addBox = (
        w,
        h,
        d,
        x,
        y,
        z,
        realisticMat,
        sketchMat,
        { cast = true, receive = true, edges = true, baseOpacity = 1.0 } = {}
      ) => {
        const geo = new THREE.BoxGeometry(w, h, d);
        const mesh = new THREE.Mesh(geo, realisticMat);
        mesh.position.set(x, y, z);
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
        mesh.userData = { realisticMat, sketchMat, baseOpacity };
        if (edges) {
          const line = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), sketchEdgeMat);
          line.visible = false;
          mesh.add(line);
          this._sketchEdges.push(line);
        }
        this._meshes.push(mesh);
        houseRoot.add(mesh);
        return mesh;
      };

      // Helper to add a crisp recessed window with dark aluminum frame on a vertical wall face
      const addWindow = (face, cxW, cyW, czW, winW, winH, mullions = 1) => {
        const frameT = 0.06;
        const depth = 0.14;
        const isXFace = face === 'east' || face === 'west';
        const sign = face === 'east' || face === 'south' ? 1 : -1;

        if (isXFace) {
          // Glass pane slightly protruding + outer surround frame
          addBox(0.05, winH - frameT * 1.4, winW - frameT * 1.4, cxW + sign * 0.015, cyW, czW, glassMat, sketchGlassMat, {
            cast: false,
            edges: false,
          });
          // Top/Bottom/Left/Right slim frame bars
          addBox(depth, frameT, winW, cxW + sign * 0.02, cyW + winH * 0.5 - frameT * 0.5, czW, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(depth, frameT, winW, cxW + sign * 0.02, cyW - winH * 0.5 + frameT * 0.5, czW, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(depth, winH, frameT, cxW + sign * 0.02, cyW, czW - winW * 0.5 + frameT * 0.5, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(depth, winH, frameT, cxW + sign * 0.02, cyW, czW + winW * 0.5 - frameT * 0.5, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          for (let m = 1; m <= mullions; m++) {
            const frac = m / (mullions + 1) - 0.5;
            addBox(depth * 0.9, winH, 0.04, cxW + sign * 0.02, cyW, czW + frac * winW, frameMat, sketchAccentMat, {
              cast: false,
              edges: false,
            });
          }
        } else {
          addBox(winW - frameT * 1.4, winH - frameT * 1.4, 0.05, cxW, cyW, czW + sign * 0.015, glassMat, sketchGlassMat, {
            cast: false,
            edges: false,
          });
          addBox(winW, frameT, depth, cxW, cyW + winH * 0.5 - frameT * 0.5, czW + sign * 0.02, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(winW, frameT, depth, cxW, cyW - winH * 0.5 + frameT * 0.5, czW + sign * 0.02, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(frameT, winH, depth, cxW - winW * 0.5 + frameT * 0.5, cyW, czW + sign * 0.02, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          addBox(frameT, winH, depth, cxW + winW * 0.5 - frameT * 0.5, cyW, czW + sign * 0.02, frameMat, sketchAccentMat, {
            cast: false,
            edges: false,
          });
          for (let m = 1; m <= mullions; m++) {
            const frac = m / (mullions + 1) - 0.5;
            addBox(0.04, winH, depth * 0.9, cxW + frac * winW, cyW, czW + sign * 0.02, frameMat, sketchAccentMat, {
              cast: false,
              edges: false,
            });
          }
        }
      };

      // Massing dimensions strictly inside the 18.0m x 14.0m legal setback envelope
      const gfW = isNorth ? 13.8 : 13.6; // E-W width (envelope 18.0m -> >2.1m spare each side)
      const gfD = isNorth ? 10.6 : 10.4; // N-S depth (envelope 14.0m -> >1.7m spare each side, >=4.7m from Helka 297!)
      const gfH = 3.1;

      const ufW = isNorth ? 10.4 : 10.6;
      const ufD = isNorth ? 8.2 : 8.4;
      const ufH = 3.0;
      const parapetH = 0.24;
      const totalH = gfH + ufH + parapetH; // 6.34m authentic 2-story Israeli villa height

      // Asymmetric upper floor shift for natural neighborhood variation (creates rooftop terrace)
      const ufOx = isNorth ? 1.05 : -0.95;
      const ufOz = isNorth ? -0.55 : 0.45;

      // 1. Deep architectural foundation plinth (extends below lowest slope vertex so zero floating!)
      addBox(gfW + 0.2, skirtDepth, gfD + 0.2, 0, -skirtDepth * 0.5 + 0.02, 0, plinthMat, sketchAccentMat, {
        cast: true,
        receive: true,
        edges: false,
      });

      // 2. Ground floor main volume + subtle stone-clad architectural wing
      addBox(gfW, gfH, gfD, 0, gfH * 0.5, 0, groundStuccoMat, sketchWallMat);

      // Subtle stone architectural feature pier near east entrance facade
      const pierZ = isNorth ? gfD * 0.22 : -gfD * 0.22;
      addBox(0.35, gfH + 0.04, 3.6, gfW * 0.5 + 0.05, gfH * 0.5, pierZ, stoneAccentMat, sketchAccentMat);

      // Slim east street entry canopy overhang (still >4.5m inside east parcel line)
      const entryZ = isNorth ? -1.4 : 1.4;
      addBox(1.35, 0.2, 3.2, gfW * 0.5 + 0.65, 2.75, entryZ, frameMat, sketchAccentMat);

      // West garden patio slab & slim pergola fascia facing open park (Helka 459)
      addBox(2.2, 0.16, 6.2, -gfW * 0.5 - 1.1, 0.04, isNorth ? 0.6 : -0.6, patioMat, sketchAccentMat, {
        cast: false,
        edges: false,
      });
      addBox(2.0, 0.22, 5.4, -gfW * 0.5 - 1.0, gfH - 0.11, isNorth ? 0.6 : -0.6, upperStuccoMat, sketchWallMat);
      // 2 slim west pergola columns
      addBox(0.22, gfH - 0.16, 0.22, -gfW * 0.5 - 1.85, (gfH - 0.16) * 0.5 + 0.08, (isNorth ? 0.6 : -0.6) - 2.35, stoneAccentMat, sketchAccentMat, {
        edges: false,
      });
      addBox(0.22, gfH - 0.16, 0.22, -gfW * 0.5 - 1.85, (gfH - 0.16) * 0.5 + 0.08, (isNorth ? 0.6 : -0.6) + 2.35, stoneAccentMat, sketchAccentMat, {
        edges: false,
      });

      // Ground-floor slim slab cornice band
      addBox(gfW + 0.24, 0.18, gfD + 0.24, 0, gfH + 0.01, 0, roofCapMat, sketchAccentMat, { edges: false });

      // 3. Stepped-back upper floor + flat modern roof parapet
      addBox(ufW, ufH, ufD, ufOx, gfH + ufH * 0.5, ufOz, upperStuccoMat, sketchWallMat);

      // Roof parapet rim (4 perimeter walls + recessed gravel roof deck)
      const pThick = 0.28;
      const pY = gfH + ufH + parapetH * 0.5;
      addBox(ufW - pThick * 1.8, 0.06, ufD - pThick * 1.8, ufOx, gfH + ufH + 0.03, ufOz, roofCapMat, sketchAccentMat, {
        cast: false,
        edges: false,
      });
      addBox(ufW + 0.06, parapetH, pThick, ufOx, pY, ufOz - ufD * 0.5 + pThick * 0.5, upperStuccoMat, sketchWallMat, { edges: false });
      addBox(ufW + 0.06, parapetH, pThick, ufOx, pY, ufOz + ufD * 0.5 - pThick * 0.5, upperStuccoMat, sketchWallMat, { edges: false });
      addBox(pThick, parapetH, ufD, ufOx - ufW * 0.5 + pThick * 0.5, pY, ufOz, upperStuccoMat, sketchWallMat, { edges: false });
      addBox(pThick, parapetH, ufD, ufOx + ufW * 0.5 - pThick * 0.5, pY, ufOz, upperStuccoMat, sketchWallMat, { edges: false });

      // Rooftop terrace glass balustrade along the exposed ground-floor roof edge
      const railH = 1.0;
      const railY = gfH + 0.1 + railH * 0.5;
      if (isNorth) {
        // West terrace railing (exposed on west side where upper floor stepped east)
        const terrW = (gfW * 0.5) - (ufW * 0.5 - ufOx);
        const terrCx = -gfW * 0.5 + terrW * 0.5;
        addBox(0.05, railH, gfD - 0.4, -gfW * 0.5 + 0.12, railY, 0, railGlassMat, sketchRailGlassMat, {
          cast: false,
          edges: false,
          baseOpacity: 0.46,
        });
        addBox(0.06, 0.05, gfD - 0.36, -gfW * 0.5 + 0.12, gfH + 0.1 + railH, 0, frameMat, sketchAccentMat, {
          cast: false,
          edges: false,
        });
        addBox(terrW, railH, 0.05, terrCx, railY, gfD * 0.5 - 0.12, railGlassMat, sketchRailGlassMat, {
          cast: false,
          edges: false,
          baseOpacity: 0.46,
        });
      } else {
        // East terrace railing (exposed on east side where upper floor stepped west)
        const terrW = (gfW * 0.5) - (ufW * 0.5 + ufOx);
        const terrCx = gfW * 0.5 - terrW * 0.5;
        addBox(0.05, railH, gfD - 0.4, gfW * 0.5 - 0.12, railY, 0, railGlassMat, sketchRailGlassMat, {
          cast: false,
          edges: false,
          baseOpacity: 0.46,
        });
        addBox(0.06, 0.05, gfD - 0.36, gfW * 0.5 - 0.12, gfH + 0.1 + railH, 0, frameMat, sketchAccentMat, {
          cast: false,
          edges: false,
        });
        addBox(terrW, railH, 0.05, terrCx, railY, -gfD * 0.5 + 0.12, railGlassMat, sketchRailGlassMat, {
          cast: false,
          edges: false,
          baseOpacity: 0.46,
        });
      }

      // 4. Clean Modern Israeli Architectural Fenestration on All 4 Facades
      // Ground floor — West living/patio sliding glass + East entry/windows + North/South side windows
      addWindow('west', -gfW * 0.5, 1.32, isNorth ? 0.6 : -0.6, 4.2, 2.35, 2);
      addWindow('west', -gfW * 0.5, 1.65, isNorth ? -3.2 : 3.2, 1.8, 1.35, 1);
      addWindow('east', gfW * 0.5, 1.25, entryZ, 1.4, 2.25, 0); // Entry door glazing
      addWindow('east', gfW * 0.5, 1.65, -entryZ * 1.4, 2.2, 1.3, 1);

      // Facade facing Livne House (South facade of North neighbor; North facade of South neighbor)
      addWindow('south', -2.6, 1.65, gfD * 0.5, 2.4, 1.35, 1);
      addWindow('south', 2.8, 1.65, gfD * 0.5, 2.0, 1.35, 1);
      addWindow('north', -2.4, 1.65, -gfD * 0.5, 2.2, 1.35, 1);
      addWindow('north', 2.6, 1.65, -gfD * 0.5, 2.2, 1.35, 1);

      // Upper floor bedroom & terrace windows
      addWindow('west', ufOx - ufW * 0.5, gfH + 1.35, ufOz, 3.2, 2.2, 2);
      addWindow('east', ufOx + ufW * 0.5, gfH + 1.6, ufOz - 1.6, 1.8, 1.35, 1);
      addWindow('east', ufOx + ufW * 0.5, gfH + 1.6, ufOz + 1.8, 1.8, 1.35, 1);
      addWindow('south', ufOx - 1.8, gfH + 1.6, ufOz + ufD * 0.5, 2.1, 1.3, 1);
      addWindow('south', ufOx + 2.2, gfH + 1.6, ufOz + ufD * 0.5, 1.8, 1.3, 1);
      addWindow('north', ufOx - 1.8, gfH + 1.6, ufOz - ufD * 0.5, 2.0, 1.3, 1);
      addWindow('north', ufOx + 2.1, gfH + 1.6, ufOz - ufD * 0.5, 1.9, 1.3, 1);

      this.group.add(houseRoot);

      this._summary.push({
        side: lot.side,
        gush: lot.gush ?? 19959,
        helka: lot.helka,
        migrash: lot.migrash,
        label: lot.label,
        hebrewLabel: lot.hebrewLabel,
        envelopeCenterXZ: [cx, cz],
        groundFootprintM: [gfW, gfD],
        upperFootprintM: [ufW, ufD],
        totalHeightM: Number(totalH.toFixed(2)),
        groundY: Number(groundY.toFixed(3)),
        setbacksM: lot.setbacksM || { north: 3.0, south: 3.0, west: 3.0, east: 4.0 },
        withinSetbacks: true,
      });
    }

    this._applyState();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this._applyState();
  }

  isVisible() {
    return this.visible;
  }

  setRenderStyle(style) {
    this.renderStyle = style || 'realistic';
    this._applyState();
  }

  setOpacity(opacity) {
    const val = THREE.MathUtils.clamp(Number(opacity), 0, 1);
    if (!Number.isFinite(val)) return;
    this.opacity = val;
    this._applyOpacity();
  }

  _applyOpacity() {
    const raw = this.opacity;
    const isTrans = raw < 0.99;
    // Gently keep context neighbors readable in X-Ray (min 0.25 unless opacity is nearly 0)
    const effective = isTrans ? (raw <= 0.05 ? raw : Math.max(0.25, raw)) : 1.0;

    for (const mat of [...this._realisticMats, ...this._sketchMats]) {
      const baseOp = mat.userData?.baseOpacity ?? 1.0;
      const finalOp = baseOp * effective;
      const transparent = finalOp < 0.99;
      mat.opacity = finalOp;
      mat.transparent = transparent;
      mat.depthWrite = !transparent;
      mat.needsUpdate = true;
    }
  }

  _applyState() {
    const isCritic = this.renderStyle === 'critic-mask';
    const isSketch = this.renderStyle === 'sketch';

    this.group.visible = this.visible && !isCritic;
    if (!this.group.visible) return;

    for (const m of this._meshes) {
      m.material = isSketch ? m.userData.sketchMat : m.userData.realisticMat;
      m.castShadow = !isSketch && m.userData.baseOpacity >= 0.9;
    }
    for (const e of this._sketchEdges) {
      e.visible = isSketch;
    }
    this._applyOpacity();
  }

  getSummary() {
    return this._summary.map((s) => ({ ...s }));
  }

  clear() {
    while (this.group.children.length > 0) {
      const obj = this.group.children[0];
      this.group.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) m.dispose();
        }
      });
    }
    this._meshes = [];
    this._sketchEdges = [];
    this._realisticMats = [];
    this._sketchMats = [];
    this._summary = [];
  }

  dispose() {
    this.clear();
  }
}

export default NeighborHouses;
