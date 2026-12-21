"""Portable local runner. Credentials are entered each run and not saved."""
import argparse
import getpass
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

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=18775)
    parser.add_argument("--no-browser",action="store_true")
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
        print("QIHUI_WINDOWS_BUNDLE_OK",flush=True)
        return
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1",args.port))
        except OSError:
            raise SystemExit("本机端口已被占用，请先关闭旧实例或指定 --port")
    username=input("天勤账号：").strip()
    password=getpass.getpass("天勤密码：")
    if not username or not password:
        raise SystemExit("账号及密码不能为空")
    url="http://127.0.0.1:"+str(args.port)
    feed=Feed(username,password)
    def ready():
        print("正在连接天勤；仅监听本机。关闭此窗口即停止。",flush=True)
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        end=time.monotonic()+120
        while not feed.stop.is_set() and time.monotonic()<end:
            try:
                with opener.open(url+"/qihui-market/v1/catalog",timeout=2) as r:
                    if r.status==200:
                        print("期汇已就绪："+url+"/qihui-web/",flush=True)
                        if not args.no_browser:
                            webbrowser.open(url+"/qihui-web/")
                        return
            except Exception:
                time.sleep(1)
        print("目录尚未就绪，请检查天勤账号及网络；未自动打开页面。",flush=True)
    threading.Thread(target=ready,daemon=True).start()
    uvicorn.run(create_app(feed,root),host="127.0.0.1",port=args.port,log_level="warning")

if __name__=="__main__":
    main()
