'use strict';

/**
 * Synthwave Web Audio synthesizer — zero external audio assets needed.
 */
class BioAudio {
    constructor() {
        this.ctx = null;
        this.muted = false;
    }

    ensureContext() {
        if (this.muted) return null;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return null;
            this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return this.ctx;
    }

    setMuted(muted) {
        this.muted = !!muted;
    }

    playTone({ freq = 440, endFreq = null, duration = 0.14, type = 'triangle', gain = 0.12 }) {
        const ctx = this.ensureContext();
        if (!ctx) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq !== null) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
        }

        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(gain, now + 0.012);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(amp);
        amp.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.02);
    }

    playJump(isBlink) {
        if (isBlink) {
            // Crisp, unmistakable two-note blink chime
            this.playTone({ freq: 880, endFreq: 1320, duration: 0.14, type: 'sine', gain: 0.18 });
            setTimeout(() => {
                this.playTone({ freq: 1175, endFreq: 1568, duration: 0.11, type: 'triangle', gain: 0.12 });
            }, 45);
        } else {
            this.playTone({ freq: 280, endFreq: 620, duration: 0.16, type: 'triangle', gain: 0.14 });
        }
    }

    playBreathCue(phase) {
        if (phase === 'inhale') {
            // Warm rising breath-in tone (easy to distinguish from blink)
            this.playTone({ freq: 240, endFreq: 370, duration: 0.28, type: 'sine', gain: 0.11 });
        } else {
            // Calm falling breath-out tone
            this.playTone({ freq: 340, endFreq: 210, duration: 0.30, type: 'sine', gain: 0.10 });
        }
    }

    playOrb(combo) {
        const base = 520 + Math.min(combo, 12) * 35;
        this.playTone({ freq: base, endFreq: base * 1.45, duration: 0.11, type: 'sine', gain: 0.12 });
    }

    playShieldReady() {
        this.playTone({ freq: 420, endFreq: 840, duration: 0.25, type: 'sine', gain: 0.1 });
    }

    playShieldAbsorb() {
        this.playTone({ freq: 640, endFreq: 160, duration: 0.28, type: 'sawtooth', gain: 0.12 });
    }

    playGameOver() {
        this.playTone({ freq: 260, endFreq: 75, duration: 0.42, type: 'sawtooth', gain: 0.14 });
    }
}

/**
 * 60 FPS Synthwave Bio-Runner Game
 * Driven by live SmartSpectra signals (Blink -> Jump, Breathing -> Aura Shield & Sky Wave, Pulse -> World Glow & Pace)
 * with optional Keyboard Preview Mode (Space = Jump, B = Breath Shield).
 */
class BioRunnerGame {
    constructor(canvas, callbacks = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.callbacks = callbacks;
        this.audio = new BioAudio();

        this.width = 960;
        this.height = 480;
        this.groundY = 392;

        // Game state: 'ready' | 'running' | 'gameover'
        this.state = 'ready';
        this.rafId = null;
        this.lastFrameTime = 0;
        this.elapsed = 0;

        // Scoring
        this.score = 0;
        this.highScore = 0;
        this.combo = 1;
        this.orbsCollected = 0;
        this.blinksUsed = 0;

        // Player physics
        this.player = {
            x: 155,
            y: this.groundY,
            vy: 0,
            width: 36,
            height: 50,
            onGround: true,
            jumpsRemaining: 2,
            invulnTimer: 0,
            squash: 1,
        };

        // Bio signals (live or default idle)
        this.vitals = {
            pulseBpm: 72,
            breathingRate: 14,
            breathingWave: 0,
            hasLivePulse: false,
            hasLiveBreathing: false,
        };

        // Shield mechanic driven by breathing signal (or B key in preview)
        this.shieldCharge = 0;        // 0..100
        this.shieldActive = false;
        this.shieldTimer = 0;
        this.breathWaveHistory = [];
        this.lastBreathSample = null;

        // Jump debounce & visual badges
        this.lastJumpMs = 0;
        this.jumpDebounceMs = 260;
        this.floatingTexts = [];
        this.particles = [];
        this.obstacles = [];
        this.orbs = [];
        this.stars = this._createStars(70);

        // World scroll & spawners
        this.scrollX = 0;
        this.spawnObstacleTimer = 1.4;
        this.spawnOrbTimer = 0.9;
        this.shakeTimer = 0;
        this.pulsePhase = 0;

        this._resize();
        window.addEventListener('resize', () => this._resize());
        this._startLoop();
    }

