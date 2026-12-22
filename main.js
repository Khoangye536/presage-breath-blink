'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, session, ipcMain } = require('electron');

const diagLogPath = path.join(__dirname, 'logs', 'last-session.log');
function writeDiag(line) {
    try {
        fs.mkdirSync(path.dirname(diagLogPath), { recursive: true });
        fs.appendFileSync(diagLogPath, `[${new Date().toISOString()}] ${String(line).slice(0, 400)}\n`, 'utf8');
    } catch { /* ignore */ }
}
try {
    fs.mkdirSync(path.dirname(diagLogPath), { recursive: true });
    fs.writeFileSync(diagLogPath, `--- Breath & Blink session started ${new Date().toISOString()} ---\n`, 'utf8');
} catch { /* ignore */ }

// Load local .env if present (never logged or written to tracked files)
require('dotenv').config({ path: path.join(__dirname, '.env') });

// In a packaged build, point SmartSpectra's native resolver at the unpacked
// resources/smartspectra/ closure before requiring @smartspectra/node-sdk/main.
if (app.isPackaged && !process.env.SMARTSPECTRA_CAPI_PATH) {
    const LIB = {
        darwin: 'libsmartspectra_capi.dylib',
        win32:  'smartspectra_capi.dll',
        linux:  'libsmartspectra_capi.so',
    }[process.platform];
    if (LIB) {
        process.env.SMARTSPECTRA_CAPI_PATH =
            path.join(process.resourcesPath, 'smartspectra', LIB);
    } else {
        console.error(
            `[smartspectra] packaged build on unsupported platform "${process.platform}" — ` +
            'no resources/smartspectra/ layout available.'
        );
    }
}

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

const DIAGNOSTICS = process.env.SMARTSPECTRA_DIAGNOSTICS === '1';

function createWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 980,
        minHeight: 660,
        title: 'Breath & Blink — Presage SmartSpectra Bio-Runner',
        backgroundColor: '#070916',
        webPreferences: {
            // Bundled preload includes @smartspectra/node-sdk/preload + minimal .env key IPC
            preload: path.join(__dirname, 'dist', 'preload.bundle.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    });

    bindSmartSpectraIpc(win);

    // Block popups and navigation away from the bundled local page
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    win.loadFile(path.join(__dirname, 'index.html'));
    if (DIAGNOSTICS) {
        win.webContents.openDevTools({ mode: 'detach' });
    }
}

// Safely supply SMARTSPECTRA_API_KEY from local .env to the renderer in memory
ipcMain.handle('breath-blink:get-env-api-key', () => {
    const raw = (process.env.SMARTSPECTRA_API_KEY || '').trim();
    if (!raw || raw === 'your_smartspectra_api_key_here') return '';
    return raw;
});

// Non-sensitive local diagnostic log (status/validation/metric-shape only; never keys or frames)
ipcMain.on('breath-blink:diag', (_event, line) => {
    writeDiag(line);
});

app.whenReady().then(() => {
    // Grant ONLY video-only camera access and ONLY to our bundled file:// page
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
