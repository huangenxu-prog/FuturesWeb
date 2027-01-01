#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Owner-supplied BRT and MACD 流焰 are the fixed Web indicators.
src=Experiments/FuturesWeb
test -s "$src/brt.pine"
test -s "$src/macd.pine"
out="${WEB_OUT:-/tmp/qihui-web-dist}"
test -f ChartAssets/Vela/vela.global.min.js
test -f ChartAssets/Vela/vela-pinets.global.min.js
test -d ChartAssets/Vela/licenses
mkdir -p "$out/chart"
cp "$src/index.html" "$src/style.css" "$src/app.js" "$src/indicator-library.js" "$out/"
cp "$src/brt.pine" "$src/vzt.pine" "$src/macd.pine" "$out/"
cp ChartAssets/Vela/{bridge.js,vela.global.min.js,vela-pinets.global.min.js} "$out/chart/"
cp -R ChartAssets/Vela/licenses "$out/chart/"
cp "$src/host-adapter.js" "$out/chart/"
python3 - "$out/chart/index.html" <<'PY'
from pathlib import Path
import sys
source=Path('ChartAssets/Vela/index.html').read_text()
needle='<script src="bridge.js"></script>'
assert source.count(needle)==1
source=source.replace(needle,'<script src="host-adapter.js"></script>'+needle)
# Desktop web retains Vela's time axis; no change to App chart assets.
source=source.replace('</style>','.qihui-detail #chart{height:100%}</style>')
Path(sys.argv[1]).write_text(source)
PY
node --input-type=module --check < "$out/app.js"
node --check "$out/chart/host-adapter.js"
printf '%s\n' "$out"
