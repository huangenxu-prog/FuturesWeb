"""Read-only SDK wire adapters extracted from Futures 39a55e6c4913faa5263afc4296ac9924a131419f; no trading, archive, or option code."""
import asyncio
import calendar
import math
import re
import time
from datetime import datetime, timezone, timedelta
from numbers import Real

EXCHANGES = ("CFFEX", "SHFE", "DCE", "CZCE", "INE", "GFEX")
EXACT_FUTURE = re.compile(r"(?:CFFEX|SHFE|DCE|CZCE|INE|GFEX)\.[A-Za-z]+[0-9]{3,4}")
CZCE_SHORT = re.compile(r"CZCE\.[A-Z]+([0-9])([0-9]{2})")
CHINA = timezone(timedelta(hours=8))

class RecoveryBackoff:
    """Immediate first recovery; pace only consecutive failures, never normal requests."""
    def __init__(self):
        self.failures = 0

    def reset(self):
        self.failures = 0

    def next_delay(self):
        self.failures += 1
        if self.failures == 1:
            return 0.0
        return min(8.0, 0.25 * 2 ** min(self.failures - 2, 5))


def product_for(symbol):
    match = re.fullmatch(r"((?:CFFEX|SHFE|DCE|CZCE|INE|GFEX)\.[A-Za-z]+)[0-9]{3,4}", symbol)
    return match.group(1) if match else None

def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

def trading_time_wire(quote):
    # [SDK原生/官方] Quote.trading_time.day/night from TqSdk 3.10.6.
    # The SDK uses hours >=24 for night intervals crossing midnight.
    schedule = getattr(quote,"trading_time",None)
    if schedule is None:
        return None
    day, night = getattr(schedule,"day",None),getattr(schedule,"night",None)
    if day is None or night is None:
        return None
    return {"day":[list(pair) for pair in day],"night":[list(pair) for pair in night]}


def trading_status_ref(api, symbol):
    # [SDK原生/官方] Public get_trading_status on the running SDK loop
    # returns an updating entity without blocking for the first status.
    # A missing entitlement never interferes with the existing quote feed.
    try:
        return api.get_trading_status(symbol)
    except Exception:
        return None


def board_row(code, quote, *, allow_identity_only=False, status=None):
    year, month = getattr(quote, "delivery_year", 0), getattr(quote, "delivery_month", 0)
    stamp = getattr(quote, "datetime", "")
    if not (finite(year) and finite(month)
            and 2000 <= year <= 2099 and 1 <= month <= 12
            and int(year) == year and int(month) == month
            and not getattr(quote, "expired", False)):
        return None
    has_stamp = isinstance(stamp, str) and bool(stamp)
    result = dict(code=code, month=f"{int(year)%100:02d}{int(month):02d}", time=stamp if has_stamp else None)
    schedule = trading_time_wire(quote)
    if schedule is not None:
        result["tradingTime"] = schedule
    state = getattr(status,"trade_status",None)
    if state:
        result["tradeStatus"] = state
    # Main identity routes historical charts even during SDK quote reset.
    # Exact quote callers retain strict validation; do not invent prices.
    if not has_stamp:
        return result if allow_identity_only else None
    fields = {"last":"last_price","settlement":"pre_settlement","opening":"open",
              "bid":"bid_price1","ask":"ask_price1","volume":"volume","interest":"open_interest",
              "previousInterest":"pre_open_interest","highest":"highest","lowest":"lowest",
              "bidVolume":"bid_volume1","askVolume":"ask_volume1"}
    for key, field in fields.items():
        value = getattr(quote, field, None)
        if finite(value):
            result[key] = float(value)
    if "last" not in result and not allow_identity_only:
        return None
    return result

