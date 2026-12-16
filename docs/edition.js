const archived = new URLSearchParams(location.search).get("archive") === "1";
let edition = null;
const publishers = {
  320193: ["AAPL", "Apple", "www.apple.com/newsroom/rss-feed.rss", "www.apple.com"],
  789019: ["MSFT", "Microsoft", "blogs.microsoft.com/feed/", "blogs.microsoft.com"],
  1045810: ["NVDA", "NVIDIA", "nvidianews.nvidia.com/releases.xml", "nvidianews.nvidia.com", "blogs.nvidia.com"],
  1018724: ["AMZN", "Amazon", "www.aboutamazon.com/rss/feed.rss", "www.aboutamazon.com"],
  1326801: ["META", "Meta", "about.fb.com/news/feed/", "about.fb.com"],
  1652044: ["GOOG GOOGL", "Google", "blog.google/rss/", "blog.google"],
  858877: ["CSCO", "Cisco", "blogs.cisco.com/feed", "blogs.cisco.com"],
  51143: ["IBM", "IBM", "newsroom.ibm.com/announcements?pagetemplate=rss", "newsroom.ibm.com"],
  1108524: ["CRM", "Salesforce", "www.salesforce.com/news/feed/?bc=HL", "www.salesforce.com"],
  1744489: ["DIS", "Disney", "thewaltdisneycompany.com/feed/", "thewaltdisneycompany.com"],
  12927: ["BA", "Boeing", "boeing.mediaroom.com/news-releases-statements?pagetemplate=rss", "boeing.mediaroom.com"],
  936468: ["LMT", "Lockheed Martin", "news.lockheedmartin.com/news-releases?pagetemplate=rss", "news.lockheedmartin.com"],
};

function verifyRoom(r) {
  const [symbols, , feed, ...hosts] = publishers[r.issuer] || [];
  if (!symbols?.split(" ").includes(r.symbol)) throw Error("Unknown issuer");
  if (r.roomCheck) {
    const { day, state } = r.roomCheck;
    const checked = Date.parse(day + "T00:00:00Z");
    if (!Number.isFinite(checked) || checked > Date.now() ||
        new Date(checked).toISOString().slice(0, 10) !== day ||
        !["available", "empty", "unavailable"].includes(state) ||
        (state === "available") !== !!r.room)
      throw Error("Invalid feed status");
  }
  if (!r.room) return;
  if (
      r.room.feed !== "https://" + feed ||
      !Array.isArray(r.room.posts) || !r.room.posts.length || r.room.posts.length > 3)
    throw Error("Unknown publisher");
  for (const post of r.room.posts) {
    const url = new URL(post.url);
    const item = url.host === "boeing.mediaroom.com" && url.pathname === "/news-releases-statements";
    if (!hosts.includes(url.host) || (item && !/^[?]item=[0-9]{1,12}$/.test(url.search)) ||
        post.url !== "https://" + url.host + url.pathname + (item ? url.search : "") ||
        !Number.isFinite(Date.parse(post.at)) || Date.parse(post.at) > Date.now())
      throw Error("Invalid company post");
  }
}

// Compare the provider release instant with the regular New York close.
// The 16:00 cutoff is intentionally conservative on shortened sessions.
function releaseClock(instant) {
  const fields = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(instant);
  const {year, month, day, hour, minute} = Object.fromEntries(fields.map(f => [f.type, f.value]));
  return year + "-" + month + "-" + day + " " + hour + ":" + minute;
}

function verifyPriceTime(day, updated, now = Date.now()) {
  const release = Date.parse(updated);
  const date = new Date(day + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(updated) ||
      !Number.isFinite(release) || release > now ||
      new Date(release).toISOString().slice(0,19) !== updated.slice(0,19) ||
      marketHolidays.has(day) || date.toISOString().slice(0,10) !== day || [0,6].includes(date.getUTCDay()) ||
      releaseClock(release) < day + " 16:00")
    throw Error("Price publication does not support this close");
}

