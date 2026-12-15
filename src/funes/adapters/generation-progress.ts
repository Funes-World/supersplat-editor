import type { LogEvent, Renderer } from '@playcanvas/splat-transform';

/** The converter's own counters, scoped to one queued iframe export. */
export const createGenerationProgress = (onProgress: (message: string) => void, now = () => performance.now()) => {
    const interval = 250;
    let stage = '';
    let current = '';
    let last = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const scopes = new Map<number, string>();
    const clearTimer = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
    const flush = () => {
        clearTimer();
        if (closed || !current) return;
        last = now();
        onProgress(current);
    };
    const send = (message: string, immediate = false) => {
        if (closed) return;
        current = message;
        if (immediate || now() - last >= interval) flush();
        else if (timer === undefined) timer = setTimeout(flush, Math.max(0, interval - (now() - last)));
    };
    const describe = (event: Extract<LogEvent, { kind: 'barStart' | 'barTick' | 'barEnd' }>) => {
        const value = 'current' in event ? event.current : 0;
        const valid = Number.isFinite(event.total) && event.total > 0 && Number.isFinite(value);
        const counter = valid ? ` · ${Math.floor(Math.min(1, Math.max(0, value / event.total)) * 100)}% (${value.toLocaleString()} / ${event.total.toLocaleString()})` : '';
        return [stage, event.name + counter].filter(Boolean).join(' · ');
    };
    const renderer: Renderer = {
        handle(event) {
            if (closed) return;
            if (event.kind === 'scopeStart') {
                for (const depth of scopes.keys()) if (depth >= event.depth) scopes.delete(depth);
                const series = event.index !== undefined && event.total !== undefined ? ` ${event.index}/${event.total}` : '';
                scopes.set(event.depth, event.name + series);
                send([stage, ...scopes.values()].filter(Boolean).join(' · '), true);
            } else if (event.kind === 'scopeEnd') {
                for (const depth of scopes.keys()) if (depth >= event.depth) scopes.delete(depth);
            } else if (event.kind === 'barStart' || event.kind === 'barTick' || event.kind === 'barEnd') {
                if (event.kind === 'barEnd' && event.failed) return;
                send(describe(event), event.kind !== 'barTick');
            }
        }
    };
    return {
        renderer,
        stage(message: string) {
            clearTimer();
            scopes.clear();
            stage = message;
            send(message, true);
        },
        finish() { closed = true; clearTimer(); scopes.clear(); current = ''; }
    };
};
