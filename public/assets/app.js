import {WorkbookMetrics} from './data.js';
import {readLineWorkbook} from './workbook.js';
import {attainmentTone, renderLineCharts} from './line-charts.js';

const titles = {overview:'Overview',he:'HE',ac:'AC',ec:'EC'};
function lineScreen(id,modelsByProduct) {
  const products=Object.keys(modelsByProduct).map((name,index)=>({id:index+1,line_id:1,name}));
  const models=products.flatMap(product=>modelsByProduct[product.name].map(code=>
    ({id:`${product.id}:${code}`,product_id:product.id,name:code,model_code:code})));
  return {
    storageKey:`tsb-${id.toLowerCase()}-workbook-v1`,
    catalog:{
      lines:[{id:1,name:`${id} PROD`}],
      products,models,
      model_codes:[...new Set(models.map(model=>model.model_code))]
    },
    filters:{product:'',model:'',period:'month',month:'2026-10',week:'1'},
    workbook:null
  };
}
const lineScreens={
  he:lineScreen('HE',{CSM:['Corolla','Yaris','IMV','Cross','Alto','Cultus','HR Porter','AM/Others']}),
  ac:lineScreen('AC',{'Hose, Tube & HVAC':['Corolla','Yaris','IMV','Cross']}),
  ec:lineScreen('EC',{Starter:['Corolla','Yaris'],Alternator:['Corolla','Yaris']})
};
const overview={filters:{period:'month',month:'',week:'1'}};
const LINE_WORKBOOK_STORAGE_KEY='tsb-overview-workbook-v1';
const reportScreen=id=>id==='overview'?overview:lineScreens[id];
const content = document.getElementById('content');
const reportingTemplate = document.getElementById('reporting-fields');
const workbookButton = document.getElementById('open-workbook');
const downloadButton = document.getElementById('download-workbook');
const charts = [];
const n = value => value===null||value===undefined ? 'TBD' : Number(value).toLocaleString('en-GB',{maximumFractionDigits:0});
const pct = value => value===null||value===undefined ? 'TBD' : `${Number(value).toFixed(1)}%`;
const decimal = value => Number(value).toLocaleString('en-GB',{maximumFractionDigits:2});
const esc = value => String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const dateTime = value => value ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',dateStyle:'medium',timeStyle:'medium'}).format(new Date(value)) : 'Not recorded';
const screen = () => Object.hasOwn(titles,location.hash.slice(1)) ? location.hash.slice(1) : 'overview';

function showLoadingScreen() {
  const title=titles[screen()];
  document.getElementById('loading-label').textContent=`Loading ${title}`;
  document.getElementById('page-title').textContent=title;
  document.getElementById('updated').textContent=`Loading ${title}`;
  document.title=`${title} · TSB PRODUCTION`;
}

