"""Build a dated end-of-day edition. Never overwrite the frozen research archive."""
import csv
import hashlib
import io
import json
import os
import sys
import re
import subprocess
import tempfile
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from newsroom import collect
from market_calendar import check_schedule
from screener import ROOT, annual, number, quant

PRICES = 'darkmatternet/s-and-p-500-stocks-25-years-of-data-updated-daily'
FILINGS = 'catalystedge/sec-catalyst-signals-daily'
INDEX = 'datasets/s-and-p-500-companies'
FINANCE = INDEX + '-financials'
API = 'https://www.kaggle.com/api/v1/datasets/'
TARGET = ROOT/'docs/daily.json'
NY = ZoneInfo('America/New_York')


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def fetch(url, path, limit=5_000_000):
    subprocess.run(['curl', '--fail', '--silent', '--show-error', '--location',
                    '--proto', '=https', '--retry', '2', '--max-time', '160',
                    '--max-filesize', str(limit), '--output', str(path), url], check=True)
    require(path.stat().st_size <= limit, 'Download too large')
    return path


def git_revision(repo, name, tmp):
    """Resolve the latest file change when the public REST endpoint fails."""
    path = tmp / (name + '.history')
    subprocess.run(['git', 'clone', '--quiet', '--depth=32', '--no-tags', '--no-checkout',
                    f'https://github.com/{repo}.git', str(path)], check=True, timeout=60,
                   env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})

    def git(*args):
        return subprocess.check_output(['git', '-C', str(path), *args], timeout=10,
                                       text=True).strip()

    target = 'data/' + name
    revision = git('log', '-1', '--format=%H %at', 'HEAD', '--', target)
    require(bool(revision), 'Missing file history')
    sha, timestamp = revision.split()
    boundary = path / '.git' / 'shallow'
    if boundary.exists():
        require(sha not in boundary.read_text().splitlines(), 'Incomplete file history')
    require(git('rev-parse', sha + ':' + target) == git('rev-parse', 'HEAD:' + target),
            'File revision differs from repository head')
    updated = datetime.fromtimestamp(int(timestamp), timezone.utc).isoformat().replace('+00:00', 'Z')
    return sha, updated


def reference(repo, name, tmp):
    try:
        metadata = fetch(f'https://api.github.com/repos/{repo}/commits?path=data/{name}&per_page=1',
                         tmp/(name+'.json'))
    except subprocess.CalledProcessError as error:
        if error.returncode != 22:
            raise
        print('Public revision HTTP error, checking Git history for', name)
        sha, updated = git_revision(repo, name, tmp)
    else:
        rev = json.loads(metadata.read_bytes())[0]
        sha, updated = rev['sha'], rev['commit']['author']['date']
    require(re.fullmatch('[0-9a-f]{40}', sha), 'Invalid upstream revision')
    url = f'https://raw.githubusercontent.com/{repo}/{sha}/data/{name}'
    rows = csv.DictReader(io.StringIO(fetch(url, tmp/name).read_text(encoding='utf-8-sig')))
    return unique(rows, 'Symbol'), dict(url=url, updated=updated)


def dataset(slug, license_name, tmp):
    meta = json.loads(fetch(API+'view/'+slug, tmp/(slug.split('/')[0]+'.json')).read_bytes())
    require(meta['licenseName'] == license_name, 'Source license changed')
    version = int(meta['currentVersionNumber'])
    path = fetch(API+'download/'+slug+'?datasetVersionNumber='+str(version),
                 tmp/(slug.split('/')[0]+'.zip'), 180_000_000)
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(1<<20),b''):
            digest.update(chunk)
    return path, dict(url=f'https://www.kaggle.com/datasets/{slug}/versions/{version}',
                      updated=meta['lastUpdated'], sha256=digest.hexdigest(), license=license_name)


def unique(rows, key):
    result = {}
    for row in rows:
        symbol = row[key].replace('-', '.')
        require(re.fullmatch(r'[A-Z]{1,6}(?:\.[AB])?',symbol) and symbol not in result,
                'Invalid or duplicate share class')
        result[symbol] = row
    return result


def release_time(published, now):
    require(isinstance(published, str) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z", published),
        "Invalid release time")
    release = datetime.strptime(published, "%Y-%m-%dT%H:%M:%S" +
                                (".%f" if "." in published else "") + "Z").replace(tzinfo=timezone.utc)
    require(release.tzinfo is not None and release <= now, "Invalid release time")
    return release


