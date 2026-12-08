const {loadSharedWorkbook} = require('../server/sharepoint-workbook');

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
