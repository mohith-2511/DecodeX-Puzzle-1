# DecodeX CTF - Project Context & Technical Reference

This document provides a complete technical handover of the **DecodeX** CTF challenge (Flappy Bird-themed web, reverse engineering, and signal-processing puzzle).

---

## 1. Project Overview & Architecture

- **Name**: DecodeX - Flappy Bird CTF Puzzle
- **Genre**: Web Security, DOM Reverse Engineering, Side-Channel Timing Analysis, Audio Spectrogram Steganography.
- **Tech Stack**:
  - **Backend**: Node.js (v24.x) using built-in `node:sqlite` (`DatabaseSync`). No external npm dependencies required.
  - **Database**: SQLite (`decodex.db`).
  - **Frontend**: Vanilla HTML5 Canvas, CSS3, ES6 JavaScript. No bundlers or client frameworks.
  - **Tools / Solvers**: Python 3.9+ with `numpy`, `scipy`, `Pillow`, `matplotlib`.
  - **Public Deployment**: Cloudflare Tunnel via standalone `cloudflared.exe` proxying local port `8080`.

---

## 2. Multi-Stage Challenge Flow (Intended Solve Path)

```mermaid
flowchart TD
    A["Stage 1: Login (team + team123)"] --> B["Stage 2: Play Game & Hit Invisible Wall at Pillar W"]
    B --> C["Stage 2b: DevTools Inspect & Delete #pipe-guard DOM Element"]
    C --> D["3-2-1 Countdown & Fresh Run from Pillar 1"]
    D --> E["Stage 3: Clear Goal Pillar G (15-20)"]
    E --> F["Stage 3b: Submit Exact Flap Count from Run"]
    F --> G["Stage 4: Download replay.csv (decoy) & telemetry.csv (real)"]
    G --> H["Stage 4b: Decode OOK Signal -> 'it was always in the flap'"]
    H --> I["Stage 4c: Submit Keyword 'flap'"]
    I --> J["Stage 5: Final Screen with Injected #flap-sound Audio"]
    J --> K["Stage 5b: Download flap.wav & View Spectrogram (2-10 kHz)"]
    K --> L["Submit Flag: DecodeX{...}"]
```

### Detailed Stage Breakdown:

### Stage 1: Team Authentication
- **Endpoint**: `POST /api/login`
- **Payload**: `{"team": "<team_name>", "password": "<team_name>123"}`
- **Behavior**:
  - Open registration: any team name (1–32 characters, normalized by trimming, collapsing spaces, and lowercasing) is accepted.
  - Password **must strictly equal** `normalized_team_name + "123"`.
  - Any authentication failure returns the exact uniform error: `{"success": false, "error": "Invalid credentials."}` (HTTP 401). No hints regarding the password format exist anywhere on the client.
  - Rate-limited to **10 attempts per minute per IP**.
  - On success, sets an HTTP-only HMAC-signed session cookie: `decodex_session=<team>.<hmac>`.
  - Persists progress in `decodex.db`. State never resets on logout, relogin, or refresh.

### Stage 2: Deterministic Seeding & Invisible Wall
- **Seeding Formula**:
  $$\text{seed} = \text{HMAC-SHA256}(\text{SECRET}, \text{normalized\_team\_name})$$
- **Parameters Derived**:
  - `team_tag`: First 6 hex characters of seed.
  - $W$ (Wall Pillar): Integer $5 \le W \le 10$.
  - $G$ (Goal Pillar): Integer $15 \le G \le 20$ (guaranteed $G > W$).
  - Deterministic pipe gap heights: Seeded PRNG ensures identical pillar heights on every retry for the same team.
- **Invisible Wall**:
  - The bird encounters an invisible barrier positioned just after pillar $W$.
  - Inspecting the DOM reveals `<div id="pipe-guard"></div>`.
  - When the element is deleted in DevTools (detected by `MutationObserver` + per-frame DOM verification):
    - Triggers `POST /api/wall-cleared`.
    - Marks `wall_cleared = 1` in the database.
    - Displays an animated **3-2-1 Countdown**.
    - Launches a full fresh run from pillar 1 with the invisible barrier permanently removed.
    - Any death after clearing the wall also restarts from pillar 1 with a 3-2-1 countdown.

