'use strict';

// In-memory ring buffer of everything the server (and its scanner child processes) prints,
// so the web UI can show it via GET /api/logs. Output still goes to the console unchanged.

const MAX_LINES = 5000;
const MAX_LINE_LENGTH = 2000;

const lines = [];
let nextId = 1;
let installed = false;

function push(level, text) {
    const parts = String(text).split(/\r?\n/);
    for (const part of parts) {
        if (!part.trim()) {
            continue;
        }
        lines.push({
            id: nextId++,
            t: Date.now(),
            level,
            text: part.length > MAX_LINE_LENGTH ? part.slice(0, MAX_LINE_LENGTH) + '…' : part,
        });
    }
    if (lines.length > MAX_LINES) {
        lines.splice(0, lines.length - MAX_LINES);
    }
}

function install() {
    if (installed) {
        return;
    }
    installed = true;
    const util = require('util');
    for (const [method, level] of [['log', 'info'], ['info', 'info'], ['warn', 'warn'], ['error', 'error']]) {
        const original = console[method].bind(console);
        console[method] = (...args) => {
            try {
                push(level, util.format(...args));
            } catch (e) {
                // Never let logging break the server.
            }
            original(...args);
        };
    }
}

/**
 * Forwards a forked child's stdout/stderr to this process' console streams and into the buffer.
 * The child must be forked with {silent: true}.
 */
function pipeChild(proc) {
    for (const [stream, target, level] of [[proc.stdout, process.stdout, 'info'], [proc.stderr, process.stderr, 'error']]) {
        if (!stream) {
            continue;
        }
        let partial = '';
        stream.setEncoding('utf8');
        stream.on('data', chunk => {
            target.write(chunk);
            partial += chunk;
            const split = partial.split(/\r?\n/);
            partial = split.pop();
            for (const line of split) {
                push(level, line);
            }
        });
        stream.on('end', () => {
            if (partial) {
                push(level, partial);
                partial = '';
            }
        });
    }
}

function getSince(since = 0, limit = 1500) {
    const n = Math.max(1, Math.min(MAX_LINES, limit));
    let out = lines.filter(l => l.id > since);
    if (out.length > n) {
        out = out.slice(out.length - n);
    }
    return {lines: out, last: nextId - 1};
}

module.exports = {install, push, pipeChild, getSince};
