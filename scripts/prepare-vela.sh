#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fetch_package() {
  local package="$1" dest="$2" tarball
  mkdir -p "$dest"
  tarball="$(npm pack "$package" --ignore-scripts --silent --pack-destination "$tmp")"
  tar -xzf "$tmp/$tarball" --strip-components=1 -C "$dest"
}
# Build the exact reviewed Vela version from its locked upstream source.
# Preserve existing appearance changes and the owner-approved temporary native pinch anchor correction.
# Remove the correction once upstream carries it; locked upstream 0.11.3.
VELA_COMMIT=8368a670215bd1f1f6d3f86c24803d9c5af63456
mkdir -p "$tmp/vela"
git -C "$tmp/vela" init -q
git -C "$tmp/vela" fetch --depth=1 https://github.com/LuxAlgo/Vela.git "$VELA_COMMIT"
git -C "$tmp/vela" checkout --detach -q FETCH_HEAD
test "$(git -C "$tmp/vela" rev-parse HEAD)" = "$VELA_COMMIT"
python3 scripts/patch-vela-directional-candles.py "$tmp/vela"
python3 scripts/patch-vela-adaptive-axis.py "$tmp/vela"
python3 scripts/patch-vela-touch-series-anchor.py "$tmp/vela"
python3 scripts/patch-vela-crosshair-readout.py "$tmp/vela"
python3 scripts/patch-vela-native-average-style.py "$tmp/vela"
python3 scripts/patch-vela-native-indicator-review.py "$tmp/vela"
python3 scripts/patch-vela-detail-touch-zones.py "$tmp/vela"
cp Experiments/VelaDemo/detail-touch-zones.test.ts "$tmp/vela/test/qihui-detail-touch-zones.test.ts"
cp Experiments/VelaDemo/native-indicator-review.test.ts "$tmp/vela/test/qihui-native-indicator-review.test.ts"
cp Experiments/VelaDemo/native-average-style.test.ts "$tmp/vela/test/qihui-native-average-style.test.ts"
cp Experiments/VelaPinchFix/native-touch-prepend.test.ts "$tmp/vela/test/qihui-touch-prepend.test.ts"
git -C "$tmp/vela" diff --check
(
  cd "$tmp/vela"
  npm ci --ignore-scripts --no-audit --no-fund
  # Build the official UI package and registry before the complete suite;
  # upstream skills tests require those generated files.
  npm run build
  npm run test
)
fetch_package '@luxalgo/vela-pinets@0.3.5' "$tmp/addon"
dest=ChartAssets/Vela
mkdir -p "$dest/licenses"
cp "$tmp/vela/dist/vela.global.min.js" "$dest/"
cp "$tmp/addon/dist/vela-pinets.global.min.js" "$dest/"
cp "$tmp/vela/LICENSE" "$dest/licenses/Vela.txt"
cp "$tmp/vela/NOTICE" "$dest/licenses/Vela-NOTICE.txt"
printf '%s\n' "Vela source commit $VELA_COMMIT (v0.11.3)" 'Modified by Qihui: directional candle body visibility in Canvas2D/WebGL2 and measured compact price-axis gutter with right-aligned ticks and chips; native active pinch anchor tracks upstream same-series history index shift; unchanged market data.' 'Source and license: https://github.com/LuxAlgo/Vela' 'Patches: scripts/patch-vela-directional-candles.py, scripts/patch-vela-adaptive-axis.py, scripts/patch-vela-touch-series-anchor.py, scripts/patch-vela-crosshair-readout.py, scripts/patch-vela-native-average-style.py, scripts/patch-vela-native-indicator-review.py, scripts/patch-vela-detail-touch-zones.py' 'Qihui cursor-layer visible series markers and selected-bar indicator readout; original price tags preserved.' > "$dest/licenses/Vela-Qihui-modifications.txt"
cp "$tmp/addon/LICENSE" "$dest/licenses/Vela-PineTS-AGPL.txt"
cp "$tmp/vela/package.json" "$dest/licenses/Vela-package.json"
cp "$tmp/addon/package.json" "$dest/licenses/Vela-PineTS-package.json"
printf '%s\n' 'PineTS is embedded in the Vela-PineTS browser bundle; AGPL-3.0.' 'https://github.com/LuxAlgo/Vela-pinets' 'https://github.com/LuxAlgo/PineTS' > "$dest/licenses/PineTS-source.txt"
node --check "$dest/bridge.js"
node --check "$dest/vela.global.min.js"
node --check "$dest/vela-pinets.global.min.js"
shasum -a 256 "$dest/"*.js > "$dest/licenses/asset-sha256.txt"
