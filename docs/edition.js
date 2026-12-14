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

function verifyEdition(snapshot) {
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
  if (archived) {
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
  let count = 0;
  for (const r of list) {
    if (!Array.isArray(r.filings) || !/^\d+$/.test(r.issuer) || r.news.length)
      throw Error("Unverified daily source");
    if (r.room || r.roomCheck) verifyRoom(r);
    for (const filing of r.filings) {
      const match = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\/(\d{18})\/(\d{10}-\d{2}-\d{6})-index\.htm$/.exec(filing.url);
      if (
        !snapshot.sources.filings ||
        !match ||
        match[1].replace(/^0+/, "") !== r.issuer.replace(/^0+/, "") ||
        match[2] !== match[3].replaceAll("-", "") ||
        (filing.form !== undefined &&
          (typeof filing.form !== "string" || !/^[A-Z0-9][A-Z0-9 /-]{0,23}$/.test(filing.form)))
      )
        throw Error("Unverified filing identity");
    }
    if (!r.bars) {
      if (r.close != null || r.move != null || r.gap != null)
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
    const trailing = r.bars.slice(-5).map((b) => b[1]);
    if (
      !Number.isFinite(r.sma) ||
      Math.abs(trailing.reduce((a, b) => a + b, 0) / 5 - r.sma) > 1e-7
    )
      throw Error("Invalid SMA");
    count++;
  }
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
  const lag = (Date.now() - Date.parse(asOf + "T20:00:00Z")) / 86400000;
  stamp.textContent = (lag > 4 ? "STALE · " : "EOD · ") + asOf;
  if (lag > 4) stamp.classList.add("stale");
  const info = el("details");
  info.append(
    el(
      "summary",
      (lag > 4 ? "Delayed snapshot · " : "") +
        "Daily close · " +
        asOf +
        " · " +
        rows.filter((r) => r.bars).length +
        "/" +
        rows.length +
        " priced · Sources",
    ),
  );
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
