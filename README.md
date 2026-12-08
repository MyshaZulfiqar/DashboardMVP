# TSB PRODUCTION — MVP2

A responsive production-monitoring dashboard made with **HTML, CSS and vanilla JavaScript**. Chart.js and the SheetJS workbook reader are bundled locally. Vercel Node.js functions handle shared workbook imports, Neon storage and the optional SharePoint feed.

The Django implementation remains on branch **MVP1**. This branch, **MVP2**, is the static implementation prepared for Vercel.

## View locally

Serve the `public` directory with any static HTTP server. For example, if Python is available:

```sh
python -m http.server 3000 --directory public
```

Open the server on the same machine where it runs. Open Line Metrics and choose **Open Excel workbook** for a local preview. Serve the site over HTTP so the browser can load its assets. A cloud environment's loopback address is only accessible inside that environment.

## Deploy to Vercel

1. Sign in to Vercel and select **Add New → Project**.
2. Import **MyshaZulfiqar/DashboardMVP** from GitHub.
3. Select branch **MVP2** for the deployment. For an existing project, change its production branch to `MVP2` in Git settings if production deployments should follow this branch.
4. Set framework preset to **Other** and keep the repository root as the Root Directory.
5. Use **no build command** and **public** as the Output Directory. `vercel.json` already supplies these settings.
6. Deploy, then open the HTTPS URL Vercel provides. Set the workbook environment variables below for shared live updates.

Alternatively, with Vercel CLI installed and authenticated, run `vercel` from the repository root for a preview, or `vercel --prod` for production. Deployment and hosting-account access are separate from the cloud development environment. This repository contains no deployment credentials.

## Screens

- **Line Metrics:** workbook KPIs, production and downtime charts, machine status and active/resolved alerts.
- **Shop Floor:** a fixed floor display with no filter controls. Its line/product/model names and today's target come exclusively from the last **Set Value** save on Control End; URL/report filters cannot change the floor assignment. Production, downtime, OEE and stop details are placeholders until an IoT feed is connected. The Pakistan-time clock ticks every second. At midnight the displayed identity stays fixed, but the previous day's target expires and a new target must be published. Changes refresh every 30 seconds and immediately across tabs in the same browser. This static MVP has no shared-device backend or IoT connection.
- **Control End:** validated production settings, manual machine status, alert dispatch, resolution and dated CSV downloads.
- **AI Analytics:** Coming Soon / On Hold placeholder.

Dark mode is the default; the theme toggle persists the choice. Filters scope all calculations, machines, alerts and exports. Screen navigation and filters are retained in the URL; hash routes require no server rewrites.

## Line Metrics workbook

### Save workbook imports in Neon

Connect Neon to the Vercel project and confirm the pooled `DATABASE_URL` is available in the intended environment. Add a sensitive `WORKBOOK_IMPORT_TOKEN` of at least 32 characters. Generate a random value, for example with `openssl rand -hex 32`, and share it only with workbook importers. Redeploy after setting the variables. Vercel installs the Neon driver from the package lockfile.

In Line Metrics, choose **Import shared workbook**, select the XLSX file, enter the import key, and select **Save workbook**. Each successful import stores the full parsed workbook as a new dated snapshot. The first import creates the table automatically. Files and parsed data are limited to 3 MB. On refresh or another device, Line Metrics reads the latest saved snapshot and shows its import time. The workbook file and import key are never stored in browser storage. The server returns parsed metrics to anyone who can access the deployment. Use deployment protection if access should be restricted.

Preview deployments with automatic Neon branching can start on a different database branch. Import test data into that preview separately. Production uses its own stable database. Saved snapshots take precedence over the optional SharePoint feed. A failed import leaves the previous snapshot active.

### Local preview and SharePoint feed

Open `DATA_TSB.xlsx` in Line Metrics to preview it in your browser. On browsers that grant file access, such as desktop Chrome and Edge, leave the dashboard open and save the same workbook in Excel. The dashboard checks for saved edits every five seconds. The fallback file picker loads a snapshot that can be reopened after an edit. The workbook stays in the browser in local preview mode.

For shared updates, keep the master workbook in OneDrive for Business or SharePoint and configure these server-side Vercel environment variables:

| Variable | Value |
|---|---|
| `WORKBOOK_URL` | Microsoft Graph file content URL, for example `https://graph.microsoft.com/v1.0/drives/{drive-id}/items/{item-id}/content` |
| `WORKBOOK_TENANT_ID` | Microsoft Entra tenant ID |
| `WORKBOOK_CLIENT_ID` | Entra application ID |
| `WORKBOOK_CLIENT_SECRET` | Entra application secret |

