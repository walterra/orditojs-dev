# orditojs.dev

The website for [ordito](https://github.com/walterra/ordito) — a zero-dependency,
zero-vDOM web UI framework.

Astro builds the static site. `src/pages/index.astro` renders the original HTML
from `src/templates/site.html`; its CSS and browser demos are plain ES modules in
`public/`, loaded through the existing import map. Astro provides the build and
deployment pipeline, while the demos do not need a runtime bundler.

| File                    | What it is                                             |
| ----------------------- | ------------------------------------------------------ |
| `src/pages/index.astro` | The Astro page wrapper.                                |
| `src/templates/site.html` | The page markup, content, and design tokens.         |
| `public/styles.css`     | The design language — “ink navy + vermilion” (v0.4).   |
| `public/cloth.js`       | The generative weave background — a live ordito app.   |
| `public/demo.js`        | The crossfiltered histogram, map, and table.           |
| `public/forms.js`       | The read-only Voight-Kampff form playback.             |
| `public/hero-diagram.js`| The reactive explanatory graph, rendered with `graphChart`. |
| `public/oscillograph.js`| The skeuomorphic layered-wave instrument.              |
| `public/world.js`       | Committed Natural Earth map geometry and projection.   |

The landing page and docs share `public/theme.js`: the selected `ordito-theme`
is stored in `localStorage` and restored before CSS loads on navigation and full refreshes.
The header is rendered with Ordito's `html`/`mount` runtime; `public/nav.js` owns reactive hamburger state and scope-managed listeners. On phones it provides an accessible hamburger dropdown; desktop keeps the full inline menu.

The cloth (`public/cloth.js`) is not decoration bolted on: it is one `signal`, one
`computed`, one canvas `effect` from `@orditojs/core`, batched per throttled
frame — the framework rendering its own demo, from a CDN ESM import. It pauses
while a demo is in view and refreshes its readout at 1 Hz. The oscillograph
(`public/oscillograph.js`) is a continuous metal-chassis instrument with nine
knobs, BNC inputs, and four independently tunable harmonic layers per channel.
Time, math, and spectrum readouts stay visible together. Numeric samples are
painted to canvas; the math trace reuses channel samples and the spectrum is
cached offscreen. Its frame loop stops while offscreen or when reduced motion
is requested.

## Local development

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:4321>. Create a production build with `pnpm build`; the
output is in `dist/`.

## Documentation sync

The documentation pages are generated from a separate `walterra/ordito`
checkout. By default the sync script reads `../ordito` (relative to this site
repository) and writes `src/content/docs/`; that generated directory is ignored
by Git. The same sync reads `packages/*/package.json` and writes the ignored
`src/data/packages.json` metadata file. Sync before checking or building the docs:

```sh
node scripts/sync-ordito-docs.mjs
pnpm check
pnpm build
```

Pass the ordito checkout as a positional argument, or set `ORDITO_DIR`. For the
documentation worktree, use `ORDITO_DIR=../ordito-docs` or pass `../ordito-docs`
as the path:

```sh
ORDITO_DIR=../ordito-docs node scripts/sync-ordito-docs.mjs
# or
node scripts/sync-ordito-docs.mjs ../ordito-docs
```

The GitHub links use `ORDITO_REF` (default `main`); the equivalent CLI option is
`--ref`. A commit SHA can be used instead of a branch or tag:

```sh
node scripts/sync-ordito-docs.mjs /path/to/ordito --ref <sha>
# or
ORDITO_DIR=/path/to/ordito ORDITO_REF=<sha> pnpm sync:docs
```

`ORDITO_OUTPUT_DIR` can override the generated content directory for a local
validation run. The sync rewrites links between docs files to `/docs` routes,
and links to repository files and package READMEs to GitHub URLs at the selected
ref. External links are left unchanged.

The generated package metadata drives the landing page's latest-core hero badge,
per-package version cards, and demo import map. The generated `/docs/packages`
page also includes a package versions table. Host theming and host-specific
recipes are synced from `docs/host-theming.md`, `docs/agent-host-integration.md`,
and `docs/recipes/`; generated files remain ignored. Versions follow the selected
ordito ref, so rerun the sync after package releases or when previewing another
ref. Set
`ORDITO_PACKAGES_OUTPUT` (or pass `--packages-output`) to override the metadata
file path for a local validation run.

### Interactive examples

`src/data/examples.json` is the manifest for the `/examples` gallery, the
featured cards on the landing page, and the interactive-demo links appended to
`/docs/examples`. Each entry describes the title, summary, tags, APIs, dataset,
live/source links, and optional asset paths. Add an entry to include another
example; `src/pages/examples/[slug].astro` generates its route from the same
manifest.

When the ordito checkout contains `examples/million-rows`, the same sync also
prepares `public/examples/million-rows/` (ignored by Git) using the example's
website-mode static preparation. The sync keeps only the static assets;
`src/layouts/ExampleLayout.astro` and the dynamic example route provide the HTML
shell, shared global header, site stylesheet, `nav.js`, and import map. The demo
is available at `/examples/million-rows` without a trailing slash and uses the
site's existing `/ordito-core.js` and `/theme.js` facades. Absolute asset URLs
keep it working with Astro's `trailingSlash: never`.

The ordito checkout does not need to be built beforehand. If its core
dependencies or `packages/core/dist` are missing, the sync runs
`pnpm install --frozen-lockfile` and `pnpm --filter @orditojs/core build` in
that checkout before generating the deterministic dataset. This keeps the
existing website CI workflow unchanged.

The global header is shared by the landing page, documentation, gallery, and
demo pages: **ordito** links home on the left, with **docs**, **examples**,
**GitHub**, and the theme control on the right.

## Checks

```sh
pnpm test:docs
pnpm check
pnpm test:deploy
pnpm build
pnpm check:deploy
```

The deployment artifact check rejects development files, symlinks, and possible
credentials in `dist/`.

## Deploy

The GitHub Actions workflow in `.github/workflows/main.yml` builds and uploads
a verified `dist/` artifact. A push to the site's `main` branch or the hourly
site-only schedule enters the deployment job and deploys that artifact using
the repository's SSH deployment secrets. The schedule keeps production docs
in sync with ordito `main`. Manual dispatch builds a preview artifact without
deploying and can select `ordito_ref`/`ordito_sha`. No local `.deployrc` is
required. Do not commit deployment credentials.

## Design language

“Cold navy. One vermilion thread.” Palette sampled from the project's key
art — ink navy (`abisso` #061D24), steel (`acciaio` #053B54), pale steam
(`vapore` #93B6C0), hot vermilion (`vermiglio` #ED3824), linen (`lino`
#EFEFEC) for the light theme. Type: Newsreader / IBM Plex Sans / IBM Plex
Mono. The motif is the loom: warp │ weft ─ crossings ╳.

## License

MIT — see [LICENSE](LICENSE). Natural Earth land geometry is public domain; see
the attribution in `public/world.js` and the demo note.