def prices(path, now, published):
    # A later download cannot turn an intraday observation into a closing price.
    release = release_time(published, now).astimezone(NY)
    first = (now.date()-timedelta(days=140)).isoformat().encode()
    result = defaultdict(dict)
    with zipfile.ZipFile(path) as z:
        require(z.getinfo('sp500_stocks.csv').file_size < 600_000_000, 'Excessive price input')
        with z.open('sp500_companies.csv') as f:
            companies = unique(csv.DictReader(io.TextIOWrapper(f)), 'symbol')
        with z.open('sp500_stocks.csv') as f:
            require(next(f).strip()==b'date,open,high,low,close,volume,symbol','Price schema changed')
            for line in f:
                if line[:10] < first:
                    continue
                day,op,hi,lo,cl,volume,symbol = line.decode().strip().split(',')
                d = date.fromisoformat(day)
                require(d <= now.date() and d.weekday()<5, 'Unexpected market date')
                require(d <= release.date(), "Market date after price release")
                if d == release.date() and release.hour < 16:
                    continue
                if d == now.date() and now.hour < 17:
                    continue
                key = symbol.replace('-', '.')
                if key not in companies:
                    continue
                close = number(cl)
                low, high = number(lo), number(hi)
                if not (low and high and close and 0 < low <= close <= high and (number(volume) or 0)>0):
                    continue
                require(day not in result[key], 'Repeated ticker/date')
                result[key][day] = close
    return companies, result


def filing_links(path, universe, today):
    result = defaultdict(list)
    seen = set()
    with zipfile.ZipFile(path) as z:
        require(z.getinfo('sec_catalyst_latest.csv').file_size<10_000_000,'Filing size changed')
        with z.open('sec_catalyst_latest.csv') as f:
            for row in csv.DictReader(io.TextIOWrapper(f)):
                ticker = row['ticker'].replace('-', '.')
                link = row['link']
                match = re.fullmatch(r'https://www.sec.gov/Archives/edgar/data/(\d+)/(\d{18})/(\d{10}-\d{2}-\d{6})-index.htm',link)
                if ticker not in universe or not match or match[2]!=match[3].replace('-',''):
                    continue
                if int(match[1]) != int(universe[ticker]['CIK']) or link in seen:
                    continue
                day = datetime.fromisoformat(row['updated_utc'].replace('Z','+00:00')).astimezone(NY).date()
                if 0 <= (today-day).days <= 7:
                    seen.add(link)
                    item = dict(at=day.isoformat(),url=link)
                    form = (row.get('form') or '').strip()
                    if re.fullmatch(r'[A-Z0-9][A-Z0-9 /-]{0,23}', form):
                        item['form'] = form
                    result[ticker].append(item)
    return result


def market_days(histories, universe, previous=()):
    require(480 <= len(universe) <= 530,'Universe size changed unexpectedly')
    counts=Counter(day for symbol in universe for day in histories.get(symbol, {}))
    # A thin date is still evidence of a session. Filtering it out shifts every SMA.
    days=sorted(counts)[-60:]
    require(len(days)==60, 'Need 60 common closes')
    for day in days:
        require(counts[day]>=len(universe)*.9, f'Partial market date {day}')
    for day in previous:
        require(day < days[0] or day in counts, f'Lost published market date {day}')
    check_schedule(days)
    return days


def price_gap(history, days, consecutive):
    """Describe rejected history within the same market window used for indicators."""
    require(len(days)==60 and 0 <= consecutive < 5, "Unexpected gap window")
    if consecutive:
        return dict(missing="Short consecutive history", consecutiveCloses=consecutive)
    if any(day in history for day in days):
        return dict(missing="No valid close on market date")
    return dict(missing="No valid closes in 60 sessions")


def build(companies, histories, universe, facts, events, sources, now, previous=()):
    days=market_days(histories, universe, previous)
    latest=date.fromisoformat(days[-1])
    require(0 <= (now.date()-latest).days <= 5, 'Stale price feed')
    rows=[]
    for symbol, issuer in sorted(universe.items()):
        row=dict(symbol=symbol,name=issuer['Security'],sector=issuer['GICS Sector'],news=[],
                 filings=events.get(symbol,[]),issuer=issuer['CIK'])
        rows.append(row)
        row.update(annual(facts.get(symbol),dict(symbol=symbol,cik=issuer['CIK']),now.date()))
        if companies.get(symbol,{}).get('company')!=issuer['Security']:
            row['missing']='Issuer name or ticker mismatch'
            continue
        history=histories.get(symbol,{})
        available=[]
        for d in reversed(days):
            if d not in history:
                break
            available.append(dict(at=d,close=history[d]))
        if len(available)<5:
            row.update(price_gap(history, days, len(available)))
            continue
        row.update(quant(available[::-1], latest+timedelta(days=1)))
        row['source']=sources['prices']['url']
        if any(abs(b[1]/a[1]-1)>.38 for a,b in zip(row['bars'],row['bars'][1:])):
            row['warning']='Large price discontinuity. Review corporate actions before interpreting returns.'
    require(sum('close' in r for r in rows)>=.97*len(rows), 'Insufficient matched closes')
    require(sum('filed' in r for r in rows)>=.80*len(rows), 'Insufficient matched financials')
    return dict(asOf=days[-1],sources=sources,rows=rows)


