const {createHash} = require('node:crypto');
const xlsx = require('../public/assets/vendor/xlsx.mini.min.js');
const catalog = require('../public/data/catalog.json');

let cached;
let pending;
let graphToken;

async function sourceToken(url) {
  const {WORKBOOK_BEARER_TOKEN, WORKBOOK_TENANT_ID, WORKBOOK_CLIENT_ID, WORKBOOK_CLIENT_SECRET}=process.env;
  if(!WORKBOOK_TENANT_ID)return WORKBOOK_BEARER_TOKEN;
  if(url.origin!=='https://graph.microsoft.com' || !/^[0-9a-f-]{36}$/i.test(WORKBOOK_TENANT_ID) ||
    !WORKBOOK_CLIENT_ID || !WORKBOOK_CLIENT_SECRET)throw new Error('Invalid Microsoft Graph configuration');
  if(graphToken && Date.now()+60000<graphToken.expiresAt)return graphToken.value;
  const response=await fetch(`https://login.microsoftonline.com/${WORKBOOK_TENANT_ID}/oauth2/v2.0/token`,{
    method:'POST',
    body:new URLSearchParams({client_id:WORKBOOK_CLIENT_ID,client_secret:WORKBOOK_CLIENT_SECRET,
      scope:'https://graph.microsoft.com/.default',grant_type:'client_credentials'}),
    signal:AbortSignal.timeout(4000)
  });
  if(!response.ok)throw new Error('Microsoft Graph authentication failed');
  const {access_token,expires_in}=await response.json();
  if(!access_token)throw new Error('Microsoft Graph returned no token');
  graphToken={value:access_token,expiresAt:Date.now()+expires_in*1000};
  return graphToken.value;
}

async function loadSharedWorkbook(source) {
  if (cached && Date.now()-cached.loadedAt<3000) return cached;
  if (!pending) {
    pending=(async()=>{
      const url=new URL(source);
      if(url.protocol!=='https:' || url.username || url.password)throw new Error('Invalid workbook URL');
      const token=await sourceToken(url);
      const headers={};
      if(token)headers.Authorization=`Bearer ${token}`;
      const response=await fetch(url,{headers,signal:AbortSignal.timeout(8000)});
      if(!response.ok || !response.body)throw new Error('Workbook source unavailable');
      const limit=10*1024*1024;
      const reader=response.body.getReader();
      const chunks=[];
      let size=0;
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>limit){await reader.cancel();throw new Error('Workbook exceeds size limit');}
        chunks.push(value);
      }
      const bytes=Buffer.concat(chunks);
      if(bytes.subarray(0,4).toString('hex')!=='504b0304')throw new Error('Expected an Excel workbook');
      const version=createHash('sha256').update(bytes).digest('hex');
      const {readWorkbook}=await import('../public/assets/workbook.js');
      const tables=cached?.version===version ? cached.tables : readWorkbook(bytes,catalog,xlsx);
      cached={tables,version,loadedAt:Date.now()};
      return cached;
    })().finally(()=>{pending=null;});
  }
  return pending;
}

module.exports=async (request,response)=>{
  response.setHeader('Cache-Control','private, no-store');
  if(request.method!=='GET'){
    response.setHeader('Allow','GET');
    return response.status(405).json({error:'Method not allowed.'});
  }
  if(!process.env.WORKBOOK_URL)return response.status(503).json({code:'not-configured'});
  try {
    const {tables,version}=await loadSharedWorkbook(process.env.WORKBOOK_URL);
    const etag=`"${version}"`;
    response.setHeader('ETag',etag);
    if(request.headers['if-none-match']===etag)return response.status(304).end();
    return response.status(200).json(tables);
  } catch {
    return response.status(502).json({error:'The shared workbook is temporarily unavailable.'});
  }
};