function message(text,error=false) {
  const element=document.getElementById('message');
  element.hidden=false; element.className=`message ${error?'error':''}`;element.textContent=text;
}
function selectOptions(element,items,value,allLabel) {
  element.innerHTML=`<option value="">${allLabel}</option>`+items.map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
  element.value=value;
}
const reportingFields=['month','period','week'];
function renderReportingFilters(container,report,selection) {
  const weeks=report.weeks(selection);
  if(!weeks.includes(Number(selection.week)))selection.week=String(weeks[0]||1);
  for(const name of reportingFields){
    const input=container.querySelector(`[name="${name}"]`);
    input.disabled=name==='week' && selection.period!=='week';
    if(name==='week')input.innerHTML=weeks.map(week=>`<option value="${week}">W${week}</option>`).join('');
    input.value=selection[name];
  }
}
function kpi(label,value,detail='',tone='') {
  return `<article class="kpi"><p>${label}</p><div class="kpi-value ${tone}">${n(value)}<span>units</span></div>${detail}</article>`;
}
function kpiProgress(value,total,label,rate=false) {
  const percent=total>0?value/total*100:0;
  return `<progress class="kpi-progress" ${rate?`data-attainment="${attainmentTone(total>0?percent:null)}"`:''} max="100" value="${Math.max(0,Math.min(100,percent))}" aria-label="${label}" aria-valuetext="${pct(percent)}"></progress><small>${pct(percent)} ${label}</small>`;
}
function metricCards(s,month,lineFilters) {
  return `<div class="kpis">
    ${kpi('Line-off',s.line_off)}
    ${kpi('Monthly OEM Requirement',s.monthly_oem,`<small>${month}</small>`)}
    ${kpi('Production',s.actual,kpiProgress(s.actual,s.line_off,'of Line-off',Boolean(lineFilters)),'green')}
    ${kpi('Delivered',s.delivered,kpiProgress(s.delivered,s.oem,'of requirement met',Boolean(lineFilters)))}
    ${kpi('FG Stock',s.fg,`<small>${decimal(s.days_cover)} days of cover</small>${lineFilters?.model?`<small>Opening stock · ${n(s.opening)} units</small>`:''}`)}
    ${kpi('Backlog',s.backlog)}
  </div>`;
}
function latestWorkbookMonth(workbook) {
  const populated=workbook.tables.daily.filter(row=>row.line_off || row.actual || row.delivered || row.extended_hours || row.downtime_minutes).map(row=>row.date.slice(0,7));
  const openingMonths=workbook.tables.plans.filter(plan=>plan.opening_stock).map(plan=>plan.month.slice(0,7));
  const allMonths=workbook.tables.plans.map(plan=>plan.month.slice(0,7));
  const plannedMonths=new Set(allMonths);
  return [...populated,...openingMonths].filter(month=>plannedMonths.has(month)).sort().at(-1)??allMonths.sort().at(-1);
}
function setLineWorkbook(line,workbook) {
  line.workbook=workbook;
  line.filters={product:'',model:'',period:'month',month:latestWorkbookMonth(workbook),week:'1'};
}
function overviewWorkbook() {
  const catalog={lines:[],products:[],models:[],model_codes:[]};
  const tables={daily:[],plans:[],events:[]};
  const loaded=[];
  for(const [id,line] of Object.entries(lineScreens)){
    catalog.lines.push({id,name:titles[id]});
    if(!line.workbook)continue;
    loaded.push(titles[id]);
    const source=line.workbook;
    const namespaced=value=>`${id}:${value}`;
    catalog.products.push(...source.catalog.products.map(product=>({...product,id:namespaced(product.id),line_id:id})));
    catalog.models.push(...source.catalog.models.map(model=>({...model,id:namespaced(model.id),product_id:namespaced(model.product_id)})));
    for(const key of ['daily','plans']){
      tables[key].push(...source.tables[key].map(row=>({...row,model_id:namespaced(row.model_id)})));
    }
    tables.events.push(...source.tables.events??[]);
  }
  tables.daily.sort((a,b)=>a.date.localeCompare(b.date));
  return {catalog,tables,loaded};
}
function lineView(id,line) {
  const combined=id==='overview';
  const {filters}=line;
  const workbook=combined?overviewWorkbook():line.workbook;
  if(combined && !filters.month)filters.month=latestWorkbookMonth(workbook)??'2026-10';
  const catalog=workbook?.catalog??line.catalog;
  const report=new WorkbookMetrics(catalog);
  if(workbook)report.workbook=workbook.tables;
  const workbookMessage=combined
    ? (workbook.loaded.length===3?'':`${workbook.loaded.length?workbook.loaded.join(', ')+' loaded. ':''}Publish a workbook from Overview to load all three lines.`)
    : (workbook?'':`Publish a workbook from Overview to load ${titles[id]} figures.`);
  content.innerHTML=`${combined?'<input id="overview-workbook-file" type="file" accept=".xlsx" hidden>':''}
  ${workbookMessage?`<div class="line-workbook"><span role="status">${esc(workbookMessage)}</span></div>`:''}
  <div class="filters" id="${id}-filters">
    ${combined?'':'<label>Product<select name="product"></select></label><label>Model<select name="model"></select></label>'}
  </div>
  <div id="line-kpis"></div>
  <div id="line-details"></div>`;
  const lineForm=document.getElementById(`${id}-filters`);
  lineForm.append(reportingTemplate.content.cloneNode(true));
  if(!combined){
    selectOptions(lineForm.querySelector('[name=product]'),catalog.products,filters.product,'All products');
    selectOptions(lineForm.querySelector('[name=model]'),report.modelOptions(filters).map(name=>({id:name,name})),filters.model,'All models');
  }
  renderReportingFilters(lineForm,report,filters);
  const summary=report.summary(filters);
  document.getElementById('line-kpis').innerHTML=metricCards(summary,filters.month,filters);
  charts.push(...renderLineCharts(document.getElementById('line-details'),report,filters,summary,combined));
}
function render() {
  while(charts.length) charts.pop().destroy();
  const current=screen();
  const line=reportScreen(current);
  document.body.dataset.screen=current;
  workbookButton.hidden=current!=='overview';
  updateDownloadButton();
  document.title=`${titles[current]} · TSB PRODUCTION`;
  document.getElementById('page-title').textContent=titles[current];
  document.getElementById('updated').textContent=`Updated ${dateTime(new Date().toISOString())}`;
  document.querySelectorAll('nav a').forEach(a=>{a.classList.toggle('selected',a.hash===`#${current}`);if(a.hash===`#${current}`)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  lineView(current,line);
}
document.getElementById('theme').addEventListener('click',()=>{
  const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;
  try{localStorage.setItem('tsb-theme',theme);}catch{/* Theme still works for this session. */}
  render();
});
content.addEventListener('change',async event=>{
  const page=screen();
  const line=reportScreen(page);
  if(line){
    const field=event.target;
    if(field.id==='overview-workbook-file'){
      const file=field.files[0];
      field.value='';
      if(file)await workbookAction(async()=>{
        if(sharedStorage)await publishWorkbook(file);
        else {
          await importWorkbook(file);
          watchedWorkbook=null;
        }
      });
      return;
    }
    if(!field.closest(`#${page}-filters`))return;
    const {name,value}=field;
    if(name==='month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value))return;
    line.filters[name]=value;
    if(name==='product')line.filters.model='';
    render();
    document.querySelector(`#${page}-filters [name="${name}"]`).focus();
    return;
  }
});
window.addEventListener('hashchange',()=>{
  document.getElementById('message').hidden=true;
  render();
});
let watchedWorkbook;
let workbookStamp;
const fileStamp=file=>`${file.lastModified}/${file.size}`;

async function importWorkbook(file,refresh=false) {
  const bytes=await file.arrayBuffer();
  const imports=readImports(bytes);
  applyWorkbook(imports,refresh);
  workbookStamp=fileStamp(file);
}

function applyWorkbook(imports,refresh) {
  let saved=true;
  try { localStorage.setItem(LINE_WORKBOOK_STORAGE_KEY,JSON.stringify(imports)); }
  catch { saved=false; }
  for(const [id,workbook] of Object.entries(imports)){
    const line=lineScreens[id];
    if(!refresh){
      setLineWorkbook(line,workbook);
      continue;
    }
    const selectedProduct=line.workbook?.catalog.products.find(product=>String(product.id)===line.filters.product);
    line.workbook=workbook;
    const {products,models}=workbook.catalog;
    const matchingProduct=products.find(product=>product.name===selectedProduct?.name);
    line.filters.product=matchingProduct?String(matchingProduct.id):'';
    if(line.filters.model&&!models.some(model=>model.model_code===line.filters.model &&
      (!line.filters.product || String(model.product_id)===line.filters.product)))line.filters.model='';
  }
  if(!refresh)overview.filters.month='';
  render();
  if(saved)document.getElementById('message').hidden=true;
  else message('Workbook loaded, but browser storage is unavailable. Figures are available for this session.',true);
}

async function workbookAction(action,errorPrefix='') {
  if(workbookButton.disabled)return;
  workbookButton.disabled=true;
  try { await action(); }
  catch(error){if(error.name!=='AbortError')message(errorPrefix+error.message,true);}
  finally { workbookButton.disabled=false; }
}

let sharedStorage=true;
let sharedEtag;
let sharedWorkbookAvailable=false;
let publishKey;
const publishDialog=document.getElementById('publish-dialog');
const publishKeyField=document.getElementById('publish-key');
const readImports=bytes=>Object.fromEntries(Object.keys(lineScreens).map(id=>[id,readLineWorkbook(bytes,titles[id])]));

function askPublishKey() {
  return new Promise(resolve=>{
    publishDialog.returnValue='';
    publishKeyField.value='';
    publishDialog.addEventListener('close',()=>{
      const key=publishDialog.returnValue==='publish'?publishKeyField.value:'';
      publishKeyField.value='';
      resolve(key);
    },{once:true});
    publishDialog.showModal();
  });
}

async function publishWorkbook(file) {
  if(file.size>3*1024*1024)throw new Error('The Excel workbook must be 3 MiB or smaller.');
  const bytes=await file.arrayBuffer();
  const imports=readImports(bytes);
  const key=publishKey??await askPublishKey();
  if(!key)return;
  const response=await fetch('/api/workbook',{
    method:'POST',
    headers:{'Content-Type':'application/octet-stream',Authorization:`Bearer ${key}`},
    body:bytes
  });
  const result=await response.json();
  if(response.status===401)publishKey=undefined;
  if(!response.ok)throw new Error(result.error??'The workbook could not be published.');
  publishKey=key;
  sharedEtag=result.etag;
  sharedWorkbookAvailable=true;
  applyWorkbook(imports,false);
  message('Workbook published for Overview, HE, AC and EC.');
}

async function refreshSharedWorkbook() {
  const response=await fetch('/api/workbook',{
    cache:'no-store',
    headers:sharedEtag?{'If-None-Match':sharedEtag}:{},
    signal:AbortSignal.timeout(10000)
  });
  if(response.status===404||response.status===501){
    sharedStorage=false;
    updateDownloadButton();
    workbookButton.textContent='Open Excel workbook';
    return;
  }
  if(response.status===204){
    sharedWorkbookAvailable=false;
    sharedEtag=undefined;
    updateDownloadButton();
    return;
  }
  if(response.status===304)return;
  if(!response.ok)throw new Error('Could not check the shared workbook. Showing the last available figures.');
  const etag=response.headers.get('ETag');
  if(etag&&etag===sharedEtag)return;
  sharedWorkbookAvailable=true;
  updateDownloadButton();
  applyWorkbook(readImports(await response.arrayBuffer()),Boolean(sharedEtag));
  sharedEtag=etag;
}

function updateDownloadButton() {
  downloadButton.hidden=screen()!=='overview'||!sharedStorage||!sharedWorkbookAvailable;
}

downloadButton.addEventListener('click',async()=>{
  downloadButton.disabled=true;
  try {
    const response=await fetch('/api/workbook',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(response.status!==200 || !response.headers.get('Content-Type')?.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')){
      message('Could not download the published workbook. Try again in a moment.',true);
      return;
    }
    const url=URL.createObjectURL(await response.blob());
    const link=document.createElement('a');
    link.href=url;
    link.download='DATA_TSB.xlsx';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  } catch {
    message('Could not download the published workbook. Try again in a moment.',true);
  } finally {
    downloadButton.disabled=false;
  }
});

workbookButton.addEventListener('click',()=>{
  const input=document.getElementById('overview-workbook-file');
  if(!input)return;
  if(sharedStorage||!window.showOpenFilePicker){
    input.click();
    return;
  }
  workbookAction(async()=>{
    let handle;
    try {
      [handle]=await window.showOpenFilePicker({types:[{description:'Excel workbook',
        accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}}]});
    }catch(error){
      if(error.name!=='SecurityError')throw error;
      input.click();
      return;
    }
    await importWorkbook(await handle.getFile());
    watchedWorkbook=handle;
  });
});

setInterval(()=>{
  if(!watchedWorkbook)return;
  workbookAction(async()=>{
    const file=await watchedWorkbook.getFile();
    if(fileStamp(file)!==workbookStamp)await importWorkbook(file,true);
  },'Could not refresh the workbook. Showing the last loaded figures. ');
},5000);

setInterval(()=>{
  if(sharedStorage&&!document.hidden)workbookAction(refreshSharedWorkbook);
},30000);

async function init(){
  showLoadingScreen();
  try{const theme=localStorage.getItem('tsb-theme');if(['dark','light'].includes(theme))document.documentElement.dataset.theme=theme;}catch{}
  let sharedImport;
  try { sharedImport=JSON.parse(localStorage.getItem(LINE_WORKBOOK_STORAGE_KEY)); }
  catch {/* Older per-line imports can still be loaded. */}
  for(const [id,line] of Object.entries(lineScreens)){
    try{
      const stored=sharedImport?.[id]??JSON.parse(localStorage.getItem(line.storageKey));
      if(Array.isArray(stored?.tables?.daily)&&stored.tables.plans?.length&&Array.isArray(stored.catalog?.model_codes)){
        setLineWorkbook(line,stored);
      }
    }catch{/* An unavailable or invalid local workbook can be replaced on Overview. */}
  }
  render();
  await workbookAction(refreshSharedWorkbook);
}
init().catch(error=>{
  content.innerHTML=`<section class="panel"><h2>Unable to load dashboard</h2><p>${esc(error.message)}</p><p>Serve the public folder over HTTP, or refresh your Vercel deployment.</p></section>`;
}).finally(()=>{
  document.getElementById('loading-screen').setAttribute('aria-hidden','true');
  document.getElementById('dashboard').inert=false;
  document.body.classList.remove('is-loading');
});
