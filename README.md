# TSB Production Dashboard

The dashboard is a web app with Overview, HE, AC, and EC. Overview combines the three production lines. Each line screen shows its own KPI cards and charts.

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
