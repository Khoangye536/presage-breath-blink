'use strict';

const {
    SmartSpectraSDK,
    ProcessingStatus,
    ValidationCode,
    SmartSpectraErrorCode,
    MetricType,
} = require('@smartspectra/node-sdk/renderer');

function logDiag(msg) {
    try {
        if (window.__breathBlinkConfig && typeof window.__breathBlinkConfig.logDiag === 'function') {
            window.__breathBlinkConfig.logDiag(msg);
        }
    } catch { /* ignore */ }
}

const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { BioRunnerGame } = require('./game');

// Look-up tables for human-readable status / validation hints
const STATUS_NAMES = Object.fromEntries(
    Object.entries(ProcessingStatus).map(([k, v]) => [v, k.replace(/^k/, '')])
);
const VALIDATION_HINTS = {
    [ValidationCode.kOk]:                 'OK — Face & chest locked! Blink to jump, breathe steadily.',
    [ValidationCode.kNoFaceFound]:        'No face found — Look straight at the webcam.',
    [ValidationCode.kMultipleFacesFound]: 'Multiple faces — Keep only 1 person in frame.',
    [ValidationCode.kFaceNotCentered]:    'Center your face in the middle of the camera box.',
    [ValidationCode.kTooDark]:            'Too dark — Turn on a front light or face a brighter screen.',
    [ValidationCode.kTooBright]:          'Too bright — Reduce harsh backlight behind you.',
    [ValidationCode.kChestNotVisible]:    'Move back slightly so your shoulders & upper chest are visible (needed for breathing!).',
    [ValidationCode.kCameraTuning]:       'Camera calibrating — Hold still for 5–10 seconds...',
    [ValidationCode.kFrameRateTooLow]:    'Low FPS — Close heavy apps or improve lighting.',
    [ValidationCode.kExcessiveMotion]:    'Hold head & shoulders steadier for accurate sensing.',
    [ValidationCode.kFaceTooClose]:       'Too close — Move back ~50–70 cm from the webcam.',
    [ValidationCode.kFaceTooFar]:         'Too far — Move closer to the webcam.',
    [ValidationCode.kFaceTooHigh]:        'Tilt camera up or sit slightly lower.',
    [ValidationCode.kFaceTooLow]:         'Tilt camera down or sit slightly higher.',
    [ValidationCode.kFaceNotForward]:     'Face straight toward the webcam.',
};

const $ = (id) => document.getElementById(id);
const els = {
    sdkStatusPill:    $('sdk-status-pill'),
    btnBlur:          $('btn-blur'),
    btnMute:          $('btn-mute'),
    btnSetup:         $('btn-setup'),
    btnRevoke:        $('btn-revoke'),
    previewBanner:    $('preview-banner'),
    btnSwitchLive:    $('btn-switch-live'),
    errorBanner:      $('error-banner'),
    errorCode:        $('error-code'),
    errorMessage:     $('error-message'),
    btnRetryNoCardio: $('btn-retry-no-cardio'),
    btnDismissError:  $('btn-dismiss-error'),
    gameCanvas:       $('game-canvas'),
    hudScore:         $('hud-score'),
    hudCombo:         $('hud-combo'),
    hudBest:          $('hud-best'),
    hudShieldPct:     $('hud-shield-pct'),
    hudShieldFill:    $('hud-shield-fill'),
    blinkBadge:       $('blink-badge'),
    controlHint:      $('control-hint'),
    btnPlay:          $('btn-play'),
    previewVideo:     $('preview-video'),
    camStateLabel:    $('cam-state-label'),
    validationHint:   $('validation-hint'),
    packetsCounter:   $('packets-counter'),
    valPulse:         $('val-pulse'),
    valBreath:        $('val-breath'),
    valBlinkCount:    $('val-blink-count'),
    valEyeState:      $('val-eye-state'),
    valBreathPhase:   $('val-breath-phase'),
    blinkLamp:        $('blink-lamp'),
    waveformCanvas:   $('waveform-canvas'),
    consentModal:     $('consent-modal'),
    inputApiKey:      $('input-api-key'),
    envKeyBadge:      $('env-key-badge'),
    chkCardio:        $('chk-cardio'),
    chkConsent:       $('chk-consent'),
    btnPreviewMode:   $('btn-preview-mode'),
    btnStartLive:     $('btn-start-live'),
};

