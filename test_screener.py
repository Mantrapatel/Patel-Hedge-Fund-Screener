import json
from datetime import date
import unittest
from screener import annual, number, quant, stories, ROOT

class PipelineTests(unittest.TestCase):
    cutoff = date(2026, 10, 6)

    def test_missing(self):
        for value in (None, False, 'nan', 'inf', ''):
            self.assertIsNone(number(value))
        self.assertEqual(number('0'), 0)

    def test_filing(self):
        issuer = dict(symbol='TEST', cik='123')
        row = {'Symbol':'TEST', 'CIK':'000123','Fiscal Year End':'2025-12-31',
               '10-K Filed':'2026-04-01','Revenue':'100','Net Income':'-4',
               'Operating Cash Flow':'0','EPS Diluted':'','Total Assets':'',
               'Revenue Tag':'Revenues','Net Income Tag':'NetIncomeLoss'}
        self.assertEqual(annual(row, issuer, self.cutoff)['margin'], -4)
        self.assertEqual(annual(row, issuer, self.cutoff)['cash'], 0)
        for key, value in [('CIK','456'), ('10-K Filed','2026-10-07'),('Symbol','OTHER')]:
            self.assertFalse(annual({**row,key:value},issuer,self.cutoff))
        self.assertIsNone(annual(dict(row,Revenue=0),issuer,self.cutoff)['margin'])

    def test_completed(self):
        bars = [dict(at=f'2026-09-{i:02}',close=100) for i in range(1,12)]
        bars[-1]['close']=90
        result = quant(bars,self.cutoff)
        self.assertAlmostEqual(result['draw'],-10)
        self.assertAlmostEqual(result['move'],-10)
        self.assertEqual(result['sma'],98)
        self.assertFalse(quant(bars[::-1],self.cutoff))
        self.assertFalse(quant(bars+bars[-1:],self.cutoff))
        self.assertFalse(quant(bars+[dict(at='2026-10-06',close=2)],self.cutoff))
        self.assertNotIn('vol',quant(bars[:8],self.cutoff))

    def test_attribution(self):
        item=dict(subjectConfirmed=True,url='https://example.org',observedTitle='Growth and loss',publishedAt='2026-09-01')
        row=dict(sources=[item,item,dict(item,subjectConfirmed=False,observedTitle='Other'),
                          dict(item,url='javascript:void(0)',observedTitle='No')])
        self.assertEqual([s['tone'] for s in stories(row,'2026-10-06')],['Mixed'])

    def test_release(self):
        rows=json.loads((ROOT/'docs/screen.json').read_text())['rows']
        self.assertEqual(len({x['symbol'] for x in rows}),503)
        for x in rows:
            if 'bars' in x:
                self.assertEqual(x['bars'][-1][0],'2026-10-05')
                self.assertTrue(x['source'].startswith('https://'))
            if 'margin' in x and x['margin'] is not None:
                self.assertGreater(x['revenue'],0)
                self.assertLessEqual(x['filed'],'2026-10-06')
