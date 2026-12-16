"""Recompute screen membership from an independently trusted daily or archive file."""
import hashlib
import json
import math
import operator
import re
import sys
from collections import defaultdict
from pathlib import Path
from datetime import date, timedelta
from market_calendar import check_schedule
from screener import quant

from verify_portfolio import compare, finite, load, require, unique_object

OPS = {"min": operator.ge, "max": operator.le, "above": operator.gt, "below": operator.lt}
BILLIONS = {"profit", "cash", "assets", "revenue"}
RANKS = {k+"Rank" for k in ("move", "vol", "margin", "gap", "draw", "cash")}
FACTORS = BILLIONS | RANKS | {"eps", "close", "gap", "move", "margin", "vol", "draw"}
SORTS = RANKS | {"symbol", "close", "gap", "move", "margin", "vol", "draw", "cash"}


def numeric(value):
    return type(value) in (int, float) and math.isfinite(value)


def validate_inputs(record, universe, daily):
    filters = record["filters"]
    allowed = {
        "sector": {row["sector"] for row in universe.values()},
        "trend": {"priced", "unpriced", "above", "below", "gain", "low"},
        "finance": {"profit", "margin", "loss", "cash"},
        "news": {"has", "posts"} if daily else {"has", "Positive", "Negative", "Mixed", "Unclassified"},
    }
    require(type(filters) is dict and set(filters) == set(allowed) | {"query"}, "Unexpected filter fields")
    require(type(filters["query"]) is str and filters["query"].strip() == filters["query"], "Invalid query")
    for key, choices in allowed.items():
        require(filters[key] in choices | {""}, "Invalid " + key)
    watch = record["watchlist"]
    if watch is not None:
        require(type(watch) is list and watch == sorted(set(watch)) and set(watch) <= universe.keys(),
                "Invalid watchlist")
    require(record["sort"] in SORTS and type(record["direction"]) is int
            and record["direction"] in (-1, 1), "Invalid ordering")
    rules = record["rules"]
    require(type(rules) is list and len(rules) <= 8, "Invalid rule count")
    for rule in rules:
        require(type(rule) is dict and set(rule) == {"key", "op", "value"} and
                rule["key"] in FACTORS and rule["op"] in OPS, "Invalid factor rule")
        text = rule["value"]
        require(type(text) is str and len(text) <= 32 and
                re.fullmatch(r"-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)", text), "Invalid threshold")
        if rule["key"] in RANKS:
            require(0 <= float(text) <= 100, "Invalid percentile")


def base_rows(universe, filters, watch, daily):
    query = filters["query"]
    exact = universe.get(query.upper())
    for row in ([exact] if exact else universe.values()):
        if query.lower() not in (row["symbol"] + " " + row["name"]).lower():
            continue
        if watch is not None and row["symbol"] not in watch:
            continue
        if filters["sector"] and filters["sector"] != row["sector"]:
            continue
        conditions = {
            "profit": ("profit", operator.gt, 0), "margin": ("margin", operator.ge, 20),
            "loss": ("profit", operator.lt, 0), "cash": ("cash", operator.gt, 0),
            "above": ("gap", operator.gt, 0), "below": ("gap", operator.lt, 0),
            "gain": ("move", operator.gt, 0), "low": ("vol", operator.lt, 2),
        }
        def accepted(option):
            if not option:
                return True
            if option in ("priced", "unpriced"):
                return bool(row.get("bars")) == (option == "priced")
            key, op, limit = conditions[option]
            return numeric(row.get(key)) and op(row[key], limit)
        if not accepted(filters["trend"]) or not accepted(filters["finance"]):
            continue
        news = filters["news"]
        if news == "has" and not row["filings" if daily else "news"]:
            continue
        if news == "posts" and not row.get("room"):
            continue
        if news not in ("", "has", "posts") and not any(n["tone"] == news for n in row["news"]):
            continue
        yield row


