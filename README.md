# TSB Production Dashboard

The dashboard is a static site with Overview, HE, AC, EC, and an AI Analytics placeholder. Overview combines the three production lines. Each line screen shows its own KPI cards and charts.

## Run locally

Serve the `public` directory over HTTP:

```sh
python -m http.server 3000 --directory public
```

Open Overview and choose **Open Excel workbook** to load HE, AC, and EC from the same file. Imports stay in the current browser and are restored on reload. Use Reporting month, View, and Week to change the reporting period. The individual line screens also offer Product and Model filters.

## Deploy

Use the Vercel project connected to `MVP2`. The output directory is `public`. Chart.js and SheetJS are bundled, so the app requires no build step or server runtime.