// Runtime state (API key kept strictly in memory)
let sdk = null;
let activeStream = null;
let mode = 'idle'; // 'idle' | 'live' | 'preview'
let isBlurred = false;
let isMuted = false;
let packetsReceived = 0;
let prevBlinkDetected = false;
let blinkFlashTimer = null;
let lastUsedApiKey = '';
let retryCount = 0;
let currentProfile = 'full'; // 'full' | 'breath_blink' | 'breath_only'
let autoRetryTimer = null;
let sessionSeq = 0;
let breathSmoothed = null;
let breathPhase = 'idle'; // 'inhale' | 'exhale' | 'idle'
let lastBreathCueMs = 0;

// Rolling waveform buffers for the live mini HUD chart
const MAX_WAVE_POINTS = 140;
const breathWaveBuf = [];
const pulseWaveBuf = [];

// Initialize 60 FPS Synthwave Bio-Runner Game
const game = new BioRunnerGame(els.gameCanvas, {
    onStats: ({ score, highScore, combo, shieldCharge, shieldActive, blinksUsed }) => {
        els.hudScore.textContent = String(score);
        els.hudCombo.textContent = `x${combo}`;
        els.hudBest.textContent = String(highScore);
        els.hudShieldPct.textContent = shieldActive ? 'ACTIVE' : `${shieldCharge}%`;
        els.hudShieldFill.style.width = `${shieldCharge}%`;
        els.valBlinkCount.textContent = String(blinksUsed);
    },
});

function setStatusPill(text, variant = '') {
    els.sdkStatusPill.textContent = text;
    els.sdkStatusPill.className = `status-pill ${variant}`.trim();
}

function showError(code, message, offerNoCardio = false) {
    els.errorBanner.hidden = false;
    els.errorCode.textContent = String(code);
    els.errorMessage.textContent = message;
    els.btnRetryNoCardio.hidden = !offerNoCardio;
}

function hideError() {
    els.errorBanner.hidden = true;
    els.btnRetryNoCardio.hidden = true;
}

function flashBlinkIndicator() {
    els.blinkLamp.classList.add('lit');
    els.blinkBadge.classList.add('active');
    if (blinkFlashTimer) clearTimeout(blinkFlashTimer);
    blinkFlashTimer = setTimeout(() => {
        els.blinkLamp.classList.remove('lit');
        els.blinkBadge.classList.remove('active');
    }, 340);
}

function pushWavePoint(buf, val) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return;
    buf.push(val);
    if (buf.length > MAX_WAVE_POINTS) buf.shift();
}

function drawMiniWaveform() {
    const canvas = els.waveformCanvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    // Subtle center baseline
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const drawSeries = (series, color) => {
        if (series.length < 2) return;
        let min = Infinity;
        let max = -Infinity;
        for (const v of series) {
            if (v < min) min = v;
            if (v > max) max = v;
        }
        const span = Math.max(0.0001, max - min);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < series.length; i++) {
            const x = (i / (MAX_WAVE_POINTS - 1)) * w;
            const norm = (series[i] - min) / span;
            const y = h - 8 - norm * (h - 16);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    };

    drawSeries(breathWaveBuf, '#00f5d4');
    drawSeries(pulseWaveBuf, '#ff4ea2');
}

function lastMeasurementValue(arr) {
    if (!arr || arr.length === 0) return null;
    const item = arr[arr.length - 1];
    return typeof item.value === 'number' ? item.value : null;
}

