import check_market_update as updates
from market_calendar import HOLIDAYS, check_schedule
import hashlib
import csv
import subprocess
from refresh import reference, INDEX
from unittest.mock import patch
from newsroom import articles, collect
import io
import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from refresh import TARGET, NY, build, unique, filing_links, prices, PRICES, market_days
from statistics import mean


class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.fromisoformat("2026-12-15T23:00:00+00:00")
        self.prices = dict(url=updates.PRICE_URL + "8", updated="2026-12-13T23:00:00Z",
                           license=updates.LICENSE)
        self.meta = dict(ref=PRICES, licenseName=updates.LICENSE, currentVersionNumber=9,
                         lastUpdated="2026-12-15T20:30:00Z")
        self.run = dict(status="completed", conclusion="success", created_at="2026-12-15T12:00:00Z")

    def test_verify_deployment(self):
        head = "a" * 40
        deploy = dict(id=1, sha=head, ref="main", environment="github-pages")
        status = dict(state="success", environment="github-pages", environment_url=updates.SITE,
                      log_url=f"https://github.com/{updates.REPO}/actions/runs/2/job/3")
        run = dict(head_sha=head, head_branch="main", path="dynamic/pages/pages-build-deployment",
                   status="completed", conclusion="success")

        def verify(ds, states, action):
            with patch.object(updates, "github", side_effect=[dict(sha=head), ds, states, action]):
                return updates.check_head()

        self.assertEqual(verify([deploy], [status], run), head)
        for ds in [[], [dict(deploy, sha="b"*40), deploy], [dict(deploy, ref="other")]]:
            with self.assertRaises(ValueError):
                verify(ds, [status], run)
        for states in [[], [dict(status, state="pending"), status], [dict(status, environment_url="")],
                       [dict(status, log_url="https://example.com/actions/runs/2/job/3")]]:
            with self.assertRaises(ValueError):
                verify([deploy], states, run)
        for field in run:
            with self.assertRaises(ValueError):
                verify([deploy], [status], dict(run, **{field: "unexpected"}))

    def test_stale_live_snapshot_prevents_dispatch(self):
        raw = TARGET.read_bytes()
        sha = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        with patch.object(updates, "check_head", return_value="a"*40), \
             patch.object(updates, "github", return_value={"sha": sha}), \
             patch.object(updates, "fetch") as fetch, patch.object(subprocess, "run") as request:
            fetch.return_value.read_bytes.return_value = b"stale"
            with self.assertRaisesRegex(ValueError, "Live Pages snapshot"):
                updates.check(dispatch=True)
            request.assert_not_called()

    def test_skip_and_defer(self):
        def decide(**changes):
            return updates.decision(self.prices, dict(self.meta, **changes), [self.run], self.now)
        self.assertEqual(decide(), "ready")
        self.assertEqual(decide(lastUpdated="2026-12-15T22:45:00Z"), "defer")
        self.assertEqual(decide(currentVersionNumber=8, lastUpdated=self.prices["updated"]), "current")
        for invalid in [dict(currentVersionNumber=7), dict(currentVersionNumber=8),
                        dict(ref="other"), dict(licenseName="changed"),
                        dict(lastUpdated="2026-12-16T00:00:00Z"),
                        dict(lastUpdated="2026-12-12T00:00:00Z")]:
            with self.assertRaises(ValueError):
                decide(**invalid)

    def test_prevent_repeat(self):
        for change, expected in [
            (dict(status="queued"), "busy"),
            (dict(status="in_progress"), "busy"),
            (dict(conclusion="failure"), "review-failure"),
            (dict(created_at="2026-12-15T21:30:00Z"), "review-unpublished"),
        ]:
            runs = [dict(self.run, **change)]
            self.assertEqual(updates.decision(self.prices, self.meta, runs, self.now), expected)

    def test_dispatch_guard(self):
        raw = json.dumps(dict(sources=dict(prices=self.prices), asOf="2026-12-11")).encode()
        blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        records = dict(workflow_runs=[self.run])
        repo = dict(id=1494807068, private=False, default_branch="main")
        with patch.object(updates, "TARGET") as target, patch.object(updates, "fetch") as fetch, \
                patch.object(updates, "check_head", return_value="a"*40), \
                patch.object(updates, "github") as github, patch.object(updates, "datetime") as dt, \
                patch.object(updates.subprocess, "run") as run:
            dt.now.return_value = self.now
            target.read_bytes.return_value = raw
            def download(url, path):
                payload = {updates.SITE+"daily.json": raw,
                           updates.API+"view/"+PRICES: json.dumps(self.meta).encode()}
                path.write_bytes(payload[url])
                return path
            fetch.side_effect = download
            base = [dict(sha=blob), records, repo, dict(state="active")]
            github.side_effect = base[:2]
            self.assertEqual(updates.check()["state"], "ready")
            github.side_effect = base + [dict(workflow_runs=[dict(self.run, status="queued")])]
            with self.assertRaisesRegex(ValueError, "state changed"):
                updates.check(True)
            github.side_effect = [dict(sha="wrong")]
            with self.assertRaisesRegex(ValueError, "snapshot differs"):
                updates.check(True)
            run.assert_not_called()
            github.side_effect = base + [records]
            self.assertEqual(updates.check(True)["state"], "requested")
            run.assert_called_once_with(["gh", "workflow", "run", "daily-market.yml", "--repo",
                                         updates.REPO, "--ref", "main"], check=True, timeout=30)