def meta_row(item, allowed):
    code = getattr(item, "instrument_id", "")
    exchange = getattr(item, "exchange_id", "")
    if not isinstance(code, str) or not isinstance(exchange, str):
        return None
    if "." not in code:
        code = exchange + "." + code
    product = product_for(code)
    if code not in allowed or not product or exchange != product.split(".")[0]:
        return None
    if bool(getattr(item, "expired", True)):
        return None
    year, month = getattr(item,"delivery_year",0), getattr(item,"delivery_month",0)
    if not (finite(year) and finite(month) and 2000 <= year <= 2099
            and 1 <= month <= 12 and int(month) == month and int(year) == year):
        return None
    row = {"code": code, "month": f"{int(year)%100:02d}{int(month):02d}"}
    for field, name in (("price_tick","priceTick"),("volume_multiple","volumeMultiple")):
        value = getattr(item, field, None)
        if finite(value) and value > 0:
            row[name] = float(value)
    name = getattr(item,"instrument_name","")
    if not isinstance(name,str):
        name = ""
    name = re.sub(r"[0-9]{3,4}$","",name).strip()
    return product, row, name or product.split(".")[1]

def exact_row(symbol, quote, status=None):
    row = board_row(symbol, quote,status=status)
    if not row:
        return None
    for field,name in (("price_tick","priceTick"),("volume_multiple","volumeMultiple"),
                       ("upper_limit","upperLimit"),("lower_limit","lowerLimit"),
                       ("margin","referenceMargin"),("commission","referenceCommission")):
        value = getattr(quote,field,None)
        if finite(value) and value > 0:
            row[name] = float(value)
    for field,name in (("open_min_limit_order_volume","openMinLimitVolume"),
                       ("open_max_limit_order_volume","openMaxLimitVolume"),
                       ("min_limit_order_volume","minLimitVolume"),
                       ("max_limit_order_volume","maxLimitVolume"),
                       ("open_limit","dailyOpenLimit")):
        value = getattr(quote,field,None)
        if finite(value) and 0 < value <= 2147483647 and int(value) == value:
            row[name] = int(value)
    return row if row.get("priceTick") and row.get("volumeMultiple") else None

def catalog_codes(codes):
    allowed = {s for s in codes if product_for(s)}
    if not allowed:
        raise RuntimeError("empty SDK catalog")
    return allowed

def consume_metadata(frame, allowed, products, contracts):
    for item in frame.itertuples(index=False):
        parsed = meta_row(item,allowed)
        if parsed:
            product, row, name = parsed
            contracts[row["code"]] = row
            products.setdefault(product, {"id":product,"name":name,"exchange":product.split(".")[0]})

def completed_catalog(products, contracts):
    if not contracts:
        raise RuntimeError("incomplete SDK contract metadata")
    return dict(sorted(products.items())),dict(sorted(contracts.items()))

def discover_sync(api, batch_size=120):
    allowed = catalog_codes(api.query_quotes(ins_class="FUTURE",exchange_id=list(EXCHANGES),expired=False))
    ordered = sorted(allowed)
    products, contracts = {}, {}
    for i in range(0,len(ordered),batch_size):
        batch = ordered[i:i+batch_size]
        consume_metadata(api.query_symbol_info(batch),set(batch),products,contracts)
    return completed_catalog(products,contracts)

async def discover(api):
    allowed = catalog_codes(await api.query_quotes(ins_class="FUTURE",exchange_id=list(EXCHANGES),expired=False))
    products, contracts = {}, {}
    consume_metadata(await api.query_symbol_info(sorted(allowed)),allowed,products,contracts)
    return completed_catalog(products,contracts)

def sdk_finite(value):
    # Accept Python/numpy real numbers, not strings, booleans, or NA.
    if isinstance(value, bool) or not isinstance(value, Real):
        return False
    try:
        return math.isfinite(value)
    except (TypeError, ValueError, OverflowError):
        return False

