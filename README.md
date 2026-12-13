# Patel Hedge Fund — Evidence-first equity screener

A research terminal for scanning a public-company universe, tracing company and event claims to sources, and keeping missing evidence visibly unresolved. This is a software project and research prototype, not an investment product.

[Open Patel Hedge Fund](https://hedge-catalyst-discovery.mpatel398.chatgpt.site)

## What it includes

- A sourced, S&P 500-derived company universe with explicit membership and coverage limitations.
- A company and catalyst research workflow that separates discovered headlines from read source content and keeps company/event identity attached to results.
- Completed-session price views with the **dotted SMA5** convention; charts do not claim that a crossing predicts future gains.
- News and calendar views, SEC issuer fundamentals and ownership-filing review, company-relationship context, historical replay, a manual options-risk calculator, and research/audit workflows.
- Fail-closed states: unavailable or incomplete inputs are labeled; they are not converted to zero, a positive verdict, or an implied prediction.

## Data and limitations

The code uses public endpoints and pages from Nasdaq Trader, S&P Global, Yahoo Finance, SEC EDGAR, Federal Reserve, EIA, BLS, CoinDesk and Google News. Provider availability, rate limits, response shape, publication lag, coverage and terms can vary. Public-source retrieval is not a real-time market-data entitlement. Check data timestamps and source identity in the interface before relying on a displayed observation.

A scan may stop at its request/time budget. Completed rows can be retained while unattempted rows remain unresolved. Index membership may change after retrieval. The project has **not** validated a predictive edge, investment performance, or guaranteed return. It does not place trades or connect to a broker. Options calculations require manual inputs and contract terms; they are not an option chain or an execution quote.

## Free deployment

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Mantrapatel/Patel-Hedge-Fund-Screener)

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