### Stage 3: Goal Run & Flap Count Verification
- **Gameplay**:
  - Player flies from pillar 1 past pillar $G$.
  - During flight, every jump sends `POST /api/flap`.
  - The server counts flaps strictly between the end of the countdown (`POST /api/start-run`) and clearing pillar $G$ (`POST /api/goal-cleared`).
  - Inputs during countdowns and death screens are ignored.
  - The flap count is **never displayed, prefilled, or leaked to the client**.
- **Prompt at Pillar G**:
  - Clearing pillar $G$ halts the run and prompts:
    > *"How many times did you flap on this run, from the countdown to here?"*
  - Player submits their count to `POST /api/verify-flaps`.
  - Server validates the answer against `current_run_flaps` in `decodex.db`.
  - **Network Tolerance**: Includes a $\pm 1$ boundary tolerance to absorb real-world packet jitter over Cloudflare Tunnels, plus a 1,000ms grace window for in-flight requests.
  - Rate-limited to 30 submissions/min per team.
  - "Play again" resets the run to pillar 1 with a fresh countdown and resets the flap counter.

### Stage 4: Telemetry Decoding & Keyword
- **Downloads Unlocked**:
  - `replay.csv` (Decoy): ~220 rows with random click intervals (150–450 ms). No hidden signal.
  - `telemetry.csv` (Real): On-Off Keying (OOK) timing signal:
    - 60 leading noise samples.
    - 16-bit synchronization preamble: `1010101010101010`.
    - Encoded message: `"it was always in the flap"` as 8-bit ASCII (MSB first).
    - 40 samples per bit, with Gaussian noise $\sigma = 0.3$.
    - Single-sample thresholding is visibly error-prone, but averaging over 40-sample windows yields 100% accurate bit recovery.
- **Keyword Submission**:
  - Input box on the modal posts to `POST /api/phrase`.
  - Valid keyword: `flap` (case-insensitive, trimmed).
  - Rate-limited to 10 submissions/min per team.
  - On success, sets team stage to `'final'` and returns the audio URL `/media/flap.wav`.

### Stage 5: Final Stage & Spectrogram Flag
- **Final Page**:
  - Displays: *"Congratulations, you made it to the final level."*, *"Do not close this page yet."*, and the team's 6-character hex tag.
  - JavaScript injects a hidden DOM element:
    ```html
    <audio id="flap-sound" src="/media/flap.wav" style="display: none;"></audio>
    ```
- **Spectrogram Extraction**:
  - Teams discover `/media/flap.wav` via DevTools or network logs.
  - Opening `flap.wav` in Audacity (Spectrogram view) or Sonic Visualiser reveals the static flag text in the frequency band between **2,000 Hz and 10,000 Hz**.
  - Default Flag: `DecodeX{fl4p_s1gn4l_m4st3r_2026}`.

---

## 3. Environment Variables & Configuration

| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `SECRET` | `DECODEX_DEFAULT_SECRET_2026` | Master secret key used for HMAC seeding and signing session cookies. |
| `FLAG` | `DecodeX{fl4p_s1gn4l_m4st3r_2026}` | Static challenge flag rendered into `assets_private/flap.wav`. |
| `PORT` | `8080` | Local HTTP server port. |

---

## 4. File Manifest & Key Code Locations

### Core Application Files
- [`server.js`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/server.js):
  - HTTP server, SQLite connection, authentication, HMAC session signing, seeded layout generator, flap tracking, route gating, security headers, and rate limiting.
- [`index.html`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/index.html):
  - Game layout, invisible `#pipe-guard` element, HUD (Team, Pillar, Pause), countdown overlay, login modal, goal prompt modal, and final stage modal.
- [`style.css`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/style.css):
  - Retro arcade pixel cyberpunk styling, Press Start 2P / Fira Code fonts, responsive layout, modal animations.
- [`game.js`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/game.js):
  - HTML5 canvas engine, physics (gravity, jump), collision detection, invisible wall barrier at $W$, `#pipe-guard` DOM deletion detector, 3-2-1 countdown, pause system (`[P]` / `[ESC]`), audio synthesizer, and API communication.

