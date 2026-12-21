"""Single-user, loopback-only quote service. SDK owns all market subscriptions."""
import asyncio
import queue
import threading
import time
from bisect import bisect_left
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import RedirectResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from sdk_adapter import (discover, discover_sync, product_for, exact_row, RecoveryBackoff,
    live_wire_bars, current_live_bars, wait_kline_ready, resolve_kline_ready)

PERIODS = (300, 900, 1800, 3600, 86400)
DEPTH = 1500

def startup_error(stage, exc):
    """Never display SDK exception bodies, which can contain account data."""
    from requests.exceptions import ConnectionError, ProxyError, SSLError, Timeout
    name = type(exc).__name__
    value = str(exc)
    if stage == "connect" and value.startswith("用户权限认证失败"):
        return "AUTH_REJECTED"
    if "账户不支持查看" in value or "没有行情权限" in value:
        return "MARKET_PERMISSION"
    if isinstance(exc, SSLError):
        return "TLS_FAILED"
    if isinstance(exc, ProxyError):
        return "PROXY_FAILED"
    if isinstance(exc, (Timeout, TimeoutError)) or name == "TqTimeoutError":
        return "CATALOG_TIMEOUT" if stage == "catalog" else "SDK_TIMEOUT"
    if isinstance(exc, ConnectionError):
        return "NETWORK_FAILED"
    if isinstance(exc, ImportError):
        return "SDK_IMPORT_FAILED"
    if value in ("empty SDK catalog", "incomplete SDK contract metadata"):
        return "CATALOG_EMPTY"
    return "CATALOG_FAILED" if stage == "catalog" else "SDK_CONNECT_FAILED"


STARTUP_LABELS = {
    "AUTH_REJECTED": "天勤拒绝认证，请核对快期账号及权限（不是期货交易账号）",
    "MARKET_PERMISSION": "当前天勤账号未开通所需行情权限",
    "TLS_FAILED": "天勤连接的 HTTPS 证书验证失败",
    "PROXY_FAILED": "连接天勤时代理不可用",
    "NETWORK_FAILED": "无法连接天勤服务",
    "SDK_TIMEOUT": "等待天勤初始化行情超时",
    "CATALOG_TIMEOUT": "请求天勤合约目录超时",
    "CATALOG_EMPTY": "天勤未返回可用合约目录",
    "CATALOG_FAILED": "读取合约目录失败",
    "SDK_IMPORT_FAILED": "打包的天勤 SDK 无法加载",
    "SDK_CONNECT_FAILED": "天勤初始化失败",
}

class Feed:
    def __init__(self, username, password):
        self.username, self.password = username, password
        self.products, self.contracts = {}, {}
        self.rows, self.events = {}, {}
        self.requests = queue.SimpleQueue()
        self.stop = threading.Event()
        self.generation = 0
        self.error = None
        self.stage = "starting"

    def report_stage(self, stage, message):
        if stage != self.stage:
            self.stage = stage
            print("QH_STARTUP_"+stage.upper()+" "+message, flush=True)

    def report_failure(self, code):
        if self.error != code:
            print("天勤状态 [" + code + "]：" + STARTUP_LABELS[code], flush=True)
        self.reset(code)

    def start(self):
        self.loop = asyncio.get_running_loop()
        self.thread = threading.Thread(target=self.run, name="TqSdk", daemon=True)
        self.thread.start()

    def send(self, callback, *args):
        if not self.stop.is_set():
            self.loop.call_soon_threadsafe(callback, *args)

    def directory(self, products, contracts):
        self.products, self.contracts = products, contracts
        self.error = None

    def publish(self, key, value, tail=False):
        if tail:
            previous = self.rows.get(key)
            if not previous or previous[-1]["time"] != value["time"]:
                return
            value = (*previous[:-1], value)
        self.rows[key] = value
        old = self.events.get(key)
        self.events[key] = asyncio.Event()
        if old is not None:
            old.set()

    def reset(self, error):
        self.error = error
        self.products, self.contracts = {}, {}
        self.generation += 1
        self.rows.clear()
        for event in self.events.values():
            event.set()
        self.events.clear()

    def subscribe(self, key):
        if key not in self.events:
            self.events[key] = asyncio.Event()
            self.requests.put(key)

    def run(self):
        try:
            from tqsdk import TqApi, TqAuth, TqSim
        except Exception:
            self.send(self.report_failure, "SDK_IMPORT_FAILED")
            return
        wanted = set()
        recovery = RecoveryBackoff()
        while not self.stop.is_set():
            api = None
            tasks = {}
            stage = "connect"
            try:
                self.send(self.report_stage, "connect", "正在认证快期账号并连接行情……")
                api = TqApi(account=TqSim(), auth=TqAuth(self.username, self.password))
                pending = {}
                stage = "catalog"
                self.send(self.report_stage, "catalog", "天勤已连接，正在获取合约目录……")
                # Initial discovery uses the same synchronous public calls as the
                # proven native SDK control, on the SDK owner thread.
                products, contracts = discover_sync(api)
                self.send(self.directory, products, contracts)

                async def directory():
                    while not self.stop.is_set():
                        await asyncio.sleep(3600)
                        products, contracts = await asyncio.wait_for(discover(api), timeout=45)
                        self.send(self.directory, products, contracts)

                async def watch(key):
                    symbol, period = key
                    retry = RecoveryBackoff()
                    while not self.stop.is_set():
                        try:
                            if period == 0:
                                quote = await api.get_quote(symbol)
                                async with api.register_update_notify(quote) as changes:
                                    while True:
                                        row = exact_row(symbol, quote)
                                        if row:
                                            self.send(self.publish, key, row)
                                        await changes.recv()
                            else:
                                serial = api.get_kline_serial(symbol, duration_seconds=period, data_length=DEPTH)
                                await wait_kline_ready(api, serial, pending)
                                tail_time = None
                                async with api.register_update_notify(serial) as changes:
                                    while True:
                                        if not api.is_serial_ready(serial):
                                            self.send(self.publish, key, None)
                                            tail_time = None
                                        elif tail_time is None or api.is_changing(serial):
                                            tail = tail_time is not None and api.is_changing(serial.iloc[-1]) and not api.is_changing(serial.iloc[-1], "datetime")
                                            rows = live_wire_bars(serial.iloc[-1:]) if tail else ()
                                            if rows and rows[0]["time"] == tail_time:
                                                self.send(self.publish, key, rows[0], True)
                                            else:
                                                rows = current_live_bars(symbol, serial, live_wire_bars)
                                                self.send(self.publish, key, rows or None)
                                                tail_time = rows[-1]["time"] if rows else None
                                            retry.reset()
                                        await changes.recv()
                        except Exception as exc:
                            self.send(self.publish, key, None)
                            print("行情订阅异常:", symbol, period, type(exc).__name__, flush=True)
                            await asyncio.sleep(retry.next_delay())

                directory_task = api.create_task(directory())
                for key in wanted:
                    tasks[key] = api.create_task(watch(key))
                while not self.stop.is_set():
                    while True:
                        try:
                            key = self.requests.get_nowait()
                        except queue.Empty:
                            break
                        wanted.add(key)
                        if key not in tasks:
                            tasks[key] = api.create_task(watch(key))
                    if api.wait_update(deadline=time.time()+0.5):
                        recovery.reset()
                    resolve_kline_ready(api, pending)
                    if directory_task.done():
                        directory_task.result()
                        raise RuntimeError("catalog task ended")
            except Exception as exc:
                code = startup_error(stage, exc)
                self.send(self.report_failure, code)
                if code in {"AUTH_REJECTED", "MARKET_PERMISSION"}:
                    return
            finally:
                if api is not None:
                    try:
                        api.close()
                    except Exception:
                        pass
            self.stop.wait(recovery.next_delay())

