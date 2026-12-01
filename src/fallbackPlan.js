/**
 * Lightweight fallback architectural mock plan used ONLY if /plans/house-plan.json
 * has not been generated yet. Replaced immediately once house-plan.json loads.
 */
export const FALLBACK_HOUSE_PLAN = {
  meta: {
    units: 'meters',
    ceilingHeight: 3.0,
    slabThickness: 0.15,
    isFallback: true,
    planImage: {
      cadUrl: 'plan-cad.png',
      coloredUrl: 'plan-colored.png',
      pixelWidth: 2000,
      pixelHeight: 1500,
      widthMeters: 20.0,
      heightMeters: 15.0,
      worldBounds: {
        minX: -10.0,
        maxX: 10.0,
        minZ: -7.5,
        maxZ: 7.5,
      },
    },
  },
  walls: [
    // North exterior
    {
      id: 'w_north',
      type: 'exterior',
      start: [-7.5, -5.0],
      end: [7.5, -5.0],
      thickness: 0.24,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_n1', kind: 'sliding_door', offsetAlongWall: 2.0, width: 3.2, sillHeight: 0, height: 2.35, swing: 'sliding' },
        { id: 'o_n2', kind: 'window', offsetAlongWall: 9.5, width: 1.8, sillHeight: 0.95, height: 1.35, swing: 'none' },
      ],
    },
    // South exterior
    {
      id: 'w_south',
      type: 'exterior',
      start: [-7.5, 5.0],
      end: [7.5, 5.0],
      thickness: 0.24,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_s1', kind: 'entrance_door', offsetAlongWall: 6.4, width: 1.2, sillHeight: 0, height: 2.25, swing: 'right_in' },
      ],
    },
    // West exterior
    {
      id: 'w_west',
      type: 'exterior',
      start: [-7.5, -5.0],
      end: [-7.5, 5.0],
      thickness: 0.24,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_w1', kind: 'window', offsetAlongWall: 3.5, width: 2.0, sillHeight: 0.9, height: 1.4, swing: 'none' },
      ],
    },
    // East exterior (Mamad side)
    {
      id: 'w_east',
      type: 'mamad',
      start: [7.5, -5.0],
      end: [7.5, 5.0],
      thickness: 0.3,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_e1', kind: 'window', offsetAlongWall: 6.5, width: 1.1, sillHeight: 1.05, height: 1.1, swing: 'none' },
      ],
    },
    // Interior divider
    {
      id: 'w_int_mid',
      type: 'interior',
      start: [1.5, -5.0],
      end: [1.5, 5.0],
      thickness: 0.12,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_i1', kind: 'door', offsetAlongWall: 5.5, width: 0.95, sillHeight: 0, height: 2.1, swing: 'left_in' },
      ],
    },
    // Mamad inner wall
    {
      id: 'w_mamad_inner',
      type: 'mamad',
      start: [1.5, 0.5],
      end: [7.5, 0.5],
      thickness: 0.28,
      baseY: 0,
      height: 3.0,
      openings: [
        { id: 'o_m1', kind: 'mamad_door', offsetAlongWall: 1.2, width: 0.9, sillHeight: 0, height: 2.05, swing: 'right_out' },
      ],
    },
  ],
  rooms: [
    {
      id: 'living',
      name: 'Living & Kitchen',
      nameHe: 'סלון ומטבח',
      areaSqm: 90,
      floorMaterial: 'porcelain_tile',
      polygon: [[-7.38, -4.88], [1.44, -4.88], [1.44, 4.88], [-7.38, 4.88]],
      center: [-3.0, 0.0],
    },
    {
      id: 'master',
      name: 'Master Suite',
      nameHe: 'יחידת הורים',
      areaSqm: 31,
      floorMaterial: 'wood',
      polygon: [[1.56, -4.88], [7.35, -4.88], [7.35, 0.36], [1.56, 0.36]],
      center: [4.4, -2.2],
    },
    {
      id: 'mamad',
      name: 'Mamad',
      nameHe: 'ממ״ד',
      areaSqm: 25,
      floorMaterial: 'wood',
      polygon: [[1.56, 0.64], [7.35, 0.64], [7.35, 4.88], [1.56, 4.88]],
      center: [4.4, 2.7],
    },
  ],
  stairs: [
    {
      id: 'main_stairs',
      label: 'Stairs',
      steps: Array.from({ length: 12 }, (_, i) => ({
        index: i + 1,
        polygon: [
          [-1.5, -1.5 + i * 0.28],
          [-0.4, -1.5 + i * 0.28],
          [-0.4, -1.5 + (i + 1) * 0.28],
          [-1.5, -1.5 + (i + 1) * 0.28],
        ],
        elevation: (i + 1) * 0.175,
        riserHeight: 0.175,
      })),
    },
  ],
  floorSlab: {
    indoorPolygons: [[[-7.5, -5.0], [7.5, -5.0], [7.5, 5.0], [-7.5, 5.0]]],
    patioPolygons: [[[-7.5, -7.2], [2.5, -7.2], [2.5, -5.0], [-7.5, -5.0]]],
  },
  cameraPresets: [
    { id: 'overview', name: 'Exterior Overview', pos: [-12, 11, 13], target: [0, 1.0, 0] },
    { id: 'bev', name: 'Top-Down BEV', pos: [0, 22, 0.01], target: [0, 0, 0] },
    { id: 'living', name: 'Living Room', pos: [-5.5, 1.65, 3.0], target: [-1.0, 1.4, -2.5] },
    { id: 'master', name: 'Master Suite', pos: [2.4, 1.65, -0.5], target: [5.5, 1.3, -3.5] },
    { id: 'patio', name: 'Patio', pos: [-5.0, 1.9, -6.5], target: [-1.0, 1.4, -2.0] },
  ],
};
