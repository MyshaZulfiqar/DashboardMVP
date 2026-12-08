const {createHash, timingSafeEqual} = require('node:crypto');
const {neon} = require('@neondatabase/serverless');
const xlsx = require('../public/assets/vendor/xlsx.mini.min.js');
const catalog = require('../public/data/catalog.json');

const maxBytes = 3 * 1024 * 1024;

function canImport(authorization) {
  const token = process.env.WORKBOOK_IMPORT_TOKEN;
  if (!token || token.length < 32 || typeof authorization !== 'string') return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(authorization), digest(`Bearer ${token}`));
}

async function requestBytes(request) {
  if (Buffer.isBuffer(request.body)) return request.body.length <= maxBytes ? request.body : null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

module.exports = async (request,response) => {
  response.setHeader('Cache-Control','private, no-store');
  const {DATABASE_URL, WORKBOOK_IMPORT_TOKEN} = process.env;
  if (request.method !== 'GET' && request.method !== 'POST') {
    response.setHeader('Allow','GET, POST');
    return response.status(405).end();
  }
  if (!DATABASE_URL) return response.status(503).json({code:'not-configured'});
  if (WORKBOOK_IMPORT_TOKEN?.length >= 32) response.setHeader('X-Workbook-Import-Enabled','true');
  try {
    const sql = neon(DATABASE_URL);
    if (request.method === 'GET') {
      const [snapshot] = await sql`
        SELECT id, imported_at, tables FROM workbook_snapshots ORDER BY id DESC LIMIT 1
      `.catch(error => {
        if (error.code === '42P01') return [];
        throw error;
      });
      if (!snapshot) return response.status(204).end();
      const etag = `"snapshot-${snapshot.id}"`;
      response.setHeader('ETag',etag);
      if (request.headers['if-none-match'] === etag) return response.status(304).end();
      return response.status(200).json(snapshot);
    }
    if (!canImport(request.headers.authorization)) return response.status(401).json({error:'Invalid workbook import key.'});
    if (request.headers['content-type'] !== 'application/octet-stream') {
      return response.status(415).json({error:'Select an Excel workbook (.xlsx).'});
    }
    if (Number(request.headers['content-length']) > maxBytes) {
      return response.status(413).json({error:'The workbook must be 3 MB or smaller.'});
    }
    const bytes = await requestBytes(request);
    if (!bytes) return response.status(413).json({error:'The workbook must be 3 MB or smaller.'});
    let tables;
    try {
      if (bytes.subarray(0,4).toString('hex') !== '504b0304') throw new Error();
      const {readWorkbook} = await import('../public/assets/workbook.js');
      tables = readWorkbook(bytes,catalog,xlsx);
    } catch {
      return response.status(422).json({error:'The workbook could not be read. Use the DATA_TSB.xlsx layout.'});
    }
    const payload=JSON.stringify(tables);
    if(Buffer.byteLength(payload)>maxBytes) {
      return response.status(413).json({error:'The parsed workbook is too large to load in the shared dashboard.'});
    }
    const [,,[snapshot]] = await sql.transaction([
      sql`SELECT pg_advisory_xact_lock(1847210651)`,
      sql`CREATE TABLE IF NOT EXISTS workbook_snapshots (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        imported_at timestamptz NOT NULL DEFAULT now(),
        tables jsonb NOT NULL
      )`,
      sql`INSERT INTO workbook_snapshots (tables) VALUES (${payload}::jsonb)
        RETURNING id, imported_at`
    ]);
    return response.status(201).json(snapshot);
  } catch {
    return response.status(503).json({error:'Workbook storage is temporarily unavailable.'});
  }
};