def create_app(feed, web_root):
    @asynccontextmanager
    async def lifespan(app):
        feed.start()
        try:
            yield
        finally:
            feed.stop.set()
            await asyncio.to_thread(feed.thread.join, 5)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    prefix = "/qihui-market/v1"

    @app.middleware("http")
    async def same_origin(request, call_next):
        from fastapi.responses import JSONResponse
        origin = request.headers.get("origin")
        if origin and origin != str(request.base_url).rstrip("/"):
            return JSONResponse({"detail":"cross_origin_denied"}, status_code=403)
        return await call_next(request)

    @app.get(prefix+"/catalog")
    async def catalog():
        if not feed.products:
            raise HTTPException(503, "catalog_unavailable")
        return list(feed.products.values())

    @app.get(prefix+"/contracts")
    async def contracts(product: str):
        if product not in feed.products:
            raise HTTPException(400, "invalid_product")
        return [dict(meta, **(feed.rows.get((code,0)) or {}))
                for code,meta in feed.contracts.items() if product_for(code)==product]

    def checked(symbol):
        meta = feed.contracts.get(symbol)
        if meta is None:
            raise HTTPException(400, "invalid_contract")
        return meta["month"]

    @app.get(prefix+"/stream/quote", response_class=EventSourceResponse)
    async def quote(symbol: str):
        month=checked(symbol)
        key=(symbol,0)
        feed.subscribe(key)
        generation=feed.generation
        previous=None
        while generation==feed.generation and feed.contracts.get(symbol,{}).get("month")==month:
            event=feed.events[key]
            row=feed.rows.get(key)
            if row is None and previous is not None:
                return
            if row and row.get("month")==month and row!=previous:
                yield ServerSentEvent(data=row)
                previous=row
            await event.wait()

    @app.get(prefix+"/stream/klines", response_class=EventSourceResponse)
    async def klines(symbol: str, period: int, count: int=DEPTH, intraday: bool=False, delta: bool=True):
        month=checked(symbol)
        if period not in PERIODS or count!=DEPTH or intraday or not delta:
            raise HTTPException(400, "invalid_series")
        key=(symbol,period)
        feed.subscribe(key)
        generation=feed.generation
        previous=None
        last_time=None
        meta={"symbol":symbol,"period":period}
        while generation==feed.generation and feed.contracts.get(symbol,{}).get("month")==month:
            event=feed.events[key]
            rows=feed.rows.get(key)
            if not rows and previous is not None:
                return
            if rows and rows is not previous:
                if last_time is None:
                    yield ServerSentEvent(data=dict(meta,bars=list(rows)))
                else:
                    i=bisect_left(rows,last_time,key=lambda b:b["time"])
                    if i==len(rows) or rows[i]["time"]!=last_time:
                        return
                    for bar in rows[i:]:
                        yield ServerSentEvent(data=dict(meta,bar=bar))
                last_time=rows[-1]["time"]
                previous=rows
            await event.wait()

    @app.get("/")
    async def home():
        return RedirectResponse("/qihui-web/")

    app.mount("/qihui-web", StaticFiles(directory=Path(web_root), html=True), name="web")
    return app