Grant the application read access to the workbook's site through Microsoft Graph. A SharePoint site-scoped `Sites.Selected` application grant with read access is preferred. The feed also accepts a direct HTTPS download URL that returns the XLSX bytes, with an optional `WORKBOOK_BEARER_TOKEN` for an endpoint that accepts a fixed bearer token. Keep credentials in Vercel environment variables and redeploy after configuring them. Use Vercel Deployment Protection when dashboard figures need restricted access. The API exposes the dashboard's parsed report fields to dashboard viewers and keeps the workbook file and credentials on the server.

Open Line Metrics after deployment and check for **Shared workbook**. Save an edit in the master workbook and keep the dashboard open. Each dashboard checks every five seconds, plus any delay while OneDrive or SharePoint saves the file. Temporary read failures leave the last loaded figures visible.

### Workbook layout and calculations

- Keep the existing line sheets and Product / Model / metric rows. For July, add a month block with a month name in row 1, day numbers in row 2, and a `Monthly Opening Stock` column. Month headings without a year are read as 2026. Use a heading such as `September 2027` for later years. Save the workbook after Excel recalculates any formulas so the feed can read the saved results.
- Monthly OEM requirement is total monthly Line-off. Delivered is total Kanban. FG Stock is opening stock + actual production − delivered. Backlog is Line-off − delivered for the selected period, so a negative value indicates deliveries above requirement.
- The month view adds daily records across all its weeks. Weekly charts show Monday through Saturday. When a month starts on Sunday, the first Monday starts Week 1 and the leading Sunday counts toward that week's totals. Weekly stock starts with monthly opening stock adjusted by earlier movements in the month. Quarter stock starts with the opening stock for the quarter's first month.
- Blank or unavailable numeric values count as zero. Plain downtime numbers are minutes, and plain extended-hours numbers are hours. Excel duration cells are converted to those units before aggregation.
- Manual Control End settings and alerts remain browser-local. Shop Floor continues to use the controller's published identity and target. The legacy `public/data/demo.json` is retained for Control End records.

## Maintainable structure

```text
public/
  index.html                  Semantic shell and global filter/navigation bar
  assets/app.css              Responsive dark/light styling
  assets/app.js               Reusable UI renderers, forms and chart components
  assets/data.js              Repository, aggregation service, persistence and IoT stub
  assets/workbook.js          Excel table parser
  assets/vendor/              Chart.js and SheetJS, bundled locally
  data/demo.json              Legacy Control End seed
api/workbook.js               Shared workbook feed for Vercel
vercel.json                   Static hosting and security headers
```

The data relationships remain **Line → Product → Model**, with model-keyed monthly plans, daily records, machines and alerts. The workbook feed supplies shared Line Metrics data. Operator settings and alerts still use browser-local persistence. The `IoTIngestion` interface marks the future sensor input path. Templates/renderers need no framework or separate build pipeline.

## Validation

Validate workbook changes by comparing a model/month against its Line-off, Kanban, production and opening stock rows. For shared deployments, save an edit and verify it appears on two dashboards with the same filters.

### Shop Floor controller workflow

On Control End, select line, combined product and one model, enter **Shop Floor Target · today**, and press **Set Value**. This atomically saves today's daily controls and a date-stamped floor assignment with fixed identity and target. Changing filters or navigating away without saving does not publish anything. Monthly opening stock/OEM are saved separately once per model/month; daily saves neither require nor overwrite them. After midnight, floor names remain fixed and the target returns to TBD until today's controller save. Production, downtime and OEE remain placeholders until IoT is connected. `ProductionService.floorSnapshot` is the separate floor data boundary; historical report rows are never used as live input.

### Line/product/variant catalog

`public/data/catalog.json` defines the model codes shown in each line and product. Model filters include records for all variants mapped to the selected code. Line Metrics totals use only records from the connected workbook. Where a code covers multiple variants in a product, Control End saves new entries against the code's own record.

The repository merges the latest catalog by stable IDs both on startup and storage synchronization. Existing browser-local entries, locked monthly settings and published floor targets are preserved; clearing browser storage is not required to see new options. The workbook import script regenerates historical data independently and does not overwrite the catalog. Select a model code in Control End to save daily/monthly values and publish the fixed floor identity/target. No production, downtime or OEE is fabricated.