### Challenge Assets & Generators
- [`assets_private/`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/assets_private/):
  - `replay.csv` (decoy)
  - `telemetry.csv` (OOK signal)
  - `flap.wav` (spectrogram audio)
  - *Note: This directory is stored outside public web roots and protected by stage-gating middleware.*
- [`tools/gen_assets.py`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/tools/gen_assets.py):
  - Generates `replay.csv`, `telemetry.csv`, and `flap.wav` using Pillow, numpy, and scipy.
- [`tools/solve_example.py`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/tools/solve_example.py):
  - Reference solver: cross-correlates preamble, decodes OOK signal, outputs `"flap"`, and saves `spectrogram_matplotlib.png`.

### Tests & Documentation
- [`tests/test_challenge.py`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/tests/test_challenge.py):
  - Automated 6-part test suite validating determinism, boundaries, login errors, flap counting, telemetry decoding, and stage gating.
- [`ORGANIZER_README.md`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/ORGANIZER_README.md):
  - Event organizer instructions, solve paths, difficulty tuning, and deployment guide.
- [`CONTEXT.md`](file:///c:/Users/Mohith/OneDrive/Documents/DecodeX%20Puzzle%201/CONTEXT.md):
  - This technical reference and context handover document.

---

## 5. Database Schema (`decodex.db`)

SQLite table `teams`:
```sql
CREATE TABLE IF NOT EXISTS teams (
  team_name TEXT PRIMARY KEY,
  stage TEXT DEFAULT 'play',
  wall_cleared INTEGER DEFAULT 0,
  current_run_flaps INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Valid `stage` Values:
- `'play'`: Active gameplay (default). Access to downloads and audio is locked (`403 Forbidden`).
- `'downloads_ready'`: Goal cleared and exact flap count verified. Unlocks `/downloads/replay.csv` and `/downloads/telemetry.csv`.
- `'final'`: Telemetry keyword `"flap"` verified. Injects `#flap-sound` and unlocks `/media/flap.wav`.

---

## 6. Security Hardening & Edge Cases Handled

1. **Static Path Traversal Defense**:
   - `server.js` uses an explicit whitelist: only `/`, `/index.html`, `/style.css`, `/game.js`, and `/favicon.ico` can be served statically.
   - Direct requests for sensitive files (e.g. `/server.js`, `/decodex.db`, `/assets_private/*`, `.git`) are blocked with `404 Not Found`.
2. **Denial-of-Service (DoS) Payload Limiter**:
   - Request bodies are capped at 32KB. Oversized payloads are aborted with `413 Payload Too Large`.
3. **Memory Leak Prevention on Rate Limiters**:
   - An unreferenced 60-second garbage-collection loop purges expired IP and team timestamps from in-memory maps.
4. **Crash Immunity**:
   - `uncaughtException` and `unhandledRejection` handlers prevent client socket drops from crashing the Node.js server.
5. **Security Response Headers**:
   - Injected on all responses: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `X-XSS-Protection: 1; mode=block`.
6. **Network Jitter & Boundary Off-by-One Protection**:
   - `/api/start-run` is primed 850ms in advance during the countdown `"FLY!"` step.
   - 1,000ms grace window after goal clear to record any in-flight `/api/flap` requests.
   - $\pm 1$ flap tolerance in `/api/verify-flaps` prevents network lag false-rejections.

---

## 7. Operational Commands Quick Reference

### Running the Server
```bash
# In PowerShell:
node server.js

# With custom secret & flag:
$env:SECRET = "YourMasterSecret2026"
$env:FLAG = "DecodeX{custom_flag_here}"
node server.js
```

### Running the Test Suite
```bash
python tests/test_challenge.py
```

### Regenerating Static Challenge Assets
```bash
python tools/gen_assets.py --outdir assets_private
```

### Running the Reference Solver
```bash
python tools/solve_example.py
```

### Starting the Cloudflare Tunnel
```bash
.\cloudflared.exe tunnel --protocol http2 --url http://127.0.0.1:8080
```