class DailyTests(unittest.TestCase):
    def test_revision_http_fallback(self):
        denied = subprocess.CalledProcessError(22, 'curl')
        sha = 'a' * 40
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            csv_path = root / 'constituents.csv'
            csv_path.write_text('Symbol,Security\nTEST,Example\n')
            with patch('refresh.fetch', side_effect=[denied, csv_path]) as fetch, \
                    patch('refresh.subprocess.run'), \
                    patch('refresh.subprocess.check_output', side_effect=[sha+' 1609459200', 'abc', 'abc']):
                rows, source = reference(INDEX, csv_path.name, root)
                self.assertEqual(rows['TEST']['Security'], 'Example')
                self.assertEqual(source['updated'], '2021-01-01T00:00:00Z')
                self.assertEqual(source['url'], f'https://raw.githubusercontent.com/{INDEX}/{sha}/data/constituents.csv')
                self.assertEqual(fetch.call_args.args[0], source['url'])
            with patch('refresh.fetch', side_effect=denied), patch('refresh.subprocess.run'), \
                    patch('refresh.subprocess.check_output', side_effect=[sha+' 1609459200', 'abc', 'def']):
                with self.assertRaisesRegex(ValueError, 'differs'):
                    reference(INDEX, csv_path.name, root)
            boundary = root / 'constituents.csv.history' / '.git' / 'shallow'
            boundary.parent.mkdir(parents=True)
            boundary.write_text(sha+'\n')
            with patch('refresh.fetch', side_effect=denied), patch('refresh.subprocess.run'), \
                    patch('refresh.subprocess.check_output', return_value=sha+' 1609459200'):
                with self.assertRaisesRegex(ValueError, 'Incomplete'):
                    reference(INDEX, csv_path.name, root)

    def test_newsroom(self):
        now = datetime(2026, 12, 13, tzinfo=NY)
        def item(host, day):
            return (f'<item><link>https://{host}/news/a-post/?tracking=1</link>'
                    f'<pubDate>{day} Dec 2026 11:00:00 GMT</pubDate></item>')
        raw = ('<rss><channel>' + item('example.org', 10)*2 +
               item('elsewhere.example', 11) + item('example.org', 14) +
               '</channel></rss>').encode()
        posts = articles(raw, ['example.org/news/'], now)
        self.assertEqual(posts, [dict(url='https://example.org/news/a-post/',
                                     at='2026-12-10T11:00:00+00:00')])
        self.assertEqual(articles(raw, ['example.org/news/'], now+timedelta(days=20)), [])
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><updated>2026-12-10T00:00:00Z</updated><link rel="alternate" href="https://www.apple.com/newsroom/example/"/></entry></feed>'
        rows = [dict(issuer='320193',symbol='AAPL'),dict(issuer='789019',symbol='MSFT'),
                dict(issuer='789019',symbol='AAPL')]
        with patch('newsroom.subprocess.check_output',side_effect=[atom, OSError()]):
            collect(rows, now)
        self.assertEqual(len(rows[0]['room']['posts']), 1)
        self.assertNotIn('room',rows[1])
        self.assertNotIn('room',rows[2])

    def test_release_identity(self):
        path = 'boeing.mediaroom.com/news-releases-statements'
        items = ''.join(f'<item><link>https://{path}{query}</link>'
                        '<pubDate>10 Dec 2026 11:00:00 GMT</pubDate></item>'
                        for query in ['?item=123', '?item=124', '?item=invalid', ''])
        raw = ('<rss><channel>' + items + '</channel></rss>').encode()
        posts = articles(raw, ['boeing.mediaroom.com/'], datetime(2026,12,13,tzinfo=NY))
        self.assertEqual([p['url'] for p in posts],
                         ['https://' + path + '?item=' + key for key in ('123','124')])

    def test_feed_status(self):
        now = datetime(2026, 12, 13, tzinfo=NY)
        row = dict(issuer='320193', symbol='AAPL', room={'posts': ['old']})
        for result, expected in [
            (OSError('429'), 'unavailable'),
            (b'<html/>', 'unavailable'),
            (b'<rss><channel><item/></channel></rss>', 'unavailable'),
            (b'<rss><channel/></rss>', 'empty'),
        ]:
            with self.subTest(result=result), patch('newsroom.subprocess.check_output', side_effect=[result]):
                collect([row], now)
                self.assertEqual(row['roomCheck'], dict(day='2026-12-13', state=expected))
                self.assertNotIn('room', row)
        row['symbol'] = 'TEST'
        collect([row], now)
        self.assertNotIn('roomCheck', row)

    def test_release(self):
        snap = json.loads(TARGET.read_text())
        rows = snap['rows']
        self.assertEqual(len(rows), len({r['symbol'] for r in rows}))
        self.assertGreaterEqual(sum('close' in r for r in rows), .97*len(rows))
        self.assertGreaterEqual(sum('filed' in r for r in rows), .8*len(rows))
        self.assertIn(PRICES, snap['sources']['prices']['url'])
        for r in rows:
            self.assertFalse(r['news'])
            for f in r['filings']:
                self.assertIn('/data/'+str(int(r['issuer']))+'/',f['url'])
            if 'filed' in r:
                self.assertEqual(int(r['cik']), int(r['issuer']))
            if 'bars' not in r:
                self.assertNotIn('close',r)
                continue
            self.assertEqual(r['bars'][-1], [snap['asOf'],r['close']])
            self.assertEqual(r['source'],snap['sources']['prices']['url'])
            self.assertAlmostEqual(r['sma'],mean(x[1] for x in r['bars'][-5:]))
            self.assertAlmostEqual(r['move'],100*(r['close']/r['bars'][-5][1]-1))

    def test_share_classes(self):
        with self.assertRaises(ValueError):
            unique([{'id':'BRK-B'},{'id':'BRK.B'}], 'id')
        self.assertEqual(len(unique([{'id':'GOOG'},{'id':'GOOGL'}],'id')),2)

    def test_prices(self):
        now=datetime(2026,12,11,15,tzinfo=NY)
        with tempfile.TemporaryDirectory() as tmp:
            def parse(days, published="2026-12-11T19:00:00Z"):
                path=Path(tmp)/'data.zip'
                with zipfile.ZipFile(path,'w') as z:
                    z.writestr('sp500_companies.csv','symbol,company\nTEST,Example')
                    z.writestr('sp500_stocks.csv','date,open,high,low,close,volume,symbol\n'+
                               '\n'.join('2026-12-'+day+',10,11,8,9,100,TEST' for day in days))
                return prices(path,now,published)[1]
            self.assertEqual(list(parse(['10','11'])['TEST']),['2026-12-10'])
            for days in [['10','10'],['14'],['06']]:
                with self.assertRaises(ValueError):
                    parse(days)

            now = datetime(2026,12,14,18,tzinfo=NY)
            self.assertEqual(list(parse(["10","11"],"2026-12-11T20:59:59.99Z")["TEST"]), ["2026-12-10"])
            self.assertIn("2026-12-11",parse(["11"],"2026-12-11T21:00:00Z")["TEST"])
            self.assertNotIn("2026-12-14",parse(["14"],"2026-12-14T18:54:18.89Z")["TEST"])
            for release in ["2026-12-11T21:00:00", "2026-12-15T00:00:00Z", "2026-12-10T23:00:00Z"]:
                with self.assertRaises(ValueError):
                    parse(["11"], release)

    def test_wrong_filing(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'data.zip'
            with zipfile.ZipFile(path,'w') as z:
                z.writestr('sec_catalyst_latest.csv','ticker,form,updated_utc,link\nTEST,8-K/A,2026-12-11T13:00:00Z,https://www.sec.gov/Archives/edgar/data/123/000000012326000001/0000000123-26-000001-index.htm')
            day=datetime(2026,12,12).date()
            self.assertFalse(filing_links(path,{'TEST':{'CIK':'124'}},day))
            self.assertEqual(filing_links(path,{'TEST':{'CIK':'123'}},day)['TEST'][0]['form'], '8-K/A')
            self.assertFalse(filing_links(path,{'TEST':{'CIK':'123'}},day+timedelta(days=8)))

    def test_calendar_window(self):
        check_schedule(["2026-11-25","2026-11-27","2026-11-30"])
        check_schedule(["2025-12-24","2026-01-02"])
        check_schedule(["2028-12-29","2029-01-08"])
        with self.assertRaisesRegex(ValueError, "Missing scheduled session 2026-11-27"):
            check_schedule(["2026-11-25","2026-11-30"])
        with self.assertRaisesRegex(ValueError, "Unexpected session 2027-03-26"):
            check_schedule(["2027-03-26"])
        with self.assertRaisesRegex(ValueError, "Missing scheduled session 2028-07-03"):
            check_schedule(["2028-06-30","2028-07-05"])

    def test_market_window(self):
        universe=list(range(503))
        days=[(datetime(2026, 1, 1)+timedelta(days=i)).date().isoformat()
              for i in range(90) if (datetime(2026, 1, 1)+timedelta(days=i)).weekday()<5]
        days=[day for day in days if day not in HOLIDAYS]
        histories={symbol:set(days) for symbol in universe}
        self.assertEqual(market_days(histories, universe, days[:-1]), days[-60:])
        missing=days[-3]
        for symbol in universe[:60]:
            histories[symbol].remove(missing)
        # Non-members cannot make up the missing coverage.
        histories.update({i:{missing} for i in range(600,700)})
        with self.assertRaisesRegex(ValueError, 'Partial market date '+missing):
            market_days(histories, universe)
        for symbol in universe[60:]:
            histories[symbol].remove(missing)
        with self.assertRaisesRegex(ValueError, 'Lost published market date '+missing):
            market_days(histories, universe, days[:-1])
        with self.assertRaisesRegex(ValueError, 'Missing scheduled session '+missing):
            market_days(histories, universe)
        for symbol in universe[:500]:
            histories[symbol].add(missing)
        self.assertEqual(market_days(histories, universe, days), days[-60:])

    def test_price_gap_classification(self):
        now = datetime(2026, 12, 15, 18, tzinfo=NY)
        days = sorted((now.date()-timedelta(days=n)).isoformat() for n in range(100)
                      if (now.date()-timedelta(days=n)).weekday()<5)
        days = [day for day in days if day not in HOLIDAYS][-60:]
        universe = {str(i): {"Security": str(i), "CIK": str(i+1), "GICS Sector": "A"}
                    for i in range(500)}
        companies = {s: {"company": s} for s in universe}
        histories = {s: dict.fromkeys(days, 10) for s in universe}
        histories["0"] = {"2025-01-01": 10}
        histories["1"].pop(days[-1])
        for n in range(1,6):
            histories[str(n+1)].pop(days[-n-1])
        companies.pop("7")
        with patch("refresh.annual", return_value={"filed": "2025-10-01"}):
            result = build(companies, histories, universe, {}, {}, {"prices":{"url":"test"}}, now)
        rows = {r["symbol"]:r for r in result["rows"]}
        self.assertEqual(rows["0"]["missing"], "No valid closes in 60 sessions")
        self.assertEqual(rows["1"]["missing"], "No valid close on market date")
        self.assertEqual(rows["7"]["missing"], "Issuer name or ticker mismatch")
        for n in range(1,5):
            row = rows[str(n+1)]
            self.assertEqual(row["missing"], "Short consecutive history")
            self.assertEqual(row["consecutiveCloses"], n)
        for symbol in "0123457":
            self.assertFalse({"close","bars","sma","gap","move","vol","draw"} & rows[symbol].keys())
        self.assertEqual(len(rows["6"]["bars"]), 5)

    def test_incomplete_feed(self):
        with self.assertRaisesRegex(ValueError,'common closes'):
            build({}, {}, dict.fromkeys(range(503)), {}, {}, {}, datetime.now(NY))

class PriorHistoryTests(unittest.TestCase):
    def test_gap_lifecycle(self):
        from refresh import retain_history
        def snapshot(day, priced=False, issuer="007", symbol="TEST"):
            row = dict(symbol=symbol, issuer=issuer)
            if priced:
                row.update(source="test-source", bars=[[day, 11]])
            return dict(asOf=day, rows=[row], sources={"prices":{"url":"test-source"}})

        def advance(previous, current, revision="a"*40):
            raw = json.dumps(previous).encode()
            retain_history(current, raw, revision)
            return current["rows"][0].get("priorHistory")

        priced = snapshot("2026-12-10", True)
        gap = snapshot("2026-12-11", issuer="7")
        ref = advance(priced, gap)
        self.assertEqual(ref["sha256"], hashlib.sha256(json.dumps(priced).encode()).hexdigest())
        self.assertEqual(ref["revision"], "a"*40)
        self.assertNotIn("bars", gap["rows"][0])
        self.assertNotIn("close", gap["rows"][0])
        second = snapshot("2026-12-14")
        self.assertEqual(advance(gap, second, "b"*40), ref)
        restored = snapshot("2026-12-15", True)
        self.assertIsNone(advance(second, restored))
        latest = advance(restored, snapshot("2026-12-16"), "c"*40)
        self.assertEqual(latest["asOf"], "2026-12-15")
        self.assertEqual(latest["revision"], "c"*40)
        for old in (priced, gap):
            self.assertIsNone(advance(old, snapshot("2026-12-14", issuer="8")))
            self.assertIsNone(advance(old, snapshot("2026-12-14", symbol="OTHER")))
        self.assertIsNone(advance(priced, snapshot("2026-12-10")))
        self.assertIsNone(advance(priced, snapshot("2026-12-11"), "bad"))
        priced["rows"][0]["source"] = "unrelated"
        self.assertIsNone(advance(priced, snapshot("2026-12-11")))

    def test_unpublished_history_refused(self):
        from refresh import published_history
        with patch("refresh.subprocess.check_output", side_effect=["a"*40,b"published"]):
            with self.assertRaisesRegex(ValueError, "differs"):
                published_history({}, b"edited")
