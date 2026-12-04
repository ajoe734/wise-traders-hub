# AGENTS.md

legendflow — React 18 + Vite + TypeScript 前台，Lovable Cloud（Supabase）後端。

## Agent skills

### Issue tracker

Issues 以本地 markdown 檔管理，放在 `.scratch/<feature-slug>/`。See `docs/agents/issue-tracker.md`.

新功能 issue 必用範本 `docs/agents/issue-template.md`，強制包含**驗收標準**、**頁面／路由清單**、**資料來源**三區塊。


### Triage labels

Use the five Status labels in `docs/agents/triage-labels.md`.

### Module boundaries

持倉看板五個深模組的邊界由機制強制，不靠自律：`npm run check:module-boundaries`（ESLint + Vitest + CI 三重）。
規則與理由見 `docs/adr/0001-checkup-five-deep-modules.md`。

### Holdings visual prototypes

Keep unapproved drawer design directions on runtime-guarded `/e2e/*` fixture routes and reuse production chart primitives; why: visual comparison must not alter live financial behavior or expose fabricated data on published hosts.

### Live holdings summary

Resolve holdings drawer metadata through `getMultiMeta` with the same overrides as holding cards, adapting `primaryIndustry` to legacy `industry` consumers; why: drawer identity and exports must not fall back to stale seed classifications.

Use `HoldingsVisualSummary` for the approved summary and its fixture preview; `buildLiveHoldingsSummary` projects existing ledger totals and `aggregateBySector` weights without querying or recalculating cost basis; why: prototype and live animations must agree without becoming a second financial ledger.

Render peer premiums through `ValuationSpectrum` from existing valuation hook results, and keep bucket evidence selectable rather than repeating summary distributions; why: presentation must not create another valuation calculation or duplicate portfolio composition.

### Journal current holdings

Render the journal-detail current-holdings grid only from `useExpertHoldingsBundle` and its public projection gate; why: weekly editorial data must not become a second holdings ledger or leak unverified economic numbers.

### Position history ledger

Treat `position_events` as the append-only source for member-visible holding changes while `useExpertHoldingsBundle` remains the only source for current positions; why: weekly content, mutable trade aggregates, and immutable transaction history have separate responsibilities.

### US snapshot evidence

US daily snapshots require Nasdaq dated historical OHLCV and provenance; all snapshot consumers filter `is_usable`, and repairs use the service-only atomic `rebuild_us_snapshots` with full originals in audit logs; why: captured live prices must never be relabelled as settled sessions or silently repair historical performance.


### Subdirectories

Read nested `AGENTS.md` in `src/checkup` and `supabase/functions` before edits; follow the latter's history-backfill lifecycle rule to prevent lost wakeups.

### Domain docs

Single-context：根目錄 `CONTEXT.md`（領域語彙，禁放實作細節）加 `docs/adr/`（不可逆且有取捨的決策）。See `docs/agents/domain.md`.

### Valuation fundamentals

Keep `tw_sales_basis` backend-only with no direct anon/authenticated grants; members use `valuation_peer_multiples` and sync uses `filingVersionStore`/`commit_valuation_filing`; why: member estimates do not require exposing the entire internal denominator table.

Holdings-drawer PE/PB/PS denominators come only from the read-only `valuation-fundamentals` Edge Function (pure math in `_shared/fundamentalsBasis.ts`, shared with Vitest); it reads only the database (filings `valuation_filing_versions`, prices `tw_price_history`, month revenue `tw_month_revenue`, shares `official_share_registry`) and returns `DATA_PENDING` + enqueues `market_data_requests` when data is missing; PE/PB/PS stay separate evidence, never intersected; personal scenarios stay device-local; why: keeps tokens server-side and forbids price-derived denominators.

Client fundamentals cache freshness starts at request start; expired or Taipei-cross-day requests are not reused, and only the current in-flight request may cache or clear its entry; why: stale data must not pose as a new filing or overwrite newer requests.

Filing-refresh queue picks and state writes go only through `selectFilingQueue` / `updateFilingState` (`_shared/filingVersionStore.ts`; failures retry oldest-attempt first, writes guarded by symbol+period+source); why: errors stay retryable and runs cannot clobber newer filings.

### Expert monthly payroll

Payouts come only from pure `src/lib/expertPayroll.ts`: expert_amount is recognized in the Taipei month its period ends (paid_at + cycle; yearly = 12 installments); refunds drop unmatured installments only. Paid months snapshot into `expert_payouts`; split precedence plan > `expert_split_settings` > global in `calcSplit`; why: pay only for completed service.

### Teacher payroll statement

Teacher self-service statements fetch only their own raw rows via `expert-payroll-statement` (`requireExpertOwnerOrAdmin`) and compute with the same `preparePayrollData` + `computePayroll` + `buildPayrollExportRows` as the admin tab; why: teacher and admin figures must never diverge, and teachers must not read other teachers' data.

### First-orders promo

The per-expert free-commission rule is applied only at payroll time by `computePayroll`'s `MonthlyPromo` (first N recognized items of each expert-month by paid time, excluding tester/checkup transactions, expert gets the item's full net); `revenue_splits` always keep the base ratio and DB `recompute_expert_promo` only reverts legacy `first20_free` rows; why: the promo counts per payroll month, so a per-order flag would mislabel cash-flow splits.

### Admin subscriber counts

Admin "active students" counts go only through `src/lib/activeSubscribers.ts` (active + unexpired, per-person dedupe, exclude expert owner/testers, unpaid split out); payroll-vs-cash explanations come only from `payrollReconciliation` in `expertPayroll.ts`; why: each admin page had its own definition and yearly deferral looked like missing money.

