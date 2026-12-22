---
title: "Breath & Blink: A Hands-Free Synthwave Bio-Runner Powered by Presage SmartSpectra SDK"
published: false
tags: presagechallenge, devchallenge, electron, gamedev
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09) — targeting **Best Game or Interactive Experience** and **Best Overall**.*

## What I Built

**Breath & Blink** is a hands-free, 60 FPS neon synthwave desktop bio-runner built with **Electron**, **HTML5 Canvas**, **Web Audio API**, and the **Presage SmartSpectra Node.js/Electron SDK (`@smartspectra/node-sdk`)**.

Instead of pressing buttons on a keyboard or controller, your own physiology *is* the game controller using only a standard laptop webcam:

- **Blink (`metrics.face.blinking`) → Jump:** A crisp rising-edge blink detector with 260 ms debounce triggers your runner's neon hoverboard jump (with double-jump support and a live `BLINK DETECTED!` HUD flash).
- **Breathing (`metrics.breathing.upperTrace` & `metrics.breathing.rate`) → Breath Aura Shield & Sky Wave:** Steady, deep breathing animates the synthwave sky ribbon and fills your **Breath Aura Shield** bar. When full, a translucent violet slow-motion aura surrounds your runner and absorbs an obstacle collision with a shockwave.
- **Heart Rate (`metrics.cardio.pulseRate` & `metrics.cardio.arterialPressureTrace`) → World Pulse & Pace:** Your live BPM drives the retro sun's heartbeat glow, the neon horizon grid intensity, and subtle world pacing.

To make every signal transparent and verifiable in real time, the right-hand **Live Telemetry HUD** displays live Pulse (BPM), Breathing (BrPM), a blink sensor lamp + jump counter, a live dual-trace canvas waveform, SDK validation hints, and a compact webcam preview (with a 1-click **Blur Cam** privacy toggle).

## Demo

{% youtube https://youtu.be/02qTnrzKhWg %}

- **Live Demo Video (YouTube):** https://youtu.be/02qTnrzKhWg
- **GitHub Repository:** https://github.com/Khoangye536/presage-breath-blink

*(Anyone can also test the 60 FPS synthwave visuals immediately without an API key using the built-in **Keyboard Preview Mode**: `Space` = Jump, `B` = Breath Shield.)*

## How I Used the Presage SmartSpectra SDK

**Breath & Blink** follows the official cross-platform Electron architecture shipped by `@smartspectra/node-sdk` (v3.5.0):

1. **Main Process (`main.js`):** Calls `bindSmartSpectraIpc(win)` from `@smartspectra/node-sdk/main`, scopes Electron's `setPermissionRequestHandler` strictly to video-only camera requests from our bundled `file://` page, and safely reads `SMARTSPECTRA_API_KEY` from a local gitignored `.env` file via a single-purpose IPC handler (kept strictly in memory).
2. **Sandboxed Preload (`preload.js`):** Bundles `@smartspectra/node-sdk/preload` alongside a minimal `contextBridge` helper so `contextIsolation: true` and `sandbox: true` remain enabled.
3. **Renderer & Protobuf Decoding (`renderer.js`):** Instantiates `SmartSpectraSDK` from `@smartspectra/node-sdk/renderer` with `requestedMetrics: [...breathingMetrics, ...faceMetrics, ...cardioMetrics]`, listens to `streamAvailable`, `processingStatus`, `validationStatus`, `metrics`, and `error`, and decodes every windowed protobuf payload via `decodeMetrics(buf)` from `@smartspectra/node-sdk/messages`:
   - `metrics.face?.blinking` (`IDetectionStatus[]`) → rising-edge detection on `ev.detected` triggers `game.triggerJump('blink')`.
   - `metrics.breathing?.rate` (`IMeasurementWithConfidence[]`) & `metrics.breathing?.upperTrace` (`IMeasurement[]`) → updates BrPM readout, draws the live cyan respiratory waveform, and charges the Breath Aura Shield.
   - `metrics.cardio?.pulseRate` (`IMeasurementWithConfidence[]`) & `metrics.cardio?.arterialPressureTrace` (`IMeasurementWithConfidence[]`) → updates BPM readout, draws the live pink arterial waveform, and drives the synthwave world pulse.
4. **Graceful Tier Handling:** If a user's API key is provisioned for Breathing + Face metrics only (without Cardio), the app detects `kMetricNotAuthorized` / cardio auth errors and offers a 1-click **Retry (Breathing + Blink Only)** button so hands-free gameplay still works seamlessly.

## Privacy, Consent & Data Handling

Because biometric sensing requires user trust from the very first frame, privacy is built into the core UX:

- **Explicit Consent Gate on Launch:** Camera capture and SDK initialization never start automatically. A dedicated Consent & Privacy Modal explains exactly which live signals are measured (`face.blinking`, `breathing`, `cardio.pulseRate`), confirms zero local storage, and requires an explicit opt-in checkbox.
- **Always-Visible Instant Revocation:** A red **Stop Camera / Revoke** button stays pinned in the top bar at all times. Clicking it immediately stops every `MediaStream` track (turning off the hardware camera LED) and calls `sdk.stop()` and `sdk.destroy()`.
- **Blur Cam Privacy Toggle:** Players can blur their on-screen webcam preview while keeping SmartSpectra sensing active.
- **No Storage or Third-Party Sharing:** No video, frames, or physiological readings are ever saved to disk, persisted in browser storage, or transmitted anywhere outside the Presage SmartSpectra SDK pipeline.
- **Secret Hygiene:** `SMARTSPECTRA_API_KEY` is never hardcoded or committed (`.env` is gitignored; `.env.example` is provided; keys entered in the modal stay in memory only).

## Challenges & What I Learned

- **Real-Time Blink Responsiveness vs. False Positives:** Raw `face.blinking` packets can report `detected: true` across consecutive frames or as sparse events. Combining rising-edge detection (`detected && !prevBlinkDetected`), per-packet reset, and a 260 ms game-side debounce made blink jumps snappy and reliable without accidental double-triggers.
- **Sustaining 25–30 FPS on Built-In Laptop Webcams:** Default 1280×720 RGBA frames over Electron IPC combined with a high-DPI canvas can push indoor laptop webcams below 25 FPS (`kSustainedLowFrameRate`, code 14). Acquiring a `640×480 @ 30fps` stream via `sdk.useMediaStream(stream)` (4× fewer bytes per frame) and capping the game canvas to DPR=1 / ~33 FPS kept live telemetry flowing smoothly past 500+ packets.
- **Distinct Audio Bio-Feedback:** Because players are watching obstacles while blinking and breathing, I added distinct Web Audio cues—a bright two-note chime on Blink Jump and soft rising/falling tones on Inhale/Exhale transitions—paired with an live **Eye Sensor** and **Breath Phase** HUD.
- **Sandboxed Electron Preload & Windows Ergonomics:** Bundling `preload.js` with `esbuild --platform=node --external:electron` preserves `sandbox: true` and `contextIsolation: true`, while `Run-Breath-Blink.cmd` clears `ELECTRON_RUN_AS_NODE=` for effortless 1-click launching on Windows.

## AI Assistance Disclosure

I used an AI coding assistant (Antigravity / Gemini) to help inspect the official `@smartspectra/node-sdk` protobuf declarations, scaffold the Electron main/preload/renderer boilerplate, tune the HTML5 Canvas synthwave game loop and Web Audio synth effects, and draft documentation. All SDK integration paths, protobuf field names, privacy/consent controls, and build/runtime checks were verified directly against the installed `@smartspectra/node-sdk@3.5.0` package.
