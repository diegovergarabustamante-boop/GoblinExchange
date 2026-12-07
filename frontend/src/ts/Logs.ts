import {createElement as ce, querySelector as qs} from "./utils";

/**
 * "Logs" button in the bottom bar (next to the language selector) which opens a small window with
 * everything the local server and its scanner processes print, fetched from GET /api/logs.
 */

interface LogLine {
    id: number;
    t: number;
    level: 'info' | 'warn' | 'error';
    text: string;
}

type Filter = 'all' | 'auto' | 'scan' | 'errors';

const POLL_MS = 2000;
const MAX_KEPT = 5000;
const MAX_RENDERED = 1200;

const FILTERS: {key: Filter, label: string, title: string}[] = [
    {key: 'all', label: 'All', title: 'Everything the server prints'},
    {key: 'auto', label: 'Auto-scan', title: 'Automatic probe/scan decisions'},
    {key: 'scan', label: 'Scans', title: 'Scan start/finish and summaries'},
    {key: 'errors', label: 'Errors', title: 'Errors, failures and stopped cycles'},
];

const my = {
    lines: [] as LogLine[],
    last: 0,
    filter: 'all' as Filter,
    search: '',
    paused: false,
    timer: 0,
    panel: null as HTMLElement | null,
    body: null as HTMLElement | null,
    status: null as HTMLElement | null,
    button: null as HTMLButtonElement | null,
};

const pad = (n: number) => String(n).padStart(2, '0');
const formatTime = (ms: number) => {
    const d = new Date(ms);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

// Scanner child lines already start with "YYYY-MM-DD HH:MM:SS "; the viewer shows its own time column.
const stripStamp = (text: string) => text.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');

function matchesFilter(line: LogLine): boolean {
    const text = line.text;
    switch (my.filter) {
        case 'auto':
            return text.includes('[auto-scan]');
        case 'scan':
            return text.includes('[scan]') || text.includes('[auto-scan]') || text.includes('Scan finished')
                || text.includes('Scan:') || text.includes('deals:');
        case 'errors':
            return line.level !== 'info' || /error|failed|STOPPED|unknown message/i.test(text);
    }
    return true;
}

function matchesSearch(line: LogLine): boolean {
    return !my.search || line.text.toLowerCase().includes(my.search);
}

function lineClass(line: LogLine): string {
    const text = line.text;
    if (line.level === 'error' || /error|failed|STOPPED/i.test(text)) {
        return 'logs-line error';
    }
    if (line.level === 'warn') {
        return 'logs-line warn';
    }
    if (text.includes('[auto-scan]')) {
        return 'logs-line auto';
    }
    if (text.includes('[scan]')) {
        return 'logs-line scan';
    }
    return 'logs-line';
}

function render() {
    if (!my.body) {
        return;
    }
    const body = my.body;
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;

    const visible = my.lines.filter(l => matchesFilter(l) && matchesSearch(l));
    const shown = visible.slice(-MAX_RENDERED);

    const frag = document.createDocumentFragment();
    for (const line of shown) {
        const row = ce('div', {className: lineClass(line)});
        row.appendChild(ce('span', {className: 'logs-time', textContent: formatTime(line.t)}));
        row.appendChild(ce('span', {className: 'logs-text', textContent: stripStamp(line.text)}));
        frag.appendChild(row);
    }
    body.replaceChildren(frag);

    if (my.status) {
        my.status.textContent = `${shown.length} of ${my.lines.length} lines${my.paused ? ' · paused' : ''}`;
    }
    if (atBottom) {
        body.scrollTop = body.scrollHeight;
    }
}

async function poll() {
    if (my.paused) {
        return;
    }
    try {
        const response = await fetch(`/api/logs?since=${my.last}`, {cache: 'no-store'});
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const data = await response.json() as {lines: LogLine[], last: number};
        if (data.last < my.last) {
            // Server restarted: its counter went back to the start.
            my.lines = [];
            my.last = 0;
            return poll();
        }
        my.last = data.last;
        if (data.lines.length) {
            my.lines = my.lines.concat(data.lines);
            if (my.lines.length > MAX_KEPT) {
                my.lines = my.lines.slice(-MAX_KEPT);
            }
        }
        render();
    } catch (err) {
        if (my.status) {
            my.status.textContent = `Cannot reach the server (${err instanceof Error ? err.message : err})`;
        }
    }
}

function startPolling() {
    stopPolling();
    poll();
    my.timer = window.setInterval(poll, POLL_MS);
}

function stopPolling() {
    if (my.timer) {
        window.clearInterval(my.timer);
        my.timer = 0;
    }
}

const RECT_KEY = 'logsPanelRect';
const MIN_W = 420;
const MIN_H = 200;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Keeps the panel fully reachable inside the viewport (header always grabbable). */
function fitToViewport(panel: HTMLElement) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = clamp(panel.offsetWidth, Math.min(MIN_W, vw), vw);
    const height = clamp(panel.offsetHeight, Math.min(MIN_H, vh), vh);
    panel.style.width = `${width}px`;
    panel.style.height = `${height}px`;
    panel.style.left = `${clamp(panel.offsetLeft, 0, vw - width)}px`;
    panel.style.top = `${clamp(panel.offsetTop, 0, vh - height)}px`;
}

