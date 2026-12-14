"""Reconstruct Strategy Lab exports using a decimal cash and share ledger."""
from functools import lru_cache
import hashlib
import json
import re
import sys
from datetime import datetime, timezone, date
from decimal import Decimal as D, DecimalException
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(row, expected, where):
    for key, value in expected.items():
        actual = row[key]
        if isinstance(value, D):
            require(type(actual) in (D, int), f"{where} invalid {key}")
            same = abs(actual - value) <= max(D("1e-8"), abs(value) * D("1e-10"))
        else:
            same = type(actual) is type(value) and actual == value
        require(same, f"{where} mismatch in {key}")


@lru_cache(maxsize=1)
def archive_rows():
    archive = Path(__file__).parent / "docs" / "screen.json"
    return json.loads(archive.read_text(), parse_float=D)["rows"]


def compare_source(payload, record):
    require(len(payload) <= 1000000, "CSV too large")
    if record["version"] >= 2:
        require(hashlib.sha256(payload).hexdigest() == record["csvSha256"],
                "CSV bytes differ from the imported file")
    lines = payload.decode("utf-8-sig").strip().split("\n")

    def fields(line):
        return [re.sub(r'^"([^"]*)"$', r'\1', v.strip()) for v in line.split(",")]

    keys = [k.lower() for k in fields(lines[0])]
    require(sorted(keys) == ["close", "date", "symbol"], "Incorrect CSV columns")
    require(len(lines)-1 == len(record["bars"]), "CSV row count mismatch")
    for i, (line, (day, price)) in enumerate(zip(lines[1:], record["bars"]), 2):
        values = fields(line)
        require(len(values) == 3, f"CSV row {i} malformed")
        row = dict(zip(keys, values))
        require(row["symbol"].upper() == record["symbol"], f"CSV ticker mismatch on row {i}")
        require(row["date"] == day, f"CSV date mismatch on row {i}")
        require(re.fullmatch(r"[0-9]+(?:[.][0-9]+)?", row["close"]) and
                float(row["close"]) == float(price), f"CSV close mismatch on row {i}")


def verify(record, original=None):
    require(type(record["version"]) is int and record["version"] in (1,2,3,4), "Unsupported export format")
    local = record["source"] == "local CSV"
    if record["version"] in (2,3):
        require(local and re.fullmatch("[0-9a-f]{64}",record["csvSha256"]), "Invalid CSV fingerprint")
    daily = record["version"] == 4
    if daily:
        require(not local, "Invalid daily price source")
    if record["version"] == 3:
        require(record.get("declaredPriceBasis") in ("split", "total", "unchanged"),
                "Missing or unsupported price basis")
    if original is not None:
        require(local, "CSV is only applicable to local experiments")
        compare_source(original,record)
    symbol = record["symbol"]
    require(re.fullmatch(r"[A-Z.-]+", symbol), "Invalid ticker")
    bars, settings, model = (record[k] for k in ("bars", "settings", "model"))
    require(1 <= len(bars) <= 10000, "Invalid history length")
    previous = date.min
    today = datetime.now(timezone.utc).date()
    for day, price in bars:
        parsed = date.fromisoformat(day)
        require(previous < parsed and (parsed < today or (daily and parsed == today)), "Dates must increase and precede today")
        require(type(price) in (D, int) and 0 < price <= 10**10, "Invalid price")
        previous = parsed
    if record["source"] != "local CSV":
        if daily:
            snapshot = json.loads((Path(__file__).parent / "docs/daily.json").read_text(),parse_float=D)
            require(snapshot["asOf"] == record["asOf"] == bars[-1][0],
                    "Use the repository revision matching the exported price date")
            rows = [r for r in snapshot["rows"] if r["issuer"] == record["issuer"]]
        else:
            rows = archive_rows()
        matches = [r for r in rows if r["symbol"] == symbol]
        require(len(matches) == 1 and matches[0].get("source") == record["source"]
                and matches[0].get("bars") == bars, "Archive identity or history mismatch")
    period, bps, rule, tail = (settings[k] for k in ("period", "bps", "rule", "tail"))
    require(type(period) is int and 2 <= period <= 250, "Invalid period")
    require(type(bps) is int and 0 <= bps <= 500, "Invalid costs")
    require(rule in ("trend", "reversal") and tail in (1, D(".5"), D(".25")), "Invalid rule or window")
    first = period + int((len(bars) - period - 1) * (1 - tail))
    require(len(bars) - first == len(model["log"]) >= 3, "Incomplete execution log")
    retained = 1 - D(bps) / 10000
    benchmark_units = D(100) * retained / bars[first][1]
    gross_cash, units = D(100), D(0)
    peak = benchmark_peak = D(100)
    draw = benchmark_draw = D(0)
    orders = exposed = 0
    for i, row in enumerate(model["log"], start=first):
        day, price = bars[i]
        final = i == len(bars) - 1
        prior_day, prior = bars[i-1]
        mean = sum((v for _, v in bars[i-period:i]), D(0)) / period
        tolerance = max(mean, prior) * D("1e-12")
        signal = prior > mean + tolerance if rule == "trend" else prior < mean - tolerance
        action = "—"
        exposed += int(units > 0)
        if units and (final or not signal):
            gross_cash, units = units * price, D(0)
            action = "Liquidate" if final else "Exit"
        elif not units and signal and not final:
            units, gross_cash = gross_cash / price, D(0)
            action = "Enter"
        orders += int(action != "—")
        gross = gross_cash + units * price
        net = gross * retained**orders
        hold = benchmark_units * price * (retained if final else 1)
        peak, benchmark_peak = max(net, peak), max(hold, benchmark_peak)
        draw = min(draw, 100 * (net / peak - 1))
        benchmark_draw = min(benchmark_draw, 100 * (hold / benchmark_peak - 1))
        check(row, dict(date=day, close=D(price), invested=bool(units), action=action,
                        net=net, gross=gross, hold=hold, decision=None if final else prior_day,
                        average=None if final else mean, signalClose=None if final else D(prior)), day)
    check(model, dict(net=net-100, gross=gross-100, hold=hold-100, trades=orders,
                      drawdown=draw, holdDrawdown=benchmark_draw, drag=gross-net,
                      exposure=D(100)*exposed/(len(model["log"])-1)), "Summary")
    scope = "daily edition matched" if daily else "archive matched"
    if local:
        scope = "math only, ticker and source unverified"
        if original is not None:
            scope = "original CSV matched" if record["version"] >= 2 else "legacy CSV rows matched, no fingerprint"
        scope += (" · user-declared price basis " + record["declaredPriceBasis"]
                  if record["version"] == 3 else " · price basis unknown")
    return f"{symbol} · {scope} · {len(model['log'])} closes and {orders} orders"


if __name__ == "__main__":
    try:
        content = Path(sys.argv[1]).read_text() if len(sys.argv)>1 else sys.stdin.read()
        require(len(sys.argv)<=3,"Expected an experiment JSON and optional CSV")
        original = None
        if len(sys.argv)==3:
            with Path(sys.argv[2]).open("rb") as f:
                original = f.read(1000001)
        print(verify(json.loads(content, parse_float=D), original))
    except (ValueError, KeyError, TypeError, IndexError, DecimalException, OSError) as error:
        sys.exit(f"Verification failed — {error}")
