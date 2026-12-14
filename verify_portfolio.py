"""Replay an exported buy-and-hold basket against a separately trusted snapshot."""
import json
import math
import statistics
import sys
from datetime import date
from pathlib import Path


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique_object(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "Duplicate JSON field")
    return obj


def finite(token):
    number = float(token)
    require(math.isfinite(number), "Nonfinite number")
    return number


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique_object,
                      parse_constant=finite, parse_float=finite)


def compare(actual, expected, label="model"):
    """Only calculated quantities allow rounding. Field sets and indices are exact."""
    if isinstance(expected, dict):
        require(type(actual) is dict and actual.keys() == expected.keys(), f"{label} fields differ")
        for key, value in expected.items():
            compare(actual[key], value, f"{label}.{key}")
    elif isinstance(expected, list):
        require(type(actual) is list and len(actual) == len(expected), f"{label} length differs")
        for i, value in enumerate(expected):
            compare(actual[i], value, f"{label}[{i}]")
    elif type(expected) is float:
        require(type(actual) in (int, float) and math.isfinite(actual) and math.isfinite(expected)
                and math.isclose(actual, expected, rel_tol=1e-11, abs_tol=1e-10),
                f"{label} differs")
    else:
        require(type(actual) is type(expected) and actual == expected, f"{label} differs")


def drawdowns(path, parts):
    events = []
    peak = 0
    while peak < len(path) - 1:
        base = path[peak]
        tolerance = 32 * sys.float_info.epsilon * base
        stop = next((i for i in range(peak + 1, len(path))
                     if path[i] >= base - tolerance), len(path))
        if stop > peak + 1:
            low = peak
            for i in range(peak + 1, stop):
                if path[i] < path[low] - tolerance:
                    low = i
            effects = [dict(symbol=p["symbol"],
                            points=100 * ((p["values"][low] - p["values"][peak]) / base))
                       for p in parts]
            events.append(dict(peak=peak, trough=low, recovery=stop if stop < len(path) else None,
                               depth=100 * ((path[low] - base) / base), contributions=effects))
        peak = stop
    return sorted(events, key=lambda e: e["depth"])


def centered(values):
    mean = statistics.fmean(values)
    return [v - mean for v in values]


def dot(x, y):
    return math.fsum(a * b for a, b in zip(x, y))


def risk_matrix(parts, path, daily, volatility):
    if len(parts) < 2 or len(daily) < 8:
        return None
    portfolio = centered(daily)
    assets = []
    for part in parts:
        values = part["values"]
        returns = centered([100 * (b / a - 1) for a, b in zip(values, values[1:])])
        effects = centered([100 * (b - a) / previous
                            for a, b, previous in zip(values, values[1:], path)])
        contribution = (dot(effects, portfolio) / (len(daily) - 1) / volatility
                        if volatility > 1e-10 else None)
        assets.append(dict(symbol=part["symbol"], returns=returns, contribution=contribution,
                           length=math.sqrt(dot(returns, returns))))
    for asset in assets:
        asset["correlations"] = [
            None if min(asset["length"], peer["length"]) < 1e-10 else
            max(-1.0, min(1.0, dot(asset["returns"], peer["returns"]) /
                          (asset["length"] * peer["length"]))) for peer in assets
        ]
    return [dict(symbol=a["symbol"], contribution=a["contribution"],
                 correlations=a["correlations"]) for a in assets]


def replay(holdings):
    length = min(len(h["bars"]) for h in holdings)
    require(length >= 5, "Insufficient common history")
    dates = [day for day, _ in holdings[0]["bars"][-length:]]
    total = sum(h["weight"] for h in holdings)
    parts = []
    path = [0.0] * length
    for holding in holdings:
        bars = holding["bars"][-length:]
        require([day for day, _ in bars] == dates, "Misaligned trading dates")
        weight = holding["weight"] / total
        values = [100 * weight * price / bars[0][1] for _, price in bars]
        parts.append(dict(symbol=holding["symbol"], w=weight, values=values,
                          contribution=values[-1] - values[0]))
        path = [before + added for before, added in zip(path, values)]
    daily = [100 * (b / a - 1) for a, b in zip(path, path[1:])]
    volatility = statistics.stdev(daily)
    events = drawdowns(path, parts)
    return dict(dates=dates, path=path, parts=parts, volatility=volatility,
                drawdown=events[0]["depth"] if events else 0.0, episodes=events,
                change=path[-1] - 100, risk=risk_matrix(parts, path, daily, volatility))


def verify(report, trusted=None):
    require(type(report) is dict and set(report) == {"schema", "asOf", "edition", "holdings", "model"}
            and report["schema"] == "psu-portfolio-v1", "Invalid portfolio schema")
    edition = report["edition"]
    require(edition in ("screen", "daily"), "Unknown edition")
    snapshot = load(trusted if trusted is not None else Path(__file__).parent / "docs" / (edition + ".json"))
    require(snapshot["asOf"] == report["asOf"] and
            (edition == "screen") == (report["asOf"] == "2026-10-06T16:30:00.356Z"),
            "Use a trusted snapshot matching the edition and observation date")
    holdings = report["holdings"]
    require(type(holdings) is list and 1 <= len(holdings) <= 4, "Expected one to four holdings")
    seen = set()
    for h in holdings:
        require(type(h) is dict and set(h) == {"symbol", "name", "issuer", "source", "weight", "bars"},
                "Invalid holding fields")
        require(type(h["weight"]) is int and 1 <= h["weight"] <= 100, "Invalid weight")
        symbol = h["symbol"]
        require(type(symbol) is str and symbol not in seen, "Invalid or duplicate symbol")
        seen.add(symbol)
        matches = [r for r in snapshot["rows"] if r["symbol"] == symbol]
        require(len(matches) == 1, "Unknown or ambiguous symbol")
        row = matches[0]
        issuer = row.get("issuer")
        if issuer is None:
            issuer = row.get("cik")
        require(h["issuer"] == (str(issuer) if issuer is not None else "") and
                h["name"] == row["name"] and h["source"] == row["source"] and
                h["bars"] == row["bars"], f"Identity, source or prices differ for {symbol}")
        previous = date.min
        for day, price in h["bars"]:
            parsed = date.fromisoformat(day)
            require(previous < parsed and type(price) in (int, float) and math.isfinite(price)
                    and price > 0, "Invalid observation")
            previous = parsed
        if edition == "daily":
            require(h["bars"] and h["bars"][-1][0] == report["asOf"], "Stale price window")
    compare(report["model"], replay(holdings))


if __name__ == "__main__":
    try:
        require(len(sys.argv) in (2, 3), "Usage: verify_portfolio.py report.json [trusted-snapshot.json]")
        verify(load(sys.argv[1]), *sys.argv[2:])
    except (ValueError, TypeError, KeyError, IndexError, OSError, ArithmeticError, RecursionError) as error:
        sys.exit(f"Portfolio rejected: {error}")
    print("Portfolio verified")
