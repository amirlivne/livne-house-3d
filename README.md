# Livne House — 3D Architectural Model

Interactive, centimeter-accurate 3D architectural model of the Livne House first floor (3.0m ceiling height), built with Three.js and strictly decoupled from versioned architectural plan snapshots for rapid iteration, side-by-side comparison, and zero-build GitHub Pages sharing.

## Quick Start (Local)

Zero build step required (Three.js r169 ES modules are vendored in `src/vendor/`):

```bash
python3 src/serve.py --port 5173
```

Then open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) in Chrome.

*(If you also have Node.js installed, `npm install && npm run dev` and `npm run build` are supported via `vite.config.js`.)*

## Architecture & Snapshot Workflow

The project follows a clean 3-layer separation between viewer code (`src/`), shared fixed site environment (`public/world/`), and lightweight versioned architectural plan snapshots (`public/plans/`):

```text
src/                            # Three.js viewer, materials, solar, world engine & UI
public/
├── world/                      # Shared across ALL plan snapshots (Gush 19959 · Helka 297 · Lot 4)
│   ├── site-geo.json           # GovMap WFS + 1:250 Survey Map anchor & parcel geometry
│   ├── terrain-dem.json        # 1.3km AWS Terrarium 3D elevation grid
│   ├── satellite-ortho.jpg     # Calibrated z=18 aerial orthophoto
│   └── osm-context.json        # Surrounding OSM 3D buildings, roads & trees
└── plans/
    ├── index.json              # Snapshot registry (defaultPlan + labeled entries)
    └── v1-base-floor1/
        ├── house-plan.json     # Authoritative 3D geometry (meters: X=East, Z=South, Y=Up)
        ├── plan-cad.png        # Full-parcel 39×26m dimensioned CAD underlay
        └── plan-colored.png    # Pixel-registered colored presentation underlay
```

### Creating & Iterating Plan Snapshots

Use the bundled snapshot CLI (`scripts/snapshot.py`) to clone a baseline plan into a new labeled revision:

```bash
# List registered snapshots
python3 scripts/snapshot.py list

# Clone an existing snapshot to iterate on a new layout option
python3 scripts/snapshot.py clone v1-base-floor1 v2-open-kitchen \
  --label "v2 — Open Kitchen Option" \
  --description "Removed pantry wall and widened courtyard sliding door"

# Change the default snapshot loaded at /
python3 scripts/snapshot.py set-default v2-open-kitchen
```

Edit `public/plans/<snapshot-id>/house-plan.json` (or preview edits live via **Load JSON** in the HUD without modifying files on disk).

### Multi-Tab Side-by-Side Comparison & Full-State Shareable Links

- **In-place A/B switching**: Use the **Plan Snapshot** dropdown in the right HUD panel to flip between snapshots while preserving your exact camera pose, opacity, underlay, and lighting.
- **Full-State URL Routing** (all parameters restored identically on load):
  - `plan=<snapshot-id>` — active registered snapshot.
  - `cam=px,py,pz,tx,ty,tz` — exact camera position & look-at target (to 3 decimals).
  - `nav=orbit|fp-walk|fp-fly` (legacy `walk` supported), `view=perspective|ortho-bev`, `style=realistic|sketch`, `op=0..100`, `underlay=cad|colored|none`, `ceil=1|0`, `doors=1|0`, `furn=1|0`, `floor=all|1|2|split`, `world=real-world|google-3d-tiles|lawn`, `parcel=1|0`, `fence=1|0`, `neighbors=1|0`, `shed=1|0`, `shedCfg=x,z,w,d,h,rot`, `light=1|0`, `shadows=1|0`, `int=1|0`, `date=YYYY-MM-DD`, `time=HH:MM`.
  - Plan aliases: `?plan=v6` → `v6-option6` (default, 2 Floors), `?plan=v5` → `v5-option5` (2 Floors), `?plan=v4` → `v1-base-floor1` (1 Floor).
  - `critic=1` — hides the HUD overlay for clean automated captures.
