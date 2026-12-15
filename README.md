# TSB Production Dashboard

The dashboard is a web app with Overview, HE, AC, and EC. Overview combines the three production lines. Each line screen shows its own KPI cards and charts.

## How the dashboard works

The dashboard turns one Excel workbook into four views of production performance. **Overview** compares HE, AC, and EC and shows their combined results. The individual line screens let viewers drill into products and models. All four screens use the same published workbook, so viewers can open the dashboard on another device without uploading a file.

### Publishing, refreshing, and downloading

| Step | What happens |
| --- | --- |
| Prepare | Update the Excel workbook and keep any historical periods that should remain visible. |
| Publish | From Overview, select **Publish Excel Workbook**, choose the `.xlsx` file, and enter the publishing key. The dashboard remembers the key for the page session. |
| Validate and store | The server verifies that the workbook can be read for HE, AC, and EC before replacing the shared copy in private Vercel Blob. The file limit is 3 MiB. If validation fails, the previous published workbook remains available. |
| Load and refresh | The dashboard fetches the shared workbook on page load. Visible tabs check for updates every 30 seconds. The browser caches parsed figures so the last loaded data can remain available if a refresh fails. |
| Download | **Download Excel Workbook** appears on Overview when a shared workbook is available. It downloads the original workbook bytes as `DATA_TSB.xlsx`, preserving sheets, formulas, and formatting. Viewers can download it without a publishing key. |

Excel saves reach other viewers after an editor publishes the updated workbook. Publishing replaces the shared master at the same dashboard address. Historical figures come from the periods retained in the workbook. [Workbook API](api/workbook.js)

### Workbook structure and filters

The importer supports two layouts. With **`Daily` and `Plan`** sheets, Daily supplies dated production records and Plan supplies monthly opening stock and OEM requirements. **`Breakup`**, or **`ExtHours`** when Breakup is absent, supplies extended-hours events. With **wide production sheets**, the importer reads product, model, and metric rows across daily columns grouped by month. Product and model options come from the imported workbook.

Blank or unusable numeric cells generally contribute zero. A day with zero Line-off shows **No target** in the heatmap because attainment cannot be calculated against zero. When a selection has no matching daily rows, the chart area displays an empty-state message. [Workbook importer](public/assets/workbook.js)

| Filter | Effect |
| --- | --- |
| Reporting Month | Selects the month in Month view, the month containing the selected week in Week view, or the calendar quarter in Quarter view. |
| View | Changes the period for production, deliveries, and other period totals. The Monthly OEM card and the monthly backlog comparison continue to use the reporting month. |
| Week | Selects a numbered week within the month. Weeks follow a Monday-based calendar. A month starting on Sunday, such as November 2026, still starts at Week 1. |
| Product and Model | Available on HE, AC, and EC. Selecting a product narrows the model options. Selecting all products and models aggregates the entire line. |

Daily heatmaps and working-day comparisons exclude Sundays. Period totals include workbook rows in the selected date range, so Sunday entries can still contribute. [Period calculations](public/assets/data.js) · [Chart logic](public/assets/line-charts.js)

### KPI calculations

| KPI | Calculation |
| --- | --- |
| Line-off | Sum of planned Line-off units for the selected period and scope. |
| Production | Sum of actual production units. The progress bar shows **Actual Production ÷ Line-off × 100**. |
| Monthly OEM Requirement | Uses the reporting month's explicit Plan requirement when available for the workbook layout. With wide production sheets, it sums monthly Line-off. The card continues to show the selected month in Week and Quarter views. |
| Delivered | Sum of Kanban units in the selected period. The progress bar shows **Delivered ÷ period OEM requirement × 100**. Week view uses weekly Line-off. Quarter view uses available quarterly Plan requirements or falls back to quarter Line-off. |
| FG Stock | **Opening stock + Actual Production − Delivered**. Month view uses monthly opening stock. Week view carries forward net production and deliveries earlier in the month. Quarter view uses the first month's opening stock. A selected model also displays its opening stock. |
| Backlog | **Period OEM requirement − Delivered**. A positive value means units are still due. A negative value means deliveries exceeded the requirement. |

