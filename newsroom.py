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
    '858877': (['CSCO'], 'https://blogs.cisco.com/feed',
                ['blogs.cisco.com/']),
    '51143': (['IBM'], 'https://newsroom.ibm.com/announcements?pagetemplate=rss',
                ['newsroom.ibm.com/']),
    '1108524': (['CRM'], 'https://www.salesforce.com/news/feed/?bc=HL',
                ['www.salesforce.com/news/']),
    '1744489': (['DIS'], 'https://thewaltdisneycompany.com/feed/',
                ['thewaltdisneycompany.com/news/']),
    '12927': (['BA'], 'https://boeing.mediaroom.com/news-releases-statements?pagetemplate=rss',
                ['boeing.mediaroom.com/']),
    '936468': (['LMT'], 'https://news.lockheedmartin.com/news-releases?pagetemplate=rss',
                ['news.lockheedmartin.com/']),
}


def articles(raw, locations, now):
    if b'<!DOCTYPE' in raw.upper() or b'\0' in raw:
        raise ValueError('Unsupported XML')
    root = ET.fromstring(raw)
    if root.tag == 'rss' and root.find('channel') is not None:
        items = root.findall('./channel/item')
    elif root.tag == '{http://www.w3.org/2005/Atom}feed':
        items = root.findall('{*}entry')
    else:
        raise ValueError('Unexpected feed format')
    found = {}
    valid = False
    for item in items:
        try:
            if item.tag == 'item':
                url = item.findtext('link')
                stamp = parsedate_to_datetime(item.findtext('pubDate') or '')
            else:
                url = next((e.get('href') for e in item.findall('{*}link')
                            if e.get('rel', 'alternate') == 'alternate'), None)
                stamp = datetime.fromisoformat((item.findtext('{*}updated') or '').replace('Z', '+00:00'))
            if not url or stamp.tzinfo is None or stamp > now:
                continue
            parts = urlsplit(url)
            if parts.scheme != 'https' or not any((parts.netloc+parts.path).startswith(p) for p in locations):
                continue
            if not re.fullmatch(r'/[a-zA-Z0-9_/-]{1,350}', parts.path):
                continue
            canon = 'https://' + parts.netloc + parts.path
            # Some Boeing releases use an item ID instead of a dated slug.
            if canon == 'https://boeing.mediaroom.com/news-releases-statements':
                if not re.fullmatch(r'item=[0-9]{1,12}', parts.query):
                    continue
                canon += '?' + parts.query
            valid = True
            if stamp < now - timedelta(days=14):
                continue
            at = stamp.astimezone(timezone.utc).isoformat()
            found[canon] = max(found.get(canon, ''), at)
        except (TypeError, ValueError, OverflowError):
            continue
    if items and not valid:
        raise ValueError('No verifiable entries')
    return [dict(url=u, at=found[u]) for u in sorted(found, key=found.get, reverse=True)[:3]]


def collect(rows, now):
    day = now.astimezone(timezone.utc).date().isoformat()
    for row in rows:
        row.pop('room', None)
        row.pop('roomCheck', None)
    for cik, (symbols, feed, locations) in FEEDS.items():
        targets = [r for r in rows if str(r['issuer']) == cik and r['symbol'] in symbols]
        if not targets:
            continue
        try:
            # Disney’s feed measured 3.56 MB. Store only links and dates.
            limit = '5000000' if cik == '1744489' else '3000000'
            raw = subprocess.check_output(['curl', '-fsS', '--proto', '=https', '--max-time', '10',
                                           '--max-filesize', limit, feed])
            posts = articles(raw, locations, now)
            state = 'available' if posts else 'empty'
        except (subprocess.CalledProcessError, ET.ParseError, ValueError, OSError):
            print('Optional newsroom unavailable', cik)
            posts, state = [], 'unavailable'
        for row in targets:
            row['roomCheck'] = dict(day=day, state=state)
            if posts:
                row['room'] = dict(feed=feed, posts=posts)
