# orditojs.dev

The website for [ordito](https://github.com/walterra/ordito) — a zero-dependency,
zero-vDOM web UI framework.

This repo is deliberately built the way ordito is: **plain static files, no
build step, no package manager, no dependencies to install.** The site is:

| File          | What it is                                             |
| ------------- | ------------------------------------------------------ |
| `index.html`  | The page: markup, content, design tokens.              |
| `styles.css`  | The design language — “ink navy + vermilion” (v0.4).   |
| `cloth.js`    | The generative weave background — a live ordito app.   |
| `demo.js`     | The crossfiltered histogram, map, and table.           |
| `forms.js`    | The read-only Voight-Kampff form playback.             |
| `oscillograph.js` | The knob-driven CRT waveform instrument.          |
| `world.js`    | Committed Natural Earth map geometry and projection.   |

The cloth (`cloth.js`) is not decoration bolted on: it is one `signal`, one
`computed`, one diffed `effect` from `@orditojs/core`, batched per frame — the
framework rendering its own demo, from a CDN ESM import, no bundler involved.
The oscillograph (`oscillograph.js`) uses three independently controlled
channels, four knobs, a waveform selector, and time/spectrum views. One animated
phase signal updates the computed SVG time traces; its frame loop stops while
offscreen, in spectrum mode, or when reduced motion is requested.

## Local preview

Any static file server works:

    python3 -m http.server 8080
    # or: npx serve .

Then open <http://localhost:8080>.

## Deploy

Static site, deployed with `rsync`. Configure the target once, in a
git-ignored `.deployrc`:

    DEPLOY_TARGET="user@host:/var/www/orditojs.dev/"

then:

    ./deploy.sh

The script syncs only the site files — never this README, the script itself,
or repo metadata.

## Design language

“Cold navy. One vermilion thread.” Palette sampled from the project's key
art — ink navy (`abisso` #061D24), steel (`acciaio` #053B54), pale steam
(`vapore` #93B6C0), hot vermilion (`vermiglio` #ED3824), linen (`lino`
#EFEFEC) for the light theme. Type: Newsreader / IBM Plex Sans / IBM Plex
Mono. The motif is the loom: warp │ weft ─ crossings ╳.

## License

MIT — see [LICENSE](LICENSE).