- **New Tab ↗ / Copy Link**: Captures the complete current view, rendering mode, toggles, world mode, and solar date/time into a shareable URL (or opens it directly in a new tab).
- **Bookmark / Export ↓**: Save labeled plan + camera bookmarks in your browser or export the active `house-plan.json`.

## Features & Controls

- **Render Styles**: Photorealistic PBR materials (procedural plaster, warm natural oak/teak wooden window & door frames, walnut entrance door, porcelain tile, oak wood flooring, bathroom tile, travertine patio, PMREM sky reflections, 2048×2048 soft shadows) and crisp unlit **Sketch Mode** (`EdgesGeometry` architectural linework).
- **Toggleable 3D Furniture (`F`)**: 39 CAD-aligned procedural 3D furniture & fixture pieces across all rooms (L-sofa, coffee table, angled armchairs, dining table + 6 chairs, L-kitchen counter + island + appliances, beds, wardrobes, bath vanities, frameless showers, laundry pair) supporting Realistic, Sketch, and X-Ray Opacity modes.
- **Real-World Geospatial Placement (`Gush 19959 · Helka 297 · Lot 4`)**:
  - Anchored via official GovMap WFS cadastral geometry (`0.25cm` corner RMSE, `32.96720°N, 35.09612°E`, `northAngleDeg = -16.17°`, `18.74m` ASL).
  - **Real World** mode (default, zero API key needed): 1.3km AWS Terrarium 3D elevation terrain, z=18 satellite orthophoto, 87 real OSM 3D neighboring buildings, 104 roads, 47 Mediterranean trees, Rayleigh/Mie atmospheric scattering sky dome, toggleable GovMap parcel boundary overlay, a shared **1.5m × 0.30m living climbing vine property border fence** (`Border Fence (1.5m Vine)`), and shared 2-story generic **Neighbor Houses** on North Helka 296 & South Helka 298 (`Neighbor Houses (296/298)`, ON by default for realistic solar shading & privacy evaluation).
  - **3D Tiles** mode (`jeantimex/geospatial` style): Optional Google Photorealistic 3D Tiles via NASA `3d-tiles-renderer` anchored with exact WGS84 ECEF ↔ House local transform (API key stored locally in browser `localStorage` only, or via `?gmapsKey=...`).
  - **Lawn** mode: Clean isolated architectural yard fallback.
  - **Garden Shed / Workshop Planner** (OFF by default, shared across all plans): Toggleable parametric timber shed/workshop inside the World panel with location presets (`NW`, `SW`, `North`, `SE`), click-to-place **Pick Spot**, **Rotate 90°**, live `Width`/`Depth`/`Height`/`Pos X`/`Pos Z` sliders clamped strictly inside Helka 297, automatic area & permit-exemption readout (`≤6m² & ≤2.05m`), Sketch & X-Ray parity, and full URL persistence (`shed=1&shedCfg=...`).
- **3D Opacity & X-Ray**: Smooth `0%–100%` opacity slider + 1-click **X-Ray (35%)** / **Solid (100%)** toggle to inspect 3D wall alignment directly against the calibrated 2D floor plan underlay (`CAD` / `Colored` / `Off`).
- **Real-Location Astronomical Sun (`32.97°N, 35.10°E`)**:
  - NOAA/Meeus solar altitude & azimuth with Israel DST (`IST UTC+2` / `IDT UTC+3`) aligned to the exact GovMap/CAD North angle (`-16.17°`).
  - **Scrollable Date & Time sliders** (hover and scroll mouse wheel to scrub ±1 day / ±15 min, hold `Shift` for ±7 days / ±5 min) + seasonal presets (`Win`, `Spr`, `Sum`, `Today`), live solar telemetry (`Alt`, `Az`, sunrise–sunset), golden hour, and twilight/night sky with stars & interior glow.
