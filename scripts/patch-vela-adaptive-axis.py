#!/usr/bin/env python3
"""Qihui compact chart: adaptive shared price gutter on reviewed Vela v0.11.3."""
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
if json.loads((root / "package.json").read_text())["version"] != "0.11.3":
    raise SystemExit("Unexpected Vela package version")
path = root / "src/renderers/native/NativeRenderer.ts"
source = path.read_text()
edits = json.loads(r'''[
  [
    "import { PriceAxisTickSource } from './chrome/priceAxisTicks';",
    "import { PriceAxisTickSource } from './chrome/priceAxisTicks';\nimport { countdownText, formatCountdown } from './chrome/countdown';"
  ],
  [
    "    private rightAxisW = RIGHT_AXIS_W; // total right-gutter width (master column + merged-scale columns)",
    "    private rightAxisW = RIGHT_AXIS_W; // total right-gutter width (master column + merged-scale columns)\n    private qihuiMasterAxisW = RIGHT_AXIS_W;\n    private qihuiAxisMeasured = false;"
  ],
  [
    "        const w = RIGHT_AXIS_W + AXIS_COL_W * this.maxOwnScaleColumns();",
    "        const merged = this.maxOwnScaleColumns();\n        const w = merged === 0 && this.mountContainer?.closest('.qihui-detail')\n            ? this.qihuiMasterAxisW : RIGHT_AXIS_W + AXIS_COL_W * merged;"
  ],
  [
    "    // ── indicators ──\n\n    /**",
    "    // Qihui compact detail only. Measure the exact formatted labels using the\n    // chrome canvas font; all ordinary panes share ONE gutter. Merged own-scale\n    // columns retain upstream geometry and hit testing unchanged.\n    private measureQihuiAxisWidth(): void {\n        if (!this.mountContainer?.closest('.qihui-detail') || this.maxOwnScaleColumns() !== 0 ||\n            this.coords.barCount === 0 || this.coords.width <= 1) return;\n        const ctx = this.chromeCanvas.getContext('2d');\n        if (!ctx) return;\n        const font = `${this.scene.style.fontSize}px ${this.theme.fontFamily}`;\n        ctx.save();\n        let required = 36;\n        const measure = (text: string, major = false): void => {\n            if (!text) return;\n            ctx.font = major ? `600 ${font}` : font;\n            // Right-aligned chips have 8px internal padding and 4px outer inset.\n            required = Math.max(required, ctx.measureText(text).width + 12);\n        };\n        try {\n            for (const pane of this.scene.orderedPanes()) {\n                if (pane.collapsed || pane.bounds.height <= 0) continue;\n                const pct = percentScaleFor(this.scene, pane);\n                const height = pane.bounds.height;\n                if (this.scene.showAxisLabels) {\n                    for (const t of this.priceAxisTicks.ticksFor(this.scene, pane, this.coords)) {\n                        const y = this.coords.priceToY(t.price, pane.scale, pane.bounds);\n                        if (y >= pane.bounds.top + 6 && y <= pane.bounds.top + height - 4)\n                            measure(t.label, t.major === true);\n                    }\n                    for (const band of pane.axisBands ?? []) measure(band.label);\n                }\n                // A transient crosshair chip can overlay the plot, exactly as\n                // other floating labels do. Never reserve permanent gutter for\n                // arbitrary fractional crosshair samples that are not visible.\n                if (pane.kind === 'price') {\n                    const last = this.bars[this.bars.length - 1];\n                    if (last && this.scene.showPriceLabel) {\n                        measure(formatAxisValue(pane.scale, height, last.close, pct, this.scene.priceMintick, undefined, this.scene.format, 'lastPrice'));\n                    }\n                    if (last && this.scene.showCountdown && !this.scene.variableDuration &&\n                        countdownText(last.time, this.coords.barInterval, clockCorrection.now(), this.scene.format) !== null) {\n                        measure(formatCountdown(this.coords.barInterval, this.scene.format));\n                    }\n                }\n            }\n        } finally {\n            ctx.restore();\n        }\n        // Four-pixel buckets and a four-pixel shrink threshold avoid axis\n        // oscillation on ordinary ticks. Never shrink during a gesture/hover.\n        const fullW = this.coords.width + this.rightAxisW;\n        const next = Math.min(Math.max(1, Math.floor(fullW - 80)), Math.ceil(required / 4) * 4);\n        const first = !this.qihuiAxisMeasured;\n        this.qihuiAxisMeasured = true;\n        if (next === this.rightAxisW ||\n            (next < this.rightAxisW && ((!first && this.rightAxisW - next < 4) || this.animator.active || this.scene.crosshair))) return;\n        this.qihuiMasterAxisW = next;\n        this.rightAxisW = next;\n        this.publishGutters();\n        // The canvas bitmap dimensions have NOT changed. Update the shared\n        // coordinate transform directly instead of recursively calling syncSize.\n        this.coords.setSize(Math.max(1, fullW - next), this.coords.height, this.coords.dpr);\n        this.scene.crosshair = null;\n        this.layoutPanes();\n        this.computeScales();\n        this.stampScaleInvert();\n    }\n\n    // ── indicators ──\n\n    /**"
  ],
  [
    "        this.stampScaleInvert(); // flip axes (if inverted) before any layer reads pane.scale",
    "        this.stampScaleInvert(); // flip axes (if inverted) before any layer reads pane.scale\n        this.measureQihuiAxisWidth();"
  ]
]''')
for old, new in edits:
    if source.count(old) != 1:
        raise SystemExit("Unexpected Vela axis source anchor: " + old[:100])
    source = source.replace(old, new, 1)