function saveRect(panel: HTMLElement) {
    try {
        localStorage.setItem(RECT_KEY, JSON.stringify({
            left: panel.offsetLeft, top: panel.offsetTop, width: panel.offsetWidth, height: panel.offsetHeight,
        }));
    } catch {
        // Storage unavailable: position just isn't remembered.
    }
}

function restoreRect(panel: HTMLElement) {
    let saved: {left: number, top: number, width: number, height: number} | null = null;
    try {
        saved = JSON.parse(localStorage.getItem(RECT_KEY) || 'null');
    } catch {
        saved = null;
    }
    if (saved && [saved.left, saved.top, saved.width, saved.height].every(Number.isFinite)) {
        panel.style.width = `${saved.width}px`;
        panel.style.height = `${saved.height}px`;
        panel.style.left = `${saved.left}px`;
        panel.style.top = `${saved.top}px`;
    } else {
        // Default: bottom-left, above the bottom bar.
        const width = Math.min(880, window.innerWidth - 24);
        const height = Math.min(Math.round(window.innerHeight * 0.6), 560);
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
        panel.style.left = '12px';
        panel.style.top = `${Math.max(0, window.innerHeight - height - 40)}px`;
    }
    fitToViewport(panel);
}

function enableDragAndResize(panel: HTMLElement, handle: HTMLElement) {
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) {
            return;
        }
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const startLeft = panel.offsetLeft;
        const startTop = panel.offsetTop;
        handle.setPointerCapture(e.pointerId);

        const onMove = (ev: PointerEvent) => {
            panel.style.left = `${clamp(startLeft + ev.clientX - startX, 0, window.innerWidth - panel.offsetWidth)}px`;
            panel.style.top = `${clamp(startTop + ev.clientY - startY, 0, window.innerHeight - panel.offsetHeight)}px`;
        };
        const onUp = (ev: PointerEvent) => {
            handle.releasePointerCapture(ev.pointerId);
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            saveRect(panel);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
    });

    // CSS `resize: both` provides the corner handle; remember the size once it settles.
    let resizeTimer = 0;
    new ResizeObserver(() => {
        if (panel.style.display === 'none') {
            return;
        }
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => saveRect(panel), 300);
    }).observe(panel);

    window.addEventListener('resize', () => {
        if (panel.style.display !== 'none') {
            fitToViewport(panel);
        }
    });
}

function setOpen(open: boolean) {
    if (!my.panel) {
        return;
    }
    my.panel.style.display = open ? '' : 'none';
    if (open) {
        restoreRect(my.panel);
    }
    my.button?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
        startPolling();
    } else {
        stopPolling();
    }
}

