const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("fs");
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on("pageerror", (e) => {
      console.log(e.message);
      errors.push(e.message);
    });
    const url = process.argv[2] || "http://localhost:8899/";
    if (!process.argv[2])
      await p.route("http://localhost:8899/**", (r) =>
        r.fulfill({
          path:
            "docs/" +
            (new URL(r.request().url()).pathname.slice(1) || "index.html"),
        }),
      );
    const edition = JSON.parse(fs.readFileSync("docs/daily.json"));
    const companies = edition.rows;
    const security = (t) => companies.find((x) => x.symbol === t);
    const expectedPeers = (t) =>
      companies.filter(
        (r) =>
          r.symbol !== t &&
          r.sector === security(t).sector &&
          r.bars?.length >= security(t).bars.length,
      ).length;
    await p.goto(url);
    await p.waitForTimeout(400);
    await p.waitForSelector("#detail h2");
    assert.equal(await p.title(), "Patel Stock Universe · Market Atlas");
    assert.equal(
      (await p.innerText(".brand")).trim(),
      "Patel Stock Universe",
    );
    const click = (s) => p.click(s);
    const title = () => p.textContent("#detail h2");
    assert.equal(await title(), "AVGO");
    await click(".study .controls button:last-child");
    assert.match(
      await p.innerText(".study"),
      new RegExp(expectedPeers("AVGO") + " sector peers"),
    );
    await p.locator(".study input").fill("0");
    assert.match(await p.innerText(".study-readout"), /AVGO 0.00%/);
    await p.locator(".study input").press("ArrowRight");
    assert.equal(await p.inputValue(".study input"), "1");
    await p.selectOption(".study select", "5");
    assert.equal(await p.inputValue(".study input"), "4");
    await click(".study summary");
    assert.ok(!(await p.innerText(".study details p")).includes("AVGO"));
    assert.ok((await p.innerText("#edition")).includes(edition.asOf));
    await p.click("#edition summary");
    const checkClose = "#edition button";
    const selectedAtCheck = await title();
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('No newer close')");
    assert.equal(await title(),selectedAtCheck);
    await p.route("**/daily.json", r=>r.fulfill({json:{rows:[]}}), {times:1});
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('Could not verify')");
    assert.equal(await title(),selectedAtCheck);
    assert.equal(await p.locator("#edition > a[target=_blank]").count(),0);
    assert.match(await p.innerText("#edition"),/Latest scheduled NYSE close|Session count unavailable/);
    const history = p.locator('#edition a[href$="/actions/workflows/daily-market.yml"]');
    assert.ok(await history.isVisible());
    const clockText = await p.innerText("#edition .price-clock");
    assert.ok(clockText.includes("Prices through " + edition.asOf));
    assert.match(clockText, /File published .* [0-9]{2}:[0-9]{2} ET/);
    assert.equal(await history.getAttribute("href"),
      "https://github.com/Mantrapatel/Patel-Stock-Universe/actions/workflows/daily-market.yml");
    assert.match(await p.innerText("#edition"), /22:43 UTC.*same close/);
    await p.click("#edition summary");
    assert.ok((await p.innerText("#detail")).includes(edition.asOf));
    await click("#detail button");
    await click("#detail button:nth-of-type(2)");
    await p.fill("#query", "aapl");
    assert.equal(await title(), "AAPL");
    assert.match(await p.innerText(".study-readout"), /Close .*SMA5/);
    assert.equal(
      await p.inputValue(".study select"),
      String(security("AAPL").bars.length),
    );
    await click(".study .controls button:last-child");
    assert.match(
      await p.innerText(".study"),
      new RegExp(expectedPeers("AAPL") + " sector peers"),
    );
    assert.ok(!(await p.innerText("#detail")).includes("Broadcom"));
    await click("#detail button:nth-of-type(2)");
    await click("#compareNav");
    assert.match(await p.innerText("#compare"), /AVGO.*AAPL/);
    assert.match(await p.innerText("#basket"), /Contribution/);
    const cohort = p.locator(".benchmark summary");
    const initialCohort = await cohort.innerText();
    const peerChart = p.locator(".benchmark svg");
    await peerChart.press("Home");
    assert.match(await peerChart.getAttribute("aria-valuetext"), /Basket 100.00, Peers 100.00/);
    await peerChart.press("ArrowRight");
    assert.equal(await peerChart.getAttribute("aria-valuenow"), "1");
    await p.selectOption("#benchmarkChoice", "Information Technology");
    assert.notEqual(await cohort.innerText(), initialCohort);
    const [studyFile] = await Promise.all([p.waitForEvent("download"), click(".benchmark a")]);
    const studyCsv = fs.readFileSync(await studyFile.path(), "utf8");
    assert.match(studyCsv, /Information Technology/);
    assert.match(studyCsv, /AVGO AAPL/);
    assert.match(studyCsv, /kaggle.com/);
    await p.selectOption("#benchmarkChoice", "");
    assert.equal(await cohort.innerText(), initialCohort);
    async function saveReport(selector) {
      const [download] = await Promise.all([p.waitForEvent("download"), click(selector)]);
      return download.path();
    }
    const runPeerCheck = async (csvPath, basketPath, snapshotPath) =>
      require("node:child_process").execFileSync("python3",
        ["-B", "verify_portfolio.py", basketPath, snapshotPath, csvPath], {encoding:"utf8", stdio:"pipe"});
    const equalBasket = await saveReport("#savePortfolio");
    const equalSnapshot = await saveReport("#saveSnapshot");
    assert.match(await runPeerCheck(await studyFile.path(), equalBasket, equalSnapshot),
      /Comparison verified for Information Technology/);
    await p.locator("#basket input").first().fill("26");
    await p.evaluate(() => {
      window.print = () => document.querySelector("#portfolio-print").dataset.printed = "yes";
    });
    await click("#printPortfolio");
    await p.emulateMedia({media: "print"});
    const printed = p.locator("#portfolio-print[data-printed=yes]");
    assert.equal(await printed.isVisible(), true);
    assert.match(await printed.innerText(), /AVGO/);
    assert.match(await printed.innerText(), /AAPL/);
    assert.equal(await p.locator("#app").isVisible(), false);
    await p.emulateMedia({media: "screen"});
    await p.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    assert.equal(await printed.count(), 0);
    const reportPath = await saveReport("#savePortfolio");
    const snapPath = await saveReport("#saveSnapshot");
    await assert.rejects(runPeerCheck(await studyFile.path(), reportPath, snapPath), /weights/);
    const allPeers = await saveReport(".benchmark a");
    assert.match(await runPeerCheck(allPeers, reportPath, snapPath), /Comparison verified for All eligible issuers/);
    const portfolioFile = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    assert.deepEqual(portfolioFile.holdings.map(h => h.weight), [26,50]);
    const verifyCommand = require("node:child_process").execFileSync;
    assert.match(verifyCommand("python3", ["-B", "verify_portfolio.py", reportPath, snapPath],
      { encoding: "utf8" }), /Portfolio verified/);
    await click("#clear");
    await p.setInputFiles("#loadPortfolio", reportPath);
    await p.getByText(/Recalculated and matched/).waitFor();
    assert.equal(await p.locator("#basket input").first().inputValue(), "26");
    portfolioFile.model.change += 1;
    await p.setInputFiles("#loadPortfolio", {name: "altered.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(portfolioFile))});
    await p.getByText(/Your basket is unchanged/).waitFor();
    assert.equal(await p.locator("#basket input").first().inputValue(), "26");
    await click("#basket button");
    const episodes = p.locator(".drawdowns select");
    const episodeCount = await episodes.locator("option").count();
    if (episodeCount) {
      assert.equal(await p.locator(".dd-holding").count(), 2);
      if (episodeCount > 1) {
        const first = await p.innerText(".dd-dates");
        await episodes.selectOption("1");
        assert.notEqual(await p.innerText(".dd-dates"), first);
      }
    }
    await p.locator("#basket input").first().fill("0");
    assert(!((await p.innerText(".drawdowns")).includes("AVGO")));
    await p.locator("#basket input").last().fill("0");
    assert.equal(await p.locator(".benchmark").count(), 0);
    assert.equal(await p.locator(".drawdowns").count(), 0);
    assert.equal(await p.locator("#portfolioActions").isVisible(), false);
    assert.match(await p.innerText("#basket"), /positive weight/);
    assert.equal(await p.locator(".correlation").count(), 0);
    await click("#basket button");
    assert.equal(await p.locator(".correlation td").count(), 4);
    assert.equal(await p.locator(".risk-row").count(), 2);
    await click(".risk-panel summary");
    await p.setViewportSize({ width: 390, height: 844 });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.setViewportSize({ width: 1440, height: 950 });
    await click("#compare td button");
    assert.equal(await p.locator(".risk-row").count(), 0);
    await click("#clear");
    for (const ticker of ["MSFT", "AAPL", "NVDA", "GOOG"])
      await p.selectOption("#addHolding", ticker);
    assert.equal(await p.isDisabled("#addHolding"), true);
    assert.equal(await p.locator("#compare td button").count(), 4);
    await click("#clear");
    assert.equal(await p.isDisabled("#addHolding"), false);
    await click("#listNav");
    await click("#reset");
    await click("#next");
    await click("#prev");
    await click("#head th:nth-child(3) button");
    const [dl] = await Promise.all([
      p.waitForEvent("download"),
      click("#export"),
    ]);
    assert.equal(
      fs.readFileSync(await dl.path(), "utf8").split("\n").length,
      companies.length + 1,
    );
    async function verifyScreenDownload(source = "daily") {
      const desk = p.locator("#screenDesk");
      const wasOpen = await desk.evaluate(d=>d.open);
      if (!wasOpen) await click("#screenDesk > summary");
      if (!await p.locator(".recordPanel").evaluate(d=>d.open)) await click(".recordPanel summary");
      const recordPath = await saveReport("#recordDownload");
      const rawPath = await saveReport("#recordSource");
      const record = JSON.parse(fs.readFileSync(recordPath,"utf8"));
      assert.deepEqual(fs.readFileSync(rawPath),fs.readFileSync("docs/"+source+".json"));
      const verified = verifyCommand("python3",["-B","verify_screen.py",recordPath,rawPath],{encoding:"utf8"});
      assert.match(verified,/Screen verified/);
      assert.equal(record.edition,source);
      assert.equal(record.symbols.length,Number(await p.locator("#metrics b").first().innerText()));
      const active = await title();
      const loadReplay = async files=>{
        await p.setInputFiles("#replayFiles",files);
        await p.waitForSelector("#replayStatus:text('Replay matched')");
        const tickers = await p.locator("#replayResults li b").allTextContents();
        assert.deepEqual(tickers.map(t=>t.split(" · ")[0]),record.symbols);
        assert.equal(await title(),active);
      };
      await loadReplay([rawPath,recordPath]);
      await click("#clearReplay");
      assert.equal(await p.locator(".replayedScreen").count(),0);
      if (record.watchlist) {
        await loadReplay(recordPath);
        await p.setInputFiles("#replayFiles",[recordPath,"docs/screen.json"]);
        await p.waitForSelector("#replayStatus:text('fingerprint differs')");
        assert.equal(await p.locator(".replayedScreen").count(),0);
        await p.setInputFiles("#replayFiles",{name:"edited.json",mimeType:"application/json",
          buffer:Buffer.from(JSON.stringify({...record,symbols:[]}))});
        await p.waitForSelector("#replayStatus:text('Replay failed')");
        assert.equal(await title(),active);
        await click("#clearReplay");
      }
      await click(".recordPanel summary");
      if (!wasOpen) await click("#screenDesk > summary");
      return record;
    }
    await click("#saved");
    assert.equal(await title(), "AVGO");
    const watchedScreen = await verifyScreenDownload();
    assert.deepEqual(watchedScreen.watchlist,["AVGO"]);
    await p.reload();
    await click("#saved");
    assert.equal(await title(), "AVGO");
    await click("#reset");
    await click("#mapNav");
    const baselineURL = "**/11b8243b00d7ac6dd0cc8c042292e22aa0ef990a/docs/daily.json";
    const gaps = companies.filter(r=>!r.bars);
    const priorURL = r => "**/"+r.priorHistory.revision+"/docs/daily.json";
    const reasons = await p.evaluate(()=>[
      priceGapReason({missing:"Short consecutive history",consecutiveCloses:4}),
      priceGapReason({missing:"Short consecutive history",consecutiveCloses:5}),
      priceGapReason({missing:"No valid close on market date"}),
      priceGapReason({missing:"Fewer than five consecutive closes ending on the market date"})
    ]);
    assert.match(reasons[0],/^4 of 5 required/);
    assert.equal(reasons[1],"Comparable closing history unavailable.");
    assert.ok(reasons[2].startsWith("No valid close on "+edition.asOf));
    assert.match(reasons[3],/^Fewer than five/);
    const gapPanel = p.locator("#priceGaps");
    if (gaps.length) {
      await click("#priceGaps summary");
      assert.equal(await gapPanel.locator("a").getAttribute("href"),edition.sources.prices.url);
      assert.equal(await gapPanel.locator(".gapLine").count(),gaps.length);
      const originalViewport = p.viewportSize();
      await p.setViewportSize({width:320,height:850});
      assert(await gapPanel.evaluate(d=>d.scrollWidth<=d.clientWidth+1 && d.firstElementChild.nextElementSibling.scrollWidth<=d.firstElementChild.nextElementSibling.clientWidth+1));
      if (!process.argv[2]) await gapPanel.screenshot({path:"/tmp/psu131.png"});
      await p.setViewportSize(originalViewport);
      for (const r of gaps) {
        const line = gapPanel.locator(".gapLine").filter({has:p.getByRole("button",{name:"Inspect "+r.symbol+" · "+r.name,exact:true})});
        assert.equal(await line.locator("small").innerText(),r.priorHistory?
          "Prior snapshot · "+r.priorHistory.asOf:"No earlier chart linked");
        if (r.missing!=="Issuer name or ticker mismatch")
          assert.ok((await line.innerText()).includes(edition.asOf));
        if (r.missing==="No valid closes in 60 sessions")
          assert.match(await line.innerText(),/No valid closes.*60 sessions/);
        await line.locator("button").click();
        assert.equal(await title(),r.symbol);
        assert.equal(await p.inputValue("#query"),"");
        assert.equal(await p.locator("#detail .price, #detail svg").count(),0);
        await click("#priceGaps summary");
      }
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await click("#priceGaps summary");
    }
    for (const opt of ["unpriced","priced"]) {
      await p.selectOption("#trend",opt);
      assert.equal(await gapPanel.isVisible(),opt==="unpriced" && gaps.length>0);
      const expected = companies.filter(r=>!!r.bars === (opt==="priced")).map(r=>r.symbol).sort();
      assert.deepEqual((await verifyScreenDownload()).symbols.sort(),expected);
      if (opt==="unpriced") {
        for (const r of gaps) {
          await p.fill("#query",r.symbol);
          assert.equal(await title(),r.symbol);
          assert.equal(await p.locator("#detail .price, #detail svg").count(),0);
          assert.deepEqual(await gapPanel.locator(".gapLine button").allTextContents(),[r.symbol]);
          assert.match(await p.innerText("#detail .priceGap"),/Price metrics withheld/);
          if (!r.priorHistory) {
            assert.equal(await p.locator(".priorChart").count(),0);
            continue;
          }
          const historicalURL = priorURL(r);
          const inspect = ".priorChart > button";
          if (r===gaps[0]) {
            await p.route(historicalURL,route=>route.fulfill({json:edition}),{times:1});
            await click(inspect);
            await p.waitForSelector(".priorChart small:text('could not be verified')");
            assert.equal(await p.locator("#detail svg").count(),0);
          }
          const [response] = await Promise.all([p.waitForResponse(historicalURL),click(inspect)]);
          const old = await response.json();
          const match = old.rows.find(x=>x.symbol===r.symbol && Number(x.issuer)===Number(r.issuer));
          if (!match?.bars) {
            await p.waitForSelector(".priorChart small:text('No earlier price')");
            continue;
          }
          await p.waitForSelector(".priorChart svg");
          assert.equal(await p.getAttribute(".priorChart svg","aria-label"),r.symbol+" price with dotted SMA5");
          assert.equal(await p.getAttribute(".priorChart > a","href"),match.source);
          assert.ok((await p.innerText(".priorChart .study-readout")).includes(r.priorHistory.asOf));
          assert.equal(await p.locator("#detail .price").count(),0);
          await click(".priorChart .controls button:last-child");
          const peers = old.rows.filter(x=>x.symbol!==r.symbol && x.sector===match.sector &&
            x.bars?.length>=match.bars.length).length;
          if (peers>=5) assert.ok((await p.innerText(".priorChart")).includes(peers+" sector peers"));
          await click(inspect);
          assert.equal(await p.locator(".priorChart svg").count(),0);
        }
        if (gaps.length>1 && gaps.at(-1).priorHistory) {
          const historicalURL = priorURL(gaps.at(-1));
          let resume;
          await p.route(historicalURL,async route=>{
            await new Promise(resolve=>{resume=resolve;});
            await route.continue();
          },{times:1});
          await Promise.all([p.waitForRequest(historicalURL),click(".priorChart > button")]);
          await p.fill("#query",gaps[0].symbol);
          const pending = p.waitForResponse(historicalURL);
          resume();
          await (await pending).finished();
          assert.equal(await title(),gaps[0].symbol);
          assert.equal(await p.locator(".priorChart svg").count(),0);
        }
        await p.fill("#query","AVGO");
        assert.equal(await title(),"No selection");
      } else {
        await p.fill("#query","AVGO");
        assert.equal(await title(),"AVGO");
        assert.equal(await p.locator("#detail .price").count(),1);
        assert.equal(await p.locator("#detail .priceGap").count(),0);
      }
      await p.fill("#query","");
    }
    await click("#reset");
    for (const [id, val] of [
      ["finance", "loss"],
      ["sector", "Industrials"],
      ["trend", "low"],
      ["news", "has"],
      ["axis", "vol"],
      ["axis", "gap"],
    ]) {
      await p.selectOption("#" + id, val);
      console.log(id, await p.textContent("#coverage"));
      if (id !== "axis") await click("#reset");
    }
    await click("#screenDesk > summary");
    await click("#addRule");
    assert.match(await p.innerText("#screenCount"), /withheld/);
    await click(".recordPanel summary");
    await click("#recordDownload");
    assert.match(await p.innerText("#recordStatus"), /Complete all rules/);
    await click(".recordPanel summary");
    await p.fill(".ruleValue input", String((security("ALL").margin ?? 0)+1));
    await p.fill("#query","ALL");
    assert.equal(await title(),"No selection");
    assert.match(await p.innerText("#detail"), /ALL is excluded/);
    assert.deepEqual((await verifyScreenDownload()).symbols,[]);
    await p.fill(".ruleValue input", "15.5");
    await p.fill("#query","");
    await click("#addRule");
    const second = p.locator(".ruleRow").nth(1);
    await second.locator("select").first().selectOption("vol");
    await second.locator("select").last().selectOption("max");
    await second.locator("input").fill("2");
    const expected = companies.filter(r => Number.isFinite(r.margin) && r.margin >= 15.5 &&
      Number.isFinite(r.vol) && r.vol <= 2).map(r=>r.symbol).sort();
    assert.ok(expected.length);
    assert.equal(await p.innerText("#screenCount"), "2 rules · "+expected.length+" of "+companies.length+" match");
    await click("#listNav");
    const [screenCsv] = await Promise.all([p.waitForEvent("download"), click("#export")]);
    const symbols = fs.readFileSync(await screenCsv.path(),"utf8").split(/\r?\n/).slice(1)
      .map(line => line.split(",")[0].replaceAll('"',"")).sort();
    assert.deepEqual(symbols, expected);
    const numericReport = await verifyScreenDownload();
    assert.deepEqual(numericReport.symbols,expected);
    assert.equal(numericReport.watchlist,null);
    await p.fill("#screenName","Quality test");
    await click("#saveScreen");
    assert.match(await p.innerText("#screenStatus"), /Saved/);
    await click("#reset");
    await p.reload();
    await p.waitForSelector("#detail h2");
    if (!(await p.locator("#screenDesk").evaluate(d=>d.open))) await click("#screenDesk > summary");
    await p.selectOption("#screenList","Quality test");
    await click("#loadScreen");
    assert.equal(await p.innerText("#screenCount"), "2 rules · "+expected.length+" of "+companies.length+" match");
    assert.ok(expected.includes(await title()));
    await click("#screenAudit > summary");
    const outside = companies.filter(r=>Number.isFinite(r.margin) && r.margin < 15.5 &&
      Number.isFinite(r.vol) && r.vol <= 2).sort((a,b)=>b.margin-a.margin || a.symbol.localeCompare(b.symbol));
    const unseen = companies.filter(r=>!Number.isFinite(r.margin) && Number.isFinite(r.vol) && r.vol <= 2);
    const cutoff = p.locator(".auditPreview select");
    assert.equal(await cutoff.locator("option").count(),outside.length);
    assert.equal(await p.locator(".auditReadout strong").innerText(),outside[0].symbol+" · "+outside[0].name);
    await cutoff.selectOption(String(outside.length-1));
    assert.equal(await p.innerText(".auditImpact b"),expected.length+" → "+(expected.length+outside.length));
    assert.equal(await p.inputValue(".ruleRow:first-child input"),"15.5");
    const beforePreview = await title();
    if (unseen.length) {
      await click(".auditMissing summary");
      for (const row of unseen) assert.ok((await p.innerText(".auditMissing")).includes(row.symbol));
    }
    await click(".auditControls button:nth-child(2)");
    assert.match(await p.innerText(".auditReadout"), /volatility ≤/);
    assert.equal(await title(),beforePreview);
    await p.fill("#query",outside[0].symbol);
    assert.equal(await title(),"No selection");
    assert.equal(await cutoff.locator("option").count(),1);
    await p.fill("#query","");
    await second.locator("input").fill("");
    assert.equal(await p.locator("#screenAudit").isVisible(),false);
    assert.equal(await p.locator(".auditReadout").count(),0);
    await second.locator("input").fill("2");
    await click("#screenAudit > summary");
    for (const width of [320,390,1440]) {
      await p.setViewportSize({width,height:900});
      assert.ok(await p.locator("#screenDesk").evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      if (!process.argv[2]) await p.locator("#screenAudit").screenshot({path:"/tmp/psu112-"+width+".png"});
    }
    const rankOf = (row,key,universe=companies) => {
      const other = universe.filter(x => x.sector === row.sector && row !== x && Number.isFinite(x[key]));
      if (other.length < 5 || !Number.isFinite(row[key])) return null;
      const lower = other.filter(x => x[key] < row[key]).length;
      const tied = other.filter(x => x[key] === row[key]).length;
      return {rank:100*(lower+tied/2)/other.length,lower,tied,n:other.length};
    };
    await click("#screenPresets button:first-child");
    const leaders = companies.filter(r => rankOf(r,"margin")?.rank >= 75 && rankOf(r,"move")?.rank >= 75);
    assert.ok(leaders.length > 1);
    assert.equal(await p.innerText("#screenCount"),"2 rules · "+leaders.length+" of "+companies.length+" match");
    await click("#listNav");
    await p.check("#rankTable");
    await click("#head th:nth-child(3) button");
    const sorted = leaders.sort((a,b)=>rankOf(b,"margin").rank-rankOf(a,"margin").rank ||
      a.symbol.localeCompare(b.symbol));
    assert.equal(await p.innerText("#rows tr:first-child button"), sorted[0].symbol);
    const [rankDownload] = await Promise.all([p.waitForEvent("download"),click("#export")]);
    const csvLines = fs.readFileSync(await rankDownload.path(),"utf8").split(/\r?\n/)
      .map(line=>line.split('","').map(v=>v.replace(/^"|"$/g,"")));
    const header = csvLines.shift();
    assert.equal(csvLines.length,leaders.length);
    for (const [i,row] of sorted.entries()) {
      assert.equal(csvLines[i][0],row.symbol);
      assert.equal(Number(csvLines[i][header.indexOf("Net margin pctile")]),rankOf(row,"margin").rank);
      assert.equal(Number(csvLines[i][header.indexOf("marginPeers")]),rankOf(row,"margin").n);
    }
    for (const company of sorted.slice(0,2)) {
      await p.fill("#query",company.symbol);
      assert.equal(await title(),company.symbol);
      const metric = p.locator('.peer details[data-metric="margin"]');
      await metric.locator("summary").click();
      const study = rankOf(company,"margin");
      assert.equal(await metric.locator("b").innerText(),study.rank.toFixed(1));
      assert.ok((await metric.innerText()).includes(study.n+" peers · "+study.lower+" below · "+study.tied+" tied"));
    }
    if (!process.argv[2]) await p.locator(".peer").screenshot({path:"/tmp/psu111.png"});
    await p.fill("#query","");
    const rankedReport = await verifyScreenDownload();
    assert.deepEqual(rankedReport.symbols, sorted.map(r=>r.symbol));
    await p.fill("#screenName","Ranked");
    await click("#saveScreen");
    await click("#reset");
    await p.selectOption("#screenList","Ranked");
    await click("#loadScreen");
    assert.ok(await p.isChecked("#rankTable"));
    assert.equal(await p.innerText("#rows tr:first-child button"),sorted[0].symbol);
    await click("#mapNav");
    await click("#clearRules");
    assert.equal(await p.locator(".ruleRow").count(),0);
    await click("#changePanel > summary");
    await p.selectOption("#news","has");
    const selectedBefore = await title();
    const [priorResponse] = await Promise.all([
      p.waitForResponse("**/11b8243b00d7ac6dd0cc8c042292e22aa0ef990a/docs/daily.json"), click("#loadBaseline")
    ]);
    const priorEdition = await priorResponse.json();
    await p.waitForFunction(()=>/hash matched|unavailable/.test(document.querySelector("#changeStatus").textContent));
    assert.match(await p.innerText("#changeStatus"),/hash matched/);
    const previous = "AMAT APD BBY CDW CEG CHRW CI CIEN COO CRWD DHI EMR EW FLEX GILD HSY JBL JCI KR LDOS NDAQ NXPI PFG PNW SWKS VMC WELL WM".split(" ");
    const liveFiling = companies.filter(r=>r.filings.length).map(r=>r.symbol);
    const overlap = previous.filter(symbol=>liveFiling.includes(symbol));
    assert.deepEqual(await p.locator(".changeTotals b").allTextContents(),
      [previous.length,liveFiling.length,overlap.length].map(String));
    assert.equal(await title(),selectedBefore);
    if (edition.asOf==="2026-12-11") assert.match(await p.innerText("#changeOutput"),/Same close/);
    if (edition.sources.filings) {
      const events = [];
      for (const row of companies) {
        const prior = priorEdition.rows.find(r=>r.symbol===row.symbol && Number(r.issuer)===Number(row.issuer));
        if (!prior) continue;
        for (const [first,other,status] of [[prior,row,"Baseline only"],[row,prior,"Loaded only"]]) {
          for (const item of first.filings) {
            const old = other.filings.find(f=>f.url.split("/").at(-1)===item.url.split("/").at(-1));
            if (!old) events.push({...item,status,symbol:row.symbol});
            else if (first===row && (item.form!==old.form || item.at!==old.at))
              events.push({...item,status:"Metadata changed",symbol:row.symbol});
          }
        }
      }
      if (events.length) {
        await click("#filingChanges summary");
        await p.waitForSelector(".filingEntry");
        const entries = p.locator(".filingEntry a");
        const hrefs = () => entries.evaluateAll(links=>links.map(a=>a.href).sort());
        assert.deepEqual(await hrefs(),events.map(e=>e.url).sort());
        const sample = events[0];
        await p.selectOption("#filing-status",sample.status);
        await p.selectOption("#filing-form",sample.form || "Unclassified");
        await p.selectOption("#filing-symbol",sample.symbol);
        assert.deepEqual(await hrefs(),events.filter(e=>e.status===sample.status &&
          e.symbol===sample.symbol && e.form===sample.form).map(e=>e.url).sort());
        assert.match(await p.innerText(".filingList"), /Feed updated/);
        const different = events.find(e=>e.symbol!==sample.symbol &&
          !events.some(x=>x.symbol===e.symbol && x.status===sample.status && x.form===sample.form));
        if (different) {
          await p.selectOption("#filing-symbol",different.symbol);
          assert.equal(await entries.count(),0);
          assert.match(await p.innerText(".filingList"), /No matching/);
        }
        await click(".filingControls button");
        assert.equal(await entries.count(),events.length);
        assert.equal(await title(),selectedBefore);
      }
    }
    if (await p.locator('[data-change="coverage"]').count()) {
      await click('[data-change="coverage"] summary');
      for (const width of [320,1440]) {
        await p.setViewportSize({width,height:920});
        assert.ok(await p.locator("#changePanel").evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        if (!process.argv[2]) await p.locator("#changePanel").screenshot({path:"/tmp/psu115-"+width+".png"});
      }
    }
    await p.fill("#query","AAPL");
    assert.equal(await p.locator(".changeTotals b").first().innerText(),"0");
    await p.fill("#query","AMAT");
    assert.equal(await p.locator(".changeTotals b").first().innerText(),"1");
    await p.setInputFiles("#baselineFile","docs/screen.json");
    await p.waitForFunction(()=>document.querySelector("#changeStatus").textContent.startsWith("Baseline unavailable"));
    assert.equal(await p.locator(".changeTotals").count(),0);
    assert.equal(await p.locator(".filingEntry").count(),0);
    await p.setInputFiles("#baselineFile","docs/daily.json");
    await p.waitForSelector(".changeTotals");
    assert.match(await p.innerText("#changeOutput"),/unchanged/);
    await click("#clearBaseline");
    assert.equal(await p.innerText("#changeOutput"),"");
    // The slower network request must not replace a newer user-selected file.
    let releaseBaseline;
    const delayed = new Promise(resolve=>{releaseBaseline=resolve;});
    await p.route(baselineURL,async route=>{
      await delayed;
      await route.fulfill({status:503,body:"unavailable"});
    },{times:1});
    await Promise.all([p.waitForRequest(baselineURL), click("#loadBaseline")]);
    await p.fill("#query","AAPL");
    await p.setInputFiles("#baselineFile","docs/daily.json");
    await p.waitForSelector(".changeTotals");
    const late = p.waitForResponse(baselineURL);
    releaseBaseline();
    await late;
    await p.waitForTimeout(100);
    assert.match(await p.innerText("#changeStatus"),/Local file/);
    assert.equal(await p.locator(".changeTotals b").first().innerText(),"0");
    await click("#clearBaseline");
    await click("#changePanel > summary");

    await click("#screenDesk > summary");
    await click("#reset");
    if (priorEdition.asOf < edition.asOf) {
      await click("#compareNav");
      await p.selectOption("#addHolding","MSFT");
      const earlierFile = async symbols => {
        const priorRows = symbols.map(symbol=>priorEdition.rows.find(r=>r.symbol===symbol));
        const text = await p.evaluate(({rows,asOf})=>
          JSON.stringify(portfolioRecord(rows,[30,70],{asOf},"daily")),
          {rows:priorRows,asOf:priorEdition.asOf});
        await p.setInputFiles("#loadPortfolio",{name:"earlier.json",mimeType:"application/json",buffer:Buffer.from(text)});
        await p.waitForSelector(".weightPreview");
      };
      const apply = "#portfolioStatus button:first-of-type";
      await earlierFile(["AVGO","AAPL"]);
      assert.match(await p.innerText("#compare"),/MSFT/);
      await click("#portfolioStatus button:last-of-type");
      assert.match(await p.innerText("#compare"),/MSFT/);
      await earlierFile(["AVGO","AAPL"]);
      await click(apply);
      const updated = JSON.parse(fs.readFileSync(await saveReport("#savePortfolio"),"utf8"));
      assert.equal(updated.asOf,edition.asOf);
      assert.deepEqual(updated.holdings.map(h=>h.weight),[30,70]);
      assert.deepEqual(updated.holdings[0].bars,security("AVGO").bars);
      const gap = gaps.find(r=>priorEdition.rows.some(old=>old.symbol===r.symbol && old.bars && Number(old.issuer)===Number(r.issuer)));
      if (gap) {
        await earlierFile(["AVGO",gap.symbol]);
        assert.match(await p.innerText("#portfolioStatus"),/No price history/);
        await p.locator("#basket input").first().fill("21");
        assert.equal(await p.locator(".weightPreview").count(),0);
        await earlierFile(["AVGO",gap.symbol]);
        await click(apply);
        assert.ok((await p.innerText("#basket")).includes(gap.symbol));
        assert.equal(await p.locator(".benchmark, .risk-panel, .drawdowns").count(),0);
        assert.equal(await p.locator("#portfolioActions").isVisible(),false);
        await p.locator("#basket input").last().fill("0");
        assert.equal(await p.locator("#portfolioActions").isVisible(),true);
        assert.equal(await p.locator(".benchmark").count(),1);
      }
      await click("#clear");
      await click("#mapNav");
    }
    await p.fill("#query", "XXXXX");
    assert.equal(await p.locator("#detail h2").innerText(), "No selection");
    await click("#reset");
    await click("#play");
    await p.waitForTimeout(1200);
    assert.equal(await p.isDisabled("#axis"), true);
    await click("#latest");
    assert.equal(await p.isDisabled("#axis"), false);
    await p.fill("#query", "AAPL");
    await click("#testNav");
    assert.match(await p.innerText("#experimentTitle"), /AAPL/);
    const [dailyDownload] = await Promise.all([
      p.waitForEvent("download"),
      click("#experimentResult button"),
    ]);
    assert.match(
      require("node:child_process").execFileSync(
        "python3",
        ["verify_experiment.py", await dailyDownload.path()],
        { encoding: "utf8" },
      ),
      /daily edition matched/,
    );
    await p.selectOption("#policy", "reversal");
    await p.selectOption("#segment", "0.5");
    await p.fill("#cost", "-5");
    assert.equal(await p.locator("#experimentResult svg").count(), 0);
    await p.fill("#cost", "10");
    await p.fill("#lookback", "2");
    await p.selectOption("#segment", "1");
    const sample = JSON.parse(fs.readFileSync("docs/screen.json")).rows.find(
      (r) => r.symbol === "AAPL",
    ).bars;
    const file = (symbol) => ({
      name: "test.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Date,Symbol,Close\n" +
          sample.map(([d, v]) => [d, symbol, v].join(",")).join("\n"),
      ),
    });
    await p.setInputFiles("#history", file("OTHER"));
    await p.waitForSelector("#restore");
    assert.match(await p.innerText("#experimentSource"), /rejected/);
    assert.equal(await p.locator("#experimentResult svg").count(), 0);
    const splitTest = {
      ...file("AAPL"),
      buffer: Buffer.from(
        "Date,Symbol,Close\n" +
          [100, 102, 104, 52, 53]
            .map((v, i) => sample[i][0] + ",AAPL," + v)
            .join("\n"),
      ),
    };
    await p.setInputFiles("#history", splitTest);
    await p.waitForSelector("#priceBasis");
    await p.selectOption("#priceBasis", "raw");
    assert.match(await p.innerText("#basisStatus"), /withheld/);
    assert.equal(await p.locator("#experimentResult svg").count(), 0);
    await p.setInputFiles("#history", file("AAPL"));
    await p.waitForFunction(
      () =>
        document
          .querySelector("#experimentSource")
          .textContent.includes("30 closes") &&
        document
          .querySelector("#experimentSource")
          .textContent.includes("Local file"),
    );
    assert.equal(await p.inputValue("#priceBasis"), "");
    assert.equal(await p.locator("#experimentResult button").count(), 0);
    await p.selectOption("#priceBasis", "total");
    assert.match(await p.innerText("#basisStatus"), /embedded/);
    await p.selectOption("#priceBasis", "split");
    await p.waitForSelector("#experimentResult svg");
    assert.match(await p.innerText("#experimentSource"), /Local file/);
    const [run] = await Promise.all([
      p.waitForEvent("download"),
      click("#experimentResult button"),
    ]);
    const record = JSON.parse(fs.readFileSync(await run.path()));
    assert.equal(record.declaredPriceBasis, "split");
    const { execFileSync } = require("node:child_process");
    const replay = execFileSync("python3", ["verify_experiment.py"], {
      input: JSON.stringify(record),
      encoding: "utf8",
    });
    assert.match(replay, /math only, ticker and source unverified/);
    const path = require("node:path");
    const tmp = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "pru-check-"),
    );
    const sourcePath = path.join(tmp, "source.csv");
    const jsonPath = path.join(tmp, "experiment.json");
    const verify = () =>
      execFileSync("python3", ["verify_experiment.py", jsonPath, sourcePath], {
        encoding: "utf8",
        stdio: "pipe",
      });
    try {
      const raw = file("AAPL").buffer;
      fs.writeFileSync(sourcePath, raw);
      fs.writeFileSync(jsonPath, JSON.stringify(record));
      assert.match(verify(), /original CSV matched/);
      fs.appendFileSync(sourcePath, "\n");
      assert.throws(verify, /CSV bytes differ/);
      fs.writeFileSync(sourcePath, raw);
      fs.writeFileSync(jsonPath, JSON.stringify({ ...record, symbol: "AVGO" }));
      assert.throws(verify, /ticker mismatch/);
      const altered = structuredClone(record);
      altered.bars[0][1] += 1;
      fs.writeFileSync(jsonPath, JSON.stringify(altered));
      assert.throws(verify, /close mismatch/);
      fs.writeFileSync(
        jsonPath,
        JSON.stringify({ ...record, declaredPriceBasis: "raw" }),
      );
      assert.throws(verify, /unsupported price basis/);
      fs.writeFileSync(jsonPath, JSON.stringify({ ...record, version: 2 }));
      assert.match(verify(), /price basis unknown/);
      const legacy = { ...record, version: 1 };
      delete legacy.csvSha256;
      fs.writeFileSync(jsonPath, JSON.stringify(legacy));
      assert.match(verify(), /legacy CSV rows matched/);
    } finally {
      for (const name of [sourcePath, jsonPath])
        if (fs.existsSync(name)) fs.unlinkSync(name);
      fs.rmdirSync(tmp);
    }
    assert.equal(record.symbol, "AAPL");
    assert.equal(record.model.log.length, 28);
    assert.equal(record.settings.rule, "reversal");
    await p.selectOption("#priceBasis", "");
    assert.equal(await p.locator("#experimentResult svg").count(), 0);
    await click("#mapNav");
    await p.fill("#query", "AVGO");
    await p.fill("#query", "AAPL");
    await click("#testNav");
    assert.match(await p.innerText("#experimentSource"), /Daily closes/);
    await click("#guide");
    await click("#method button");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    for (const id of ["mapNav", "listNav", "compareNav", "testNav"]) {
      await click("#" + id);
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    const partial = structuredClone(edition);
    for (const [symbol, state] of [["AAPL", "empty"], ["MSFT", "unavailable"]]) {
      const row = partial.rows.find((r) => r.symbol === symbol);
      delete row.room;
      row.roomCheck = { day: edition.asOf, state };
    }
    await p.route("**/daily.json", (r) => r.fulfill({ json: partial }), { times: 1 });
    await p.reload();
    await p.waitForSelector("#detail h2");
    for (const [symbol, expected] of [
      ["AAPL", /No matching posts/],
      ["MSFT", /Feed unavailable/],
      ["AVGO", /coverage for AVGO/],
    ]) {
      await p.fill("#query", symbol);
      assert.equal(await title(), symbol);
      assert.match(await p.innerText("#detail .feed-status"), expected);
      assert.match(await p.innerText("#detail"), /SEC activity/);
      assert.equal(await p.locator(".newsroom a").count(), 0);
    }
    await p.reload();
    await p.waitForSelector("#detail h2");
    const premature = structuredClone(edition);
    premature.sources.prices.updated = edition.asOf + "T19:59:59Z";
    await p.route("**/daily.json", r => r.fulfill({json: premature}), {times: 1});
    await p.reload();
    await p.waitForSelector("#notice button");
    assert.equal(await p.locator("#app").isVisible(), false);
    await click("#notice button");
    await p.waitForSelector("#detail h2");
    const posted = companies.filter((r) => r.room);
    if (posted.length) {
      await p.selectOption("#news", "posts");
      for (const r of posted) {
        await p.fill("#query", r.symbol);
        assert.equal(await title(), r.symbol);
        const links = p.locator(".newsroom .story a");
        assert.equal(await links.count(), r.room.posts.length);
        for (const [i, post] of r.room.posts.entries())
          assert.equal(await links.nth(i).getAttribute("href"), post.url);
      }
      await click("#reset");
      await p.fill("#query", "AVGO");
      assert.equal(await p.locator(".newsroom").count(), 0);
      const wrong = structuredClone(edition);
      wrong.rows.find((r) => r.symbol === "AVGO").room = posted[0].room;
      await p.route("**/daily.json", (r) => r.fulfill({ json: wrong }), { times: 1 });
      await p.reload();
      await p.waitForSelector("#notice button");
      await click("#notice button");
      await p.waitForSelector("#detail h2");
    }
    const filed = companies.find((r) => r.filings.length && r.symbol.length >= 3);
    if (filed) {
      const other = companies.find((r) => !r.filings.length && r.issuer !== filed.issuer && r.symbol.length >= 4);
      await p.fill("#query", filed.symbol);
      assert.equal(await title(), filed.symbol);
      const stories = p.locator("#detail > .story");
      assert.equal(await stories.count(), filed.filings.length);
      for (const [i, item] of filed.filings.entries()) {
        assert.equal(await stories.nth(i).locator("a").getAttribute("href"), item.url);
        if (item.form) assert((await stories.nth(i).innerText()).includes(item.form));
      }
      await click(".submissions summary");
      const cik = String(filed.issuer).padStart(10,"0");
      assert.equal(await p.getAttribute(".submissions a","href"),
        "https://data.sec.gov/submissions/CIK"+cik+".json");
      const item = filed.filings[0];
      const recent = {accessionNumber:[item.url.split("/").at(-1).replace("-index.htm","")],
        filingDate:[item.at],form:[item.form==="8-K"?"8-K/A":"8-K"]};
      const compareFile = (value,name="test.json")=>p.setInputFiles(".submissions input",{
        name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(value))
      });
      const sampleFile = {cik,filings:{recent}};
      await compareFile(sampleFile);
      await p.waitForSelector(".story .formResult");
      assert.match(await stories.first().innerText(),item.form?/Labels differ/:/No feed label/);
      await compareFile({...sampleFile,cik:"0000000000"});
      await p.waitForSelector(".submissions small:text('Choose submissions')");
      assert.equal(await p.locator(".story .formResult").count(),0);
      await p.evaluate(()=>{
        const read = File.prototype.text;
        File.prototype.text = function(){
          if(this.name!=="slow.json") return read.call(this);
          return new Promise(resolve=>{window.finishRead=async()=>{resolve(await read.call(this)); await new Promise(requestAnimationFrame);};});
        };
      });
      await compareFile(sampleFile,"slow.json");
      await compareFile({...sampleFile,filings:{}});
      await p.waitForSelector(".submissions small:text('misaligned')");
      await p.evaluate(()=>window.finishRead());
      assert.match(await p.innerText(".submissions small"),/misaligned/);
      assert(await p.locator(".submissions").evaluate(box=>box.scrollWidth<=box.clientWidth+1));
      await compareFile(sampleFile,"slow.json");
      await p.fill("#query", other.symbol);
      assert.equal(await title(), other.symbol);
      assert.equal(await stories.count(), 0);
      await p.evaluate(()=>window.finishRead());
      assert.equal(await p.locator(".submissions, .story .formResult").count(),0);
      const bad = structuredClone(edition);
      bad.rows.find((r) => r.symbol === other.symbol).filings = filed.filings;
      await p.route("**/daily.json", (r) => r.fulfill({ json: bad }), { times: 1 });
      await p.reload();
      await p.waitForSelector("#notice button");
      assert.equal(await stories.count(), 0);
    }
    await p.route(
      "**/daily.json",
      (r) => r.fulfill({ status: 503, body: "unavailable" }),
      { times: 1 },
    );
    await p.reload();
    await click("#notice button");
    await p.waitForSelector("#detail h2");
    assert.equal(await p.title(), "Patel Stock Universe · Market Atlas");
    assert.equal(
      (await p.innerText(".brand")).trim(),
      "Patel Stock Universe",
    );
    // Real same-date releases. Use an isolated interception, never replace published data.
    const released = await p.request.get("https://raw.githubusercontent.com/Mantrapatel/Patel-Stock-Universe/8196b0907373a340882174fe817238663027ca19/docs/daily.json");
    assert.equal(require("node:crypto").createHash("sha256").update(await released.body()).digest("hex"),
      "d71011ba0061243215159e866688ae04f2b1135658f5db394591b1acf2f4c495");
    const later = await released.json();
    await p.route("**/daily.json",r=>r.fulfill({json:later}),{times:1});
    await p.reload();
    await p.waitForSelector("#detail h2");
    await p.fill("#query","AAPL");
    await click("#screenDesk > summary");
    await click(".recordPanel summary");
    const savedRevision = await saveReport("#recordDownload");
    const savedRevisionData = await saveReport("#recordSource");
    await p.fill("#query","");
    await p.selectOption("#trend","priced");
    const pricedRevision = await saveReport("#recordDownload");
    await click("#addRule");
    await p.locator(".ruleRow select").first().selectOption("move");
    await p.locator(".ruleRow select").last().selectOption("above");
    await p.fill(".ruleRow input","0");
    const positiveRevision = await saveReport("#recordDownload");
    await p.locator(".ruleRow select").first().selectOption("drawRank");
    await p.locator(".ruleRow select").last().selectOption("min");
    await p.fill(".ruleRow input","50");
    const percentileRevision = await saveReport("#recordDownload");
    await click("#clearRules");
    await p.selectOption("#trend","");
    await p.fill("#query","AAPL");
    await click("#screenDesk > summary");
    await click("#compareNav");
    await p.selectOption("#addHolding","MSFT");
    const originalRows = ["AAPL","SRE"].map(symbol=>priorEdition.rows.find(row=>row.symbol===symbol));
    const revisionText = await p.evaluate(rows=>JSON.stringify(portfolioRecord(rows,[14,86],{asOf:"2026-12-11"},"daily")),originalRows);
    const revisionFile = {name:"prior-version.json",mimeType:"application/json",buffer:Buffer.from(revisionText)};
    await p.setInputFiles("#loadPortfolio",revisionFile);
    await p.waitForSelector(".weightPreview");
    assert.match(await p.innerText("#portfolioStatus"),/File v258 → Loaded v259/);
    assert.match(await p.innerText("#portfolioStatus"),/Identical close history/);
    assert.match(await p.innerText("#portfolioStatus"),/2 closes differ · Latest 2026-09-23/);
    assert.match(await p.innerText("#compare"),/MSFT/);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click("#portfolioStatus button:first-of-type");
    const revisedBasket = JSON.parse(fs.readFileSync(await saveReport("#savePortfolio"),"utf8"));
    assert.equal(revisedBasket.holdings[1].source,later.sources.prices.url);
    assert.deepEqual(revisedBasket.holdings[1].bars,later.rows.find(row=>row.symbol==="SRE").bars);
    assert.deepEqual(revisedBasket.holdings.map(h=>h.weight),[14,86]);
    const corrupt = JSON.parse(revisionText);
    corrupt.model.change += 1;
    await p.setInputFiles("#loadPortfolio",{...revisionFile,buffer:Buffer.from(JSON.stringify(corrupt))});
    await p.getByText(/Your basket is unchanged/).waitFor();
    assert.equal(await p.locator(".weightPreview").count(),0);
    assert.match(await p.innerText("#compare"),/AAPL.*SRE/);
    // Two genuine releases cover Dec 11. An update must preserve the active screen.
    await p.route("**/daily.json",r=>r.fulfill({json:priorEdition}),{times:1});
    await p.reload();
    await p.waitForSelector("#detail h2");
    await p.fill("#query","SRE");
    await click("#screenDesk > summary");
    await click(".recordPanel summary");
    await p.setInputFiles("#replayFiles",savedRevision);
    await p.waitForSelector("#replayStatus:text('fingerprint differs')");
    await p.setInputFiles("#replayFiles",[savedRevision,savedRevisionData]);
    await p.waitForSelector("#replayStatus:text('Replay matched')");
    assert.match(await p.innerText("#replayResults li"),/AAPL/);
    await click(".replayChanges > summary");
    assert.match(await p.innerText(".replayChanges"),/Saved 2026-12-11 · v259 → Loaded 2026-12-11 · v258/);
    assert.deepEqual(await p.locator(".replayChanges .changeTotals b").allTextContents(),["1","1","1"]);
    assert.equal(await title(),"SRE");
    assert.equal(await p.inputValue("#query"),"SRE");
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click("#screenDesk > summary");
    await click("#edition summary");
    await p.route("**/daily.json",r=>r.fulfill({json:later}),{times:1});
    await click(checkClose);
    await p.waitForFunction(()=>!document.querySelector("#edition button").disabled);
    const updateText = await p.innerText("#edition [role=status]");
    assert.match(updateText,/v258 → v259/);
    assert.match(updateText,/DOC, O, SRE/);
    assert.match(await p.innerText("#edition > a[target=_blank]"),/revision/);
    assert.equal(await title(),"SRE");
    assert.equal(await p.getAttribute("#detail a:text('Price source')","href"),priorEdition.sources.prices.url);
    await p.fill("#query","AAPL");
    // Remove the same session from every history without changing the last eleven closes.
    const commonGap = structuredClone(edition);
    const omitted = commonGap.rows.find(r=>r.bars?.length>=13).bars.at(-12)[0];
    for (const row of commonGap.rows) {
      if (row.bars) row.bars = row.bars.filter(([day])=>day!==omitted);
    }
    await p.route("**/daily.json",r=>r.fulfill({json:commonGap}),{times:1});
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('Could not verify')");
    assert.equal(await title(),"AAPL");
    assert.equal(await p.locator("#edition > a[target=_blank]").count(),0);
    // A missing earlier session leaves the latest 11-close calculations intact.
    const skippedSession = structuredClone(edition);
    const skippedStock = skippedSession.rows.find(r=>r.bars?.length>=13);
    skippedStock.bars.splice(-12,1);
    await p.route("**/daily.json",r=>r.fulfill({json:skippedSession}),{times:1});
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('Could not verify')");
    assert.equal(await p.locator("#edition > a[target=_blank]").count(),0);
    assert.equal(await title(),"AAPL");
    await p.fill("#query","MSFT");
    assert.equal(await title(),"MSFT");
    await p.fill("#query","AAPL");
    const staleRisk = structuredClone(edition);
    const truncated = staleRisk.rows.find(r=>r.symbol==="AAPL");
    truncated.bars = truncated.bars.slice(-5);
    await p.route("**/daily.json",r=>r.fulfill({json:staleRisk}),{times:1});
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('Could not verify')");
    assert.equal(await title(),"AAPL");
    assert.equal(await p.locator("#edition > a[target=_blank]").count(),0);
    await p.route("**/daily.json",r=>r.fulfill({status:503}),{times:1});
    await click(checkClose);
    await p.waitForSelector("#edition [role=status]:text('Could not verify')");
    assert.equal(await p.locator("#edition > a[target=_blank]").count(),0);
    assert.equal(await title(),"AAPL");
    await p.reload();
    await p.waitForSelector("#detail h2");
    await p.fill("#query","MSFT");
    await click("#screenDesk > summary");
    await click(".recordPanel summary");
    await p.setInputFiles("#replayFiles",[savedRevisionData,savedRevision]);
    await p.waitForSelector("#replayStatus:text('Replay matched')");
    assert.match(await p.innerText("#replayResults"),/2026-12-11.*AAPL/s);
    assert.equal(await title(),"MSFT");
    assert.ok((await p.innerText("#detail")).includes(edition.asOf));
    const compareRecord = async (path,eligible)=>{
      await p.setInputFiles("#replayFiles",[path,savedRevisionData]);
      await p.waitForSelector("#replayStatus:text('Replay matched')");
      await click(".replayChanges > summary");
      const oldRows = later.rows.filter(eligible), liveRows = companies.filter(eligible);
      const unchanged = oldRows.filter(a=>liveRows.some(b=>a.symbol===b.symbol && Number(a.issuer)===Number(b.issuer)));
      assert.deepEqual(await p.locator(".replayChanges .changeTotals b").allTextContents(),
        [oldRows.length,liveRows.length,unchanged.length].map(String));
      assert.equal(await p.inputValue("#query"),"MSFT");
      assert.equal(await title(),"MSFT");
    };
    await compareRecord(pricedRevision,r=>!!r.bars);
    await click(".replayChanges .rankChanges > summary");
    const picks = p.locator(".rankChanges > label > select");
    await picks.first().selectOption("draw");
    for (const symbol of ["AKAM","COST","MSFT"]) {
      await picks.last().selectOption(symbol);
      const a = later.rows.find(r=>r.symbol===symbol), b = security(symbol);
      const peers = (rows,target)=>rows.filter(r=>r.symbol!==symbol && r.sector===target.sector && Number.isFinite(r.draw));
      const one = peers(later.rows,a), two = peers(companies,b);
      const shared = (rows,other)=>rows.filter(r=>other.some(t=>r.symbol===t.symbol && Number(r.issuer)===Number(t.issuer)));
      const expected = (rows,target)=>{
        const score = rows.reduce((n,r)=>n+(r.draw<target.draw?1:r.draw===target.draw?0.5:0),0);
        return (100*score/rows.length).toFixed(2)+" / 100 · "+rows.length+" peers";
      };
      assert.deepEqual(await p.locator(".rankTrack b").allTextContents(),[
        expected(one,a),expected(two,b),expected(shared(one,two),a),expected(shared(two,one),b)]);
      const priorMissing = one.filter(peer=>companies.some(r=>r.symbol===peer.symbol &&
        Number(r.issuer)===Number(peer.issuer) && r.sector===peer.sector && !Number.isFinite(r.draw)));
      const notes = await p.locator(".rankResult .peerChange").allTextContents();
      assert.deepEqual(notes.filter(note=>note.startsWith("Prior peers only (value missing in loaded edition)")),
        priorMissing.length?["Prior peers only (value missing in loaded edition) · "+priorMissing.map(r=>r.symbol).sort().join(", ")]:[]);
      const candidates = priorMissing.map(r=>security(r.symbol)).filter(r=>!r.bars && r.priorHistory);
      const charts = p.locator(".rankResult .priorChart");
      assert.equal(await charts.count(),candidates.length);
      if (symbol==="COST" && candidates.length) {
        const peer = candidates[0], history = charts.first();
        const open = history.locator(":scope > button");
        assert.ok((await open.innerText()).startsWith(peer.symbol+" ·"));
        await p.route(priorURL(peer),r=>r.fulfill({json:edition}),{times:1});
        await open.click();
        await history.locator("small:text('could not be verified')").waitFor();
        assert.equal(await history.locator("svg").count(),0);
        await open.click();
        await history.locator("svg").waitFor();
        assert.equal(await history.locator("svg").getAttribute("aria-label"),peer.symbol+" price with dotted SMA5");
        assert.ok((await history.innerText()).includes(peer.priorHistory.asOf));
        assert.equal(await p.inputValue("#query"),"MSFT");
        assert.equal(await picks.last().inputValue(),"COST");
      }
      assert.ok((await p.innerText(".rankResult h4")).startsWith(symbol));
      assert.equal(await title(),"MSFT");
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    assert.equal(await p.locator(".rankResult .priorChart svg").count(),0);
    const category = key=>p.locator('.replayChanges [data-change="'+key+'"] .changeRow b').allTextContents();
    const lost = gaps.filter(r=>later.rows.some(a=>a.symbol===r.symbol && Number(a.issuer)===Number(r.issuer) && a.bars));
    for (const row of lost) assert.ok((await category("coverage")).includes(row.symbol));
    assert.deepEqual(await category("exited"),[]);
    await compareRecord(percentileRevision,r=>r.bars &&
      rankOf(r,"draw",companies.includes(r)?companies:later.rows)?.rank>=50);
    const sharedRows = (rows,other)=>rows.filter(a=>Number.isFinite(a.draw) && other.some(b=>
      a.symbol===b.symbol && Number(a.issuer)===Number(b.issuer) && a.sector===b.sector && Number.isFinite(b.draw)));
    const oldShared = sharedRows(later.rows,companies), newShared = sharedRows(companies,later.rows);
    for (const kind of ["entered","exited"]) {
      const group = p.locator('.replayChanges [data-change="'+kind+'"]');
      if (!await group.count()) continue;
      await group.locator("summary").click();
      for (const row of await group.locator(".changeRow").all()) {
        const symbol = await row.locator("b").innerText();
        if (edition.asOf==="2026-12-14" && symbol==="COST" && !Number.isFinite(security("HRL")?.draw))
          assert.ok((await row.innerText()).includes("Prior peers only (value missing in loaded edition) · HRL"));
        const stats = rows=>rankOf(rows.find(r=>r.symbol===symbol),"draw",rows);
        const x = stats(oldShared), y = stats(newShared);
        const describe = s=>s.rank.toFixed(2)+(s.rank>=50?" (pass)":" (fail)");
        if (x && y) assert.ok((await row.innerText()).includes(x.n+" shared peers · "+describe(x)+" → "+describe(y)));
      }
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await compareRecord(positiveRevision,r=>r.bars && r.move>0);
    assert.equal(await p.locator(".rankTrack").count(),0);
    for (const [kind,pass] of [["entered",true],["exited",false]]) {
      const expected = companies.filter(r=>r.bars && (r.move>0)===pass && later.rows.some(a=>
        a.symbol===r.symbol && Number(a.issuer)===Number(r.issuer) && a.bars && (a.move>0)!==pass));
      assert.deepEqual((await category(kind)).sort(),expected.map(r=>r.symbol).sort());
    }
    await p.fill("#query","AAPL");
    assert.equal(await title(),"AAPL");
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click("#clearReplay");
    assert.equal(await p.locator(".replayChanges").count(),0);
    // Use the hash-checked prior edition so all rolling indicators match its closes.
    const older = later;
    await p.clock.install();
    await p.route("**/daily.json",r=>r.fulfill({json:older}),{times:1});
    await p.reload();
    await p.waitForSelector("#detail h2");
    await p.fill("#query","MSFT");
    assert.equal(await title(),"MSFT");
    assert.match(await p.innerText("#edition summary"),/sessions? behind/);
    const available = p.locator("#edition > a[target=_blank]");
    await p.clock.fastForward(31*60000);
    await available.waitFor();
    assert.ok((await available.innerText()).includes(edition.asOf));
    assert.equal(new URL(await available.evaluate(a=>a.href)).pathname,new URL(url).pathname);
    assert.equal(await title(),"MSFT");
    assert.equal(await p.inputValue("#query"),"MSFT");
    assert.ok((await p.innerText("#detail")).includes(older.asOf));
    await p.goto(url + "?archive=1");
    await p.waitForSelector("#detail h2");
    assert.equal(await p.locator("#edition button").count(),0);
    assert.match(await p.innerText("#edition"), /Oct 5/);
    assert.equal(await history.count(), 0);
    assert.equal(await p.locator("#changePanel").isVisible(),false);
    assert.equal(await p.locator("#screenList option").count(),1);
    assert.match(await p.innerText("#detail"), /Headline tone/);
    await p.selectOption("#news","has");
    await verifyScreenDownload("screen");
    assert.deepEqual(errors, []);
    console.log("PASS");
  } finally {
    await browser.close();
  }
})();