def live_wire_bars(serial):
    """Only encode actual SDK fields; no local ID continuity or OHLC rules.

    The initialized SDK DataFrame can still have leading padding (datetime=0).
    NaN/infinite required values cannot be represented by the JSON/Swift wire.
    Historical archive verification remains separate from realtime encoding.
    """
    rows = []
    for row in serial.itertuples(index=False):
        # [用户明确授权 2026-12-15] SDK padding must not enter Vela.
        if sdk_finite(row.datetime) and row.datetime <= 0:
            continue
        if any(isinstance(v, Real) and not isinstance(v, bool) and math.isnan(v)
               for v in (row.open, row.close)):
            continue
        if not all(sdk_finite(v) for v in
                   (row.datetime, row.open, row.high, row.low, row.close, row.volume)):
            raise ValueError("unencodable_sdk_candle")
        if int(row.datetime) != row.datetime or int(row.volume) != row.volume:
            raise ValueError("unencodable_sdk_integer")
        bar = dict(time=int(row.datetime)//1_000_000_000, open=float(row.open),
                   high=float(row.high), low=float(row.low), close=float(row.close),
                   volume=int(row.volume))
        for name, source in (("openInterest", "open_oi"), ("closeInterest", "close_oi")):
            v = getattr(row, source, None)
            if sdk_finite(v) and int(v) == v:
                bar[name] = int(v)
        rows.append(bar)
    return tuple(rows)

async def wait_kline_ready(api, serial, pending):
    # [SDK原生/官方 TqSdk 3.10.6] get_kline_serial synchronous path
    # checks is_serial_ready after wait_update. The async DataFrame await
    # and all-data notification candidate both failed production acceptance.
    # Reuse the existing SDK owner's wait_update loop, including false
    # returns; no extra timer, data polling thread or row-count condition.
    if api.is_serial_ready(serial):
        return
    waiter = asyncio.get_running_loop().create_future()
    pending[waiter] = serial
    try:
        await waiter
    finally:
        pending.pop(waiter, None)


def resolve_kline_ready(api, pending):
    for waiter, serial in tuple(pending.items()):
        if waiter.done():
            pending.pop(waiter, None)
            continue
        try:
            ready = api.is_serial_ready(serial)
        except Exception as exc:
            pending.pop(waiter, None)
            waiter.set_exception(exc)
            continue
        if ready:
            pending.pop(waiter, None)
            waiter.set_result(None)

def exact_future(symbol):
    return bool(EXACT_FUTURE.fullmatch(symbol))

def czce_delivery(symbol, now=None):
    match = CZCE_SHORT.fullmatch(symbol)
    if not match:
        return None
    digit, month = map(int, match.groups())
    year = datetime.fromtimestamp(time.time() if now is None else now, CHINA).year
    years = [y for y in range(year-1, year+3) if y % 10 == digit]
    if len(years) != 1 or not 1 <= month <= 12:
        raise ValueError("unresolved_czce_delivery")
    return years[0], month

def month_end_exclusive(year, month):
    return int(datetime(year,month,calendar.monthrange(year,month)[1],
                        tzinfo=CHINA).timestamp()) + 86400

def epoch_floor(delivery):
    # A previous same-code CZCE delivery month ended ten years earlier.
    # This is an identity fence, NOT an invented one-year listing date.
    year, month = delivery
    return month_end_exclusive(year-10, month)

def epoch_frame(frame, delivery):
    if delivery is None:
        return frame, False
    floor = epoch_floor(delivery)
    # Remove only the obsolete prefix. Never silently drop invalid rows or
    # gaps in the retained current-contract suffix before SDK validation.
    start = len(frame)
    prior_cycle = False
    for i, value in enumerate(frame["datetime"]):
        if not math.isfinite(float(value)) or value <= 0:
            continue
        if value // 1_000_000_000 >= floor:
            start = i
            break
        prior_cycle = True
    return (frame if start == 0 else frame.iloc[start:]), prior_cycle

def current_live_bars(symbol, frame, convert):
    delivery = czce_delivery(symbol)
    if delivery is None:
        return convert(frame)
    retained, _ = epoch_frame(frame, delivery)
    bars = convert(retained)
    if bars and (bars[0]["time"] < epoch_floor(delivery)
                 or bars[-1]["time"] >= month_end_exclusive(*delivery)):
        return ()
    return bars
