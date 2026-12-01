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

All architectural geometry and calibrated 2D floor plan underlays live under `public/plans/`, indexed by `public/plans/index.json`:

```text
public/plans/
├── index.json                  # Snapshot registry (defaultPlan + labeled entries)
└── v1-base-floor1/
    ├── house-plan.json         # Authoritative 3D geometry (meters: X=East, Z=South, Y=Up)
    ├── plan-cad.png            # Calibrated 1:100 dimensioned CAD underlay
    └── plan-colored.png        # Pixel-registered colored presentation underlay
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

### Multi-Tab Side-by-Side Comparison & Sharing

- **In-place A/B switching**: Use the **Plan Snapshot** dropdown in the right HUD panel to flip between snapshots while preserving your exact camera pose, opacity, underlay, and lighting.
- **URL Routing**:
  - `?plan=<snapshot-id>` — opens a specific registered snapshot.
  - `&cam=px,py,pz,tx,ty,tz` — syncs exact camera position and look target across tabs or shared links.
  - `?critic=1` — hides the HUD overlay for clean captures.
- **New Tab ↗ / Copy Link**: Opens the current snapshot in a new browser tab (or copies a shareable link) with the current viewpoint encoded in `&cam=...`.
- **Bookmark / Export ↓**: Save labeled plan + camera bookmarks in your browser or export the active `house-plan.json`.

## Features & Controls

- **Render Styles**: Photorealistic PBR materials (procedural plaster, porcelain tile, oak wood, bathroom tile, travertine patio, PMREM sky reflections, 2048×2048 soft shadows) and crisp unlit **Sketch Mode** (`EdgesGeometry` architectural linework).
- **3D Opacity & X-Ray**: Smooth `0%–100%` opacity slider + 1-click **X-Ray (35%)** / **Solid (100%)** toggle to inspect 3D wall alignment directly against the calibrated 2D floor plan underlay (`CAD` / `Colored` / `Off`).
- **Lighting & Sun**: Sun time-of-day slider, sun azimuth slider, shadows toggle, warm interior room lights toggle, and master Lighting On/Off switch.
- **Navigation**:
  - **Orbit Mode** (`1`): Left-drag orbit, right-drag pan, **middle-drag (mouse wheel press) rotate POV in-place**, scroll zoom, `WASD` / Arrow keys horizontal pan (`Shift` faster).
  - **Walkthrough Mode** (`2`): First-person eye height (`1.65m`), `WASD` / Arrow keys walk, left-drag or **middle-drag rotate POV** (double-click to toggle pointer lock), `Shift` sprint.
  - **Interactive BEV Minimap**: Live viewpoint dot + directional FOV cone; click anywhere on the minimap to move/focus the camera.
- **Hotkeys**: `1` Orbit · `2` Walkthrough · `R` Reset View · `X` Toggle X-Ray · `C` Toggle 3.0m Ceiling · `H` Toggle Control Panel.

## GitHub Pages Deployment

The viewer uses 100% relative asset paths (`./src/...`, `./plans/...`) so it works identically at the domain root or under a repository subpath (`https://<user>.github.io/<repo>/`).

`.github/workflows/deploy-pages.yml` automatically assembles `_site/` (`index.html`, `src/`, and `public/plans/` → `_site/plans/`) and deploys to GitHub Pages on every push to `main` (or manual workflow dispatch). Enable **Settings → Pages → Source: GitHub Actions** in your repository once pushed.
