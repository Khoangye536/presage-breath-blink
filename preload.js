'use strict';

// Official SmartSpectra preload bridge (exposes window.__smartspectraBridge)
require('@smartspectra/node-sdk/preload');

const { contextBridge, ipcRenderer } = require('electron');

// Minimal, strictly-scoped config bridge for reading SMARTSPECTRA_API_KEY
// from local .env in memory without exposing process.env to the renderer.
contextBridge.exposeInMainWorld('__breathBlinkConfig', {
    getEnvApiKey: () => ipcRenderer.invoke('breath-blink:get-env-api-key'),
    logDiag: (line) => ipcRenderer.send('breath-blink:diag', String(line)),
});
