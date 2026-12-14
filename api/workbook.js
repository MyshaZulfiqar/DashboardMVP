import { createHash, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { get, put } from '@vercel/blob';
import xlsx from '../public/assets/vendor/xlsx.mini.min.js';
import { readLineWorkbook } from '../public/assets/workbook.js';

const pathname = 'master-workbook.xlsx';
const excelType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const maxBytes = 3 * 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest();

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(501).json({ error: 'Shared workbook storage is not configured.' });
  }

  try {
    if (req.method === 'GET') {
      const result = await get(pathname, {
        access: 'private',
        useCache: false,
        ifNoneMatch: req.headers['if-none-match']
      });
      if (!result) return res.status(204).end();
      res.setHeader('ETag', result.blob.etag);
      if (result.statusCode === 304) return res.status(304).end();
      res.setHeader('Content-Type', excelType);
      await pipeline(Readable.fromWeb(result.stream), res);
      return;
    }

    const secret = process.env.WORKBOOK_PUBLISH_TOKEN;
    if (!secret) return res.status(503).json({ error: 'Workbook publishing is not configured.' });
    const authorization = req.headers.authorization ?? '';
    if (!timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
      return res.status(401).json({ error: 'The workbook publishing key was rejected.' });
    }
    if (req.headers['content-type'] !== 'application/octet-stream') {
      return res.status(415).json({ error: 'Choose an Excel .xlsx workbook.' });
    }

    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (bytes.length > maxBytes) {
      return res.status(413).json({ error: 'The Excel workbook must be 3 MiB or smaller.' });
    }
    if (bytes.length < 4 || bytes.readUInt32BE() !== 0x504b0304) {
      return res.status(422).json({ error: 'Choose a valid Excel .xlsx workbook.' });
    }
    try {
      for (const line of ['HE', 'AC', 'EC']) readLineWorkbook(bytes, line, xlsx);
    } catch (error) {
      return res.status(422).json({ error: `Workbook validation failed. ${error.message}` });
    }

    const saved = await put(pathname, bytes, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: excelType
    });
    return res.status(200).json({ etag: saved.etag });
  } catch (error) {
    console.error('Shared workbook operation failed', error.name);
    if (!res.headersSent) return res.status(502).json({ error: 'Shared workbook storage is temporarily unavailable.' });
  }
}