/**
 * Process decoded presage.smartspectra.Metrics protobuf payload.
 * Exact verified fields from @smartspectra/node-sdk/messages:
 *   - metrics.face.blinking[]           -> IDetectionStatus { detected, stable, timestamp }
 *   - metrics.breathing.rate[]          -> IMeasurementWithConfidence { value, stable, confidence, timestamp }
 *   - metrics.breathing.upperTrace[]    -> IMeasurement { value, stable, timestamp }
 *   - metrics.breathing.lowerTrace[]    -> IMeasurement { value, stable, timestamp }
 *   - metrics.cardio.pulseRate[]        -> IMeasurementWithConfidence { value, stable, confidence, timestamp }
 *   - metrics.cardio.arterialPressureTrace[] -> IMeasurementWithConfidence { value, stable, confidence, timestamp }
 */
function handleDecodedMetrics(metrics) {
    packetsReceived += 1;

    // 1. Eye Blink & Face Landmark check (handles both dense true/false and sparse true-only streams)
    const hasLandmarks = !!(metrics.face?.landmarks && metrics.face.landmarks.length > 0);
    const blinkEvents = metrics.face?.blinking;
    let sawTrueInPacket = false;
    if (blinkEvents && blinkEvents.length > 0) {
        let triggeredInSlice = false;
        for (const ev of blinkEvents) {
            const detected = !!ev.detected;
            if (detected) sawTrueInPacket = true;
            if (detected && !prevBlinkDetected && !triggeredInSlice) {
                triggeredInSlice = true;
                logDiag(`BLINK TRUE at pkt#${packetsReceived}!`);
                els.valEyeState.textContent = 'BLINK!';
                els.valEyeState.style.color = '#ff4ea2';
                flashBlinkIndicator();
                game.triggerJump('blink');
            }
            prevBlinkDetected = detected;
        }
    }
    if (!sawTrueInPacket) {
        prevBlinkDetected = false;
        if (hasLandmarks || (blinkEvents && blinkEvents.length > 0)) {
            els.valEyeState.textContent = 'Eyes Open ✓';
            els.valEyeState.style.color = '#00f5d4';
        }
    }

    // 2. Breathing rate, trace & Inhale/Exhale audio cue
    const br = lastMeasurementValue(metrics.breathing?.rate);
    if (br !== null) {
        els.valBreath.textContent = br.toFixed(0);
    }

    const breathTraceArr = (metrics.breathing?.upperTrace && metrics.breathing.upperTrace.length > 0)
        ? metrics.breathing.upperTrace
        : metrics.breathing?.lowerTrace;
    let latestBreathTrace = null;
    if (breathTraceArr && breathTraceArr.length > 0) {
        for (const m of breathTraceArr) {
            pushWavePoint(breathWaveBuf, m.value);
            latestBreathTrace = m.value;
        }
    }
    if (typeof latestBreathTrace === 'number' && Number.isFinite(latestBreathTrace)) {
        if (breathSmoothed === null) {
            breathSmoothed = latestBreathTrace;
        } else {
            const prevSmooth = breathSmoothed;
            breathSmoothed = prevSmooth * 0.72 + latestBreathTrace * 0.28;
            const slope = breathSmoothed - prevSmooth;
            const nowMs = performance.now();
            // Distinct soft audio cue when transitioning between Inhale and Exhale (min 900ms apart)
            if (slope > 0.008 && breathPhase !== 'inhale' && nowMs - lastBreathCueMs > 900) {
                breathPhase = 'inhale';
                lastBreathCueMs = nowMs;
                els.valBreathPhase.textContent = 'INHALE ▲';
                els.valBreathPhase.style.color = '#00f5d4';
                game.audio.playBreathCue('inhale');
            } else if (slope < -0.008 && breathPhase !== 'exhale' && nowMs - lastBreathCueMs > 900) {
                breathPhase = 'exhale';
                lastBreathCueMs = nowMs;
                els.valBreathPhase.textContent = 'EXHALE ▼';
                els.valBreathPhase.style.color = '#a78bfa';
                game.audio.playBreathCue('exhale');
            }
        }
    }

    // 3. Cardio pulse rate & arterial pressure trace
    const pr = lastMeasurementValue(metrics.cardio?.pulseRate);
    if (pr !== null) {
        els.valPulse.textContent = pr.toFixed(0);
    }

    const pulseTraceArr = metrics.cardio?.arterialPressureTrace;
    if (pulseTraceArr && pulseTraceArr.length > 0) {
        for (const m of pulseTraceArr) {
            pushWavePoint(pulseWaveBuf, m.value);
        }
    }

    const flags = [
        breathTraceArr?.length || br !== null ? 'B' : '',
        blinkEvents?.length ? 'F' : '',
        pulseTraceArr?.length || pr !== null ? 'P' : '',
    ].filter(Boolean).join('');
    els.packetsCounter.textContent = `${packetsReceived} pkts${flags ? ' (' + flags + ')' : ''}`;

    // Push live vitals into the 60 FPS game world
    game.updateVitals({
        pulseBpm: pr,
        breathingRate: br,
        breathingTraceValue: latestBreathTrace,
    });

    drawMiniWaveform();
}

