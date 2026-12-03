/**
 * Android Bridge for AxBot
 * Adapts server.js to run inside nodejs-mobile-android
 * Sets up environment shims and starts the bot server
 */

'use strict';

const path = require('path');
const fs = require('fs');

// Android-specific paths
const DATA_DIR = process.env.DATA_DIR || '/data/data/com.axbot/files';

// Ensure data directory exists
try {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
} catch (e) {}

// Parse CLI args
const args = process.argv.slice(2);
let port = 3000;
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && args[i + 1]) {
        port = parseInt(args[i + 1]) || 3000;
    }
}

console.log(`[AxBot Android] Starting on port ${port}`);
console.log(`[AxBot Android] Data dir: ${DATA_DIR}`);

// Load the actual server
try {
    const server = require('./server.js');
    if (server && typeof server.start === 'function') {
        server.start({
            port,
            dataDir: DATA_DIR,
            n: 1,
            onQuit: () => {
                console.log('[AxBot Android] Server quit signal received');
            }
        }).then(actualPort => {
            console.log(`[AxBot Android] Server listening on port ${actualPort}`);
            // Notify Android via stdout
            process.stdout.write(`AXBOT_READY:${actualPort}\n`);
        }).catch(err => {
            console.error('[AxBot Android] Server start error:', err);
        });
    } else {
        // server.js may export differently — try direct require
        console.log('[AxBot Android] Direct server mode');
    }
} catch (err) {
    console.error('[AxBot Android] Failed to load server:', err.message);
}
