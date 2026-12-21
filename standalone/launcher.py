"""Portable local runner. Credentials are entered each run and not saved."""
import argparse
import asyncio
import json
import getpass
from io import StringIO
import os
from pathlib import Path
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

import uvicorn
from gateway import Feed, create_app
from sdk_adapter import discover

def read_masked_password(read_key, stream):
    """Read Windows console input without echoing raw characters."""
    chars=[]
    stream.write("天勤密码（输入时显示 *）：")
    stream.flush()
    try:
        while True:
            ch=read_key()
            if ch in ("\r","\n"):
                return "".join(chars)
            if ch in ("\x00","\xe0"):
                read_key()
            elif ch=="\x03":
                raise KeyboardInterrupt
            elif ch=="\b":
                if chars:
                    chars.pop()
                    stream.write("\b \b")
                    stream.flush()
            elif ch.isprintable():
                chars.append(ch)
                stream.write("*")
                stream.flush()
    finally:
        stream.write("\n")
        stream.flush()

def prompt_password():
    if os.name=="nt" and sys.stdin.isatty() and sys.stderr.isatty():
        from msvcrt import getwch
        return read_masked_password(getwch,sys.stderr)
    return getpass.getpass("天勤密码（输入不回显）：")

def verify_local_startup(root, pd):
    """Smoke-test the frozen runtime through its actual loopback HTTP gateway."""
    sample="DCE.p2701"
    class QuoteFixture:
        async def query_quotes(self, *, ins_class, exchange_id, expired):
            if ins_class!="FUTURE" or "DCE" not in exchange_id or expired is not False:
                raise RuntimeError("unexpected catalog request")
            return [sample]
        async def query_symbol_info(self, symbols):
            if symbols!=[sample]:
                raise RuntimeError("unexpected symbols request")
            return pd.DataFrame([dict(instrument_id=sample, exchange_id="DCE",
                expired=False, delivery_year=2027, delivery_month=1,
                price_tick=2.0, volume_multiple=10.0, instrument_name="棕榈油2701")])
    class FeedFixture(Feed):
        def run(self):
            products, contracts = asyncio.run(discover(QuoteFixture()))
            self.send(self.directory, products, contracts)

    feed=FeedFixture("offline-test","offline-test")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        sock.listen()
        port=sock.getsockname()[1]
        server=uvicorn.Server(uvicorn.Config(create_app(feed,root),log_level="warning",timeout_graceful_shutdown=2))
        worker=threading.Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True)
        worker.start()
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        url="http://127.0.0.1:"+str(port)
        try:
            deadline=time.monotonic()+15
            while time.monotonic()<deadline:
                try:
                    with opener.open(url+"/qihui-market/v1/catalog",timeout=2) as res:
                        products=json.load(res)
                    break
                except OSError:
                    time.sleep(0.15)
            else:
                raise RuntimeError("loopback catalog startup test timed out")
            if [x["id"] for x in products]!=["DCE.p"]:
                raise RuntimeError("unexpected loopback catalog")
            with opener.open(url+"/qihui-market/v1/contracts?product=DCE.p",timeout=2) as res:
                if [x["code"] for x in json.load(res)]!=[sample]:
                    raise RuntimeError("unexpected loopback contracts")
            with opener.open(url+"/qihui-web/",timeout=2) as res:
                if res.status!=200 or not res.read(1):
                    raise RuntimeError("loopback chart page missing")
        finally:
            server.should_exit=True
            worker.join(timeout=5)
        if worker.is_alive():
            raise RuntimeError("loopback test did not stop cleanly")

def main():
    # Frozen Python on a redirected Windows console can ignore PYTHONIOENCODING.
    # Neither a diagnostic nor the SDK disclaimer may abort startup on encoding.
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure") and not stream.isatty():
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=18775)
    parser.add_argument("--no-browser",action="store_true")
    parser.add_argument("--ci-credentials-stdin",action="store_true",help=argparse.SUPPRESS)
    parser.add_argument("--web-root",type=Path)
    parser.add_argument("--self-test",action="store_true",help="Check bundled dependencies without a network or credentials")
    args=parser.parse_args()
    base=Path(getattr(sys,"_MEIPASS",Path(__file__).resolve().parent))
    root=args.web_root or base/"web"
    if not (root/"chart"/"vela.global.min.js").is_file():
        raise SystemExit("缺少网页资源：请使用完整发布包")
    if args.self_test:
        import numpy as np
        import pandas as pd
        from tqsdk import TqApi, TqAuth
        if not TqApi or not TqAuth or int(np.arange(3).sum()) != 3 or int(pd.Series([1,2]).sum()) != 3:
            raise SystemExit("Bundled dependency check failed")
        display=StringIO()
        keys=iter("qx\b\x00Kz\r")
        value=read_masked_password(lambda: next(keys),display)
        if value!="qz" or not display.getvalue().endswith("：**\b \b*\n"):
            raise SystemExit("Masked password input check failed")
        verify_local_startup(root,pd)
        print("QIHUI_LOOPBACK_CATALOG_OK",flush=True)
        print("QIHUI_WINDOWS_BUNDLE_OK",flush=True)
        print("QIHUI_MASKED_PASSWORD_OK",flush=True)
        return
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1",args.port))
        except OSError:
            raise SystemExit("本机端口已被占用，请先关闭旧实例或指定 --port")
    if args.ci_credentials_stdin:
        if sys.stdin.isatty() or not args.no_browser:
            parser.error("CI credential input requires a private stdin pipe and no browser")
        print("QH_CI_STDIN_READY",flush=True)
        username=sys.stdin.readline().strip()
        password=sys.stdin.readline().rstrip("\r\n")
    else:
        username=input("天勤账号：").strip()
        password=prompt_password()
    if not username or not password:
        raise SystemExit("账号及密码不能为空")
    if args.ci_credentials_stdin:
        print("QH_CI_STDIN_RECEIVED",flush=True)
    url="http://127.0.0.1:"+str(args.port)
    feed=Feed(username,password)
    def ready():
        print("正在连接天勤；仅监听本机。关闭此窗口即停止。",flush=True)
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        started=time.monotonic()
        warned=False
        while not feed.stop.is_set():
            try:
                with opener.open(url+"/qihui-market/v1/catalog",timeout=2) as r:
                    if r.status==200:
                        print("期汇已就绪："+url+"/qihui-web/",flush=True)
                        if not args.no_browser:
                            webbrowser.open(url+"/qihui-web/")
                        return
            except Exception:
                pass
            if feed.error in {"AUTH_REJECTED", "MARKET_PERMISSION", "SDK_IMPORT_FAILED"}:
                return
            if not warned and time.monotonic()-started>=30:
                warned=True
                print("合约目录尚未就绪。连接恢复后会自动打开网页，无需反复输密码。",flush=True)
            feed.stop.wait(1)
    threading.Thread(target=ready,daemon=True).start()
    uvicorn.run(create_app(feed,root),host="127.0.0.1",port=args.port,log_level="warning")

if __name__=="__main__":
    main()