/**
 * Immediately halt all MediaStream tracks and destroy SmartSpectra SDK session.
 * Wired to the always-visible "Stop Camera / Revoke" button.
 */
async function stopCameraAndRevoke({ reopenModal = false, reason = 'Camera stopped & consent revoked' } = {}) {
    sessionSeq += 1;
    if (autoRetryTimer) {
        clearTimeout(autoRetryTimer);
        autoRetryTimer = null;
    }
    mode = 'idle';
    prevBlinkDetected = false;

    // 1. Immediately stop any browser MediaStream tracks so the webcam LED turns off immediately
    if (activeStream) {
        try {
            for (const track of activeStream.getTracks()) {
                track.stop();
            }
        } catch { /* ignore */ }
        activeStream = null;
    }
    if (els.previewVideo.srcObject) {
        try {
            for (const track of els.previewVideo.srcObject.getTracks()) {
                track.stop();
            }
        } catch { /* ignore */ }
        els.previewVideo.srcObject = null;
    }

    // 2. Stop & destroy SmartSpectra SDK session
    if (sdk) {
        const instance = sdk;
        sdk = null;
        try { await instance.stop(); } catch { /* ignore */ }
        try { instance.destroy(); } catch { /* ignore */ }
    }

    els.camStateLabel.textContent = 'Stopped';
    els.validationHint.textContent = reason;
    els.validationHint.className = 'webcam-overlay-hint';
    els.previewBanner.hidden = true;
    els.controlHint.textContent = `${reason}. Click Setup / Key to start a new session.`;
    setStatusPill('Camera Stopped', '');

    if (reopenModal) {
        els.consentModal.hidden = false;
    }
}

