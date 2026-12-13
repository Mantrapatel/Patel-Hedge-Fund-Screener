"""Build the public, dependency-free screen from dated observations."""
import csv
import hashlib
import json
import math
import re
import statistics
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
ANNUAL_SHA = "8acd7632fddeb655ffdf90230e70fe2185cfc12c32d7825aff7744d47177401d"
UP = set("beats beat gains gain rises rises record growth raises surges wins upgrade upgraded rebounds profit jumps".split())
DOWN = set("miss misses falls drops cuts warns loss losses decline slumps downgrade downgraded lawsuit plunges probe".split())


def number(value):
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
        if math.isfinite(result):
            return result
    except (ValueError, TypeError, OverflowError):
        return None


def annual(row, company, cutoff):
    if not row or not company or row['Symbol'] != company['symbol']:
        return {}
    cik = row['CIK'].lstrip('0')
    if not cik or cik != str(company['cik']).lstrip('0'):
        return {}
    try:
        end = date.fromisoformat(row['Fiscal Year End'])
        filed = date.fromisoformat(row['10-K Filed'])
    except (ValueError, TypeError):
        return {}
    if not end <= filed <= cutoff:
        return {}
    revenue = number(row['Revenue'])
    income = number(row['Net Income'])
    cash = number(row['Operating Cash Flow'])
    margin = 100 * income / revenue if income is not None and revenue and revenue > 0 else None
    return dict(end=end.isoformat(), filed=filed.isoformat(), cik=cik, revenue=revenue,
                profit=income, cash=cash, margin=margin, eps=number(row['EPS Diluted']),
                assets=number(row['Total Assets']), revenueTag=row['Revenue Tag'],
                incomeTag=row['Net Income Tag'])


def quant(points, cutoff):
    bars = []
    for point in points:
        close = number(point.get('close'))
        if close is None or close <= 0:
            return {}
        try:
            day = date.fromisoformat(point['at'][:10])
        except (TypeError, ValueError, KeyError):
            return {}
        if day >= cutoff or (bars and day.isoformat() <= bars[-1][0]):
            return {}
        bars.append([day.isoformat(), close])
    if len(bars) < 5:
        return {}
    prices = [p for _, p in bars]
    sma = statistics.mean(prices[-5:])
    result = dict(bars=bars, close=prices[-1], gap=100 * (prices[-1]/sma - 1),
                  sma=sma, move=100 * (prices[-1]/prices[-5] - 1))
    if len(prices) >= 11:
        window = prices[-11:]
        changes = [100 * (b / a - 1) for a, b in zip(window, window[1:])]
        result.update(vol=statistics.stdev(changes),
                      draw=min(100 * (p/max(window[:i+1])-1) for i, p in enumerate(window)))
    return result


def stories(row, cutoff):
    seen = set()
    for item in row.get('sources') or []:
        if item.get('subjectConfirmed') is not True or item.get('attributionWarning'):
            continue
        url = item.get('url') or ''
        title = (item.get('observedTitle') or '').strip()
        key = ' '.join(title.casefold().split())
        published = item.get('publishedAt') or ''
        if not key or key in seen or not published or published > cutoff:
            continue
        if urlparse(url).scheme != 'https' or not urlparse(url).hostname:
            continue
        seen.add(key)
        tokens = set(re.findall('[a-z]+', key))
        pos, neg = tokens & UP, tokens & DOWN
        tone = 'Mixed' if pos and neg else 'Positive' if pos else 'Negative' if neg else 'Unclassified'
        yield dict(title=title, url=url, at=published[:10], tone=tone,
                   words=sorted(pos | neg), read=item.get('contentRead') is True)


def build():
    page = (ROOT / 'sp500.html').read_text()
    report, _ = json.JSONDecoder().raw_decode(page[page.index('{"startedAt"'):])
    cutoff = date.fromisoformat(report['completedAt'][:10])
    universe = {c['symbol']: c for c in json.loads((ROOT/'data/sp500-universe.json').read_text())}
    path = ROOT / 'data/annual.csv'
    if hashlib.sha256(path.read_bytes()).hexdigest() != ANNUAL_SHA:
        raise ValueError('Annual dataset changed. Review provenance before importing.')
    with path.open() as stream:
        facts = {}
        for record in csv.DictReader(stream):
            symbol = record['Symbol']
            if symbol in facts:
                raise ValueError('Ambiguous annual financials')
            facts[symbol] = record
    results = {}
    for item in report['rows']:
        symbol = item['symbol']
        if symbol in results:
            raise ValueError('Duplicate security')
        result = dict(symbol=symbol, name=item['name'], sector=item['sector'], news=[])
        company = item.get('company') or {}
        base = universe.get(symbol)
        if base and company.get('symbol') == symbol and company.get('key') == (base.get('company') or {}).get('key') and base['name'] == item['name']:
            result.update(annual(facts.get(symbol), base, cutoff))
            tech = item.get('technical') or {}
            if tech.get('available') and not tech.get('stale'):
                result.update(quant(tech.get('points') or [], cutoff))
                result['source'] = tech.get('source')
            result['news'] = list(stories(item, report['completedAt']))
        results[symbol] = result
    data = dict(asOf=report['completedAt'], rows=list(results.values()))
    (ROOT/'docs/screen.json').write_text(json.dumps(data, allow_nan=False, separators=(',', ':')))
    for field in ['symbol','bars','margin','cash','news','vol']:
        print(field, sum(bool(x.get(field)) for x in results.values()))


if __name__ == '__main__':
    build()