// Daily screens must be reproducible from the published closes.
function verifyIndicators(row) {
  const prices = row.bars.slice(-11).map(bar=>bar[1]);
  function check(key, expected) {
    if (!Number.isFinite(row[key]) || !Number.isFinite(expected) ||
        Math.abs(row[key]-expected)>1e-9)
      throw Error("Invalid daily indicator "+key);
  }
  const sma = prices.slice(-5).reduce((sum,p)=>sum+p,0)/5;
  check("sma",sma);
  check("gap",100*(row.close/sma-1));
  check("move",100*(row.close/prices.at(-5)-1));
  if (prices.length < 11) {
    if (row.vol!=null || row.draw!=null) throw Error("Risk metrics need eleven closes");
    return;
  }
  const changes = prices.slice(1).map((p,i)=>100*(p/prices[i]-1));
  const mean = changes.reduce((sum,x)=>sum+x,0)/10;
  check("vol",Math.sqrt(changes.reduce((sum,x)=>sum+(x-mean)**2,0)/9));
  let peak = prices[0], draw = 0;
  for (const price of prices) {
    peak = Math.max(peak,price);
    draw = Math.min(draw,100*(price/peak-1));
  }
  check("draw",draw);
}

// A shorter series may start later, but cannot skip a session another row covers.
function verifySessions(rows) {
  const sessions = [];
  for (const {bars} of rows) {
    if (!bars) continue;
    for (let offset=0; offset<bars.length; offset++) {
      const day = bars[bars.length-1-offset][0];
      if (offset===sessions.length) {
        const date = new Date(day+"T00:00:00Z");
        if (typeof day!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
            !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==day ||
            [0,6].includes(date.getUTCDay()))
          throw Error("Invalid daily session");
        sessions.push(day);
      } else if (sessions[offset]!==day) {
        throw Error("Daily sessions do not align");
      }
    }
  }
  if (!sessions.length) return;
  // Verify the observed interval only. An early close is a trading session.
  const observed = new Set(sessions);
  const start = Math.max(Date.parse(sessions.at(-1)),Date.UTC(2026,0,1));
  const end = Math.min(Date.parse(sessions[0]),Date.UTC(2028,11,31));
  for (let time=start; time<=end; time+=86400000) {
    const date = new Date(time), day = date.toISOString().slice(0,10);
    const scheduled = ![0,6].includes(date.getUTCDay()) && !marketHolidays.has(day);
    if (scheduled!==observed.has(day)) throw Error("NYSE schedule mismatch on "+day);
  }
}

