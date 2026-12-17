#!/usr/bin/env python3
"""Temporary Vela 0.11.3 touch-anchor correction; remove when upstream ships it.

Only the active native pinch anchor follows the existing renderer's proven
logical index shift. No gesture replacement, new viewport policy, history
throttle, data change, or mouse-zoom change.
"""
import json
import subprocess
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
locked = "8368a670215bd1f1f6d3f86c24803d9c5af63456"
if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip() != locked:
    raise SystemExit("Unexpected Vela source commit; reassess/remove temporary pinch correction")
if json.loads((root / "package.json").read_text())["version"] != "0.11.3":
    raise SystemExit("Unexpected Vela version")

edits = {
    "src/renderers/native/core/InputController.ts": (
        "    /** Track both fingers: distance ratio zooms, the live midpoint pans (anchor pinned under it). */",
        """    /** Rebase the active pinch when the renderer's same-series history head moves. */
    shiftSeriesLogicalAnchor(shift: number): void {
        if (this.dragging && this.region === 'pinch') this.pinchAnchorLogical += shift;
    }

    /** Track both fingers: distance ratio zooms, the live midpoint pans (anchor pinned under it). */""",
    ),
    "src/renderers/native/NativeRenderer.ts": (
        "                this.zoomAnchorLogical += shift;\n                if (this.hoverLogical != null) this.hoverLogical += shift;",
        "                this.zoomAnchorLogical += shift;\n                this.input?.shiftSeriesLogicalAnchor(shift);\n                if (this.hoverLogical != null) this.hoverLogical += shift;",
    ),
}
for name, (before, after) in edits.items():
    path = root / name
    source = path.read_text()
    if source.count(before) != 1:
        raise SystemExit("Unexpected Vela source anchor: " + name)
    path.write_text(source.replace(before, after, 1))
