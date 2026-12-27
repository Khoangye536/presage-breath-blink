'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Minimal headless shims so BioRunnerGame can be instantiated and stepped in Node.js
global.window = { addEventListener() {} };
global.requestAnimationFrame = () => 1;

const noopGrad = () => ({ addColorStop() {} });
const mockCtx = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    arc() {},
    fillRect() {},
    roundRect() {},
    createLinearGradient: noopGrad,
    createRadialGradient: noopGrad,
};
const mockCanvas = {
    width: 960,
    height: 480,
    parentElement: null,
    getContext() {
        return mockCtx;
    },
};

const { BioRunnerGame } = require('./game');

let latestStats = null;
const game = new BioRunnerGame(mockCanvas, {
    onStats: (stats) => {
        latestStats = stats;
    },
});

// 1. Initial state & startRun()
assert.equal(game.state, 'ready');
game.startRun();
assert.equal(game.state, 'running');
assert.equal(game.shieldCharge, 35);
assert.equal(game.shieldActive, false);
assert.equal(game.player.jumpsRemaining, 2);
assert.equal(latestStats.state, 'running');

// 2. Blink jump rising-edge + double-jump + 260 ms debounce
game.lastJumpMs = -1000;
assert.equal(game.triggerJump('blink'), true, 'First blink jump must succeed');
assert.equal(game.blinksUsed, 1);
assert.equal(game.player.jumpsRemaining, 1);
assert.equal(game.triggerJump('blink'), false, 'Immediate duplicate blink within 260 ms must be debounced');

game.lastJumpMs = performance.now() - 300;
assert.equal(game.triggerJump('blink'), true, 'Second jump (double jump) after debounce must succeed');
assert.equal(game.blinksUsed, 2);
assert.equal(game.player.jumpsRemaining, 0);

game.lastJumpMs = performance.now() - 300;
assert.equal(game.triggerJump('blink'), false, 'Third mid-air jump must be blocked');

// 3. Vitals bounds validation & Breath Aura Shield charging
game.updateVitals({ pulseBpm: 5, breathingRate: 120 });
assert.equal(game.vitals.hasLivePulse, false, 'Out-of-range pulse must be ignored');
assert.equal(game.vitals.hasLiveBreathing, false, 'Out-of-range breathing rate must be ignored');

game.updateVitals({ pulseBpm: 76, breathingRate: 15, breathingTraceValue: 0.2 });
assert.equal(game.vitals.hasLivePulse, true);
assert.equal(game.vitals.hasLiveBreathing, true);
assert.equal(game.vitals.pulseBpm, 76);

for (let i = 0; i < 40 && !game.shieldActive; i++) {
    game.updateVitals({ breathingTraceValue: i % 2 === 0 ? 1.5 : -1.5 });
}
assert.equal(game.shieldActive, true, 'Sustained breathing trace motion must activate Breath Aura Shield');
assert.equal(game.shieldTimer, 6.5);

// 4. Shield absorbs obstacle collision, then unshielded collision triggers gameover
game.player.onGround = true;
game.player.y = game.groundY;
game.player.invulnTimer = 0;
game.obstacles = [{ x: game.player.x, y: game.groundY, w: 30, h: 45, kind: 'spire', passed: false }];
game._update(0.016);
assert.equal(game.state, 'running', 'Active Breath Aura Shield must absorb obstacle hit');
assert.equal(game.shieldActive, false);
assert.equal(game.shieldCharge, 0);
assert.ok(game.player.invulnTimer > 1.0);

game.player.invulnTimer = 0;
game.obstacles = [{ x: game.player.x, y: game.groundY, w: 30, h: 45, kind: 'spire', passed: false }];
game._update(0.016);
assert.equal(game.state, 'gameover', 'Unshielded collision must end the run');

// 5. Verify built renderer and preload bundles exist
for (const bundle of ['dist/renderer.bundle.js', 'dist/preload.bundle.js']) {
    const fullPath = path.join(__dirname, bundle);
    assert.ok(fs.existsSync(fullPath), `${bundle} must exist (run npm run build)`);
    assert.ok(fs.statSync(fullPath).size > 0, `${bundle} must be non-empty`);
}

console.log('PASS • BioRunnerGame mechanics (blink debounce, double jump, vitals bounds, breath shield absorb, gameover) & dist bundles');
