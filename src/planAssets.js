/**
 * Subpath-safe relative URL utilities so the viewer works identically under:
 *  - Local dev server (python3 src/serve.py / Vite)
 *  - GitHub Pages subpath hosting (https://<user>.github.io/<repo>/)
 *  - Plain static root server (python3 -m http.server from repo root)
 */

export function normalizeRelativeBasePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return './plans';
  let p = rawPath.trim().replace(/\/+$/, '');
  if (p.startsWith('/')) p = `.${p}`;
  if (!p.startsWith('./') && !p.startsWith('../') && !/^https?:\/\//i.test(p)) {
    p = `./${p}`;
  }
  return p;
}

/**
 * Returns ordered candidate relative URLs for an asset inside a plan snapshot.
 * The primary candidate is always the clean relative `./plans/...` path (zero 404s on Pages/serve.py).
 */
export function resolveSnapshotAssetCandidates(planBasePath, assetUrl) {
  if (!assetUrl || typeof assetUrl !== 'string') return [];
  const raw = assetUrl.trim();
  if (/^(https?:|data:|blob:)/i.test(raw)) {
    return [raw];
  }

  let primary;
  if (raw.startsWith('/plans/') || raw.startsWith('/world/')) {
    primary = `.${raw}`;
  } else if (
    raw.startsWith('./plans/') ||
    raw.startsWith('plans/') ||
    raw.startsWith('./world/') ||
    raw.startsWith('world/')
  ) {
    primary = raw.startsWith('./') ? raw : `./${raw}`;
  } else if (raw.startsWith('/')) {
    primary = `.${raw}`;
  } else {
    const cleanRel = raw.replace(/^\.\//, '');
    const base = normalizeRelativeBasePath(planBasePath);
    primary = `${base}/${cleanRel}`;
  }

  const candidates = [primary];
  if (primary.startsWith('./plans/') || primary.startsWith('./world/')) {
    candidates.push(`./public/${primary.slice(2)}`);
  }
  return candidates;
}