The **FG Stock card** calculates cover as **(Actual Production + selected month's opening stock) ÷ period Line-off**. The **FG Stock chart** calculates cover as **closing FG stock ÷ average Line-off per displayed working day** and compares it against a target of **20% of those working days**. The figures can differ because the chart uses stock remaining after deliveries and compares it with a daily rate. [KPI calculations](public/assets/data.js) · [Card rendering](public/assets/app.js) · [Stock chart](public/assets/line-charts.js)

### What each panel answers

| Panel | Question and interpretation |
| --- | --- |
| Line-off and Production Burn-up | **Are we keeping up with the production plan?** The running totals show the cumulative gap. Shading highlights where actual production trails Line-off. With one model selected, **Needed per working day** shows the rate needed over the remaining working days to reach the period's final target. |
| Kanban vs Actual | **How does customer pull compare with what we built?** Overview compares lines, line screens compare models, and a single-model selection compares daily Line-off, Kanban, and Actual. |
| FG Stock | **How much production demand can finished stock cover?** The chart compares days of cover to the 20% safety target. A model selection shows a gauge and the bridge from opening stock through production and deliveries to closing FG. |
| Production vs Line-off (%) | **Where is production attainment lowest?** Overview ranks lines. Line screens show products with their models, then models for a selected product, then individual days for a selected model. Lower attainment ranks first within each comparison. |
| Insights | **What should I notice first?** This panel highlights the production gap, missed working-day targets, the delivery position against OEM requirement, and the lowest-performing group when applicable. Available workbook notes appear here. |
| Backlog vs Monthly OEM | **Which line or model has the smallest or largest shortfall relative to monthly demand?** Groups rank by **monthly backlog ÷ monthly OEM requirement**, with the lowest ratio ranked best. The comparison remains monthly when the KPI row shows weekly backlog. |
| Daily Production vs Line-off Heatmap | **Where are production misses recurring?** Rows represent lines on Overview and models on the line screens. Each working-day cell uses color to show attainment, with a legend and no printed cell percentages. |
| Extended Hours | **Which causes account for the most extra hours?** Pareto bars rank causes by hours and list the totals. The cumulative line shows the running share of total hours as each cause is added. With a model selected, the event list shows date, issue, JTMs, and hours. |

Attainment is **total actual production ÷ total Line-off × 100** for the group. The thresholds are **green at 100% or more**, **amber from 90% to under 100%**, **red below 90%**, and **grey when there is no target**. [Chart and ranking logic](public/assets/line-charts.js)

### Technology and access

| Layer | Role |
| --- | --- |
| Frontend | HTML, CSS, and JavaScript render the dashboard. Chart.js draws the charts, and SheetJS reads Excel. Light mode is the default. The browser remembers which theme the viewer chooses. |
| Backend | A Vercel Node.js function at `/api/workbook` serves the shared workbook and validates replacement uploads. |
| Storage | Private Vercel Blob stores the original workbook. Browser local storage holds the last parsed snapshot for that browser. The shared master workbook carries the historical periods forward. |
| Publishing access | `BLOB_READ_WRITE_TOKEN` provides storage access. `WORKBOOK_PUBLISH_TOKEN` authorizes replacement uploads. Viewers with dashboard access can read and download the workbook. |

The header's **Updated** timestamp records when the dashboard rendered in Pakistan Standard Time. A filter change can refresh it, so use it as a display timestamp. [Application source](public/assets/app.js) · [Workbook API](api/workbook.js)

## Run locally

Serve the `public` directory over HTTP:

```sh
python -m http.server 3000 --directory public
```

Open Overview and choose **Open Excel workbook** to load HE, AC, and EC from the same file. Imports stay in the current browser and are restored on reload. Use Reporting month, View, and Week to change the reporting period. The individual line screens also offer Product and Model filters.

In desktop Chrome or Edge over HTTPS or localhost, opening the workbook grants the dashboard access to check it for saved edits every five seconds while the page is open. After a reload, the last saved figures are restored. Open the workbook again to resume watching. Browsers without file-handle support can reopen the workbook manually to pick up changes.

## Deploy

Use the Vercel project connected to `MVP2`. The frontend output directory is `public`. The Node function at `/api/workbook` handles shared workbook reads and publishing.

1. Connect a **private Vercel Blob** store to the project so Vercel provides `BLOB_READ_WRITE_TOKEN` for Production. Use a separate store for Preview if preview deployments need shared data.
2. Add `WORKBOOK_PUBLISH_TOKEN` as a sensitive server environment variable. Generate a strong random value and share it only with workbook editors. Redeploy after changing the environment variables.
3. In Overview, choose **Publish Excel Workbook**, select the complete `.xlsx` file (up to 3 MiB), and enter the publishing key. The dashboard remembers the key until the page is reloaded.

A successful publish replaces the shared workbook used by all four screens at the same dashboard address. Viewers load it on page load and open, visible tabs check for updates every 30 seconds. Excel saves become visible once an editor publishes the updated file. Keep historical months in the workbook you publish.

The Blob is private. The dashboard API serves it to dashboard viewers, so use Vercel Deployment Protection if access to the production figures must be restricted. A local static server or a deployment without a Blob token uses browser-only imports.