def evaluate(universe, base, rules, sort, direction):
    sectors = defaultdict(list)
    for row in universe.values():
        sectors[row["sector"]].append(row)

    def value(row, key):
        if key not in RANKS:
            raw = row.get(key)
            return float(raw) if numeric(raw) else None
        metric = key[:-4]
        if not row["sector"] or not numeric(row.get(metric)):
            return None
        peers = [r[metric] for r in sectors[row["sector"]]
                 if r is not row and numeric(r.get(metric))]
        if len(peers) < 5:
            return None
        points = sum(2 if v < row[metric] else int(v == row[metric]) for v in peers)
        return 50 * points / len(peers)

    steps = [dict(count=0, missing=0, invalid=False, passed=0) for _ in rules]
    groups = [dict(outside=[], unavailable=[]) for _ in rules]
    multiple = 0
    matches = []
    for row in base:
        failures = []
        for i, rule in enumerate(rules):
            key = rule["key"]
            number = value(row, key)
            if number is not None and key in BILLIONS:
                number /= 1e9
            passed = number is not None and OPS[rule["op"]](number, float(rule["value"]))
            if not failures:
                steps[i]["count"] += 1
                steps[i]["missing"] += int(number is None)
                steps[i]["passed"] += int(passed)
            if not passed:
                failures.append((i, "unavailable" if number is None else "outside"))
        if not failures:
            matches.append(row)
        elif len(failures) == 1:
            index, reason = failures[0]
            groups[index][reason].append(row["symbol"])
        else:
            multiple += 1
    for group in groups:
        for symbols in group.values():
            symbols.sort()
    matches.sort(key=lambda r: r["symbol"], reverse=sort == "symbol" and direction < 0)
    if sort != "symbol":
        def order(row):
            v = value(row, sort)
            return (v is None, direction * (v or 0))
        matches.sort(key=order)
    return dict(base=len(base), steps=steps, symbols=[r["symbol"] for r in matches],
                exclusions=dict(groups=groups, multiple=multiple) if rules else None)


def verify_indicators(row, day):
    bars = row.get("bars")
    expected = {}
    if bars is not None:
        require(isinstance(bars, list) and len(bars) >= 5 and
                all(isinstance(b, list) and len(b) == 2 and isinstance(b[0], str)
                    and numeric(b[1]) and b[1] > 0 for b in bars) and bars[-1][0] == day,
                "Invalid daily closes")
        expected = quant([dict(at=d, close=p) for d, p in bars],
                         date.fromisoformat(day) + timedelta(days=1))
        require(expected and expected["bars"] == bars, "Invalid daily series")
    for key in ("close", "sma", "gap", "move", "vol", "draw"):
        value = row.get(key)
        if key in expected:
            require(numeric(value) and abs(value - expected[key]) <= 1e-9,
                    "Invalid daily indicator " + key)
        else:
            require(value is None, "Unsupported daily indicator " + key)


def verify_sessions(rows):
    """Every priced row must end with the same observed dates as its peers."""
    sessions = []
    for row in rows:
        for offset, (day, _) in enumerate(reversed(row.get("bars") or [])):
            if offset == len(sessions):
                parsed = date.fromisoformat(day)
                require(parsed.isoformat() == day and parsed.weekday() < 5, "Invalid daily session")
                sessions.append(day)
            else:
                require(sessions[offset] == day, "Daily sessions do not align")
    check_schedule(sessions)


def verify(record, raw):
    require(type(record) is dict and record["schema"] == "psu-screen-v1", "Unknown screen format")
    require(record["sha256"] == hashlib.sha256(raw).hexdigest(), "Snapshot fingerprint differs")
    snapshot = json.loads(raw, object_pairs_hook=unique_object, parse_float=finite, parse_constant=finite)
    daily = "sources" in snapshot
    require(record["edition"] == ("daily" if daily else "screen") and record["asOf"] == snapshot["asOf"],
            "Snapshot identity differs")
    universe = {r["symbol"]: r for r in snapshot["rows"]}
    require(len(universe) == len(snapshot["rows"]) and universe, "Empty or ambiguous snapshot")
    if daily:
        for row in universe.values():
            verify_indicators(row, snapshot["asOf"])
        verify_sessions(universe.values())
    validate_inputs(record, universe, daily)
    base = list(base_rows(universe, record["filters"], record["watchlist"], daily))
    result = evaluate(universe, base, record["rules"], record["sort"], record["direction"])
    inputs = {"schema", "sha256", "asOf", "edition", "filters", "watchlist", "sort", "direction", "rules"}
    compare({k:v for k,v in record.items() if k not in inputs}, result, "screen")
    return result


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3, "Usage: verify_screen.py record.json trusted-source.json")
        report = load(sys.argv[1])
        result = verify(report, Path(sys.argv[2]).read_bytes())
        print(f"Screen verified · {report['asOf']} · {len(result['symbols'])} of {result['base']} matched")
    except (ValueError, KeyError, IndexError, TypeError, AttributeError, ArithmeticError,
            RecursionError, OSError) as exc:
        sys.exit(f"Screen rejected: {exc}")