function buildPanel(): HTMLElement {
    const panel = ce('div', {className: 'logs-panel'});
    panel.style.display = 'none';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Server logs');

    const header = ce('div', {className: 'logs-header'});
    header.appendChild(ce('span', {className: 'logs-title', textContent: 'Server logs'}));

    const chips = ce('div', {className: 'logs-chips'});
    const chipButtons = new Map<Filter, HTMLButtonElement>();
    for (const f of FILTERS) {
        const chip = ce('button', {className: 'logs-chip', textContent: f.label, title: f.title, type: 'button'});
        chip.addEventListener('click', () => {
            my.filter = f.key;
            chipButtons.forEach((b, key) => b.toggleAttribute('data-active', key === f.key));
            render();
            if (my.body) {
                my.body.scrollTop = my.body.scrollHeight;
            }
        });
        chip.toggleAttribute('data-active', f.key === my.filter);
        chipButtons.set(f.key, chip);
        chips.appendChild(chip);
    }
    header.appendChild(chips);

    const search = ce('input', {className: 'logs-search', type: 'search', placeholder: 'Filter text…'});
    search.addEventListener('input', () => {
        my.search = search.value.trim().toLowerCase();
        render();
    });
    header.appendChild(search);

    const pause = ce('button', {className: 'logs-action', textContent: 'Pause', type: 'button'});
    pause.addEventListener('click', () => {
        my.paused = !my.paused;
        pause.textContent = my.paused ? 'Resume' : 'Pause';
        if (!my.paused) {
            poll();
        }
        render();
    });
    header.appendChild(pause);

    const copy = ce('button', {className: 'logs-action', textContent: 'Copy', type: 'button', title: 'Copy the visible lines'});
    copy.addEventListener('click', async () => {
        const text = my.lines
            .filter(l => matchesFilter(l) && matchesSearch(l))
            .slice(-MAX_RENDERED)
            .map(l => `${formatTime(l.t)} ${stripStamp(l.text)}`)
            .join('\n');
        try {
            await navigator.clipboard.writeText(text);
            copy.textContent = 'Copied';
        } catch {
            copy.textContent = 'Failed';
        }
        window.setTimeout(() => copy.textContent = 'Copy', 1500);
    });
    header.appendChild(copy);

    const clear = ce('button', {className: 'logs-action', textContent: 'Clear', type: 'button', title: 'Clears this view only; the server keeps its log'});
    clear.addEventListener('click', () => {
        my.lines = [];
        render();
    });
    header.appendChild(clear);

    const close = ce('button', {className: 'logs-action logs-close', textContent: '✕', type: 'button', title: 'Close', 'aria-label': 'Close logs'});
    close.addEventListener('click', () => setOpen(false));
    header.appendChild(close);

    panel.appendChild(header);
    enableDragAndResize(panel, header);

    my.body = ce('div', {className: 'logs-body'});
    panel.appendChild(my.body);

    my.status = ce('div', {className: 'logs-status'});
    panel.appendChild(my.status);

    return panel;
}

export function init() {
    const links = qs('.main .bottom-bar .links') as HTMLElement | null;
    if (!links || my.button) {
        return;
    }

    my.button = ce('button', {className: 'logs-button', textContent: 'Logs', type: 'button', title: 'Show what the server is doing'});
    my.button.setAttribute('aria-expanded', 'false');
    my.button.addEventListener('click', () => setOpen(my.panel?.style.display === 'none'));

    const select = links.querySelector('select.locales');
    if (select?.nextSibling) {
        links.insertBefore(my.button, select.nextSibling);
    } else {
        links.appendChild(my.button);
    }

    my.panel = buildPanel();
    document.body.appendChild(my.panel);

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && my.panel?.style.display !== 'none') {
            setOpen(false);
        }
    });
}