function verifyEdition(snapshot, archive = archived) {
  const list = snapshot.rows;
  if (
    !Array.isArray(list) ||
    new Set(list.map((r) => r.symbol)).size !== list.length ||
    list.some(
      (r) =>
        !r.name ||
        !r.sector ||
        !Array.isArray(r.news) ||
        !/^[A-Z.]+$/.test(r.symbol),
    )
  )
    throw Error("Invalid identities");
  if (archive) {
    if (snapshot.asOf !== "2026-10-06T16:30:00.356Z" || list.length !== 503)
      throw Error("Archive mismatch");
    return;
  }
  const day = snapshot.asOf;
  const end = Date.parse(day + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(end) ||
    end > Date.now() ||
    list.length < 480 ||
    list.length > 530
  )
    throw Error("Date or membership missing");
  if (
    !snapshot.sources.prices.url.startsWith(
      "https://www.kaggle.com/datasets/darkmatternet/",
    )
  )
    throw Error("Missing price provenance");
  verifyPriceTime(day, snapshot.sources.prices.updated);
  let count = 0;
  for (const r of list) {
    if (!Array.isArray(r.filings) || !/^\d+$/.test(r.issuer) || r.news.length)
      throw Error("Unverified daily source");
    if (r.room || r.roomCheck) verifyRoom(r);
    if (r.filings.length && !snapshot.sources.filings) throw Error("Missing filing feed");
    filingIndex(r);
    if (!r.bars) {
      if (["close","move","gap","sma","vol","draw"].some(key=>r[key] != null))
        throw Error("Orphan metrics");
      continue;
    }
    if (
      r.source !== snapshot.sources.prices.url ||
      r.bars.length < 5 ||
      r.bars.at(-1)[0] !== day ||
      r.bars.at(-1)[1] !== r.close ||
      r.bars.some(
        ([d, p], i) =>
          !Number.isFinite(p) || p <= 0 || (i && d <= r.bars[i - 1][0]),
      )
    )
      throw Error("Misaligned prices");
    verifyIndicators(r);
    count++;
  }
  verifySessions(list);
  if (count < 0.97 * list.length) throw Error("Insufficient coverage");
}
function showEdition(snapshot) {
  edition = snapshot;
  const stamp = document.querySelector(".stamp"),
    box = $("edition");
  box.replaceChildren();
  const choice = el(
    "a",
    archived ? "Latest market data →" : "October archive →",
  );
  choice.href = archived ? "./" : "?archive=1";
  if (archived) {
    $("weightHelp").hidden = true;
    stamp.textContent = "ARCHIVE · 06 OCT 2026";
    box.append(
      el(
        "span",
        "Historical screen · Closes through Oct 5, 2026 · Archived headlines",
      ),
      choice,
    );
    return;
  }
  const { asOf, sources, rows } = snapshot;
  const info = el("details");
  const summary = el("summary");
  info.append(summary);
  watchClose(snapshot, stamp, info, summary);
  const publication = releaseClock(Date.parse(sources.prices.updated));
  info.append(el("p", "Prices through " + asOf + " · File published " + publication +
    " ET. The file date can advance before a new close is available.", "price-clock"));
  const missing = rows.filter(row=>!row.bars);
  if (missing.length)
    info.append(el("p","Missing price history · "+missing.map(row=>row.symbol).join(", ")+
      ". Choose Missing price history in the price filter to inspect these companies."));
  const links = {
    prices: "Prices · darkmatternet",
    finance: "Annual filings · DataHub",
    universe: "Constituents · DataHub",
    filings: "Filing activity · Catalyst Edge",
  };
  for (const [key, label] of Object.entries(links)) {
    const s = sources[key];
    if (s)
      info.append(
        link(label + " · published " + s.updated.slice(0, 10), s.url),
      );
  }
  info.append(
    el(
      "p",
      "End-of-day prices, not intraday quotes. Updates depend on publisher availability. Historical price adjustments may vary. The filing feed is partial and separate from the October headline archive.",
    ),
  );
  info.append(
    link("Refresh history · GitHub Actions",
      "https://github.com/Mantrapatel/Patel-Stock-Universe/actions/workflows/daily-market.yml"),
    el("p", "Checks scheduled at 03:27 and 12:27 UTC daily, plus 22:43 UTC on weekdays. A successful check can keep the same close. Use the date above for price freshness."),
  );
  box.append(info, choice);
  $("news").replaceChildren(
    new Option("All activity", ""),
    new Option("Company posts (" + rows.filter((r) => r.room).length + ")", "posts"),
    new Option("Recent SEC activity", "has"),
  );
  $("news").setAttribute("aria-label", "Company posts and SEC activity");
  $("restore").textContent = "Return to daily prices";
}

// NYSE core equity calendar, checked Dec 16, 2026. No extrapolation beyond
// the published schedule. This clock measures expected closes, not feed health.
const marketHolidays = new Set([
  "2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25",
  "2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25",
  "2027-01-01","2027-01-18","2027-02-15","2027-03-26","2027-05-31",
  "2027-06-18","2027-07-05","2027-09-06","2027-11-25","2027-12-24",
  "2028-01-17","2028-02-21","2028-04-14","2028-05-29","2028-06-19",
  "2028-07-04","2028-09-04","2028-11-23","2028-12-25",
]);
const shortSessions = new Set(["2026-11-27","2026-12-24","2027-11-26","2028-07-03","2028-11-24"]);

function closeGap(asOf, now = Date.now()) {
  const [today, time] = releaseClock(now).split(" ");
  if (asOf < "2026-01-01" || today > "2028-12-31" || asOf > today) return null;
  let latest = asOf, missing = 0;
  const end = Date.parse(today+"T00:00:00Z");
  for (let t = Date.parse(asOf+"T00:00:00Z"); t <= end; t += 86400000) {
    const date = new Date(t);
    const key = date.toISOString().slice(0,10);
    if ([0,6].includes(date.getUTCDay()) || marketHolidays.has(key) ||
        (key === today && time < (shortSessions.has(key) ? "13:00" : "16:00"))) {
      if (key === asOf) return null;
      continue;
    }
    if (key !== asOf) missing++;
    latest = key;
  }
  return {latest, missing};
}

