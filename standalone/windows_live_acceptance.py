"""Acceptance against the frozen app, using the SDK's private read-only quote path."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

def main():
    user = os.environ.pop("TQ_TEST_USER", "").strip()
    password = os.environ.pop("TQ_TEST_PASSWORD", "")
    if not user or not password or any(c in user + password for c in "\r\n"):
        raise SystemExit("QH_LIVE_TEST_SECRETS_MISSING_OR_INVALID")
    exe = str(Path(sys.argv[1]).resolve(strict=True))
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        port=s.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    upstream="/qihui-market/v1"
    local=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def endpoint(path, timeout=4):
        return local.open(base + path,timeout=timeout)
    def startup_code(log):
        data=log.read_bytes()[:512000]
        codes=re.findall(rb"\[(AUTH_REJECTED|MARKET_PERMISSION|TLS_FAILED|PROXY_FAILED|NETWORK_FAILED|SDK_TIMEOUT|CATALOG_TIMEOUT|CATALOG_EMPTY|CATALOG_FAILED|SDK_IMPORT_FAILED|SDK_CONNECT_FAILED)\]", data)
        phases=[(b"QH_CI_STDIN_READY","WAITING_FOR_CI_INPUT"),(b"QH_CI_STDIN_RECEIVED","CI_INPUT_RECEIVED"),
                ("正在认证快期账号".encode("utf-8"),"SDK_CONNECTING"),
                ("天勤已连接".encode("utf-8"),"SDK_CONNECTED_DIRECTORY_PENDING")]
        return codes[-1].decode("ascii") if codes else next((p for token,p in reversed(phases) if token in data),"LAUNCH_PREFIX_MISSING")
    with tempfile.TemporaryDirectory() as scratch:
        log=Path(scratch)/"test-private.log"
        with log.open("wb") as sink:
            proc=subprocess.Popen([exe,"--no-browser","--ci-credentials-stdin","--port",str(port)],
                stdin=subprocess.PIPE,stdout=sink,stderr=subprocess.STDOUT,env=dict(os.environ,PYTHONIOENCODING="utf-8"))
        try:
            proc.stdin.write((user+"\n"+password+"\n").encode("utf-8"))
            proc.stdin.close()
            del password
            stage="CATALOG"
            for _ in range(90):
                try:
                    with endpoint(upstream+"/catalog",2) as r:
                        products=json.load(r)
                    if products:
                        break
                except OSError:
                    if proc.poll() is not None:
                        raise RuntimeError("process exited")
                if startup_code(log) in {"AUTH_REJECTED","MARKET_PERMISSION","SDK_IMPORT_FAILED"}:
                    raise RuntimeError("SDK terminal failure")
                time.sleep(1)
            else:
                raise TimeoutError("catalog missing")
            print("QH_LIVE_AUTH_AND_CATALOG_OK",flush=True)
            stage="CONTRACTS"
            p=next((x["id"] for x in products if x["id"] in ("DCE.v","DCE.p")),None)
            if not p:
                raise RuntimeError("no eligible contract group")
            with endpoint(upstream+"/contracts?"+urllib.parse.urlencode({"product":p})) as r:
                contracts=json.load(r)
            if not contracts:
                raise RuntimeError("empty contracts")
            symbol=next((x["code"] for x in contracts if x["code"] in {"DCE.v2705","DCE.p2703"}),contracts[len(contracts)//2]["code"])
            stage="CHART"
            with endpoint("/qihui-web/") as r:
                if r.status!=200 or not r.read(1):
                    raise RuntimeError("chart page unavailable")
            print("QH_LIVE_CONTRACTS_AND_CHART_PAGE_OK",flush=True)
            stage="KLINES"
            with endpoint(upstream+"/stream/klines?"+urllib.parse.urlencode({"symbol":symbol,"period":300}),105) as r:
                seen_history=False
                deadline=time.monotonic()+115
                while time.monotonic()<deadline:
                    line=r.readline()
                    if not line:
                        break
                    if not line.startswith(b"data:"):
                        continue
                    event=json.loads(line[5:])
                    if event.get("bars"):
                        seen_history=True
                        stage="KLINE_DELTA"
                        print("QH_LIVE_HISTORICAL_KLINES_OK",flush=True)
                    elif seen_history and event.get("bar"):
                        print("QH_LIVE_KLINE_DELTA_OK",flush=True)
                        return
                if seen_history:
                    stage="KLINE_DELTA"
                raise TimeoutError("no live delta")
        except Exception:
            print("QH_LIVE_BLOCKED_"+stage+"_"+startup_code(log),flush=True)
            raise SystemExit(1) from None
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

if __name__=="__main__":
    main()