    _createStars(count) {
        const list = [];
        for (let i = 0; i < count; i++) {
            list.push({
                x: Math.random(),
                y: Math.random() * 0.52,
                r: 0.7 + Math.random() * 1.5,
                phase: Math.random() * Math.PI * 2,
            });
        }
        return list;
    }

    _resize() {
        const rect = this.canvas.parentElement ? this.canvas.parentElement.getBoundingClientRect() : null;
        if (!rect || rect.width < 100 || rect.height < 100) return;
        const dpr = 1; // Keep canvas lightweight so SmartSpectra maintains 30 FPS camera processing
        this.width = Math.floor(rect.width);
        this.height = Math.floor(rect.height);
        this.canvas.width = Math.floor(this.width * dpr);
        this.canvas.height = Math.floor(this.height * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.groundY = Math.floor(this.height * 0.81);
        if (this.player.onGround) {
            this.player.y = this.groundY;
        }
    }

    setMuted(muted) {
        this.audio.setMuted(muted);
    }

    startRun() {
        this.state = 'running';
        this.score = 0;
        this.combo = 1;
        this.orbsCollected = 0;
        this.blinksUsed = 0;
        this.shieldCharge = 35; // Start partially charged so player sees breathing fill it fast
        this.shieldActive = false;
        this.shieldTimer = 0;
        this.obstacles = [];
        this.orbs = [];
        this.particles = [];
        this.floatingTexts = [];
        this.spawnObstacleTimer = 1.3;
        this.spawnOrbTimer = 0.7;
        this.player.y = this.groundY;
        this.player.vy = 0;
        this.player.onGround = true;
        this.player.jumpsRemaining = 2;
        this.player.invulnTimer = 0;
        this._emitStats();
    }

    resetToReady() {
        this.state = 'ready';
        this.obstacles = [];
        this.orbs = [];
        this.particles = [];
        this.floatingTexts = [];
        this.player.y = this.groundY;
        this.player.vy = 0;
        this.player.onGround = true;
        this.shieldActive = false;
        this._emitStats();
    }

    /**
     * Trigger jump from live Blink detection or Keyboard Spacebar.
     */
    triggerJump(source = 'blink') {
        const now = performance.now();
        if (now - this.lastJumpMs < this.jumpDebounceMs) return false;

        if (this.state === 'ready' || this.state === 'gameover') {
            this.startRun();
        }

        if (this.player.jumpsRemaining <= 0) return false;

        this.lastJumpMs = now;
        const isFirstJump = this.player.onGround;
        this.player.vy = isFirstJump ? -640 : -560;
        this.player.onGround = false;
        this.player.jumpsRemaining -= 1;
        this.player.squash = 1.28;

        if (source === 'blink') {
            this.blinksUsed += 1;
            this._spawnFloatingText(this.player.x + 12, this.player.y - 64, 'BLINK JUMP!', '#00f5d4');
        } else {
            this._spawnFloatingText(this.player.x + 12, this.player.y - 64, 'JUMP', '#ff6ec7');
        }

        this._spawnBurst(this.player.x, this.player.y, source === 'blink' ? '#00f5d4' : '#ff6ec7', 14);
        this.audio.playJump(source === 'blink');
        this._emitStats();
        return true;
    }

    /**
     * Activate or boost the Breath Aura Shield (called automatically when breathing fills charge, or via B key).
     */
    triggerBreathShield(source = 'breath') {
        if (this.state !== 'running') return false;
        if (source === 'keyboard') {
            this.shieldCharge = Math.min(100, this.shieldCharge + 40);
        }
        if (this.shieldCharge >= 100 && !this.shieldActive) {
            this.shieldActive = true;
            this.shieldTimer = 6.5;
            this.shieldCharge = 100;
            this._spawnFloatingText(this.player.x + 10, this.player.y - 84, 'BREATH AURA ACTIVE!', '#7b61ff');
            this._spawnBurst(this.player.x, this.player.y - 24, '#7b61ff', 22);
            this.audio.playShieldReady();
            this._emitStats();
            return true;
        }
        return false;
    }

    /**
     * Feed live SmartSpectra telemetry into the game world.
     */
    updateVitals({ pulseBpm, breathingRate, breathingTraceValue }) {
        if (typeof pulseBpm === 'number' && Number.isFinite(pulseBpm) && pulseBpm > 30 && pulseBpm < 220) {
            this.vitals.pulseBpm = pulseBpm;
            this.vitals.hasLivePulse = true;
        }
        if (typeof breathingRate === 'number' && Number.isFinite(breathingRate) && breathingRate > 2 && breathingRate < 60) {
            this.vitals.breathingRate = breathingRate;
            this.vitals.hasLiveBreathing = true;
        }
        if (typeof breathingTraceValue === 'number' && Number.isFinite(breathingTraceValue)) {
            const delta = this.lastBreathSample === null ? 0 : Math.abs(breathingTraceValue - this.lastBreathSample);
            this.lastBreathSample = breathingTraceValue;
            this.vitals.breathingWave = breathingTraceValue;
            this.vitals.hasLiveBreathing = true;

            // Smoothly charge the Breath Aura Shield from live respiratory chest/pleth motion
            if (this.state === 'running' && !this.shieldActive) {
                const chargeGain = Math.min(4.5, 0.45 + delta * 1.8);
                this.shieldCharge = Math.min(100, this.shieldCharge + chargeGain);
                if (this.shieldCharge >= 100) {
                    this.triggerBreathShield('breath');
                }
            }
        }
    }

    _spawnFloatingText(x, y, text, color) {
        this.floatingTexts.push({ x, y, text, color, life: 1.0, vy: -52 });
    }

    _spawnBurst(x, y, color, count = 12) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 60 + Math.random() * 190;
            this.particles.push({
                x,
                y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 40,
                r: 2 + Math.random() * 3.5,
                color,
                life: 0.45 + Math.random() * 0.35,
                maxLife: 0.8,
            });
        }
    }

    _emitStats() {
        if (typeof this.callbacks.onStats === 'function') {
            this.callbacks.onStats({
                score: Math.floor(this.score),
                highScore: Math.floor(this.highScore),
                combo: this.combo,
                shieldCharge: Math.round(this.shieldCharge),
                shieldActive: this.shieldActive,
                blinksUsed: this.blinksUsed,
                state: this.state,
            });
        }
    }

    _startLoop() {
        this.lastFrameTime = performance.now();
        let lastRenderTime = 0;
        const tick = (now) => {
            if (now - lastRenderTime >= 30) {
                const rawDt = (now - this.lastFrameTime) / 1000;
                this.lastFrameTime = now;
                lastRenderTime = now;
                const dt = Math.min(rawDt, 0.06);
                this._update(dt);
                this._render();
            }
            this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);
    }

    _update(dt) {
        this.elapsed += dt;

        // Heartbeat phase driven by live BPM (fallback 72 BPM)
        const bpm = this.vitals.pulseBpm || 72;
        this.pulsePhase += dt * (bpm / 60) * Math.PI * 2;

        // Slow-mo factor when Breath Aura Shield is active
        const timeScale = this.shieldActive ? 0.72 : 1.0;
        const simDt = dt * timeScale;

        // Pulse-modulated world speed
        const pulseSpeedBoost = Math.max(0.88, Math.min(1.28, bpm / 74));
        const baseSpeed = this.state === 'running'
            ? (305 + Math.min(180, this.score * 0.11)) * pulseSpeedBoost
            : 90;

        this.scrollX += baseSpeed * simDt;

        // Passive breathing charge when live breathing rate is detected even between trace spikes
        if (this.state === 'running' && !this.shieldActive && this.vitals.hasLiveBreathing) {
            this.shieldCharge = Math.min(100, this.shieldCharge + dt * 5.2);
            if (this.shieldCharge >= 100) {
                this.triggerBreathShield('breath');
            }
        }

        // Shield countdown
        if (this.shieldActive) {
            this.shieldTimer -= dt;
            this.shieldCharge = Math.max(0, (this.shieldTimer / 6.5) * 100);
            if (this.shieldTimer <= 0) {
                this.shieldActive = false;
                this.shieldCharge = 0;
            }
        }

        if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt);
        if (this.player.invulnTimer > 0) this.player.invulnTimer = Math.max(0, this.player.invulnTimer - dt);
        this.player.squash += (1 - this.player.squash) * Math.min(1, dt * 10);

        // Player gravity & ground snap
        const gravity = 1780;
        this.player.vy += gravity * simDt;
        this.player.y += this.player.vy * simDt;

        if (this.player.y >= this.groundY) {
            if (!this.player.onGround) {
                this.player.squash = 0.82;
            }
            this.player.y = this.groundY;
            this.player.vy = 0;
            this.player.onGround = true;
            this.player.jumpsRemaining = 2;
        }

        // Runner trail particles
        if (this.state === 'running' && Math.random() < 0.7) {
            this.particles.push({
                x: this.player.x - 14,
                y: this.player.y - 8 - Math.random() * 14,
                vx: -120 - Math.random() * 60,
                vy: (Math.random() - 0.5) * 28,
                r: 2 + Math.random() * 2.5,
                color: this.shieldActive ? '#7b61ff' : '#00f5d4',
                life: 0.32,
                maxLife: 0.32,
            });
        }

        if (this.state === 'running') {
            this.score += simDt * 18 * this.combo;
            if (this.score > this.highScore) this.highScore = this.score;

            // Spawn obstacles
            this.spawnObstacleTimer -= simDt;
            if (this.spawnObstacleTimer <= 0) {
                const kind = Math.random() < 0.32 ? 'drone' : 'spire';
                const h = kind === 'drone' ? 32 : 40 + Math.random() * 26;
                const y = kind === 'drone' ? this.groundY - 78 : this.groundY;
                this.obstacles.push({
                    x: this.width + 60,
                    y,
                    w: kind === 'drone' ? 42 : 30,
                    h,
                    kind,
                    passed: false,
                });
                const minGap = Math.max(1.05, 1.85 - this.score * 0.0005);
                this.spawnObstacleTimer = minGap + Math.random() * 0.75;
            }

            // Spawn collectible energy orbs
            this.spawnOrbTimer -= simDt;
            if (this.spawnOrbTimer <= 0) {
                const arcHeight = Math.random() < 0.55 ? 95 + Math.random() * 55 : 42;
                this.orbs.push({
                    x: this.width + 40,
                    y: this.groundY - arcHeight,
                    r: 11,
                    phase: Math.random() * Math.PI * 2,
                });
                this.spawnOrbTimer = 1.1 + Math.random() * 1.1;
            }

            // Move & collide obstacles
            const px1 = this.player.x - 14;
            const py1 = this.player.y - this.player.height + 6;
            const px2 = this.player.x + 14;
            const py2 = this.player.y - 2;

            for (let i = this.obstacles.length - 1; i >= 0; i--) {
                const o = this.obstacles[i];
                o.x -= baseSpeed * simDt;

                if (!o.passed && o.x + o.w < this.player.x - 20) {
                    o.passed = true;
                    this.score += 15 * this.combo;
                }

                const ox1 = o.x - o.w * 0.42;
                const oy1 = o.y - o.h;
                const ox2 = o.x + o.w * 0.42;
                const oy2 = o.y;

                const hit = px1 < ox2 && px2 > ox1 && py1 < oy2 && py2 > oy1;
                if (hit && this.player.invulnTimer <= 0) {
                    if (this.shieldActive) {
                        // Breath Aura absorbs the hit!
                        this.shieldActive = false;
                        this.shieldCharge = 0;
                        this.player.invulnTimer = 1.1;
                        this.shakeTimer = 0.25;
                        this.obstacles.splice(i, 1);
                        this._spawnBurst(o.x, o.y - o.h / 2, '#7b61ff', 26);
                        this._spawnFloatingText(this.player.x + 12, this.player.y - 72, 'SHIELD SAVED!', '#a78bfa');
                        this.audio.playShieldAbsorb();
                        continue;
                    } else {
                        this.state = 'gameover';
                        this.shakeTimer = 0.35;
                        this._spawnBurst(this.player.x, this.player.y - 22, '#ff3366', 32);
                        this.audio.playGameOver();
                        this._emitStats();
                        break;
                    }
                }

                if (o.x < -80) this.obstacles.splice(i, 1);
            }

            // Move & collect orbs
            for (let i = this.orbs.length - 1; i >= 0; i--) {
                const orb = this.orbs[i];
                orb.x -= baseSpeed * simDt;
                orb.phase += dt * 5;
                const oy = orb.y + Math.sin(orb.phase) * 6;
                const dx = orb.x - this.player.x;
                const dy = oy - (this.player.y - this.player.height * 0.5);
                if (dx * dx + dy * dy < 34 * 34) {
                    this.orbs.splice(i, 1);
                    this.orbsCollected += 1;
                    this.combo = Math.min(8, 1 + Math.floor(this.orbsCollected / 3));
                    const pts = 50 * this.combo;
                    this.score += pts;
                    if (!this.shieldActive) {
                        this.shieldCharge = Math.min(100, this.shieldCharge + 12);
                    }
                    this._spawnBurst(orb.x, oy, '#ffd166', 14);
                    this._spawnFloatingText(orb.x, oy - 14, `+${pts} x${this.combo}`, '#ffd166');
                    this.audio.playOrb(this.combo);
                    continue;
                }
                if (orb.x < -40) this.orbs.splice(i, 1);
            }
        }

        // Update particles
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.life -= dt;
            if (p.life <= 0) this.particles.splice(i, 1);
        }

        // Update floating texts
        for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
            const ft = this.floatingTexts[i];
            ft.y += ft.vy * dt;
            ft.life -= dt * 1.15;
            if (ft.life <= 0) this.floatingTexts.splice(i, 1);
        }

        // Throttled HUD callback (~15 Hz)
        if (Math.floor(this.elapsed * 15) !== Math.floor((this.elapsed - dt) * 15)) {
            this._emitStats();
        }
    }

    _render() {
        const ctx = this.ctx;
        const w = this.width;
        const h = this.height;
        const gy = this.groundY;

        ctx.save();
        if (this.shakeTimer > 0) {
            const mag = this.shakeTimer * 18;
            ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
        }

        // 1. Synthwave Sky Gradient
        const pulseGlow = 0.5 + 0.5 * Math.sin(this.pulsePhase);
        const sky = ctx.createLinearGradient(0, 0, 0, gy);
        sky.addColorStop(0, '#070918');
        sky.addColorStop(0.55, '#131130');
        sky.addColorStop(1, `rgba(${Math.round(52 + pulseGlow * 28)}, 16, ${Math.round(82 + pulseGlow * 24)}, 1)`);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        // 2. Twinkling Starfield
        for (const s of this.stars) {
            const alpha = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(this.elapsed * 2 + s.phase));
            ctx.fillStyle = `rgba(210, 235, 255, ${alpha.toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(s.x * w, s.y * gy, s.r, 0, Math.PI * 2);
            ctx.fill();
        }

        // 3. Heartbeat Retro Sun
        const sunX = w * 0.72;
        const sunY = gy - 72;
        const sunR = 54 + pulseGlow * 7;
        const sunHalo = ctx.createRadialGradient(sunX, sunY, sunR * 0.3, sunX, sunY, sunR * 2.2);
        sunHalo.addColorStop(0, `rgba(255, 78, 162, ${0.32 + pulseGlow * 0.16})`);
        sunHalo.addColorStop(1, 'rgba(255, 78, 162, 0)');
        ctx.fillStyle = sunHalo;
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR * 2.2, 0, Math.PI * 2);
        ctx.fill();

        const sunGrad = ctx.createLinearGradient(sunX, sunY - sunR, sunX, sunY + sunR);
        sunGrad.addColorStop(0, '#ffd166');
        sunGrad.addColorStop(0.55, '#ff5d8f');
        sunGrad.addColorStop(1, '#9b5de5');
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
        ctx.fill();

        // Retro scanline slices across bottom half of sun
        ctx.fillStyle = '#181134';
        for (let sy = sunY + 4; sy < sunY + sunR; sy += 9) {
            ctx.fillRect(sunX - sunR - 2, sy, sunR * 2 + 4, 2.5);
        }

        // 4. Breathing Sky Wave Ribbon
        const breathFreq = (this.vitals.breathingRate || 14) / 60;
        const breathAmp = 14 + Math.min(20, Math.abs(this.vitals.breathingWave || 0) * 6);
        ctx.save();
        ctx.beginPath();
        for (let x = 0; x <= w; x += 14) {
            const waveY = gy * 0.34 + Math.sin(x * 0.011 - this.elapsed * (1.8 + breathFreq * 6)) * breathAmp;
            if (x === 0) ctx.moveTo(x, waveY);
            else ctx.lineTo(x, waveY);
        }
        ctx.strokeStyle = this.shieldActive ? 'rgba(139, 92, 246, 0.72)' : 'rgba(0, 245, 212, 0.35)';
        ctx.lineWidth = this.shieldActive ? 3 : 2;
        ctx.stroke();
        ctx.restore();

        // 5. Parallax Neon Mountains (2 layers)
        this._drawMountains(w, gy, this.scrollX * 0.14, 95, '#19133e', 'rgba(155, 93, 229, 0.38)', 210);
        this._drawMountains(w, gy, this.scrollX * 0.32, 58, '#100c2b', 'rgba(0, 245, 212, 0.42)', 150);

        // 6. Perspective Synthwave Grid Ground
        ctx.fillStyle = '#09071a';
        ctx.fillRect(0, gy, w, h - gy);

        ctx.strokeStyle = `rgba(255, 42, 164, ${0.32 + pulseGlow * 0.22})`;
        ctx.lineWidth = 1.2;
        // Horizontal perspective lines
        for (let i = 0; i < 6; i++) {
            const t = i / 5;
            const y = gy + Math.pow(t, 1.55) * (h - gy);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }
        // Moving vertical grid lines
        const gridSpacing = 56;
        const offset = this.scrollX % gridSpacing;
        for (let x = -gridSpacing; x < w + gridSpacing * 2; x += gridSpacing) {
            const gx = x - offset;
            const spread = (gx - w * 0.5) * 1.65;
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(w * 0.5 + spread, h);
            ctx.stroke();
        }

        // Horizon neon rail
        ctx.strokeStyle = '#00f5d4';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();

        // 7. Collectible Orbs
        for (const orb of this.orbs) {
            const oy = orb.y + Math.sin(orb.phase) * 6;
            const g = ctx.createRadialGradient(orb.x, oy, 2, orb.x, oy, orb.r * 2.2);
            g.addColorStop(0, '#fff7cc');
            g.addColorStop(0.4, '#ffd166');
            g.addColorStop(1, 'rgba(255, 209, 102, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(orb.x, oy, orb.r * 2.2, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#fff3b0';
            ctx.beginPath();
            ctx.arc(orb.x, oy, orb.r * 0.65, 0, Math.PI * 2);
            ctx.fill();
        }

        // 8. Obstacles
        for (const o of this.obstacles) {
            ctx.save();
            if (o.kind === 'spire') {
                const grad = ctx.createLinearGradient(o.x, o.y - o.h, o.x, o.y);
                grad.addColorStop(0, '#ff3366');
                grad.addColorStop(1, '#7209b7');
                ctx.fillStyle = grad;
                ctx.shadowColor = '#ff3366';
                ctx.shadowBlur = 14;
                ctx.beginPath();
                ctx.moveTo(o.x, o.y - o.h);
                ctx.lineTo(o.x + o.w * 0.5, o.y);
                ctx.lineTo(o.x - o.w * 0.5, o.y);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = '#ff99b8';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            } else {
                // Hover drone
                ctx.shadowColor = '#ff6d00';
                ctx.shadowBlur = 14;
                ctx.fillStyle = '#ff5400';
                ctx.beginPath();
                ctx.roundRect(o.x - o.w / 2, o.y - o.h, o.w, o.h * 0.68, 8);
                ctx.fill();
                ctx.fillStyle = '#fff0d6';
                ctx.fillRect(o.x - 10, o.y - o.h + 7, 20, 5);
            }
            ctx.restore();
        }

        // 9. Player Cyber-Runner + Breath Aura Shield
        this._drawPlayer(ctx);

        // 10. Particles
        for (const p of this.particles) {
            const alpha = Math.max(0, p.life / p.maxLife);
            ctx.globalAlpha = alpha;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;

        // 11. Floating Badges ("BLINK JUMP!", "+50 x2", "BREATH AURA ACTIVE!")
        for (const ft of this.floatingTexts) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, ft.life);
            ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = ft.color;
            ctx.shadowColor = ft.color;
            ctx.shadowBlur = 10;
            ctx.fillText(ft.text, ft.x, ft.y);
            ctx.restore();
        }

        // 12. Ready / Game Over Overlay inside canvas
        if (this.state === 'ready' || this.state === 'gameover') {
            ctx.save();
            ctx.fillStyle = 'rgba(7, 9, 24, 0.54)';
            ctx.fillRect(0, 0, w, h);

            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffffff';
            ctx.shadowColor = '#00f5d4';
            ctx.shadowBlur = 18;
            ctx.font = '800 32px "Segoe UI", system-ui, sans-serif';
            ctx.fillText(
                this.state === 'ready' ? 'BREATH & BLINK' : 'RUN COMPLETE',
                w / 2,
                h * 0.42
            );

            ctx.shadowBlur = 0;
            ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
            ctx.fillStyle = '#c4d4ff';
            if (this.state === 'ready') {
                ctx.fillText(
                    'Blink to Jump  •  Breathe deeply to charge Aura Shield  •  Pulse drives the neon world',
                    w / 2,
                    h * 0.51
                );
                ctx.fillStyle = '#00f5d4';
                ctx.fillText('Blink now or press SPACE / click Play to launch', w / 2, h * 0.59);
            } else {
                ctx.fillText(
                    `Score: ${Math.floor(this.score)}   •   Best: ${Math.floor(this.highScore)}   •   Blink Jumps: ${this.blinksUsed}`,
                    w / 2,
                    h * 0.51
                );
                ctx.fillStyle = '#00f5d4';
                ctx.fillText('Blink again or press SPACE to run again', w / 2, h * 0.59);
            }
            ctx.restore();
        }

        ctx.restore();
    }

    _drawMountains(w, gy, scroll, maxH, fill, stroke, segW) {
        const ctx = this.ctx;
        const offset = scroll % segW;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(-segW, gy);
        let idx = Math.floor(scroll / segW);
        for (let x = -segW - offset; x <= w + segW; x += segW) {
            const h1 = maxH * (0.38 + 0.62 * Math.abs(Math.sin(idx * 1.7 + 0.5)));
            ctx.lineTo(x + segW * 0.5, gy - h1);
            ctx.lineTo(x + segW, gy);
            idx++;
        }
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
    }

    _drawPlayer(ctx) {
        const p = this.player;
        const blinkFlash = p.invulnTimer > 0 && Math.floor(p.invulnTimer * 16) % 2 === 0;
        if (blinkFlash) return;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(2 - p.squash, p.squash);

        // Hoverboard glow
        ctx.shadowColor = '#00f5d4';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#00f5d4';
        ctx.beginPath();
        ctx.roundRect(-20, -8, 40, 7, 4);
        ctx.fill();

        // Cyber runner torso
        const bodyGrad = ctx.createLinearGradient(0, -48, 0, -10);
        bodyGrad.addColorStop(0, '#f8fafc');
        bodyGrad.addColorStop(1, '#38bdf8');
        ctx.fillStyle = bodyGrad;
        ctx.beginPath();
        ctx.roundRect(-11, -36, 22, 26, 6);
        ctx.fill();

        // Helmet + neon visor
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(1, -43, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#00f5d4';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#ff4ea2';
        ctx.fillRect(3, -46, 9, 5);

        ctx.restore();

        // Breath Aura Shield Bubble
        if (this.shieldActive) {
            ctx.save();
            const r = 42 + Math.sin(this.elapsed * 8) * 3;
            const cx = p.x;
            const cy = p.y - 26;
            const aura = ctx.createRadialGradient(cx, cy, r * 0.25, cx, cy, r);
            aura.addColorStop(0, 'rgba(123, 97, 255, 0.08)');
            aura.addColorStop(0.75, 'rgba(0, 245, 212, 0.24)');
            aura.addColorStop(1, 'rgba(139, 92, 246, 0.72)');
            ctx.fillStyle = aura;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#a78bfa';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
        }
    }
}

module.exports = { BioRunnerGame };