path.write_text(source)

chrome_edits = json.loads(r'''{
  "src/renderers/native/chrome/axisLayout.ts": [
    [
      "export const AXIS_MASTER_W = 64;",
      "import type { SceneGraph } from '../core/SceneGraph';\n\nexport const AXIS_MASTER_W = 64;"
    ],
    [
      "export function axisColumnWidth(column: number): number {\n    return column === 0 ? AXIS_MASTER_W : AXIS_MERGED_W;\n}",
      "export function axisColumnWidth(column: number): number {\n    return column === 0 ? AXIS_MASTER_W : AXIS_MERGED_W;\n}\n\n// Qihui compact detail uses a measured shared master column. Keep the upstream\n// geometry for merged own-scale columns and for every other chart host.\nexport function qihuiRightAxisEdge(ctx: CanvasRenderingContext2D, scene: SceneGraph, dpr: number): number | null {\n    if (!ctx.canvas?.closest?.('.qihui-detail') ||\n        scene.orderedPanes().some(p => scene.ownScaleIndicatorsForPane(p.id).length > 0)) return null;\n    return ctx.canvas.width / dpr - 4;\n}\n"
    ]
  ],
  "src/renderers/native/chrome/ChromeRenderer.ts": [
    [
      "import { axisColumnX, PANE_SEPARATOR_PX } from './axisLayout';",
      "import { axisColumnX, PANE_SEPARATOR_PX, qihuiRightAxisEdge } from './axisLayout';"
    ],
    [
      "        ctx.fillStyle = this.axisTextColor;\n        ctx.textAlign = 'left';\n        const font =",
      "        ctx.fillStyle = this.axisTextColor;\n        const edge = qihuiRightAxisEdge(ctx, scene, coords.dpr);\n        const labelX = edge === null ? dataW + 6 : edge - 4;\n        ctx.textAlign = edge === null ? 'left' : 'right';\n        const font ="
    ],
    [
      "ctx.fillText(t.label, dataW + 6, y);",
      "ctx.fillText(t.label, labelX, y);"
    ],
    [
      "ctx.fillText(b.label, dataW + 6, y);",
      "ctx.fillText(b.label, labelX, y);"
    ],
    [
      "        const PAD = 8;\n        const x = dataW + 1;",
      "        const PAD = 8;\n        const edge = qihuiRightAxisEdge(ctx, scene, coords.dpr);"
    ],
    [
      "            const top = y - 8;\n            const tx = x + PAD / 2;",
      "            const top = y - 8;\n            const x = edge === null ? dataW + 1 : edge - w;\n            const tx = edge === null ? x + PAD / 2 : edge - PAD / 2;"
    ],
    [
      "            ctx.textAlign = 'left';\n            ctx.fillText(priceText, tx, top + 8);",
      "            ctx.textAlign = edge === null ? 'left' : 'right';\n            ctx.fillText(priceText, tx, top + 8);"
    ],
    [
      "        const w = ctx.measureText(text).width + PAD;\n        ctx.fillStyle = color;\n        ctx.fillRect(x, y - 8, w, 16);",
      "        const w = ctx.measureText(text).width + PAD;\n        const x = edge === null ? dataW + 1 : edge - w;\n        ctx.fillStyle = color;\n        ctx.fillRect(x, y - 8, w, 16);"
    ],
    [
      "        ctx.textAlign = 'center';\n        ctx.fillText(text, x + w / 2, y);",
      "        ctx.textAlign = edge === null ? 'center' : 'right';\n        ctx.fillText(text, edge === null ? x + w / 2 : edge - PAD / 2, y);"
    ],
    [
      "                        const x = axisColumnX(dataW, t.column) + 1;\n                        const w = ctx.measureText(t.text).width + TAG_PAD;",
      "                        const w = ctx.measureText(t.text).width + TAG_PAD;\n                        const edge = t.column === 0 ? qihuiRightAxisEdge(ctx, scene, coords.dpr) : null;\n                        const x = edge === null ? axisColumnX(dataW, t.column) + 1 : edge - w;"
    ],
    [
      "                        ctx.fillText(t.text, x + w / 2, y);",
      "                        ctx.textAlign = edge === null ? 'center' : 'right';\n                        ctx.fillText(t.text, edge === null ? x + w / 2 : edge - TAG_PAD / 2, y);\n                        ctx.textAlign = 'center';"
    ]
  ],
  "src/renderers/native/chrome/CrosshairRenderer.ts": [
    [
      "import { beginPlotFrame } from '../core/plotDirection';",
      "import { beginPlotFrame } from '../core/plotDirection';\nimport { qihuiRightAxisEdge } from './axisLayout';"
    ],
    [
      "            this.chip(ctx, dataW + 1, ch.y,",
      "            const edge = qihuiRightAxisEdge(ctx, scene, coords.dpr);\n            this.chip(ctx, edge ?? dataW + 1, ch.y,"
    ],
    [
      "                this.chip(ctx, dataW + 1, ext.y,",
      "                const edge = qihuiRightAxisEdge(ctx, scene, coords.dpr);\n                this.chip(ctx, edge ?? dataW + 1, ext.y,"
    ],
    [
      "chipBg, 'left', false, theme.background);",
      "chipBg, edge === null ? 'left' : 'right', false, theme.background);"
    ],
    [
      "align: 'left' | 'center', below = false",
      "align: 'left' | 'center' | 'right', below = false"
    ],
    [
      "const rx = align === 'left' ? x : x - w / 2;",
      "const rx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;"
    ],
    [
      "        ctx.textAlign = 'center';\n        ctx.fillText(text, rx + w / 2, ry + h / 2 + (below ? 2 : 0));",
      "        ctx.textAlign = align === 'right' ? 'right' : 'center';\n        ctx.fillText(text, align === 'right' ? x - 4 : rx + w / 2, ry + h / 2 + (below ? 2 : 0));"
    ]
  ]
}''')
for rel, changes in chrome_edits.items():
    path = root / rel
    source = path.read_text()
    for old, new in changes:
        expected = 2 if old == "chipBg, 'left', false, theme.background);" else 1
        if source.count(old) != expected:
            raise SystemExit("Unexpected Vela axis alignment anchor: " + rel + ": " + old[:100])
        source = source.replace(old, new)
    path.write_text(source.rstrip('\n') + '\n')
print("VELA_ADAPTIVE_RIGHT_ALIGNED_PRICE_AXIS_SOURCE_PATCH_OK")
