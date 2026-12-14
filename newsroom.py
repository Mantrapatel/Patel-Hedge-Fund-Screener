"""Collect only first-party article links and feed dates, keyed by SEC issuer."""
import re
import subprocess
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit

# CIK, current listings, publisher feed, accepted article locations
FEEDS = {
    '320193': (['AAPL'], 'https://www.apple.com/newsroom/rss-feed.rss',
               ['www.apple.com/newsroom/']),
    '789019': (['MSFT'], 'https://blogs.microsoft.com/feed/',
               ['blogs.microsoft.com/blog/']),
    '1045810': (['NVDA'], 'https://nvidianews.nvidia.com/releases.xml',
                ['nvidianews.nvidia.com/news/', 'blogs.nvidia.com/blog/']),
    '1018724': (['AMZN'], 'https://www.aboutamazon.com/rss/feed.rss',
                ['www.aboutamazon.com/news/']),
    '1326801': (['META'], 'https://about.fb.com/news/feed/',
                ['about.fb.com/news/']),
    '1652044': (['GOOG', 'GOOGL'], 'https://blog.google/rss/',
                ['blog.google/']),
}


def articles(raw, locations, now):
    if b'<!DOCTYPE' in raw.upper() or b'\0' in raw:
        raise ValueError('Unsupported XML')
    root = ET.fromstring(raw)
    found = {}
    for item in root.findall('./channel/item') + root.findall('{*}entry'):
        try:
            if item.tag == 'item':
                url = item.findtext('link')
                stamp = parsedate_to_datetime(item.findtext('pubDate') or '')
            else:
                url = next((e.get('href') for e in item.findall('{*}link')
                            if e.get('rel', 'alternate') == 'alternate'), None)
                stamp = datetime.fromisoformat((item.findtext('{*}updated') or '').replace('Z', '+00:00'))
            if not url or stamp.tzinfo is None or not now-timedelta(days=14) <= stamp <= now:
                continue
            parts = urlsplit(url)
            if parts.scheme != 'https' or not any((parts.netloc+parts.path).startswith(p) for p in locations):
                continue
            if not re.fullmatch(r'/[a-zA-Z0-9_/-]{1,350}', parts.path):
                continue
            canon = 'https://' + parts.netloc + parts.path
            at = stamp.astimezone(timezone.utc).isoformat()
            found[canon] = max(found.get(canon, ''), at)
        except (TypeError, ValueError, OverflowError):
            continue
    return [dict(url=u, at=found[u]) for u in sorted(found, key=found.get, reverse=True)[:3]]


def collect(rows, now):
    for cik, (symbols, feed, locations) in FEEDS.items():
        targets = [r for r in rows if str(r['issuer']) == cik and r['symbol'] in symbols]
        if not targets:
            continue
        try:
            raw = subprocess.check_output(['curl', '-fsS', '--proto', '=https', '--max-time', '10',
                                           '--max-filesize', '3000000', feed])
            posts = articles(raw, locations, now)
        except (subprocess.CalledProcessError, ET.ParseError, ValueError, OSError):
            print('Optional newsroom unavailable', cik)
            continue
        if posts:
            for row in targets:
                row['room'] = dict(feed=feed, posts=posts)
