# DecodeX CTF - Organizer Guide

This document covers setup, architecture, environment variables, intended solve path, reference tools, difficulty customization, and engineering choices for the **DecodeX CTF Challenge**.

---

## 1. Overview & Flow

DecodeX is a multi-stage, Flappy Bird-themed web and signal-processing CTF puzzle designed with fairness, per-team determinism, and robust server-side validation.

```mermaid
flowchart TD
    A["1. Team Login (team + team123)"] --> B["2. Play Flappy Bird"]
    B --> C["3. Hit Invisible Wall after Pillar W (5-10)"]
    C --> D["4. Inspect DOM & Delete #pipe-guard"]
    D --> E["5. 3-2-1 Countdown & Fresh Run from Pillar 1"]
    E --> F["6. Clear Pillar G (15-20)"]
    F --> G["7. Enter Exact Flap Count from Run"]
    G --> H["8. Download replay.csv (decoy) & telemetry.csv (real)"]
    H --> I["9. Decode telemetry.csv OOK Signal<br/>('it was always in the flap')"]
    I --> J["10. Enter Phrase 'flap'"]
    J --> K["11. Final Level: #flap-sound Injected into DOM"]
    K --> L["12. Download flap.wav & View Spectrogram (2-10 kHz)"]
    L --> M["13. Recover Flag: DecodeX{...}"]
```

### Key Stages:
1. **Stage 1: Login**
   - No team pre-registration required. Any team name (1-32 chars, normalized) is accepted.
   - Password rule: `normalized_team_name + "123"` (lowercase/trimmed).
   - Any login failure returns the exact same generic error: `"Invalid credentials."`.
   - Rate limited to 10 attempts per minute per IP.
   - Progress is stored per team in SQLite and never resets on re-login or refresh.
2. **Stage 2: Invisible Wall & DOM Inspection**
   - Seeded from `HMAC-SHA256(SECRET, normalized_team_name)`.
   - Pillar $W \in [5, 10]$, Goal pillar $G \in [15, 20]$ ($G > W$).
   - The bird cannot pass an invisible barrier positioned just after pillar $W$.
   - Inspecting the DOM reveals `<div id="pipe-guard"></div>`.
   - Deleting this element (via DevTools or console) sends `POST /api/wall-cleared`, marks `wall_cleared = 1`, displays a 3-2-1 countdown, and begins a fresh run from pillar 1 with the wall permanently removed.
3. **Stage 3: Goal & Server Flap Count**
   - Every flap input during active gameplay is sent to `POST /api/flap`.
   - The server counts flaps strictly between the end of the countdown (at pillar 1) and clearing pillar $G$. Input during countdowns and death screens is ignored.
   - Upon clearing $G$, the run stops and prompts:
     > *"How many times did you flap on this run, from the countdown to here?"*
   - Flap count is never exposed client-side.
   - Submitting the exact count unlocks downloads for `replay.csv` and `telemetry.csv`.
   - Rate limited to 10 attempts per minute per team. A "Play again" button resets for another attempt with a fresh countdown and new count.
4. **Stage 4: Telemetry Decoding & Phrase**
   - `replay.csv` is a decoy with ~220 rows and uniformly random timestamps.
   - `telemetry.csv` is a real timing signal encoding `"it was always in the flap"`:
     - 60 leading noise samples.
     - 16-bit preamble: `1010101010101010`.
     - 40 samples per bit, Gaussian noise $\sigma = 0.3$.
     - Single-sample thresholding is visibly noisy/error-prone; 40-sample window averaging decodes cleanly with 100% fidelity.
   - Players enter the keyword `"flap"` into `POST /api/phrase`.
   - Rate limited to 10 attempts per minute per team.
5. **Stage 5: Final Level & Spectrogram Flag**
   - Advances team to the `final` stage, showing *"Congratulations, you made it to the final level."*, *"Do not close this page yet."*, and the team tag (first 6 hex chars of seed).
   - Injects a hidden `<audio id="flap-sound" src="/media/flap.wav">` into the DOM.
   - In Audacity or Sonic Visualiser (2 kHz - 10 kHz), the spectrogram of `flap.wav` reveals the static flag `FLAG` (`DecodeX{...}`).

---

## 2. Environment Variables & Setup

### Environment Variables
| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `SECRET` | `DECODEX_DEFAULT_SECRET_2026` | Master HMAC secret for deriving team seeds, $W$, $G$, and session signatures. |
| `FLAG` | `DecodeX{fl4p_s1gn4l_m4st3r_2026}` | Static challenge flag rendered into the `flap.wav` spectrogram. |
| `PORT` | `8080` | Local HTTP port for the web server. |

