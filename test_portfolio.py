"""Cross-language replay of the live browser calculation, plus rejection tests."""
import copy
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


if __name__ == "__main__":
    unittest.main()
