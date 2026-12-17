#!/usr/bin/env python3
"""Minimal source patch of Vela v0.11.3 for independent candle body visibility.
Keep official data, indicators, drawing tools, renderer geometry, and price tags.
Fail closed if the reviewed upstream source anchors change.
"""
import json
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
if json.loads((ROOT / "package.json").read_text())["version"] != "0.11.3":
    raise SystemExit("Unexpected Vela package version")
EDITS = json.loads(r'''{
  "src/renderers/native/core/chartConfig.ts": [
    [
      "    bodyVisible: boolean;\n    borderVisible: boolean;",
      "    bodyVisible: boolean;\n    // Qihui: optional direction-specific body fill, preserving the global switch.\n    bodyUpVisible?: boolean;\n    bodyDownVisible?: boolean;\n    borderVisible: boolean;"
    ],
    [
      "            bodyVisible: true,\n            borderVisible: false,",
      "            bodyVisible: true,\n            bodyUpVisible: true,\n            bodyDownVisible: true,\n            borderVisible: false,"
    ],
    [
      "        bodyVisible: boolean;\n        borderVisible: boolean;",
      "        bodyVisible: boolean;\n        bodyUpVisible?: boolean;\n        bodyDownVisible?: boolean;\n        borderVisible: boolean;"
    ],
    [
      "            bodyVisible: override.bodyVisible ?? base.bodyVisible,\n            borderVisible: override.borderVisible ?? base.borderVisible,",
      "            bodyVisible: override.bodyVisible ?? base.bodyVisible,\n            bodyUpVisible: base.bodyUpVisible,\n            bodyDownVisible: base.bodyDownVisible,\n            borderVisible: override.borderVisible ?? base.borderVisible,"
    ],
    [
      "            bodyVisible: isBool(candles.bodyVisible) ? candles.bodyVisible : base.candles.bodyVisible,\n            borderVisible:",
      "            bodyVisible: isBool(candles.bodyVisible) ? candles.bodyVisible : base.candles.bodyVisible,\n            bodyUpVisible: isBool(candles.bodyUpVisible) ? candles.bodyUpVisible : (base.candles.bodyUpVisible ?? true),\n            bodyDownVisible: isBool(candles.bodyDownVisible) ? candles.bodyDownVisible : (base.candles.bodyDownVisible ?? true),\n            borderVisible:"
    ]
  ],
  "src/renderers/native/NativeRenderer.ts": [
    [
      "                bodyVisible: s.candle.bodyVisible,\n                borderVisible:",
      "                bodyVisible: s.candle.bodyVisible,\n                bodyUpVisible: s.candle.bodyUpVisible !== false,\n                bodyDownVisible: s.candle.bodyDownVisible !== false,\n                borderVisible:"
    ],
    [
      "            bodyVisible: next.candles.bodyVisible,\n            borderVisible:",
      "            bodyVisible: next.candles.bodyVisible,\n            bodyUpVisible: next.candles.bodyUpVisible,\n            bodyDownVisible: next.candles.bodyDownVisible,\n            borderVisible:"
    ]
  ],
  "src/renderers/native/backend/Canvas2dBackend.ts": [
    [
      "            if (drawBody) {\n                if (cs.bodyVisible) {",
      "            if (drawBody) {\n                const bodyVisible = cs.bodyVisible && (up ? cs.bodyUpVisible : cs.bodyDownVisible) !== false;\n                if (bodyVisible) {"
    ],
    [
      "                if (cs.borderVisible || (fading && cs.bodyVisible)) {",
      "                if (cs.borderVisible || (fading && bodyVisible)) {"
    ]
  ],
  "src/renderers/native/backend/WebGL2Backend.ts": [
    [
      "            if (drawBody) {\n                if (cs.bodyVisible) {",
      "            if (drawBody) {\n                const bodyVisible = cs.bodyVisible && (isUp ? cs.bodyUpVisible : cs.bodyDownVisible) !== false;\n                if (bodyVisible) {"
    ],
    [
      "                if (cs.borderVisible || (fading && cs.bodyVisible)) {",
      "                if (cs.borderVisible || (fading && bodyVisible)) {"
    ]
  ],
  "src/renderers/native/chrome/ChromeRenderer.ts": [
    [
      "            if (!paint.candle.bodyVisible && paint.candle.borderVisible) {",
      "            const bodyVisible = paint.candle.bodyVisible && (up ? paint.candle.bodyUpVisible : paint.candle.bodyDownVisible) !== false;\n            if (!bodyVisible && paint.candle.borderVisible) {"
    ]
  ],
  "test/native-barcolor-candles.test.ts": [
    [
      "    borderVisible?: boolean;\n    borderUpColor?: string;",
      "    borderVisible?: boolean;\n    bodyUpVisible?: boolean;\n    bodyDownVisible?: boolean;\n    borderUpColor?: string;"
    ],
    [
      "    if (opts.borderVisible !== undefined) scene.style.candle.borderVisible = opts.borderVisible;",
      "    if (opts.borderVisible !== undefined) scene.style.candle.borderVisible = opts.borderVisible;\n    if (opts.bodyUpVisible !== undefined) scene.style.candle.bodyUpVisible = opts.bodyUpVisible;\n    if (opts.bodyDownVisible !== undefined) scene.style.candle.bodyDownVisible = opts.bodyDownVisible;"
    ],
    [
      "    it('plain candle: body + wick in the direction color, no border (borders default off)', () => {",
      "    it('Qihui: independent directional body fills preserve wicks, borders and barcolor', () => {\n        const up = { time: 0, open: 100, high: 106, low: 99, close: 105 };\n        const down = { time: 0, open: 105, high: 106, low: 99, close: 100 };\n        for (const upFill of [true, false]) for (const downFill of [true, false]) {\n            for (const bar of [up, down]) {\n                const rising = bar.close >= bar.open;\n                const ops = paint({ bar, borderVisible: true, bodyUpVisible: upFill, bodyDownVisible: downFill, barColor: '#123456' });\n                expect(ops.filter(x => x.op === 'fill').length).toBe((rising ? upFill : downFill) ? 1 : 0);\n                expect(ops.filter(x => x.op === 'stroke').length).toBe(2);\n                expect(ops[0]?.style).toBe(rising ? THEME.upColor : THEME.downColor);\n                if (rising ? upFill : downFill) expect(ops.find(x => x.op === 'fill')?.style).toBe('#123456');\n            }\n        }\n    });\n    it('plain candle: body + wick in the direction color, no border (borders default off)', () => {"
    ]
  ]
}''')
for rel, changes in EDITS.items():
    path = ROOT / rel
    source = path.read_text()
    for old, new in changes:
        if source.count(old) != 1:
            raise SystemExit(f"Unexpected pinned Vela source: {rel}")
        source = source.replace(old, new, 1)
    path.write_text(source)
print("VELA_DIRECTIONAL_CANDLE_SOURCE_PATCH_OK")
