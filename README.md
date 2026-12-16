# Indozuki ServicePulse — ITSM KPI, SLA & Escalation Intelligence

A single-file, browser-only reporting tool for Zoho SDM / ServiceDesk Plus ticket exports.
It is built for monthly service reviews (MSR), quarterly business reviews (QBR) and the daily SLA watch.

## What to deploy

`dist/Indozuki-ServicePulse.html` is the production file. It is fully self-contained:

| Concern | How it is handled |
|---|---|
| No CDNs | Tailwind is compiled at build time; Chart.js, PapaParse, JSZip and PptxGenJS are inlined from pinned npm versions |
| Fonts | Inter and Plus Jakarta Sans are embedded (base64 woff2). There is no Google Fonts call |
| Icons | Only the Lucide icons the page uses are included (about 37 of 1,500) |
| Data privacy | A Content-Security-Policy blocks all network access (`connect-src data: blob:`), so CSV data cannot leave the browser |
| Hosting | Any static host (IIS, SharePoint document library, intranet). It also opens straight from disk |

On IIS, serve it as a static `.html` file. If your server adds its own CSP header, it must allow `'unsafe-inline'` for script and style, plus `data:` and `blob:` for images, fonts and connect. Both CSPs apply, and the stricter one wins.

## Build

Requires Node.js 18 or later.

```bash
npm ci            # installs the exact pinned versions from package-lock.json
npm run build     # -> dist/Indozuki-ServicePulse.html
npm run check     # build + fail if any external URL is referenced
npm test          # run unit & integration tests
```

Edit `src/index.html` or `src/modules/*.js` and rebuild the distributable after making application changes. Never add `<script src="https://...">` or `<link href="https://...">`: the build refuses them.

## Using it

1. **Upload CSV** (or drag and drop). Columns are auto-detected. Fix any of them under **Mapping & SLA Rules**.
2. Pick a **Reporting Period**. The options are:
   - this or last week, month, quarter and financial year;
   - rolling 7, 30 or 90 days, 6 months or 12 months;
   - all data, or a custom range.
3. Every number is compared with the **previous like-for-like period** (last month vs the month before, Q2 vs Q1, and so on).
4. Pick a **Date Basis**.
   - *Logged in period* shows incoming tickets and outcomes for those tickets.
   - *Resolved in period + open backlog* displays resolved activity and open work. The Service Review Scorecard measures SLA attainment on tickets resolved within each comparison period and reports backlog at period end.
5. Trend charts switch automatically between daily, weekly and monthly buckets depending on the period length.

### Settings that matter for a service review (Mapping & SLA Rules)

| Setting | Default | Why |
|---|---|---|
| Resolution / response targets per priority | P1 4h/0.5h · P2 8h/1h · P3 24h/4h · P4 48h/8h | Used when the CSV has no SLA Status or DueBy |
| SLA verdict source | Auto (CSV SLA Status → DueBy → targets) | Use "Recompute" to apply your contract rules uniformly |
| Compliance method | Strict (measured resolved tickets and open breaches) | "All tickets" also counts measured open tickets that are within SLA. Rows without SLA evidence are excluded from both methods |
| Compliance target | 95% | Drives every met / at-risk / missed status and the target lines |
| Business hours / pause on hold | Off | Turn on if the contract measures business hours or excludes customer wait time |
| Financial year start | April | Drives the quarter and FY periods |
| FCR target / max reopen % / aged-backlog days | 65% / 5% / 15 days | Scorecard targets |
| Service credit % per point, cap | 0 (off) / 10% | Shows credit exposure when resolution SLA is below target |
| Excluded statuses | cancelled, duplicate, spam, test | These tickets never count anywhere |

Settings are saved per browser (localStorage).

## Ownership and escalation

1. Upload a CSV and open **Manage ownership** from the Service Delivery workspace. Add managers and escalation contacts in the directory.
2. Assign each group to one manager. Use the search field to find groups. Unassigned groups and existing ownership conflicts appear first. Assigning a new manager transfers the group. Group matching ignores case and spacing differences. Blank group values need correction in the CSV or column mapping.
3. Open **Review drafts**. A current queue draft uses open tickets in the uploaded snapshot. A performance draft uses tickets resolved in the selected period. Both use the manager’s owned groups in the loaded CSV. Review each manager’s To and CC before exporting.
4. Download a single `.eml` or select managers and download one ZIP of Outlook drafts. The escalation contact is suggested for urgent queue reports only when enabled for that manager. It can be selected manually for other drafts. A missing manager email, missing ticket scope or unresolved ownership prevents routing.

The optional upload setting prepares urgent drafts locally for P1 open tickets, overdue or aged tickets, or late first responses. Outlook or the system mail app handles review and sending. Sample data is available for exploring the dashboard. Drafts require an uploaded CSV. Legacy demo addresses are removed from saved configuration when both placeholder addresses match.

**Customer scorecard** downloads a standalone HTML report with the selected scope, SLA targets, denominators, previous and current results, and backlog. It contains aggregate measures without manager names, ticket details or assignees.

## Outputs

- **Service Review Scorecard** (Leadership tab): target, previous period, this period, change, status and a 6-period trend line. **Copy table** pastes straight into Excel, Teams or email.
- **PowerPoint decks** (fully editable): Leadership (7 slides, includes the scorecard), SLA Watchlist, Service Desk, Functional Teams, People-Wise, and a Full deck (11 slides). Charts are embedded at 3× resolution.
- **Word report**: scorecard, findings, watchlist, ITIL metric definitions and leaderboard.
- **Chart PNG export**: 3× resolution, with a title, subtitle and source/period footer.
- **CSV exports**: filtered tickets or the watchlist, with SLA state, time left and response verdict. Exports are protected against formula injection.

## Metric definitions

These follow ITIL 4 practices (incident, service request, service level and problem management). The full table is in the app under *Leadership → Metric definitions* and in the Word report.

## Large files

The app is tuned for tens of thousands of tickets. Measured with a 50,000-ticket, 8 MB CSV in Chrome:

| Action | Time |
|---|---|
| Upload, parse and first render | about 2.6 s, with a progress overlay |
| Change period: last month | about 0.1 s |
| Change period: 12 months / all data | about 0.4 s |
| Switch tab | 0.1–0.2 s |
| Recalculate after changing SLA rules | about 2.4 s, with a progress overlay |

Measures behind this:
- filter values are read once per change, not per ticket;
- tickets are pre-filtered once and dates are compared as numbers;
- business hours are calculated week by week;
- the Explorer search is debounced;
- crowded charts are capped: top 12 teams, top 20 technicians, top 9 breach categories plus "Other". Tables and drill-downs always list everyone.

For files much larger than about 150,000 rows, filter the export in Zoho (for example the last 12 months) before loading.

## Chart palettes

Use **Palette** in the header to switch between Atlassian (Jira), ServiceNow (teal), Power BI, Tableau, Executive (navy & copper) and Colour-blind safe (Okabe–Ito). The choice applies to the screen, PNG exports and PowerPoint decks, and is remembered in the browser.

Each palette was checked for colour-blind separation. Priority and SLA status colours stay fixed across palettes so they always mean the same thing.

## Colour conventions

The colours use a Jira/Atlassian-style palette, checked for colour-blind separation:

- **Priorities:** P1 dark red, P2 orange, P3 amber, P4 blue. These are consistent across every chart.
- **Status:** green = met, amber = at risk, red = missed. Status is always shown with an icon and a label, never colour alone.