### Requirements
- **Node.js**: v18+ (v22+ recommended for built-in `node:sqlite`).
- **Python**: 3.9+ with `Pillow`, `numpy`, `scipy`, and `matplotlib`.

### Pre-generating Assets
Before running the event, generate the static assets (`replay.csv`, `telemetry.csv`, and `flap.wav`):
```bash
# In PowerShell:
$env:FLAG = "DecodeX{your_custom_flag_here}"
python tools/gen_assets.py --outdir assets_private

# In Linux/macOS Bash:
FLAG="DecodeX{your_custom_flag_here}" python3 tools/gen_assets.py --outdir assets_private
```

### Starting the Server
```bash
# In PowerShell:
$env:SECRET = "YourMasterCompetitionSecret"
node server.js

# In Linux/macOS Bash:
SECRET="YourMasterCompetitionSecret" node server.js
```

---

## 3. Reference Tools & Automated Verification

### 1. Asset Generator (`tools/gen_assets.py`)
Generates:
- `assets_private/replay.csv`: Decoy file with ~220 click intervals.
- `assets_private/telemetry.csv`: Real On-Off Keying signal with 16-bit preamble, 40 samples/bit, $\sigma=0.3$ Gaussian noise.
- `assets_private/flap.wav`: 44.1 kHz 16-bit PCM WAV encoding the flag text into 2-10 kHz frequency bin sinusoids.

### 2. Reference Solver (`tools/solve_example.py`)
Decodes `telemetry.csv` and renders `flap.wav` spectrogram:
```bash
python tools/solve_example.py
```
Output:
- Detects the 16-bit preamble (`1010101010101010`).
- Averages 40-sample windows, thresholds at 0.5, and prints:
  ```
  [+] Decoded Message: 'it was always in the flap'
  [+] MATCH! Stage 4 Input is: 'flap'
  ```
- Generates `spectrogram_matplotlib.png` visually revealing the flag.

### 3. Automated Test Suite (`tests/test_challenge.py`)
Run the comprehensive end-to-end tests:
```bash
python tests/test_challenge.py
```
Verifies:
1. Team determinism and uniqueness ($W$, $G$, layout).
2. Boundary constraints ($5 \le W \le 10$, $15 \le G \le 20$, $G > W$).
3. Uniform generic rejection on wrong passwords (`"Invalid credentials."`, 401).
4. Server-side flap counter accuracy against a scripted client.
5. Signal-processing decoder accuracy on `telemetry.csv`.
6. Strict route stage-gating (unauthorized and premature download attempts return 401/403).

---

## 4. How to Tune Difficulty

In `tools/gen_assets.py`, organizers can fine-tune:
1. **Telemetry Noise ($\sigma$)**:
   - `noise = np.random.normal(0, 0.3, len(signal))`
   - Increasing to `0.4` - `0.5` requires cleaner low-pass filtering or larger moving averages.
2. **Samples per Bit**:
   - `SAMPLES_PER_BIT = 40` (at 40 samples/bit, the file length is ~7,600 rows).
3. **Preamble Pattern**:
   - `PREAMBLE = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]`
4. **Spectrogram Font & Resolution**:
   - `col_duration = 0.03` (duration in seconds per horizontal pixel column).
   - Frequency bounds: `2000.0` Hz (bottom) to `10000.0` Hz (top).

---

## 5. Architectural & Design Choices Made

1. **Database & Persistence**:
   - Uses Node.js built-in `node:sqlite` (`decodex.db`). Requires zero external npm binaries or native C++ builds, ensuring portable cross-platform execution on Windows, macOS, and Linux.
2. **Session Security**:
   - HMAC-SHA256 signed session cookies (`decodex_session = <team>.<hmac>`). Tamper-proof; users cannot forge another team's session.
3. **Fairness & Determinism**:
   - All team-specific layouts and parameters are seeded purely by `HMAC-SHA256(SECRET, normalized_team_name)`. No team affects another team's game state.
4. **Rate Limiting**:
   - 10 attempts per minute per IP for `/api/login`.
   - 10 attempts per minute per team for flap count verification and phrase submission.
5. **Private Asset Gating**:
   - `replay.csv`, `telemetry.csv`, and `flap.wav` are kept in `assets_private/` outside public web directories. The server strictly checks the team's stage in SQLite before streaming files (returning 401/403 otherwise).
6. **In-Game Audio Separation**:
   - In-game jumping audio uses a synthetic Web Audio API oscillator (`jumpSound()`), completely decoupling normal gameplay sound from `flap.wav`.
