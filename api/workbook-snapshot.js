const {neon} = require('@neondatabase/serverless');
const {loadSharedWorkbook} = require('../server/sharepoint-workbook');

let synchronizedVersion;
let synchronization;

async function synchronize(sql) {
  if (!synchronization) {
    synchronization=(async()=>{
      const {tables,version}=await loadSharedWorkbook(process.env.WORKBOOK_URL);
      if (version===synchronizedVersion) return;
      await sql.transaction([
        sql`SELECT pg_advisory_xact_lock(1847210651)`,
        sql`CREATE TABLE IF NOT EXISTS workbook_snapshots (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          imported_at timestamptz NOT NULL DEFAULT now(),
          tables jsonb NOT NULL
        )`,
        sql`WITH previous AS (
          SELECT tables FROM workbook_snapshots ORDER BY id DESC LIMIT 1
        ), incoming AS (
          SELECT ${JSON.stringify(tables)}::jsonb AS tables
        ), entries AS (
          SELECT incoming.tables AS incoming, COALESCE(previous.tables, '{}'::jsonb) AS previous
          FROM incoming LEFT JOIN previous ON true
        ), merged AS (
          SELECT jsonb_object_agg(section, records) AS tables
          FROM entries
          CROSS JOIN (VALUES ('daily','date'), ('plans','month')) AS sections(section, date_key)
          CROSS JOIN LATERAL (
            SELECT COALESCE(jsonb_agg(row ORDER BY row->>date_key, row->>'model_id'), '[]'::jsonb) AS records
            FROM (
              SELECT row FROM jsonb_array_elements(incoming->section) AS new(row)
              UNION ALL
              SELECT row FROM jsonb_array_elements(previous->section) AS old(row)
              WHERE NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(incoming->section) AS new(row)
                WHERE new.row->>'model_id'=old.row->>'model_id'
                  AND new.row->>date_key=old.row->>date_key
              )
            ) AS combined
          ) AS aggregated
        )
        INSERT INTO workbook_snapshots (tables)
        SELECT merged.tables FROM merged
        WHERE merged.tables IS DISTINCT FROM (SELECT tables FROM previous)`
      ]);
      synchronizedVersion=version;
    })().finally(()=>{synchronization=null;});
  }
  return synchronization;
}

module.exports = async (request,response) => {
  response.setHeader('Cache-Control','private, no-store');
  if (request.method !== 'GET') {
    response.setHeader('Allow','GET');
    return response.status(405).end();
  }
  if (!process.env.DATABASE_URL) return response.status(503).json({code:'not-configured'});
  try {
    const sql=neon(process.env.DATABASE_URL);
    if (process.env.WORKBOOK_URL) {
      try {
        await synchronize(sql);
      } catch {
        response.setHeader('X-Workbook-Sync','stale');
      }
    }
    const [snapshot]=await sql`
      SELECT id, imported_at, tables FROM workbook_snapshots ORDER BY id DESC LIMIT 1
    `.catch(error=>{
      if(error.code==='42P01')return [];
      throw error;
    });
    if (!snapshot) return response.status(204).end();
    const etag=`"snapshot-${snapshot.id}"`;
    response.setHeader('ETag',etag);
    if (request.headers['if-none-match']===etag) return response.status(304).end();
    return response.status(200).json(snapshot);
  } catch {
    return response.status(503).json({error:'Workbook storage is temporarily unavailable.'});
  }
};
