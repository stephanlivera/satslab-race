# SatsLab Hill Climb

A self-contained 2D side-view hill climb browser racing game built with zero external runtime dependencies (pure HTML, CSS, Canvas 2D, Web Audio API, and native ES modules). Intended for static hosting at `https://race.satslab.cc`.

## Features

- **Fixed-Timestep 2D Physics (120 Hz)** with frame-time accumulator and render interpolation.
- **Articulated Vehicle Model**: rigid chassis with dual spring-damper coil-over suspension, tire grip/traction limits with wheelspin, drive/brake pitch torque, turbo boost thruster, and responsive mid-air pitch control.
- **Deterministic Procedural Endless Terrain** with drivable slope/curvature constraints, distance-scaled difficulty, ahead-of-car generation, and behind-car culling.
- **Progression & Loop**: fuel canisters, Sats (`₿`) coin arcs, frontflip/backflip air-trick detection with boost recharge, driver head-impact & rollover crash detection, and per-stage `localStorage` high scores.
- **Synthesized Web Audio**: engine sound responding to RPM/throttle, turbo jet, coin streak chimes, fuel refill, flip fanfare, and crash impact — unlocked only after a user gesture.

## Controls (Desktop Keyboard)

| Key | Action |
| --- | --- |
| `D` / `→` | Gas · In air: pitch nose up (backflip) |
| `A` / `←` | Brake / reverse · In air: pitch nose down (frontflip) |
| `Space` / `Shift` | Turbo boost (recharges via flips and pickups) |
| `R` | Instant restart |
| `P` / `Esc` | Pause / resume |
| `M` | Mute / unmute audio |
| `1`–`3` or `←` / `→` | Select stage on the title menu |
| `Enter` / `Space` | Start run (menu) / retry (game over) |

## Stages

1. **Alpine Ridge** — Standard gravity (`1.0 G`), high dirt/grass grip, rolling alpine hills, snow-capped peaks, and mountain climbs.
2. **Desert Dunes** — Slightly heavier gravity (`1.05 G`), loose sand grip with lively wheelspin, sweeping crests, and deep canyon valleys.
3. **Lunar Crater** — Low gravity (`0.4 G`), dusty regolith traction, massive air time for multi-flips, crater bowls, starfield, and Earthrise sky.

## Running Locally

Because the app uses native ES modules (`<script type="module">`), serve the directory over any local static HTTP server (no build step or `npm install` required):

```bash
# Python 3
python3 -m http.server 8080

# or Node.js
npx --yes serve .
```

Then open `http://localhost:8080` in a desktop browser.

## Static Deployment

No build step is needed. Deploy the static files directly to any static web host (Cloudflare Pages, Netlify, GitHub Pages, Nginx, Caddy, S3/R2, etc.) with the repository root as the publish directory:

- `index.html`
- `style.css`
- `src/` (`main.js`, `physics.js`, `terrain.js`, `renderer.js`, `particles.js`, `audio.js`, `stages.js`, `storage.js`)

Everything works completely offline with zero external CDN requests.

## Debug Hook

The game exposes a lightweight read/control hook on `window.__game` (`state`, `stageId`, `car`, `distance`, `maxDistance`, `fuel`, `boost`, `coins`, `flips`, `score`, `gameOverReason`, `best`, plus `start()`, `restart()`, `pause()`, `resume()`, `toMenu()`, `selectStage()`) to simplify automated testing.