// Compare published daily editions without changing the active cohort or chart.
function publishedPriceChange(snapshot,next) {
  const before = snapshot.sources.prices, after = next.sources.prices;
  const from = priceVersion(before.url), to = priceVersion(after.url);
  const published = Date.parse(after.updated), loaded = Date.parse(before.updated);
  if (next.asOf < snapshot.asOf || to < from || !Number.isFinite(published) ||
      !Number.isFinite(loaded) || !/^[a-f0-9]{64}$/.test(after.sha256) ||
      (to === from ? published !== loaded || after.sha256 !== before.sha256 : published <= loaded))
    throw Error("Inconsistent price release");
  if (next.asOf > snapshot.asOf) return {kind:"close",label:next.asOf+" close"};
  if (to === from) return null;

  const old = new Map(snapshot.rows.map(row=>[row.symbol,row]));
  const revised = [], gained = [], lost = [], unmatched = [];
  for (const row of next.rows) {
    const prior = old.get(row.symbol);
    old.delete(row.symbol);
    if (!prior || !Number(row.issuer) ||
        String(row.issuer).replace(/^0+/,"") !== String(prior.issuer).replace(/^0+/,"")) {
      unmatched.push(row.symbol);
    } else if (!prior.bars && row.bars) gained.push(row.symbol);
    else if (prior.bars && !row.bars) lost.push(row.symbol);
    else if (row.bars && JSON.stringify(prior.bars)!==JSON.stringify(row.bars))
      revised.push(row.symbol);
  }
  unmatched.push(...old.keys());
  const notes = [];
  for (const [label,symbols] of [["Revised history",revised],["Coverage gained",gained],
      ["Coverage lost",lost],["Unmatched listings",unmatched]]) {
    if (!symbols.length) continue;
    const extra = symbols.length > 8 ? " +"+(symbols.length-8)+" more" : "";
    notes.push(label+" ("+symbols.length+") · "+symbols.sort().slice(0,8).join(", ")+extra);
  }
  return {kind:"revision",label:next.asOf+" revision v"+to,
    message:"Same close date · v"+from+" → v"+to+" · "+
      (notes.join(" / ") || "No changes to the displayed price histories.")};
}

function watchClose(snapshot, stamp, info, summary) {
  const {asOf, rows} = snapshot;
  const coverage = rows.filter(r=>r.bars).length+"/"+rows.length+" priced · Sources";
  const clock = el("p");
  const status = el("span");
  status.setAttribute("role","status");
  let running = false, last = Date.now(), notice;
  const check = button("Check for price updates",()=>probe());
  info.append(clock,link("NYSE trading calendar","https://www.nyse.com/trade/hours-calendars"),
    el("p","Visible tabs check for new closes and revised price files every 30 minutes. Unexpected market closures may affect the estimate."),
    check,status);
  function paint() {
    const gap = closeGap(asOf);
    const behind = !gap || gap.missing > 0;
    stamp.classList.toggle("stale",behind);
    stamp.textContent = (!gap ? "DATE · " : behind ? "LAG · " : "EOD · ")+asOf;
    const label = !gap ? "Schedule unknown" : gap.missing ?
      gap.missing+" session"+(gap.missing===1?"":"s")+" behind" : "Daily close";
    summary.textContent = label+" · "+asOf+" · "+coverage;
    summary.classList.toggle("behind",behind);
    clock.textContent = gap ? "Latest scheduled NYSE close · "+gap.latest+
      " · Based on New York time and your device clock." : "Session count unavailable. Check the exchange calendar.";
  }
  async function probe() {
    if (running || edition !== snapshot) return;
    last = Date.now();
    running = check.disabled = true;
    status.textContent = "Checking…";
    try {
      const res = await fetch("./daily.json",{cache:"no-cache",signal:AbortSignal.timeout(20000)});
      if (!res.ok) throw Error();
      const next = await res.json();
      verifyEdition(next);
      const change = publishedPriceChange(snapshot,next);
      notice?.remove();
      if (!change) {
        status.textContent = "No newer close or price version · Checked "+releaseClock(Date.now())+" ET";
      } else {
        status.textContent = (change.message ? change.message+" " : "")+
          "This tab keeps your current research.";
        notice = el("a","Open "+change.label+" in a new tab ↗");
        notice.href = "./";
        notice.target = "_blank";
        notice.rel = "noopener";
        info.after(notice);
      }
    } catch {
      notice?.remove();
      status.textContent = "Could not verify the update. Still showing "+asOf+".";
    } finally {
      running = check.disabled = false;
    }
  }
  function tick() {
    if (edition !== snapshot || !info.isConnected) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
      return;
    }
    if (document.hidden) return;
    paint();
    if (Date.now()-last >= 1800000) probe();
  }
  paint();
  const timer = setInterval(tick,60000);
  document.addEventListener("visibilitychange",tick);
}
