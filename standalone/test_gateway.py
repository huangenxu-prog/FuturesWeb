"""No TqSdk login: exercise the local HTTP boundary and SDK adapter shape."""
import asyncio
import threading
from pathlib import Path
from fastapi.testclient import TestClient
from gateway import Feed, create_app, DEPTH, PERIODS
from sdk_adapter import product_for, live_wire_bars, wait_kline_ready, resolve_kline_ready
import pandas as pd

def test_http(tmp_path):
    class Fixture(Feed):
        def start(self):
            self.thread=threading.Thread()
            self.thread.start()
    feed=Fixture("fixture","fixture")
    feed.products={"DCE.p":{"id":"DCE.p","name":"棕榈油","exchange":"DCE"}}
    feed.contracts={"DCE.p2701":{"code":"DCE.p2701","month":"2701","priceTick":2,"volumeMultiple":10}}
    (tmp_path/"index.html").write_text("fixture",encoding="utf-8")
    with TestClient(create_app(feed,tmp_path),base_url="http://127.0.0.1") as client:
        assert client.get("/").status_code==200
        assert client.get("/qihui-market/v1/catalog").json()==list(feed.products.values())
        assert client.get("/qihui-market/v1/contracts",params={"product":"DCE.p"}).json()==list(feed.contracts.values())
        assert client.get("/qihui-market/v1/contracts",params={"product":"bad"}).status_code==400
        assert client.get("/v1/trade/health").status_code==404
        assert client.get("/qihui-market/v1/catalog",headers={"Host":"evil.example"}).status_code==400
        assert client.get("/qihui-market/v1/catalog",headers={"Origin":"https://evil.example"}).status_code==403

def test_wire():
    assert DEPTH==1500 and PERIODS==(300,900,1800,3600,86400)
    assert product_for("DCE.p2701")=="DCE.p"
    assert product_for("KQ.m@DCE.p") is None
    serial=pd.DataFrame([dict(datetime=0,open=float("nan"),close=float("nan"),high=float("nan"),low=float("nan"),volume=0),dict(datetime=1700000000000000000,open=10,close=12,high=13,low=9,volume=5)])
    assert live_wire_bars(serial)==({"time":1700000000,"open":10.0,"close":12.0,"high":13.0,"low":9.0,"volume":5},)

def test_ready():
    async def scenario():
        class SDK:
            ready=False
            def is_serial_ready(self,s): return self.ready
        api=SDK()
        pending={}
        task=asyncio.create_task(wait_kline_ready(api,object(),pending))
        await asyncio.sleep(0)
        assert pending and not task.done()
        api.ready=True
        resolve_kline_ready(api,pending)
        await task
        assert not pending
    asyncio.run(scenario())

def test_startup_diagnostics():
    from requests.exceptions import ProxyError, SSLError
    from gateway import startup_error, STARTUP_LABELS
    assert startup_error("connect", Exception("用户权限认证失败 (401, sensitive)")) == "AUTH_REJECTED"
    assert startup_error("connect", SSLError("sensitive")) == "TLS_FAILED"
    assert startup_error("connect", ProxyError("sensitive")) == "PROXY_FAILED"
    assert startup_error("catalog", TimeoutError("sensitive")) == "CATALOG_TIMEOUT"
    assert startup_error("catalog", RuntimeError("empty SDK catalog")) == "CATALOG_EMPTY"
    assert all("sensitive" not in msg for msg in STARTUP_LABELS.values())

def test_sync_catalog_matches_async_shape():
    from sdk_adapter import discover_sync
    calls=[]
    class SDK:
        def query_quotes(self,**kwargs):
            return ["DCE.p2701","DCE.v2705","KQ.m@DCE.p"]
        def query_symbol_info(self,symbols):
            calls.append(symbols)
            return pd.DataFrame([dict(instrument_id=s,exchange_id="DCE",expired=False,
                delivery_year=2027,delivery_month=1,price_tick=1.0,volume_multiple=10.0,
                instrument_name=s) for s in symbols])
    products,contracts=discover_sync(SDK(),batch_size=1)
    assert list(products)==["DCE.p","DCE.v"]
    assert list(contracts)==["DCE.p2701","DCE.v2705"]
    assert calls==[["DCE.p2701"],["DCE.v2705"]]
