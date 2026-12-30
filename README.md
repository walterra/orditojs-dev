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
| `public/oscillograph.js`| The skeuomorphic layered-wave instrument.              |
| `public/world.js`       | Committed Natural Earth map geometry and projection.   |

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

## Checks

```sh
pnpm check
pnpm test:deploy
pnpm build
pnpm check:deploy
```

The deployment artifact check rejects development files, symlinks, and possible
credentials in `dist/`.

## Deploy

The GitHub Actions workflow in `.github/workflows/main.yml` builds and deploys
`dist/` on pushes to `main`, using the repository's SSH deployment secrets. No
local `.deployrc` is required. Do not commit deployment credentials.

## Design language

“Cold navy. One vermilion thread.” Palette sampled from the project's key
art — ink navy (`abisso` #061D24), steel (`acciaio` #053B54), pale steam
(`vapore` #93B6C0), hot vermilion (`vermiglio` #ED3824), linen (`lino`
#EFEFEC) for the light theme. Type: Newsreader / IBM Plex Sans / IBM Plex
Mono. The motif is the loom: warp │ weft ─ crossings ╳.

## License

MIT — see [LICENSE](LICENSE). Natural Earth land geometry is public domain; see
the attribution in `public/world.js` and the demo note.