- **Navigation**:
  - **Orbit Mode** (`1`): Left-drag orbit, right-drag pan, **middle-drag (mouse wheel press) rotate POV in-place**, scroll zoom, `WASD` / Arrow keys horizontal pan (`Shift` faster).
  - **Blender-Style First Person View** (`2`, `Walk` | `Fly` sub-toggle or **`Tab`**):
    - Click canvas to engage Pointer Lock so **mouse movement points look direction** directly (`Esc` releases cursor; left-drag / middle-drag fallback works anytime when unlocked).
    - **Walk (Gravity ON)**: `Arrows` / `WASD` move horizontally locked at eye height (`1.65m` above floor or real terrain).
    - **Fly (Gravity OFF)**: `Arrows` / `WASD` fly along exact 3D look vector, `E`/`Space` climb vertically, `Q`/`C` descend.
    - **Speed Control**: Mouse wheel smoothly adjusts speed (`1.0–35.0 m/s`), `Shift` boosts 2.5×, `Alt` slows for precision.
  - **Interactive BEV Minimap**: Live viewpoint dot + directional FOV cone, true-North rotated compass rose, and live sun direction marker; click anywhere on the minimap to move/focus the camera.
- **3D Distance Measure Tool (`M`)**: Click `Measure` (or press `M`), click Point 1 and Point 2 anywhere on walls, floors, ceilings, or furniture to measure exact 3D distances in meters & cm (hold `Shift` to lock to X/Y/Z axis; Orbit/Pan drag stays active; `Backspace`/`Delete` removes last; `Esc` exits).
- **Multi-Floor Viewing (v6 & v5 — 2 Floors)**:
  - **Top-Center & Side-Panel Floor Toggle (`Floor 1` | `Floor 2` | `Both` | `Split`)**: Prominent top-center pill (auto-shown on multi-floor plans, auto-hidden on 1-floor v4) synced 1:1 with the side-panel **Floor Focus** control: **Floor 1** (`1`, Ground Floor only), **Floor 2** (`2`, isolated Second Floor with Floor 1 cleanly hidden), **Both** (`3`, full 2-story stack), and animated exploded **Split** (`4`, `+3.8m` separation with vertical guide lines).
  - **Per-Floor CAD Underlay**: When **CAD** underlay is enabled, **Floor 1** shows `plan-cad-f1.png` (`y = 0.004m`), **Floor 2** shows full white-paper `plan-cad-f2.png` (`y = +3.504m`), and **Both** & **Split** display **BOTH** floors' CAD plans simultaneously using a crisp transparent-paper Floor 2 overlay (near-white paper keyed smoothly to alpha = 0 so dark walls, red envelope, blue `297` parcel lines, and CM dimensions appear razor-sharp on Floor 2 without blocking Floor 1 underneath).
  - **Walkable Stairs & Floor-Aware BEV Minimap**: Walk right up the 20-step interior (U-shaped on v6 / straight on v5) or exterior East staircases onto Floor 2 in First Person Walk mode; toggle `F1 | F2` right inside the BEV Minimap (auto-syncs by camera altitude).
  - **Architectural Details (`v6`)**: Raked/sloped stucco exterior stair parapet (`sloped_parapet`), vertical-bar anthracite metal balcony & landing balustrades (`railing`), Floor 2 stairwell & central patio void cutouts, slatted wooden West Garden & North Laundry pergolas, and NW outdoor BBQ/kitchen + cedar workshop/storage shed + oval stepping stones.
- **Hotkeys**: `1` Floor 1 · `2` Floor 2 · `3` Both · `4` Split (on 2-floor plans) · `Tab` Walk/Fly · `M` Measure · `R` Reset View · `F` Toggle 3D Furniture · `X` Toggle X-Ray · `C` Toggle Ceiling/Roof · `H` Toggle Control Panel.

## GitHub Pages Deployment

The viewer uses 100% relative asset paths (`./src/...`, `./plans/...`) so it works identically at the domain root or under a repository subpath (`https://<user>.github.io/<repo>/`).

`.github/workflows/deploy-pages.yml` automatically assembles `_site/` (`index.html`, `src/`, `public/world/` → `_site/world/`, and `public/plans/` → `_site/plans/`) and deploys to GitHub Pages on every push to `main` (or manual workflow dispatch). Enable **Settings → Pages → Source: GitHub Actions** in your repository once pushed.