async function startLiveSession(apiKey, includeCardio, profileOverride = null) {
    await stopCameraAndRevoke({ reopenModal: false, reason: 'Initializing SmartSpectra...' });
    hideError();

    lastUsedApiKey = apiKey;
    packetsReceived = 0;
    breathWaveBuf.length = 0;
    pulseWaveBuf.length = 0;
    drawMiniWaveform();
    els.valPulse.textContent = '—';
    els.valBreath.textContent = '—';
    els.packetsCounter.textContent = '0 pkts';

    currentProfile = profileOverride || (includeCardio ? 'full' : 'breath_blink');
    let requested;
    if (currentProfile === 'breath_only') {
        requested = [
            MetricType.CHEST_BREATHING,
            MetricType.ABDOMEN_BREATHING,
            MetricType.BREATHING_RATE,
        ];
    } else if (currentProfile === 'breath_blink') {
        requested = [
            MetricType.CHEST_BREATHING,
            MetricType.ABDOMEN_BREATHING,
            MetricType.BREATHING_RATE,
            MetricType.BLINKING,
        ];
    } else {
        requested = [
            MetricType.CHEST_BREATHING,
            MetricType.ABDOMEN_BREATHING,
            MetricType.BREATHING_RATE,
            MetricType.BLINKING,
            MetricType.PULSE_RATE,
        ];
    }
    breathSmoothed = null;
    breathPhase = 'idle';
    els.valEyeState.textContent = currentProfile === 'breath_only' ? 'Breath-Only Mode' : 'Calibrating...';
    els.valEyeState.style.color = '#fbbf24';
    els.valBreathPhase.textContent = 'Calibrating...';
    els.valBreathPhase.style.color = '#94a3b8';
    logDiag(`startLiveSession profile=${currentProfile} retry=${retryCount} metrics=[${requested.join(',')}]`);

    const sessionId = ++sessionSeq;
    const instance = new SmartSpectraSDK({
        apiKey,
        requestedMetrics: requested,
        enableAccumulatedOutput: false,
    });
    sdk = instance;

    instance.on('processingStatus', (status) => {
        if (sdk !== instance) return;
        const label = STATUS_NAMES[status] || `Status(${status})`;
        logDiag(`processingStatus=${label} (${status})`);
        if (status === ProcessingStatus.kRunning) {
            setStatusPill('Live Bio-Control', 'live');
            els.camStateLabel.textContent = 'Live';
            els.controlHint.textContent = 'LIVE: Blink to Jump • Breathe deeply to charge Aura Shield • Pulse drives the world';
        } else if (status === ProcessingStatus.kStarting) {
            setStatusPill('Starting SDK...', 'preview');
            els.camStateLabel.textContent = 'Starting';
        } else if (status === ProcessingStatus.kError) {
            setStatusPill('SDK Error', 'error');
            els.camStateLabel.textContent = 'Error';
        } else {
            setStatusPill(label, '');
        }
    });

    let lastLoggedValCode = -1;
    instance.on('validationStatus', (code, _ts, hint) => {
        if (sdk !== instance) return;
        const friendly = VALIDATION_HINTS[code] || `Code(${code})`;
        if (code !== lastLoggedValCode) {
            lastLoggedValCode = code;
            logDiag(`validationStatus=${code} (${friendly})${hint ? ' hint=' + hint : ''}`);
        }
        els.validationHint.textContent = hint ? `${friendly} (${hint})` : friendly;
        els.validationHint.className = 'webcam-overlay-hint ' + (
            code === ValidationCode.kOk ? 'ok' :
            code === ValidationCode.kCameraTuning ? 'warn' :
            'err'
        );
    });

    instance.on('metrics', (buf) => {
        if (sdk !== instance) return;
        try {
            const decoded = decodeMetrics(buf);
            if (packetsReceived < 8 || packetsReceived % 10 === 0) {
                const blinkArr = decoded.face?.blinking || [];
                const blinkTrue = blinkArr.filter((e) => !!e.detected).length;
                const brRate = decoded.breathing?.rate?.length || 0;
                const brUp = decoded.breathing?.upperTrace?.length || 0;
                const brLo = decoded.breathing?.lowerTrace?.length || 0;
                const prLen = decoded.cardio?.pulseRate?.length || 0;
                logDiag(`metrics pkt#${packetsReceived + 1}: blink=${blinkArr.length}(true=${blinkTrue}) brRate=${brRate} brUp=${brUp} brLo=${brLo} pulse=${prLen}`);
            }
            handleDecodedMetrics(decoded);
        } catch (err) {
            logDiag(`decodeMetrics error: ${err && err.message ? err.message : err}`);
            console.error('[breath-blink] decodeMetrics failed:', err);
        }
    });

    instance.on('error', (code, message, retryable) => {
        if (sdk !== instance) return;
        logDiag(`sdk error code=${code} retryable=${retryable} msg=${message}`);
        const isCardioAuthIssue =
            includeCardio &&
            (code === SmartSpectraErrorCode.kMetricNotAuthorized ||
             /cardio|device keys|not authorized/i.test(String(message)));
        if (isCardioAuthIssue) {
            els.chkCardio.checked = false;
            setStatusPill('Retrying (Breath+Blink)...', 'preview');
            startLiveSession(apiKey, false);
            return;
        }
        // Progressive fallback on retryable SDK errors (e.g. code=8 ProcessingFailed):
        // full -> breath_blink (drops Cardio) -> breath_only (defaultSupportedMetrics)
        if (retryable && retryCount < 2 && mode === 'live') {
            retryCount += 1;
            const nextProfile = currentProfile === 'full' ? 'breath_blink' : 'breath_only';
            setStatusPill(`Switching to ${nextProfile}...`, 'preview');
            logDiag(`auto-retrying after error code=${code} -> nextProfile=${nextProfile} (attempt=${retryCount})`);
            if (autoRetryTimer) clearTimeout(autoRetryTimer);
            autoRetryTimer = setTimeout(() => {
                autoRetryTimer = null;
                if (sessionId === sessionSeq && mode === 'live' && lastUsedApiKey) {
                    startLiveSession(lastUsedApiKey, false, nextProfile);
                }
            }, 1200);
            return;
        }
        showError(
            code,
            retryable ? `${message} (retryable)` : message,
            false
        );
        setStatusPill('SDK Error', 'error');
    });

    instance.on('streamAvailable', (stream) => {
        if (sdk !== instance) return;
        activeStream = stream;
        els.previewVideo.srcObject = stream;
        els.previewVideo.play().catch(() => {});
        const vTrack = stream.getVideoTracks()[0];
        const settings = vTrack && vTrack.getSettings ? vTrack.getSettings() : {};
        logDiag(`sdk streamAvailable: ${settings.width || '?'}x${settings.height || '?'} @ ${settings.frameRate || '?'}fps`);
    });

    mode = 'live';
    els.consentModal.hidden = true;
    els.previewBanner.hidden = true;
    setStatusPill('Connecting...', 'preview');
    els.controlHint.textContent = 'Acquiring camera & starting SmartSpectra SDK...';

    try {
        // Use 640x480 @ 30fps so built-in laptop webcams sustain >=25-30 FPS reliably
        // (1280x720 drops to ~14 FPS on indoor webcams and triggers code=14).
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 640, max: 640 },
                height: { ideal: 480, max: 480 },
                frameRate: { ideal: 30, min: 25 },
                facingMode: 'user',
            },
            audio: false,
        });
        if (sessionId !== sessionSeq || sdk !== instance || mode !== 'live') {
            for (const track of stream.getTracks()) track.stop();
            logDiag('aborted stale live session before useMediaStream');
            return;
        }
        activeStream = stream;
        els.previewVideo.srcObject = stream;
        els.previewVideo.play().catch(() => {});
        const vTrack = stream.getVideoTracks()[0];
        const settings = vTrack && vTrack.getSettings ? vTrack.getSettings() : {};
        logDiag(`camera acquired: ${settings.width || '?'}x${settings.height || '?'} @ ${settings.frameRate || '?'}fps`);

        instance.useMediaStream(stream);
        await instance.start();
        if (sessionId !== sessionSeq || sdk !== instance || mode !== 'live') return;
        game.startRun();
    } catch (err) {
        if (sessionId !== sessionSeq) return;
        const msg = err && err.message ? err.message : String(err);
        logDiag(`start failed: ${msg}`);
        const isCardioAuthIssue = includeCardio && /cardio|device keys|not authorized|configuration/i.test(msg);
        showError(err.code || 'START_FAILED', msg, isCardioAuthIssue);
        setStatusPill('Start Failed', 'error');
    }
}

