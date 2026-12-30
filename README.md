# SatsLab Hill Climb

A self-contained 2D side-view hill climb browser racing game built with zero external runtime dependencies (pure HTML, CSS, Canvas 2D, Web Audio API, and native ES modules). Intended for static hosting at `https://race.satslab.cc`.

## Features

- **Fixed-Timestep 2D Physics (120 Hz)** with frame-time accumulator and render interpolation.
- **Articulated Vehicle Model**: rigid chassis with dual spring-damper coil-over suspension, tire grip/traction limits with wheelspin, drive/brake pitch torque, turbo boost thruster, and responsive mid-air pitch control.
- **Deterministic Procedural Terrain** with drivable slope/curvature constraints, distance-scaled difficulty, ahead-of-car generation, and behind-car culling. Hills, coins, fuel and zones each have their own random stream, so a seed always gives the same track.
- **Three modes**: Story ("The Last Block", 12 levels with 3 stars each), Endless (three stages), and the Daily Block (one shared track per UTC day).
- **Landing-banked tricks**: flips, big air and wheelies only pay once you land them.
- **Confirmation gates**: collected sats are unconfirmed until the next gate. Crash first and they are gone.
- **Garage**: spend sats on five upgrade tracks with five levels each.
- **Synthesized Web Audio**: engine, turbo, coins, fuel, tricks, gates and stars, unlocked only after a user gesture.

## How It Works

**Tricks.** Points stay pending until the wheels have been on the ground for 0.25 s.

| Landing | Condition | Points | Turbo |
| --- | --- | --- | --- |
| PERFECT | Within 12° of the slope, both wheels down within 0.2 s | ×2 | +20 |
| CLEAN | Within 25° | ×1.5 | +8 |
| SKETCHY | Anything else you survive | ×1, chain resets | – |

Each banked trick adds ×0.25 to the chain, up to ×3. The chain ends after 6 s without a bank.

**Sats.** Coins are worth 1 sat. Gates stand at 100 m, 250 m and every 250 m after that; they confirm your sats (up to ×1.5 with a chain) and add turbo. Finishing or running out of fuel also confirms. Crashing, restarting or quitting loses whatever is unconfirmed. Every run pays 1 sat per 10 m.

**Surfaces.** Alpine has ice (little grip), Desert has soft sand (drags until you use turbo), and Lunar has jump pads. A sign stands before each one.

**Daily Block.** Everyone drives the same track with the same buggy (all upgrades at level 2). The first run of the day pays 50 sats, plus 10 for each consecutive day, up to 100.

## Controls (Desktop Keyboard)

| Key | Action |
| --- | --- |
| `D` / `→` | Gas · In air: pitch nose up (backflip) |
| `A` / `←` | Brake / reverse · In air: pitch nose down (frontflip) |
| `Space` / `Shift` | Turbo boost (recharges via landed tricks, gates and pickups) |
| `R` | Instant restart |
| `P` / `Esc` | Pause / resume (`Q` quits from the pause screen) |
| `M` | Mute / unmute audio |
| Arrows or number keys | Choose on any menu |
| `Enter` / `Space` | Open, start, buy, next level or retry |
| `G` | Garage (from the results screen) |
| `Esc` | Back |

Every menu also works with the mouse alone.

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
- `src/` (all modules)

Everything works completely offline with zero external CDN requests. The game runs under a strict Content Security Policy (`default-src 'self'`, no inline scripts or styles; `img-src` also needs `data:` for the favicon).

## Source Layout

| File | Responsibility |
| --- | --- |
| `main.js` | Run lifecycle, game loop, driving input, HUD, debug hook |
| `ui.js` | Every screen outside the driving view, and its keyboard navigation |
| `modes.js` | Builds a run config (stage, tuning, rules) for story, endless or daily |
| `campaign.js`, `daily.js` | Story levels and stars; daily seed, biome and streak |
| `physics.js`, `tricks.js`, `upgrades.js` | Buggy simulation; pending tricks and chain; garage prices and effects |
| `terrain.js`, `fuelplan.js`, `zones.js`, `stages.js` | Hills and pickups; fair fuel placement; ice, sand and jump pads; stage data |
| `renderer.js`, `scenery.js`, `props.js`, `sprites.js`, `particles.js` | Canvas drawing |
| `audio.js`, `storage.js` | Synthesized sound; save data |

## Save Data

Progress is stored in `localStorage` under `satslab_hillclimb_v2`. The older `satslab_hillclimb_v1` key is still updated with best results, so rolling back to v3 is safe, and bests set there are picked up again. Existing players receive a one-time back pay of 1 sat per 10 m of their best distances (up to 300). An unreadable save is copied to `satslab_hillclimb_v2_corrupt` before it is rebuilt.

## Debug Hook

The game exposes a lightweight hook on `window.__game` to simplify automated testing.

- **State** (read-only): `state`, `screen`, `mode`, `runKey`, `stageId`, `car`, `distance`, `maxDistance`, `runTime`, `fuel`, `fuelCapacity`, `boost`, `coins`, `confirmedSats`, `unconfirmedSats`, `nextGate`, `flips` (banked), `trickScore`, `pendingTrickPoints`, `chain`, `score`, `finished`, `completed`, `gameOverReason`, `rules`, `tuning`, `zones`, `pickups`, `best`, `save`, `terrainHeightAt(x)`
- **Control**: `start(stageId)`, `startStory(level)`, `startDaily()`, `restart()`, `pause()`, `resume()`, `toMenu()`, `selectStage()`