### Teacher articles

Blog-style teaching articles live in `expert_articles`, separate from `expert_signals`; block parsing, layout recommendation and trial excerpts come only from pure `src/lib/articleLayout.ts`, and visibility (subscription, publish time, trial) is enforced by RLS/RPC, never by the client; publish notices only via `article-push` + `_shared/articlePushCore.ts`, deduped by `claim_article_push`; why: articles must never touch holdings/signal ledgers, and layouts may restyle but never reorder content.

### PDF export authorization

Factsheet requests must include an explicit export type and expert ID and use `requireExpertOwnerOrAdmin`; journal and legacy requests remain `requireCompanyAdmin` only. Never derive identity from request body fields; why: expert self-export must not widen journal permissions or permit cross-expert authorization.

### Campaign attribution

Persist anonymous first touch on login with original expiry; platform reports paginate and use `platformAttribution`; why: no lost sources, false signups or duplicated revenue.

First-touch UTM (missing = `direct`) goes through `src/lib/analytics/marketing.ts`; GA4 events and SPA page_views go only through `src/lib/analytics/ga4.ts` (direct gtag, PII-stripped, disabled on /company /admin /e2e, never also pushed to GTM dataLayer); every checkout entry uses `trackCheckoutEntry`; admin conversion/funnel/source reports aggregate in database RPCs, never raw event rows in the browser; why: PostgREST row caps silently truncated counts and direct checkout links inverted the funnel.

Short-link `/s/:slug` landings fill a missing `utm_campaign` with the slug through the single pure rule in `src/lib/preserveUtm.ts` (`shortLinkSlug` / `withShortLinkCampaign` / `landingUtm`), applied at every capture site (redirect target, first touch, visit row); no utm at all stays `direct`, an existing campaign is never rewritten, and other utm keys are neither added nor changed; why: the visit row and first touch are captured on the `/s/` URL before the redirect, so filling only the redirect target would leave IG bio traffic unattributable.

### Financial quota reporting

Use `finmindUsage` with paginated job logs, completed-symbol deduplication and timestamped upstream observations; why: aggregate counts and internal pools cannot establish unique symbols or provider quota.

### Stock classification evidence

Classify stocks from the official MOPS main-business text (`_shared/mopsBusiness.ts`) into the taxonomy's supply-chain-tiered industries; only rows passing `isAdoptedClassification` (reviewed, or confidence at or above the threshold with evidence) reach the front end or peer universes, others stay in the admin pending list; why: unevidenced AI guesses mislabeled upstream materials as downstream boards and polluted peer valuation.

Refresh adopted classifications from the database on holdings entry and tab focus, retaining device cache only for failed reads; generate peer groups from adopted database classifications and exclude unsupported legacy includes through `reviewedPeerOverride`; why: approved supply-chain corrections must not remain hidden behind daily cache or old static categories.

Use `buildLivePeerGroups` for drawer peers and `filterSupplyChainPeers` for snapshot/portfolio peers; both require adopted primary industry codes, never secondary, broad or custom-group fallback. `rankPeerCandidates` enforces the same primary-business gate in fundamentals; notify consumers after admin saves across tabs; why: all valuation paths must isolate supply-chain products without admitting stale or pending classifications.

Industry-chain evidence comes only from monthly `refresh-industry-chain` (authorized TPEx platform) via `tpexChainParser`, `buildChainReview` and `resolveChainClassification`; scan every pending row, map new codes only by unambiguous exact approved sub-item names, adopt only with matching primary business or valid highest revenue evidence, guard writes by reviewed state and observed timestamp, and log every outcome; why: monthly evidence must reduce manual review without guessing products or overwriting concurrent decisions.

### Annual-report revenue mix

Diversified-company primary weights come only from `stock_annual_revenue_mix` (official shareholder annual reports parsed by `_shared/annualReportMix.ts`, totals 95–100.5%); `refresh-industry-chain` remaps stored products through `productSourceMap` by exact name on every run and unmapped products rank but can never win; why: AI estimates and fuzzy product matching must not auto-adopt classifications.

### Traffic metrics

Use `trafficQuality` for metrics, `trafficRecovery` for recovery, and `ga4Reconcile` for the separate GA4 comparison view; run `check:traffic` after changes. Count named pages, never infer event-time login; why: prevents invented history and mixed-source totals.

### Plaid brokerage holdings

Firstrade holdings via Plaid go only through `plaid-link` (pure rules incl. revoke attempts in `_shared/plaidCore.ts`); only the institution Plaid `/item/get` reports as Firstrade is kept, others are removed at once; access tokens live only in the service-role-only `plaid_access_tokens`, drafts are written only by the locked `plaid_replace_drafts` RPC that re-checks connection state, and disconnect blocks sync first, keeps the token only until `/item/remove` succeeds, and never extends the first 24h deadline; why: delayed syncs must not revive holdings and revocation must stay retryable.

Confirmed Plaid snapshots reach journals only by pre-filling existing editor rows through pure `src/lib/plaid/journalImport.ts` (gap vs `useExpertHoldingsBundle` ledger, symbol/name/quantity only, deduped by source key); why: a holdings snapshot is not a trade and must never invent actions, prices or exits.

### Post-auth return path

The page to return to after sign-in is read and cleared only through `src/lib/postAuthRedirect.ts` by all four entry paths (email login, email register, LINE login, LINE register); why: registering from checkout used to drop the visitor in the member home instead of the checkout they came from.
