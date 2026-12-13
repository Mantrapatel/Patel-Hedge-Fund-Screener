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
    await p.goto(url);
    await p.waitForTimeout(400);
    await p.waitForSelector("#detail h2");
    assert.equal(await p.title(), "Patel Research Universe · Market Atlas");
    assert.equal(
      (await p.innerText(".brand")).trim(),
      "Patel Research Universe",
    );
    const click = (s) => p.click(s);
    const title = () => p.textContent("#detail h2");
    assert.equal(await title(), "AVGO");
    await click(".study .controls button:last-child");
    assert.match(await p.innerText(".study"), /66 sector peers/);
    await p.locator(".study input").fill("0");
    assert.match(await p.innerText(".study-readout"), /AVGO 0.00%/);
    await p.locator(".study input").press("ArrowRight");
    assert.equal(await p.inputValue(".study input"), "1");
    await p.selectOption(".study select", "5");
    assert.equal(await p.inputValue(".study input"), "4");
    await click(".study summary");
    assert.ok(!(await p.innerText(".study details p")).includes("AVGO"));
    await click("#detail button");
    await click("#detail button:nth-of-type(2)");
    await p.fill("#query", "aapl");
    assert.equal(await title(), "AAPL");
    assert.match(await p.innerText(".study-readout"), /Close .*SMA5/);
    assert.equal(await p.inputValue(".study select"), "30");
    await click(".study .controls button:last-child");
    assert.match(await p.innerText(".study"), /51 sector peers/);
    assert.ok(!(await p.innerText("#detail")).includes("Broadcom"));
    await click("#detail button:nth-of-type(2)");
    await click("#compareNav");
    assert.match(await p.innerText("#compare"), /AVGO.*AAPL/);
    assert.match(await p.innerText("#basket"), /Contribution/);
    await p.locator("#basket input").first().fill("0");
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
      504,
    );
    await click("#saved");
    assert.equal(await title(), "AVGO");
    await p.reload();
    await click("#saved");
    assert.equal(await title(), "AVGO");
    await click("#reset");
    await click("#mapNav");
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
    await p.fill("#query", "XXXXX");
    assert.equal(await p.locator("#detail h2").innerText(), "No selection");
    await click("#reset");
    await click("#play");
    await p.waitForTimeout(1200);
    assert.equal(await p.isDisabled("#axis"), true);
    await click("#latest");
    assert.equal(await p.isDisabled("#axis"), false);
    await click("#guide");
    await click("#method button");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    for (const id of ["mapNav", "listNav", "compareNav"]) {
      await click("#" + id);
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await p.route(
      "**/screen.json",
      (r) => r.fulfill({ status: 503, body: "unavailable" }),
      { times: 1 },
    );
    await p.reload();
    await click("#notice button");
    await p.waitForSelector("#detail h2");
    assert.equal(await p.title(), "Patel Research Universe · Market Atlas");
    assert.equal(
      (await p.innerText(".brand")).trim(),
      "Patel Research Universe",
    );
    assert.deepEqual(errors, []);
    console.log("PASS");
  } finally {
    await browser.close();
  }
})();
