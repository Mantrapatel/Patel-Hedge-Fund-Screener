# Patel Stock Universe — Evidence-first equity screener

A research terminal for scanning a public-company universe, tracing company and event claims to sources, and keeping missing evidence visibly unresolved. This is a software project and research prototype, not an investment product.

[Open Patel Stock Universe](https://mantrapatel.github.io/Patel-Stock-Universe/)

## Market Atlas · Public edition

Explore the latest published daily closes in [Market Atlas](https://mantrapatel.github.io/Patel-Stock-Universe/). Start with Broadcom, replay the last ten sessions on the map, then pin two securities under Compare. Vary the weights to inspect the historical basket path, drawdown and return contributions.

Inside the drawdown ranks declines by depth. Choose a trough to see the peak, first recovery if observed, and the loss or offset from each holding. Each contribution is the change in that position’s value between the basket peak and trough divided by the total basket value at the peak. These contributions sum to the basket decline before rounding. The latest tied peak and first tied trough define each interval.

Compare includes a daily return correlation matrix and volatility contributions for two to four positively weighted holdings with at least eight aligned returns. The calculation tracks the drift of each holding as prices change. Small samples are descriptive and should not be extrapolated. Flat series have undefined correlations.

### Peer benchmark

Compare a basket against all eligible daily listings or one sector. This custom series starts at 100, assigns equal capital to each eligible issuer and holds those positions without rebalancing. The comparison excludes positive-weight holdings and their other share classes. A peer needs a source, issuer ID and every closing date in the basket window. The first eligible ticker alphabetically represents each issuer. At least five peers must qualify. Current membership introduces survivorship bias. This is a historical price comparison, with no official index or total-return claim.

The return gap is the basket return minus the peer return in percentage points. Beta uses daily return covariance divided by peer variance. Correlation measures linear co-movement. Daily tracking error uses sample standard deviation of daily return differences. Risk statistics require eight returns and undefined values are withheld. Compare includes a separate CSV with both paths, input weights, membership and price source. The basket report and Python replay remain independent of this exploratory comparison. Archive issuer coverage is incomplete, so this feature is daily only.

### Reproduce a portfolio study

Under **Compare**, add one to four securities and adjust their relative weights. Use **Print / PDF** for the attributed research sheet, **Save basket** for the machine-readable record and **Save source snapshot** for a separate reference copy. Only positively weighted positions are exported. Open an unchanged basket against matching data to restore its weights. The browser recalculates the model before replacing any selections.

Run the following with Python 3.9 or newer, substituting the downloaded filenames.

```sh
python3 -B verify_portfolio.py basket.json snapshot.json
# Optional daily comparison with the same weights and snapshot
python3 -B verify_portfolio.py basket.json snapshot.json comparison.csv
```

Omit the second path to check against the corresponding daily or archived snapshot in this checkout. The verifier independently recalculates the price path, drawdown episodes, returns, volatility, attribution and pairwise correlations. Calculated values allow small floating-point differences. Identity, dates and prices must match. Use an independently trusted snapshot for validation. Anyone can edit both files, and proportional changes to all input weights leave the same portfolio. No digital signature or provider certification is implied.

For the optional desktop and mobile smoke test, make Playwright available to Node and install Chrome. Run `node browser-check.cjs` from the project root. Provide the GitHub Pages URL as an argument to test a deployed copy.

The daily edition uses up to 60 end-of-day closes per security. The date in the header identifies the actual last close. The [October 2026 archive](https://mantrapatel.github.io/Patel-Stock-Universe/?archive=1) retains its own original prices and headlines. The daily edition keeps recent filing activity separate from news sentiment. Neither mode provides intraday prices. The Method panel explains the formulas, missing observations and risk of hindsight. Headline keywords measure wording only.

Run from the repository root with Python 3.9+ and Node 24.

```sh
python3 screener.py
python3 -m unittest test_screener
node --test atlas-tests.mjs
python3 -m http.server 8000 --directory docs
```

The financial CSV and adapted financial data in docs/screen.json are credited to [DataHub / datasets](https://github.com/datasets/s-and-p-500-companies-financials/tree/58cbd56a6e7069019a946fe369b62bfc709eba01) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The extract was filtered to matching securities and filings, with margins calculated from reported figures. See the individual company source links and [constituent list](https://github.com/datasets/s-and-p-500-companies). The archive has uneven coverage. It cannot establish investment performance.

## Refresh the public edition

[Refresh history](https://github.com/Mantrapatel/Patel-Stock-Universe/actions/workflows/daily-market.yml) distinguishes scheduled runs from manual dispatch. The requested UTC windows are 03:27 and 12:27 daily and 22:43 Monday through Friday. GitHub may delay or skip runs. Compare the validated close dates in each run summary with the published date under Sources. A successful workflow can leave prices unchanged, and a Pages build can still be pending.

With an authenticated GitHub CLI, run `python3 -B check_market_update.py` to compare the deployed revision and price version with Kaggle metadata. The latest GitHub Pages deployment and its successful Actions run must match main. The live daily snapshot must also match the local and committed bytes. A result of `current` means version parity only. Check the reported close date separately. The optional `--dispatch` flag requests the repository's existing refresh workflow only for a higher, later price version with the same license. It waits at least 30 minutes after publication and two hours after the last workflow start. It skips busy workflows and stops for review after failures or a successful run that did not publish the available version. Inspect Actions and Pages after a request. This fallback requires an active caller and cannot guarantee delivery.

Run `python3 -B refresh.py` from the repository root with Python 3.9+, curl and Git. On a GitHub revision API HTTP error, the refresh checks up to 32 commits of public Git history without checking out files. It rejects a revision at the shallow boundary or a file that differs from the current repository tip. The CSV download remains pinned to the file commit. Then run `python3 -B -m unittest test_screener test_refresh` and the browser checks. The pipeline resolves version-specific sources, validates ticker and company names, rejects duplicates and date regressions, and writes only docs/daily.json. It rejects price files more than five days behind or covering less than 97% of the matched universe. A missing session truncates the affected history. The method uses observed common dates and has no independent exchange calendar. The public page displays a stale warning after four days. For daily experiment verification use the Git revision containing the same daily.json.

- Prices come from [darkmatternet](https://www.kaggle.com/datasets/darkmatternet/s-and-p-500-stocks-25-years-of-data-updated-daily), labeled CC0 on Kaggle. The dataset does not specify how every historical corporate action is treated. The system uses Close without further adjustment. The provider file must be published at or after 16:00 New York time on the observation date or later. Same-day ingestion also waits until 17:00 ET. This conservative rule can delay early-close sessions. The release timestamp alone cannot certify a final settlement price.
- [Constituents](https://github.com/datasets/s-and-p-500-companies) and [annual financials](https://github.com/datasets/s-and-p-500-companies-financials) come from DataHub / datasets. The Sources panel links the precise revisions. Financial facts require matching ticker and CIK. The two share-class separators are normalized.
- Matched SEC activity links are adapted from [Catalyst Edge](https://www.kaggle.com/datasets/catalystedge/sec-catalyst-signals-daily) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The subset retains that license. Only unique SEC filing links with matching issuer IDs and recent feed dates are retained. Coverage is partial. The source feed can be unavailable.

## Extended Node application

The following server features are available when running the Node app separately.

- A sourced, S&P 500-derived company universe with explicit membership and coverage limitations.
- A company and catalyst research workflow that separates discovered headlines from read source content and keeps company/event identity attached to results.
- Completed-session price views with the **dotted SMA5** convention; charts do not claim that a crossing predicts future gains.
- News and calendar views, SEC issuer fundamentals and ownership-filing review, company-relationship context, historical replay, a manual options-risk calculator, and research/audit workflows.
- Fail-closed states: unavailable or incomplete inputs are labeled; they are not converted to zero, a positive verdict, or an implied prediction.

## Data and limitations

The code uses public endpoints and pages from Nasdaq Trader, S&P Global, Yahoo Finance, SEC EDGAR, Federal Reserve, EIA, BLS, CoinDesk and Google News. Provider availability, rate limits, response shape, publication lag, coverage and terms can vary. Public-source retrieval is not a real-time market-data entitlement. Check data timestamps and source identity in the interface before relying on a displayed observation.

A scan may stop at its request/time budget. Completed rows can be retained while unattempted rows remain unresolved. Index membership may change after retrieval. The project has **not** validated a predictive edge, investment performance, or guaranteed return. It does not place trades or connect to a broker. Options calculations require manual inputs and contract terms; they are not an option chain or an execution quote.

## Optional Node deployment

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Mantrapatel/Patel-Stock-Universe)

The blueprint runs a single Node web service on the free plan. Local SQLite history is temporary and clears on sleep, restart or redeploy. The first visit after inactivity can take longer. Keep copies of any results you need.

## Run locally

Requirements: Node.js 24 or newer (the local runtime uses Node's built-in SQLite support).

```sh
npm test
node server.mjs
```

`npm test` builds the ignored page/runtime artifacts first, then runs the deterministic suite. Open http://127.0.0.1:8787. Internet access is required for source-backed research actions. The project has no external runtime library requirement for the build and deterministic tests; package metadata retains migration tooling dependencies.

## Verification snapshot

The source snapshot was checked with Node.js v24.22.3: **511 deterministic tests passed**, the connected Worker/page build passed, and the diff check passed. Local browser checks covered the derived-universe disclosure and AJG→MSFT→AAPL company switching. These checks do not certify every provider, feature, device size, or the production Site.

## Repository contents

The public source package intentionally omits local agent skills, internal research-cycle notes, runtime databases, private deployment settings, environment variables and credentials. The application source contains a dated research snapshot; use its displayed timestamps and limitations.

No open-source license is granted by this repository.

## Verification and open research

The interactive price inspector supports keyboard, pointer and touch input. Its sector comparison holds the cohort fixed over the selected range, excludes the selected security, requires at least five peers with matching dates and shows the median and interquartile range of cumulative price changes. Pre-window closes are used for SMA5 warmup when available.

| Area | Public release | Next evidence required |
| --- | --- | --- |
| Market data | Dated snapshot, up to 30 closing prices per security | Redistribution rights, exchange calendar, split and dividend reconciliation, stale-data tests and reliable updates |
| Fundamentals | One annual period per matched issuer | Filing-time history with revisions, period consistency, source reconciliation and sector-specific ratios |
| News | Confirmed company stories and transparent keyword labels | Wider licensed coverage, duplicate story detection and measured classification accuracy |
| Portfolio | Aligned historical contributions, risk and correlation | User-selected benchmark, longer samples, transaction costs and stress tests |
| Strategy research | Daily moving-average tests with next-close execution, fees and independent replay | Point-in-time universe and walk-forward validation |

No institutional adoption or superiority claim is implied. A prospective comparison would require identical tasks, data access, accuracy checks and measured completion times.

## Strategy Lab

Select a ticker and open Strategy Lab. Use the archived closes or import a CSV with Date, Symbol and Close headers for that exact ticker. Select the adjustment basis documented by your source. An unchecked raw series can mistake a share split for an investment loss. The lab withholds local results until you specify split-adjusted closes, split and dividend adjusted closes, or confirm there were no splits over a raw series. Version 3 exports include this user declaration. The verifier checks its presence and allowed values but cannot validate it against the provider. The browser reads local prices in memory. Changing companies clears the import. A file is self-reported and the date and ticker checks cannot establish its provenance.

The rule observes the trailing average at one close and trades at the next available close. Differences within 1e-12 of the larger absolute price are treated as ties. Both paths end in cash and incur the specified cost on each order. No extra dividend cash flows, interest or taxes are added. The chart and ledger expose interval timing and exposure. Selecting a recent segment after observing the full history can introduce bias.

Download the experiment JSON and run `python3 verify_experiment.py path/to/experiment.json`. This independent Decimal implementation maintains cash and shares, checks each order, calculates drawdown and reconciles summary metrics. Archive exports are checked against the repository snapshot. For local imports the JSON alone verifies arithmetic only. Run `python3 verify_experiment.py experiment.json original.csv` to also compare the ticker, dates and closes with your original CSV. New CSV exports include a SHA-256 digest of the original bytes. Even a line-ending change will fail the byte check. Legacy exports can compare rows only. A file match cannot establish that the provider is reliable or that the prices are genuine. The export contains the input prices, so check redistribution rights before sharing it.


### Peer comparison replay

Download the comparison CSV, basket JSON and matching source snapshot from Compare. Python independently reconstructs the selected cohort, held issuer exclusions, initial weights, both paths and their gap. New CSV exports store full-window beta, correlation and daily sample tracking error on the first row only. Blank metrics indicate insufficient observations or undefined values. The CSV selects the peer group. Check the printed group against your intent and use a trusted snapshot. Earlier ten-column files lack risk statistics and require a new export.

### Factor screen

Combine up to eight numeric conditions with the existing search, sector, fundamentals, trend and coverage filters. Thresholds use unrounded values. Cash flow, net income, assets and revenue use billions of USD. Percent thresholds use percentage points, so enter 15 for 15%. Missing inputs never qualify. Repeating the same metric with lower and upper bounds creates a range.

Each step counts survivors and missing observations among the remaining rows. Exact ticker searches take priority over partial name matches. The same selection drives Atlas, the table and its CSV. Pinned portfolio members remain independent. A saved screen stores criteria and table sort in browser storage, separately for daily and archived data. Reapplying it recalculates membership on the loaded snapshot. Keep the CSV for a record of prior results.

### Sector percentiles

Use **Factor screen → Sector leaders** for listings at or above the 75th sector percentile in both net margin and four-session return. Switch the results table to **Sector percentiles** to sort any of six measures. Expand a company’s metric to inspect its value, peer median, and lower, tied and higher counts.

Each metric uses the full edition before any filter. Exclude the selected symbol and missing values. Require at least five other listings in the same sector. Compute 100 × (lower + tied / 2) / covered peers on unrounded values. The display rounds to one decimal. CSV includes unrounded ranks and peer counts. A higher percentile indicates a larger value, including for volatility. Drawdown is signed, so a value closer to zero is larger. Annual comparisons may span different fiscal years. This listing-level measure includes separate share classes. The equal-weight basket benchmark uses a distinct issuer-level cohort.

### What missed the screen?

Open the breakdown below the factor rules. The starting population already reflects search, dropdowns and watchlist scope. Every listing belongs to exactly one group. It passes, misses one numerical cutoff, lacks one required value, or has multiple exclusions. A missing measurement includes an unavailable sector percentile.

Choose a rule and an excluded listing to preview a single change. The preview moves that boundary to the listing’s exact measurement, includes ties and leaves all other conditions fixed. When an exclusive rule excludes an equal value, the gap is zero. The preview includes that boundary. The displayed gap is rounded and the exact cutoff expands separately. Previews leave the active selection, exports and saved screens unchanged.

### Independently replay a screen

Under **Factor screen → Export a reproducible screen**, download both files. Keep the original bytes of the source JSON. Formatting it, or saving a different snapshot with the same date, changes its SHA-256 fingerprint. The separate basket export can use different JSON formatting.

From the repository root, replace the two example filenames with your own.

```sh
python3 -B verify_screen.py record.json source.json
```

The Python verifier uses only the standard library and the adjacent verify_portfolio.py, screener.py and market_calendar.py modules. It reconstructs the starting set, exact-ticker precedence, annual and price conditions, sector percentiles, ordered pass counts, one-rule exclusions, multiple exclusions and sorted matches. It supports daily and archive files. For daily snapshots it recomputes SMA5, the gap to SMA5 and the four-session return from the last five closes. Volatility and drawdown require eleven closes for ten returns. Shorter histories must match the ending dates of longer histories. Within the observed date range, ingestion and replay also check the [2026–2028 NYSE schedule](https://www.nyse.com/trade/hours-calendars). Early closes count as sessions. An unexpected closure requires review against official notices before updating the schedule. This check cannot detect a missing session beyond the ends of the supplied history or a market-wide omission outside the calendar years covered. Financial figures and archive metrics come from the supplied snapshot. These checks cannot authenticate the underlying prices or filings.

Review the record before sharing. It includes search text, active watchlist symbols if restricted to a watchlist, and tickers that miss one rule. Verification establishes consistency with the supplied criteria and source. It cannot prove authorship, detect equivalent criteria producing identical outputs, or authenticate a file pair changed together. For independent checks use a trusted snapshot from the matching Git revision.

### Compare daily snapshots

Under Factor screen, choose **Compare daily snapshots**. Load the [fixed December 11 baseline](https://github.com/Mantrapatel/Patel-Stock-Universe/blob/11b8243b00d7ac6dd0cc8c042292e22aa0ef990a/docs/daily.json) or open a trusted earlier daily source JSON. The published baseline is checked against a pinned SHA-256. Local files are parsed in the browser and their origin is unverified. The October archive is excluded.

The current rules, dropdowns and active watchlist apply to both snapshots. Each snapshot supplies its own peer ranks. An exact ticker in either snapshot takes precedence over partial name matches for the comparison. Symbols with different issuer identifiers or absent from one universe are shown separately. Changes involving unavailable measurements, filing coverage or company posts are separated from threshold crossings. A retained match can still have a revised close, annual filing date or SEC link set. This compares two data releases, including revisions on the same closing date. It is not a point-in-time return study.

### SEC feed changes

Open **Factor screen → Compare daily snapshots** and load the published baseline. The SEC feed comparison covers listings matching either screen that share a ticker and issuer ID in both snapshots. Filter by feed presence, reported form or ticker. Each accession links to an EDGAR filing index. Use the [SEC search tools](https://www.sec.gov/search-filings) to check the original document and filing date. Form labels and update dates are supplied by the partial feed. A changed label for a shared accession is counted once as a metadata difference. A missing link does not establish withdrawal. Comparisons are withheld when either edition lacks a filing feed.