async function enterPreviewMode() {
    await stopCameraAndRevoke({ reopenModal: false, reason: 'Keyboard Preview Mode (Camera Off)' });
    hideError();
    mode = 'preview';
    els.consentModal.hidden = true;
    els.previewBanner.hidden = false;
    setStatusPill('Preview (Keyboard)', 'preview');
    els.camStateLabel.textContent = 'Off (Preview)';
    els.controlHint.textContent = 'PREVIEW MODE: Press SPACE to Jump • Press B to charge/activate Breath Aura Shield';
    game.startRun();
}

// Modal validation
function syncStartButton() {
    const hasKey = els.inputApiKey.value.trim().length > 0;
    const consented = els.chkConsent.checked;
    els.btnStartLive.disabled = !(hasKey && consented);
}

els.inputApiKey.addEventListener('input', syncStartButton);
els.chkConsent.addEventListener('change', syncStartButton);

els.btnStartLive.addEventListener('click', () => {
    const apiKey = els.inputApiKey.value.trim();
    if (!apiKey || !els.chkConsent.checked) return;
    retryCount = 0;
    game.audio.ensureContext();
    startLiveSession(apiKey, els.chkCardio.checked);
});

els.btnPreviewMode.addEventListener('click', enterPreviewMode);

els.btnSwitchLive.addEventListener('click', () => {
    els.consentModal.hidden = false;
});

