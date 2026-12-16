"""Cross-language replay of the live browser calculation, plus rejection tests."""
import copy
import hashlib
from verify_screen import verify as verify_screen
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from verify_portfolio import load, verify, peer_metrics

ROOT = Path(__file__).parent
EXPORT = """
const fs = require('node:fs'), vm = require('node:vm');
const sandbox = {module:{exports:{}}};
vm.runInNewContext(fs.readFileSync('docs/lab.js', 'utf8'), sandbox);
vm.runInNewContext(fs.readFileSync('docs/portfolio.js', 'utf8'), sandbox);
const reports = [];
for (const edition of ['daily', 'screen']) {
  const snapshot = require('./docs/' + edition + '.json');
  const longest = Math.max(...snapshot.rows.map(r => r.bars?.length || 0));
  const holdings = snapshot.rows.filter(r => r.bars?.length === longest).slice(0, 4);
  for (let count = 1; count <= 4; count++) {
    const weights = [7, 2, 14, 100].map((w, i) => i < count ? w : 0);
    reports.push(sandbox.portfolioRecord(holdings, weights, snapshot, edition));
  }
}
console.log(JSON.stringify(reports));
"""


class PortfolioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reports = json.loads(subprocess.check_output(["node", "-e", EXPORT], cwd=ROOT))

    def test_peer_risk(self):
        peers = [100, 110] + [99] * 7
        basket = [100, 120] + [96] * 7
        beta, correlation, tracking = peer_metrics(basket, peers)
        self.assertAlmostEqual(beta, 2)
        self.assertAlmostEqual(correlation, 1)
        self.assertAlmostEqual(tracking, (200/7)**0.5)
        self.assertEqual(peer_metrics(basket[:8], peers[:8]), [None]*3)
        self.assertEqual(peer_metrics(basket, [100]*9)[:2], [None, None])
        self.assertEqual(peer_metrics([100]*9, peers)[:2], [0, None])

    def test_replay_both_editions(self):
        for report in self.reports:
            with self.subTest(edition=report["edition"], count=len(report["holdings"])):
                verify(report)

    def test_tampering(self):
        for path, replacement in [
            (("schema",), "other"), (("edition",), "screen"), (("asOf",), "2000-01-01"),
            (("holdings", 0, "symbol"), "MISSING"), (("holdings", 0, "issuer"), "wrong"),
            (("holdings", 0, "source"), "wrong"), (("holdings", 0, "name"), "wrong"),
            (("holdings", 0, "bars", 0, 1), -1), (("holdings", 0, "weight"), True),
            (("holdings", 0, "weight"), 0), (("holdings", 0, "weight"), 101),
            (("holdings", 0, "weight"), 8), (("model", "path", 0), float("nan")),
            (("model", "volatility"), -1), (("model", "dates", 0), ""),
            (("model", "parts", 0, "values", 0), -1),
            (("model", "risk", 0, "correlations", 0), 2),
            (("model", "risk", 0, "contribution"), 1e6),
            (("model", "unexpected"), 1), (("holdings", 0, "unexpected"), 1),
            (("unexpected",), 1),
        ]:
            report = copy.deepcopy(self.reports[3])
            target = report
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = replacement
            with self.subTest(path=path), self.assertRaises(ValueError):
                verify(report)

    def test_episode_tampering_and_duplicate_symbols(self):
        report = copy.deepcopy(next(r for r in self.reports if r["model"]["episodes"]))
        report["model"]["episodes"][0]["contributions"][0]["points"] += 1
        with self.assertRaisesRegex(ValueError, "points"):
            verify(report)
        duplicate = copy.deepcopy(self.reports[1])
        duplicate["holdings"][0] = duplicate["holdings"][1]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            verify(duplicate)

    def test_strict_json_and_cli(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "export.json"
            for bad in ['{"a":{"b":2,"b":1}}', 'NaN', 'Infinity', '1e400']:
                path.write_text(bad)
                with self.assertRaises(ValueError):
                    load(path)
            path.write_text(json.dumps(self.reports[0]))
            cmd = [sys.executable, "-B", str(ROOT / "verify_portfolio.py"), str(path)]
            result = subprocess.check_output(cmd + [str(ROOT / "docs/daily.json")], text=True)
            self.assertIn("Portfolio verified", result)
            result = subprocess.run(cmd + [str(ROOT / "docs/screen.json")], capture_output=True)
            self.assertNotEqual(result.returncode, 0)


class ScreenTests(unittest.TestCase):
    def setUp(self):
        rows = [
            dict(symbol=s, name=n, sector="Test", margin=m, cash=c, filings=[1])
            for s,n,m,c in [
                ("AA","Example",30,2e9), ("AB","AA Test",10,3e9),
                ("AC","Third",None,2e9), ("AD","Fourth",10,-1),
                ("AE","Fifth",30,1e9), ("AF","Sixth",20,3e9),
            ]
        ]
        self.raw = json.dumps(dict(rows=rows, asOf="2026-01-02", sources={})).encode()
        self.report = dict(schema="psu-screen-v1", edition="daily", asOf="2026-01-02",
            sha256=hashlib.sha256(self.raw).hexdigest(), direction=-1, sort="margin",
            filters=dict(query="", sector="Test", finance="", trend="", news="has"),
            watchlist=None, base=6, symbols=["AA","AF"],
            rules=[dict(key="margin",op="min",value="20"),dict(key="cash",op="above",value="1")],
            steps=[dict(count=6,missing=1,invalid=False,passed=3),
                   dict(count=3,missing=0,invalid=False,passed=2)],
            exclusions=dict(multiple=1,groups=[dict(outside=["AB"],unavailable=["AC"]),
                                              dict(outside=["AE"],unavailable=[])]))

    def test_rehashed_bad_indicators(self):
        source = json.loads(self.raw)
        row = source["rows"][0]
        row.update(bars=[[f"2025-12-{d}", 10] for d in (26, 29, 30, 31)] +
                   [["2026-01-02", 10]], close=10, sma=10, gap=0, move=0)

        def replay():
            raw = json.dumps(source).encode()
            report = dict(self.report, sha256=hashlib.sha256(raw).hexdigest())
            return verify_screen(report, raw)

        self.assertEqual(replay()["symbols"], ["AA", "AF"])
        for key in ("vol", "draw", "move", "gap", "sma"):
            original = row.copy()
            row[key] = 1
            with self.assertRaisesRegex(ValueError, "daily indicator"):
                replay()
            row.clear()
            row.update(original)

    def test_replay_session_alignment(self):
        source = json.loads(self.raw)
        dates = ["2025-12-24", "2025-12-26", "2025-12-29", "2025-12-30",
                 "2025-12-31", "2026-01-02"]

        def replay(first, second):
            for row, days in zip(source["rows"], (first, second)):
                row.update(bars=[[day, 10] for day in days], close=10, sma=10, gap=0, move=0)
            raw = json.dumps(source).encode()
            return verify_screen(dict(self.report, sha256=hashlib.sha256(raw).hexdigest()), raw)

        self.assertEqual(replay(dates[1:], dates)["symbols"], ["AA", "AF"])
        skipped = dates[:2] + dates[3:]
        for a, b in [(dates, skipped), (skipped, dates)]:
            with self.assertRaisesRegex(ValueError, "sessions do not align"):
                replay(a, b)
        with self.assertRaisesRegex(ValueError, "Missing scheduled session 2026-01-02"):
            days = ["2025-12-29","2025-12-30","2025-12-31","2026-01-05","2026-01-06"]
            source["asOf"] = self.report["asOf"] = days[-1]
            replay(days, days)
        source["asOf"] = self.report["asOf"] = dates[-1]
        weekend = dates[:2] + ["2025-12-27"] + dates[3:]
        with self.assertRaisesRegex(ValueError, "Invalid daily session"):
            replay(weekend, weekend)

    def test_screen_replay(self):
        self.assertEqual(verify_screen(self.report,self.raw)["symbols"], ["AA","AF"])
        for altered in [self.raw+b" ", self.raw.replace(b"Third", b"Other")]:
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                verify_screen(self.report, altered)

    def test_reject_changed_screen_results(self):
        for path, value in [
            (("symbols",),["AF","AA"]), (("symbols",),["AA"]), (("base",),True),
            (("filters","news"),"Positive"), (("rules",0,"value"),"31"),
            (("rules",1,"op"),"min"), (("rules",0,"key"),"unknown"),
            (("steps",0,"missing"),0), (("exclusions","groups",0,"outside"),["AC"]),
            (("exclusions","multiple"),0), (("edition",),"screen"), (("direction",),True),
            (("watchlist",),["AA","AA"]), (("watchlist",),["UNKNOWN"]), (("extra",),0),
        ]:
            report = copy.deepcopy(self.report)
            target = report
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path), self.assertRaises(ValueError):
                verify_screen(report,self.raw)


if __name__ == "__main__":
    unittest.main()