def retain_history(data, previous_bytes, revision):
    """Attach a dated reference only. Never merge prior bars into a new edition."""
    previous = json.loads(previous_bytes)
    by_symbol = unique(previous["rows"], "symbol")
    digest = hashlib.sha256(previous_bytes).hexdigest()
    for row in data["rows"]:
        old = by_symbol.get(row["symbol"])
        if row.get("bars") or not old:
            continue
        cik = str(row["issuer"]).lstrip("0")
        if not cik.isdigit() or cik != str(old["issuer"]).lstrip("0"):
            continue
        if old.get("bars"):
            if previous["asOf"] >= data["asOf"] or old["bars"][-1][0] != previous["asOf"]:
                continue
            if not old.get("source") or old["source"] != previous["sources"]["prices"]["url"]:
                continue
            ref = dict(asOf=previous["asOf"], revision=revision, sha256=digest)
        else:
            ref = old.get("priorHistory")
        if (isinstance(ref, dict) and re.fullmatch("[a-f0-9]{40}", ref.get("revision", ""))
                and re.fullmatch("[a-f0-9]{64}", ref.get("sha256", ""))
                and re.fullmatch(r"\d{4}-\d{2}-\d{2}", ref.get("asOf", ""))
                and ref["asOf"] <= previous["asOf"] and ref["asOf"] < data["asOf"]):
            row["priorHistory"] = {k: ref[k] for k in ("asOf", "revision", "sha256")}


def published_history(data, prior_bytes):
    # A working copy may contain unpublished edits. Only reference committed bytes.
    # Prefer native Apple developer tools even when Python runs under Rosetta.
    git = ["/usr/bin/arch", "-arm64", "-x86_64", "git"] if sys.platform == "darwin" else ["git"]
    revision = subprocess.check_output(git + ["rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    committed = subprocess.check_output(git + ["show", revision + ":docs/daily.json"], cwd=ROOT)
    require(committed == prior_bytes, "Previous snapshot differs from Git revision")
    retain_history(data, committed, revision)


def refresh():
    now=datetime.now(NY)
    prior_bytes = TARGET.read_bytes() if TARGET.exists() else None
    prior = json.loads(prior_bytes) if prior_bytes else None
    previous={day for row in prior['rows'] for day,_ in row.get('bars', [])} if prior else set()
    with tempfile.TemporaryDirectory() as root:
        tmp=Path(root)
        sources={}
        universe,sources['universe']=reference(INDEX,'constituents.csv',tmp)
        facts,sources['finance']=reference(FINANCE,'constituents-financials.csv',tmp)
        path,sources['prices']=dataset(PRICES,'CC0: Public Domain',tmp)
        companies,histories=prices(path,now,sources['prices']['updated'])
        events={}
        try:
            f,info=dataset(FILINGS,'CC BY-SA 4.0',tmp)
            events=filing_links(f,universe,now.date())
            sources['filings']=info
        except (OSError,KeyError,ValueError,subprocess.CalledProcessError,zipfile.BadZipFile) as exc:
            print('Optional filing source unavailable',type(exc).__name__)
        data=build(companies,histories,universe,facts,events,sources,now,previous)
    collect(data["rows"], now)
    if prior:
        require(data['asOf']>=prior['asOf'],'Price date moved backwards')
        if data['asOf']==prior['asOf'] and all(data['sources'][k]['url']==prior['sources'][k]['url']
                for k in ('universe','prices','finance')) and not events and prior['sources'].get('filings'):
            raise ValueError('No new market data and filing feed lost')
        if any(not row.get("bars") for row in data["rows"]):
            published_history(data, prior_bytes)
    temp=TARGET.with_suffix('.tmp')
    temp.write_text(json.dumps(data,allow_nan=False,separators=(',',':')))
    os.replace(temp,TARGET)
    print(data['asOf'],len(data['rows']),{k:sum(bool(r.get(k)) for r in data['rows'])
          for k in ['bars','filed','filings','warning']})


if __name__=='__main__':
    refresh()
