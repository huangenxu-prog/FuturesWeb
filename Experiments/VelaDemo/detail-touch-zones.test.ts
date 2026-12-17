import { describe, it, expect, vi, afterEach } from 'vitest';
import { InputController, type InputControllerDeps } from '../src/renderers/native/core/InputController';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';

function harness(enabled = true) {
    const cs = new CoordinateSystem();
    cs.setSize(300, 300, 1);
    cs.setBars([1000, 2000, 3000, 4000, 5000]);
    cs.setViewport({ barSpacing: 10, rightOffset: 2 });
    const deps = {
        getCoords: () => cs, apply: vi.fn(), zoomTo: vi.fn(), fling: vi.fn(),
        onPointerMove: vi.fn(), onClick: vi.fn(), onAxisLongPress: vi.fn(), beginPriceScale: vi.fn(),
        priceScaleBy: vi.fn(), beginPricePan: () => false, pricePanBy: vi.fn(),
        resetPriceScale: vi.fn(), dataDblClick: vi.fn(),
        paneSeparatorAt: (y: number, hit = 4) => Math.abs(y - 180) <= hit,
        beginPaneResize: vi.fn(), paneResizeBy: vi.fn(), endPaneResize: vi.fn(),
        resetPaneSize: vi.fn(), resetView: vi.fn(),
        qihuiDetailGestures: () => enabled,
        qihuiPage: vi.fn(),
    } satisfies InputControllerDeps;
    const handlers = new Map<string, (e: unknown) => void>();
    const el = {
        addEventListener: (t: string, f: (e: unknown) => void) => handlers.set(t, f),
        removeEventListener: () => {}, getBoundingClientRect: () => ({left: 0, top: 0}),
        style: { setProperty() {} }, setPointerCapture() {}, releasePointerCapture() {},
    };
    const ctl = new InputController(deps);
    ctl.attach(el as unknown as HTMLElement);
    function fire(t: string, x: number, y: number, stamp = 0, id = 1, pointerType = 'touch') {
        handlers.get(t)?.({button: 0, pointerId: id, pointerType, clientX: x, clientY: y, timeStamp: stamp});
    }
    function swipe(x: number, y: number, dx: number, dy: number) {
        fire('pointerdown', x, y);
        fire('pointermove', x + dx / 2, y + dy / 2, 30);
        fire('pointermove', x + dx, y + dy, 60);
        fire('pointerup', x + dx, y + dy, 80);
    }
    return {ctl, deps, fire, swipe};
}
afterEach(() => vi.useRealTimers());
describe('Qihui right-axis touch-zone ownership', () => {
    it('right price axis pages both directions throughout main and study heights, never rescales', () => {
        const {deps, swipe} = harness();
        swipe(320, 80, 0, -60);
        swipe(320, 80, 0, 60);
        swipe(320, 250, 0, -60);
        swipe(320, 210, 0, 60);
        expect(deps.qihuiPage.mock.calls).toEqual([[1], [-1], [1], [-1]]);
        expect(deps.beginPriceScale).not.toHaveBeenCalled();
        expect(deps.priceScaleBy).not.toHaveBeenCalled();
        expect(deps.fling).not.toHaveBeenCalled();
    });
    it('plots restore native horizontal pan; vertical drags never page', () => {
        const {deps, swipe} = harness();
        swipe(100, 80, 100, 0);
        swipe(100, 250, 100, 0);
        expect(deps.apply.mock.calls.length).toBeGreaterThan(2);
        swipe(100, 250, 0, -70);
        swipe(100, 80, 0, 70);
        expect(deps.qihuiPage).not.toHaveBeenCalled();
    });
    it('axis accepts diagonal swipes, rejects short and horizontal swipes, works across divider', () => {
        const {deps, swipe} = harness();
        swipe(320, 180, -50, -40);
        swipe(320, 180, -50, 40);
        swipe(320, 180, -51, 40);
        swipe(320, 100, -100, 0);
        swipe(320, 100, 0, 39);
        expect(deps.qihuiPage.mock.calls).toEqual([[1], [-1]]);
        expect(deps.beginPaneResize).not.toHaveBeenCalled();
        expect(deps.priceScaleBy).not.toHaveBeenCalled();
    });
    it('divider drags immediately within 12px, without paging or long hold', () => {
        const {deps, fire} = harness();
        fire('pointerdown', 100, 190);
        expect(deps.beginPaneResize).toHaveBeenCalledWith(190, 12);
        fire('pointermove', 100, 230, 30);
        expect(deps.paneResizeBy).toHaveBeenCalledWith(40);
        fire('pointerup', 100, 230, 60);
        expect(deps.endPaneResize).toHaveBeenCalledTimes(1);
        expect(deps.qihuiPage).not.toHaveBeenCalled();
    });
    it('axis long press and native plot crosshair remain, cancelled and multitouch axis swipes never page', () => {
        vi.useFakeTimers();
        const {deps, fire} = harness();
        fire('pointerdown', 320, 80);
        vi.advanceTimersByTime(350);
        expect(deps.onAxisLongPress).toHaveBeenCalledWith('price',320,80);
        fire('pointerup', 320, 80, 400);
        fire('pointerdown', 100, 250, 500);
        vi.advanceTimersByTime(350);
        expect(deps.onPointerMove).toHaveBeenCalledWith(100,250);
        fire('pointerup', 100, 250, 900);
        fire('pointerdown', 320, 80, 1000);
        fire('pointermove', 320, 150, 1030);
        fire('pointercancel', 320, 150, 1050);
        fire('pointerdown', 320, 80, 1100);
        fire('pointermove', 320, 140, 1120);
        fire('pointerdown', 280, 80, 1140, 2);
        fire('pointerup', 280, 80, 1160, 2);
        fire('pointerup', 320, 150, 1180);
        expect(deps.qihuiPage).not.toHaveBeenCalled();
        expect(deps.priceScaleBy).not.toHaveBeenCalled();
    });
    it('disabled detail mode keeps native axis scale; disabled resize never grabs separator', () => {
        const normal = harness(false);
        normal.swipe(320, 80, 0, 70);
        expect(normal.deps.priceScaleBy).toHaveBeenCalled();
        expect(normal.deps.qihuiPage).not.toHaveBeenCalled();
        const {ctl, deps, fire} = harness();
        ctl.paneResize = false;
        fire('pointerdown', 100, 190);
        fire('pointermove', 100, 230, 30);
        fire('pointerup', 100, 230, 60);
        expect(deps.beginPaneResize).not.toHaveBeenCalled();
        expect(deps.qihuiPage).not.toHaveBeenCalled();
    });
});
