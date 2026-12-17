// Use the locked upstream renderer and input controller, not a Qihui zoom model.
import { describe, it, expect } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { InputController, type InputControllerDeps } from '../src/renderers/native/core/InputController';
import type { OHLCV } from '../src/core/model/ohlcv';

const t0 = 1_700_000_000_000;
const bar = (i: number): OHLCV => ({
    time: t0 + i * 60_000, open: 3200, high: 3205, low: 3195, close: 3201, volume: 10,
});
const series = (from: number, to: number): OHLCV[] =>
    Array.from({ length: to - from }, (_, i) => bar(from + i));

/* eslint-disable @typescript-eslint/no-explicit-any -- use real upstream internals, as native-prepend-anchor.test.ts does */
function makePinch() {
    const r = new NativeRenderer();
    const anyR = r as any;
    const cs = anyR.coords;
    cs.setSize(800, 200, 1);
    anyR.scheduler = { invalidate: () => {} };
    anyR.animator = { active: false, start: () => {}, stop: () => {} };
    anyR.introPlayed = true;
    r.setBars(series(0, 500));
    cs.setViewport({ barSpacing: 8, rightOffset: 3 });
    const input = new InputController({
        getCoords: () => cs,
        apply: (vp) => cs.setViewport(vp),
    } as InputControllerDeps);
    anyR.input = input;
    const touch = input as any;
    touch.touches.set(1, { x: 250, y: 100 });
    touch.touches.set(2, { x: 550, y: 100 });
    touch.beginPinch({ pointerId: 2 });
    const anchor = cs.xToLogical(400);
    function shrink() {
        touch.touches.set(1, { x: 325, y: 100 });
        touch.touches.set(2, { x: 475, y: 100 });
        touch.applyPinch();
    }
    return { r, cs, anchor, shrink };
}

describe('Qihui Vela active native pinch with asynchronous history', () => {
    it('control: zoom out with no history change pins the original midpoint', () => {
        const { cs, anchor, shrink } = makePinch();
        shrink();
        expect(cs.getViewport().barSpacing).toBeCloseTo(4);
        expect(cs.logicalToX(anchor)).toBeCloseTo(400, 6);
    });

    it('history prepended mid-pinch keeps the original real candle under the fingers', () => {
        const { r, cs, anchor, shrink } = makePinch();
        r.setBars(series(-400, 500), { preserveView: true });
        expect(cs.logicalToX(anchor + 400)).toBeCloseTo(400, 6);
        shrink();
        expect(cs.getViewport().barSpacing).toBeCloseTo(4);
        expect(cs.logicalToX(anchor + 400)).toBeCloseTo(400, 6);
    });

    it('head trim mid-pinch keeps the original real candle under the fingers', () => {
        const { r, cs, anchor, shrink } = makePinch();
        r.setBars(series(100, 500), { preserveView: true });
        expect(cs.logicalToX(anchor - 100)).toBeCloseTo(400, 6);
        shrink();
        expect(cs.logicalToX(anchor - 100)).toBeCloseTo(400, 6);
    });

    it('append-only does not shift the existing logical anchor', () => {
        const { r, cs, anchor, shrink } = makePinch();
        r.setBars(series(0, 501), { preserveView: true });
        shrink();
        expect(cs.logicalToX(anchor)).toBeCloseTo(400, 6);
    });
});