els.btnSetup.addEventListener('click', () => {
    els.consentModal.hidden = false;
});

els.btnRevoke.addEventListener('click', () => {
    stopCameraAndRevoke({ reopenModal: false, reason: 'Camera stopped & consent revoked by user' });
});

els.btnRetryNoCardio.addEventListener('click', () => {
    els.chkCardio.checked = false;
    if (lastUsedApiKey) {
        startLiveSession(lastUsedApiKey, false);
    }
});

els.btnDismissError.addEventListener('click', hideError);

els.btnBlur.addEventListener('click', () => {
    isBlurred = !isBlurred;
    els.previewVideo.classList.toggle('blurred', isBlurred);
    els.btnBlur.textContent = isBlurred ? 'Blur Cam: On' : 'Blur Cam: Off';
});

els.btnMute.addEventListener('click', () => {
    isMuted = !isMuted;
    game.setMuted(isMuted);
    els.btnMute.textContent = isMuted ? 'Sound: Off' : 'Sound: On';
});

els.btnPlay.addEventListener('click', () => {
    game.startRun();
});

// Keyboard support (always active in Preview Mode; Space also works as manual jump fallback)
window.addEventListener('keydown', (e) => {
    if (!els.consentModal.hidden) return;
    if (e.code === 'Space') {
        e.preventDefault();
        game.triggerJump('keyboard');
    } else if (e.code === 'KeyB') {
        e.preventDefault();
        game.triggerBreathShield('keyboard');
    }
});

// Clean shutdown when the Electron window closes
window.addEventListener('beforeunload', () => {
    if (activeStream) {
        try {
            for (const track of activeStream.getTracks()) track.stop();
        } catch { /* ignore */ }
    }
    if (sdk) {
        try { sdk.destroy(); } catch { /* ignore */ }
    }
});

// Pre-fill API key in memory if SMARTSPECTRA_API_KEY was provided in local .env
(async function initEnvKey() {
    drawMiniWaveform();
    try {
        if (window.__breathBlinkConfig && typeof window.__breathBlinkConfig.getEnvApiKey === 'function') {
            const envKey = await window.__breathBlinkConfig.getEnvApiKey();
            if (envKey) {
                els.inputApiKey.value = envKey;
                els.envKeyBadge.hidden = false;
                syncStartButton();
            }
        }
    } catch { /* ignore */ }
})();
