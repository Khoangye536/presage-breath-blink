# Breath & Blink — Hands-Free Synthwave Bio-Runner

**Breath & Blink** is a cross-platform Electron desktop bio-game built for the **DEV Presage SmartSpectra SDK Challenge: Round Two** (`#presagechallenge`, `#devchallenge`).

- **Live Demo Video:** https://youtu.be/02qTnrzKhWg

Using only a standard webcam and the **Presage SmartSpectra Node.js/Electron SDK (`@smartspectra/node-sdk`)**, your real-time physiological signals control a neon synthwave runner completely hands-free:

- **Blink to Jump** (`metrics.face.blinking[].detected`)
- **Breathe to Charge Your Slow-Mo Aura Shield** (`metrics.breathing.upperTrace` / `metrics.breathing.rate`)
- **Heart Rate Drives the World Pulse & Pace** (`metrics.cardio.pulseRate` / `metrics.cardio.arterialPressureTrace`)

---

## Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Electron Main Process (main.js)                                         │
│  • Loads SMARTSPECTRA_API_KEY from local .env (memory only)             │
│  • bindSmartSpectraIpc(win) from @smartspectra/node-sdk/main            │
│  • Scopes camera permission to video-only on bundled file:// page       │
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ MessagePort IPC (bundled preload.js)
┌───────────────────────────────▼─────────────────────────────────────────┐
│ Sandboxed Electron Renderer (renderer.js + game.js)                     │
│  • SmartSpectraSDK from @smartspectra/node-sdk/renderer                 │
│  • decodeMetrics(buf) from @smartspectra/node-sdk/messages              │
│  • Explicit Consent Modal + always-visible Stop Camera / Revoke button  │
│  • 60 FPS HTML5 Canvas Synthwave Bio-Runner + Web Audio API SFX         │
│  • Live Telemetry HUD (Pulse BPM, Breathing BrPM, Blink lamp, Waveform) │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## SmartSpectra Signal Mapping

| Physiological Signal | SmartSpectra Metric Bundle | Exact Protobuf Field (`@smartspectra/node-sdk/messages`) | In-Game Effect |
| :--- | :--- | :--- | :--- |
| **Eye Blink** | `faceMetrics` (`BLINKING`) | `metrics.face.blinking[].detected` (rising-edge + 260 ms debounce) | Triggers **Blink Jump** (double-jump capable) + neon `BLINK DETECTED!` badge |
| **Breathing Waveform & Rate** | `breathingMetrics` (`CHEST_BREATHING`, `ABDOMEN_BREATHING`, `BREATHING_RATE`) | `metrics.breathing.upperTrace[].value` (fallback `lowerTrace`), `metrics.breathing.rate[].value` | Animates the sky breath-wave ribbon and charges the **Breath Aura Shield** (slow-mo + absorbs 1 obstacle hit) |
| **Pulse Rate & Trace** | `cardioMetrics` (`PULSE_RATE`, `ARTERIAL_PRESSURE_TRACE`) | `metrics.cardio.pulseRate[].value`, `metrics.cardio.arterialPressureTrace[].value` | Drives the retro sun heartbeat pulse, horizon grid glow, world pace, and live pink waveform trace |

> **API Key Tier Note:** If your Presage API key is provisioned for Breathing + Face metrics only (without Cardio), simply uncheck **Enable Cardio metrics** in the Consent Modal (or click **Retry (Breathing + Blink Only)** if prompted). Blink-to-Jump and Breath Aura Shield work immediately.

---

## Setup & Running Locally

### Prerequisites
- **Node.js 20+** (Node 22/24 LTS recommended)
- A webcam
- A **Presage SmartSpectra API key** from [physiology.presagetech.com](https://physiology.presagetech.com/) (or use **Keyboard Preview Mode** with `Space` = Jump and `B` = Breath Shield to preview visuals without a key)

### Windows (1-Click Launcher — Recommended)
1. Copy `.env.example` to `.env` and paste your `SMARTSPECTRA_API_KEY` (or leave it blank and enter it in the in-app Consent Modal):
   ```powershell
   copy .env.example .env
   ```
2. Double-click **`Run-Breath-Blink.cmd`** (or run it from Command Prompt / PowerShell).
   > `Run-Breath-Blink.cmd` automatically clears `ELECTRON_RUN_AS_NODE` (avoiding the common VS Code integrated terminal Electron bug), installs dependencies if needed, bundles the renderer & preload scripts, and launches the app.

### macOS / Linux / Manual CLI
```bash
# 1. Install dependencies (includes @smartspectra/node-sdk + native runtime)
npm install

# 2. Optional: configure local .env (never committed)
cp .env.example .env
# Edit .env and set SMARTSPECTRA_API_KEY=...

# 3. Build and launch (clear ELECTRON_RUN_AS_NODE if running inside VS Code)
env -u ELECTRON_RUN_AS_NODE npm start
```

---

## Privacy, Consent & Data Handling

- **Explicit Opt-In Consent Gate:** On launch, a Consent & Privacy Modal clearly discloses which physiological signals are measured (blink, breathing, pulse) and requires the user to check the consent box before camera capture or SDK initialization begins.
- **Always-Visible Instant Revocation:** The red **Stop Camera / Revoke** button in the top bar is visible at all times. Clicking it immediately stops all `MediaStream` video tracks (turning off the webcam LED) and calls `sdk.stop()` + `sdk.destroy()`.
- **Privacy Preview Blur:** Click **Blur Cam** in the top bar to heavily blur the on-screen webcam preview while keeping SmartSpectra sensing active.
- **Zero Local Storage:** No video frames, images, or biometric readings are ever written to disk, stored in `localStorage`, or sent to any third party beyond Presage SmartSpectra SDK processing.
- **Safe API Key Handling:** `SMARTSPECTRA_API_KEY` is read from local `.env` (gitignored) or entered in memory in the modal and is never logged or persisted to tracked files.

---

## License

Built for the DEV Presage SmartSpectra SDK Challenge: Round Two. Uses `@smartspectra/node-sdk` under its published license terms.
