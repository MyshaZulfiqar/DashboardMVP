import {ProductionRepository, ProductionService, WorkbookMetrics, STORAGE_KEY, plantDate} from './data.js';
import {readHeWorkbook, readWorkbook} from './workbook.js';

const titles = {'shop-floor':'Shop Floor','control-end':'Control End','line-metrics':'Line Metrics',he:'HE','ai-analytics':'AI Analytics'};
const HE_STORAGE_KEY = 'tsb-he-workbook-v1';
const heModels = ['Corolla','Yaris','IMV','Cross','Alto','Cultus','HR Porter','AM/Others'];
const defaultHeCatalog = {
  lines:[{id:2,name:'HE PROD'}],products:[{id:1,line_id:2,name:'CSM'}],
  models:heModels.map((code,index)=>({id:index+1,product_id:1,name:code,model_code:code})),
  model_codes:heModels
};
const content = document.getElementById('content');
const filtersForm = document.getElementById('filters');
const workbookButton = document.getElementById('open-workbook');
const workbookInput = document.getElementById('workbook-file');
const workbookStatus = document.getElementById('workbook-status');
const palette = ['#6598ff','#b297ff','#66cfac','#edbd75','#f07e93','#758198'];
const remainderColor = '#e96535';
const charts = [];
const n = value => value===null||value===undefined ? 'TBD' : Number(value).toLocaleString('en-GB',{maximumFractionDigits:0});
const pct = value => value===null||value===undefined ? 'TBD' : `${Number(value).toFixed(1)}%`;
const decimal = value => Number(value).toLocaleString('en-GB',{maximumFractionDigits:2});
const esc = value => String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const dateTime = value => value ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',dateStyle:'medium',timeStyle:'medium'}).format(new Date(value)) : 'Not recorded';
let service;
let metrics;
let heWorkbook;
let heFilters={product:'',model:'',period:'month',month:'2026-10',week:'1'};
let workbookHandle;
let workbookStamp;
let readingWorkbook = false;
let refreshingSharedWorkbook = false;
let localWorkbook = false;
let sharedWorkbook = true;
let sharedWorkbookVersion;
let sharedWorkbookUpdated;
let snapshotVersion;
let snapshotImportedAt;
let filters = {line:'',product:'',model:'',month:'2026-10',period:'month',week:'1'};
let alertState = 'active';
let screen = () => Object.hasOwn(titles,location.hash.slice(1)) ? location.hash.slice(1) : 'line-metrics';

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
function renderFilters() {
  const data=service.data;
  selectOptions(filtersForm.elements.line,data.lines,filters.line,'All lines');
  const products=data.products.filter(p=>!filters.line||String(p.line_id)===filters.line);
  selectOptions(filtersForm.elements.product,products,filters.product,'All products');
  const codes=service.modelOptions(filters);
  selectOptions(filtersForm.elements.model,codes.map(code=>({id:code,name:code})),filters.model,'All models');
  const isControl=screen()==='control-end';
  const reportFields=['month','period','week'];
  for(const name of reportFields){
    const input=filtersForm.elements[name];
    input.closest('label').hidden=isControl;
    input.disabled=isControl;
  }
  if(!isControl){
    const weeks=metrics.weeks(filters);
    filtersForm.elements.week.innerHTML=weeks.map(week=>`<option value="${week}">W${week}</option>`).join('');
    filtersForm.elements.week.disabled=filters.period!=='week';
    if(!weeks.includes(Number(filters.week)))filters.week=String(weeks[0]||1);
    for(const field of reportFields)filtersForm.elements[field].value=filters[field];
  }

}
function kpi(label,value,detail='',tone='') {
  return `<article class="kpi"><p>${label}</p><div class="kpi-value ${tone}">${n(value)}<span>units</span></div>${detail}</article>`;
}
function kpiProgress(value,total,label) {
  const percent=total>0?value/total*100:0;
  return `<progress class="kpi-progress" max="100" value="${Math.max(0,Math.min(100,percent))}" aria-label="${label}" aria-valuetext="${pct(percent)}"></progress><small>${pct(percent)} ${label}</small>`;
}
function chartCard(title,id,caption='',donut=false) {
  return `<section class="panel chart-panel"><div class="panel-heading"><h2>${title}</h2><span>${caption}</span></div><div class="chart-wrap ${donut?'donut':''}"><canvas id="${id}" role="img" aria-label="${title}">Use the CSV export for tabular chart data.</canvas></div>${donut?`<div class="donut-legend" id="${id}-legend" role="group" aria-label="${title} legend"></div>`:''}</section>`;
}
function machinesPanel(summary) {
  return `<section class="panel"><div class="panel-heading"><h2>Machine Status</h2><span class="green">${n(summary.running)} / ${n(summary.machine_count)} reported running</span></div><div class="machines">${service.machines(filters).map(machine=>`<div class="machine"><span class="status-dot ${machine.running?'on':''}"></span><div><strong>${esc(machine.name)}</strong><small>${esc(machine.status)} · ${esc(machine.source)}${!machine.running&&machine.stop_reason?' · '+esc(machine.stop_reason):''}</small></div><span class="machine-code">${esc(service.label(machine.model_id).model)}</span></div>`).join('')||'<p class="empty">TBD — machine inventory and status are not supplied in the workbook. Enter a status in Control End.</p>'}</div></section>`;
}
function alertsPanel() {
  const alerts=service.alerts(filters,alertState==='resolved');
  return `<section class="panel"><div class="panel-heading"><h2>${alertState==='resolved'?'✓ Resolved Alerts':'<span class="red">⚠</span> Active Alerts'}</h2><select id="alert-filter" aria-label="Filter alerts"><option value="active" ${alertState==='active'?'selected':''}>Active Alerts</option><option value="resolved" ${alertState==='resolved'?'selected':''}>Resolved Alerts</option></select></div><div class="alert-list">${alerts.map(a=>`<article class="alert ${esc(a.severity)} ${a.resolved_at?'resolved':''}"><div><strong>${esc(a.area)}</strong><span class="severity">${esc(a.severity)}</span><p>${esc(a.description)}</p><small>${dateTime(a.created_at)} · ${esc(service.label(a.model_id).product)} / ${esc(service.label(a.model_id).model)}</small>${a.resolved_at?`<small>Resolved ${dateTime(a.resolved_at)}</small>`:''}</div>${!a.resolved_at?`<button class="resolve" data-resolve="${esc(a.id)}">Mark resolved</button>`:''}</article>`).join('')||`<p class="empty">No ${alertState} alerts entered. Historical alert details: TBD (not supplied).</p>`}</div></section>`;
}
function periodLabel() {
  if(filters.period==='quarter')return `Q${Math.floor((Number(filters.month.slice(5))-1)/3)+1} ${filters.month.slice(0,4)}`;
  if(filters.period==='week')return `${filters.month} · W${filters.week}`;
  return filters.month;
}
function metricCards(s,month) {
  return `<div class="kpis">
    ${kpi('Line-off',s.line_off)}
    ${kpi('Monthly OEM Requirement',s.monthly_oem,`<small>${month}</small>`)}
    ${kpi('Production',s.actual,kpiProgress(s.actual,s.line_off,'of Line-off'),'green')}
    ${kpi('Delivered',s.delivered,kpiProgress(s.delivered,s.oem,'of requirement met'))}
    ${kpi('FG Stock',s.fg,`<small>${decimal(s.days_cover)} days of cover</small>`)}
    ${kpi('Backlog',s.backlog)}
  </div>`;
}
function metricsView(s) {
  content.innerHTML=`${metricCards(s,filters.month)}
  <div class="summary-strip"><span>Opening stock <b>${n(s.opening)} units</b></span><span>Stock coverage <b>${pct(s.coverage)}</b></span></div>
  ${window.Chart?'':'<p class="chart-note" role="status">Chart library unavailable. KPI data and CSV exports remain available.</p>'}
  <div class="metrics-layout"><div class="charts-column"><div class="main-charts">${chartCard('Line-off vs Production','target-chart','Units · selected period')}${chartCard('Line-off & Production Trend','production-trend','Green ahead · Red behind')}</div><div class="donut-grid">${chartCard('Production','production-donut','',true)}${chartCard('Backlog','backlog-chart',`OEM · ${n(s.oem)} units`,true)}${chartCard('Good Parts','good-chart','',true)}${chartCard('Rejected Parts','rejected-chart','',true)}${chartCard('Delivered','delivered-donut','',true)}</div></div><aside>${machinesPanel(s)}${alertsPanel()}</aside></div>`;
  drawCharts(s);
}
function setHeWorkbook(workbook) {
  heWorkbook=workbook;
  if(!workbook)return;
  const populated=workbook.tables.daily.filter(row=>row.line_off || row.actual || row.delivered || row.extended_hours || row.downtime_minutes).map(row=>row.date.slice(0,7));
  const openingMonths=workbook.tables.plans.filter(plan=>plan.opening_stock).map(plan=>plan.month.slice(0,7));
  const allMonths=workbook.tables.plans.map(plan=>plan.month.slice(0,7));
  const plannedMonths=new Set(allMonths);
  const latest=[...populated,...openingMonths].filter(month=>plannedMonths.has(month)).sort().at(-1)??allMonths.sort().at(-1);
  heFilters={product:'',model:'',period:'month',month:latest,week:'1'};
}
function heView() {
  const catalog=heWorkbook?.catalog??defaultHeCatalog;
  const report=new WorkbookMetrics({catalog,state:{...catalog,machines:[],alerts:[]}});
  if(heWorkbook)report.workbook=heWorkbook.tables;
  const months=[...new Set([
    ...report.workbook.plans.map(plan=>plan.month.slice(0,7)),
    ...report.workbook.daily.map(row=>row.date.slice(0,7))
  ])].sort().reverse();
  if(!months.length)months.push(heFilters.month);
  const views=months.flatMap(month=>{
    const name=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01T00:00:00Z`));
    return ['month','week'].map(period=>({id:`${month}:${period}`,name:`${name} · ${period==='month'?'Month':'Week'}`}));
  });
  const quarters=new Set();
  for(const month of months){
    const [year,number]=month.split('-').map(Number);
    const name=`Q${Math.ceil(number/3)} ${year}`;
    if(quarters.has(name))continue;
    quarters.add(name);
    views.push({id:`${month}:quarter`,name});
  }
  content.innerHTML=`<div class="he-workbook">
    <input id="he-workbook-file" type="file" accept=".xlsx" hidden>
    <span role="status">${heWorkbook?'Workbook loaded in this browser.':'Open DATA_TSB (2).xlsx to load HE figures.'}</span>
  </div>
  <div class="filters" id="he-filters">
    <label>Product<select name="product"></select></label>
    <label>Model<select name="model"></select></label>
    <label>View<select name="view"></select></label>
    <label>Week<select name="week" ${heFilters.period==='week'?'':'disabled'}></select></label>
  </div>
  ${metricCards(report.summary(heFilters),heFilters.month)}`;
  const heForm=document.getElementById('he-filters');
  selectOptions(heForm.querySelector('[name=product]'),catalog.products,heFilters.product,'All products');
  selectOptions(heForm.querySelector('[name=model]'),report.modelOptions(heFilters).map(name=>({id:name,name})),heFilters.model,'All models');
  const view=heForm.querySelector('[name=view]');
  view.innerHTML=views.map(item=>`<option value="${item.id}">${item.name}</option>`).join('');
  view.value=`${heFilters.month}:${heFilters.period}`;
  const week=heForm.querySelector('[name=week]');
  week.innerHTML=report.weeks(heFilters).map(value=>`<option value="${value}">W${value}</option>`).join('');
  week.value=heFilters.week;
}
function drawCharts(summary) {
  if (!window.Chart) return;
  const {labels,series:s}=metrics.charts(filters);
  Chart.defaults.color=getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  Chart.defaults.font.family='Inter, system-ui, sans-serif';Chart.defaults.font.size=10;
  function make(id,type,datasets,names=labels) {
    const donut=type==='doughnut';
    const trend=type==='line';
    const chart=new Chart(document.getElementById(id),{
      type,
      data:{labels:names,datasets},
      options:{
        responsive:true,
        maintainAspectRatio:false,
        cutout:donut?'73%':undefined,
        interaction:trend?{mode:'index',intersect:false}:undefined,
        plugins:{
          legend:{display:!donut,position:'bottom',labels:{boxWidth:8,boxHeight:8,padding:6}},
          tooltip:{callbacks:{
            label:ctx=>`${ctx.dataset.label||ctx.label}: ${n(ctx.parsed.y??ctx.parsed)} units`,
            afterBody:trend?([point])=>{
              const difference=s.actual[point.dataIndex]-s.target[point.dataIndex];
              if(difference===0)return 'Production matches Line-off';
              return `${n(Math.abs(difference))} units ${difference>0?'ahead of':'behind'} Line-off`;
            }:undefined
          }}
        },
        scales:donut?{}:{
          x:{grid:{display:false}},
          y:{beginAtZero:true,ticks:{maxTicksLimit:5},grid:{color:'#8792a51a'},title:{display:true,text:'Units'}}
        }
      }
    });
    charts.push(chart);
    if(!donut)return;
    const legend=document.getElementById(`${id}-legend`);
    names.forEach((name,index)=>{
      const button=document.createElement('button');
      button.type='button';
      button.textContent=name;
      button.style.setProperty('--slice-color',datasets[0].backgroundColor[index]);
      button.setAttribute('aria-pressed','true');
      button.addEventListener('click',()=>{
        chart.toggleDataVisibility(index);
        button.setAttribute('aria-pressed',String(chart.getDataVisibility(index)));
        chart.update();
      });
      legend.append(button);
    });
  }
  make('target-chart','bar',[{label:'Line-off',data:s.target,backgroundColor:palette[0],borderRadius:4},{label:'Actual production',data:s.actual,backgroundColor:palette[1],borderRadius:4}]);
  make('production-trend','line',[
    {label:'Line-off',data:s.target,borderColor:palette[0],backgroundColor:palette[0],borderDash:[5,4],pointRadius:2},
    {label:'Actual production',data:s.actual,borderColor:palette[1],backgroundColor:palette[1],pointRadius:3,
      fill:{target:0,above:'rgba(49,170,116,.28)',below:'rgba(231,86,106,.28)'}}
  ]);
  const periodOem=Math.max(0,summary.oem);
  const backlog=Math.min(periodOem,Math.max(0,summary.backlog));
  make('backlog-chart','doughnut',[{data:[backlog,periodOem-backlog],backgroundColor:[remainderColor,palette[2]],borderWidth:0}],['Backlog','OEM fulfilled']);
  const chartTarget=s.target.reduce((a,b)=>a+b,0);
  for (const [id,key,remainder] of [
    ['production-donut','actual','Remaining line-off'],
    ['good-chart','good'],
    ['rejected-chart','rejected'],
    ['delivered-donut','delivered','Remaining OEM']
  ]) {
    const values=s[key].map(value=>Math.max(0,value)),names=[...labels];
    const colors=values.map((_,i)=>palette[i%palette.length]);
    if(remainder){
      names.push(remainder);
      values.push(Math.max(0,chartTarget-values.reduce((a,b)=>a+b,0)));
      colors.push(remainderColor);
    }
    make(id,'doughnut',[{data:values,backgroundColor:colors,borderWidth:0}],names);
  }
}
function floorView(s) {
  const identity=s.identity||{line:'Not set',product:'Not set',model:'Not set'};
  content.innerHTML=`<section class="floor-context panel" aria-label="Shop floor context">
    <div><small>Line</small><strong id="floor-line">${esc(identity.line)}</strong></div>
    <div><small>Product</small><strong id="floor-product">${esc(identity.product)}</strong></div>
    <div><small>Model</small><strong id="floor-model">${esc(identity.model)}</strong></div>
    <div class="floor-date"><small>Day &amp; date · Pakistan Standard Time</small><strong id="floor-date"></strong><time id="floor-time"></time></div>
  </section><div class="live-label"><span>● TODAY ONLY · ${esc(s.date)}</span><span>${s.configured_today?'Target set by Control End':'Awaiting today’s target from Control End'}</span></div>
  <section class="floor-hero panel"><div><p>Target plan · today</p><strong id="floor-target">${n(s.target)}</strong><span>units · set by controller</span></div>
  <div><p>Production · today</p><strong id="floor-production">TBD</strong><span>Awaiting IoT production feed</span></div>
  <div><p>OEE · today</p><strong id="floor-oee">TBD</strong><span>Awaiting IoT operating and quality data</span></div>
  </section><section class="panel downtime"><div><p>Downtime · today</p><strong id="floor-downtime">TBD</strong><small>Awaiting IoT downtime feed</small></div><div><p>Last stop · today</p><strong class="stop-detail">TBD</strong><small>Awaiting IoT stop details</small></div></section>
  <section class="production-status"><h2>ⓘ Production status</h2><p>${s.configured_today?'Today’s target is set. Awaiting live production data.':'Set today’s line, product, model and target in Control End, then press Set Value.'}</p><small>Production, downtime and OEE are placeholders until IoT is connected. Daily values reset at midnight Pakistan time. Controller settings sync between tabs in this browser; separate devices need a shared backend.</small></section>`;
  updateFloorClock();
}
function updateFloorClock() {
  const clock=document.getElementById('floor-time');
  if(!clock)return;
  const now=new Date();
  document.getElementById('floor-date').textContent=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(now);
  clock.dateTime=now.toISOString();
  clock.textContent=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(now);
}
let displayedFloorDate=null;
let displayedControlDate=null;
function activeFilters(){return screen()==='control-end'?{...filters,month:plantDate().slice(0,7),date:plantDate(),period:'day'}:filters;}
function numberInput(name,label,value) {
  return `<p><label for="${name}">${label}</label><input id="${name}" name="${name}" type="number" min="0" max="1000000000" step="1" value="${value}" required></p>`;
}
function controlView() {
  const selected=service.controlInitial(filters),v=selected||{status:'unknown',running:null,stop_reason:'',target:0,line_off:0,opening_stock:0,oem_requirement:0};
  content.innerHTML=`<div class="control-layout"><section class="panel daily-controls"><div class="panel-heading"><h2>Production controls</h2><span class="green">● Manual entry</span></div><p class="muted">Set today’s target and line status for ${esc(plantDate())} (Pakistan time).</p>${!selected?'<p class="notice">Choose one product and model above to enable saving.</p>':''}<form id="control-form" class="entry-form"><fieldset ${!selected?'disabled':''}><p><label for="status">Select line status</label><select name="status" id="status">${['unknown','running','stopped','maintenance'].map(status=>`<option value="${status}" ${v.status===status?'selected':''}>${status==='unknown'?'TBD — not supplied':status[0].toUpperCase()+status.slice(1)}</option>`).join('')}</select></p>${numberInput('line_off','Line Off (units)',v.line_off)}${numberInput('target',"Today’s target (units)",v.target)}<p><label for="running">Machine running</label><input type="checkbox" id="running" name="running" ${v.status==='unknown'?'disabled':''} ${v.running?'checked':''}></p><p class="stop-reason"><label for="stop_reason">Stop reason</label><input name="stop_reason" id="stop_reason" maxlength="200" value="${esc(v.stop_reason)}" placeholder="Required when machine is stopped"></p><button class="primary">Set Value</button></fieldset></form></section><section class="panel issue-report"><div class="panel-heading"><h2>Report an issue</h2></div><form id="alert-form" class="entry-form"><fieldset ${!selected?'disabled':''}><p><label for="alert_type">Type of Alert</label><select id="alert_type" name="alert_type">${['Production','Safety','Quality','Maintenance'].map(type=>`<option>${type}</option>`).join('')}</select></p><p><label for="area">Area / Machine</label><input name="area" id="area" maxlength="100" required></p><p><label for="severity">Severity Level</label><select name="severity" id="severity"><option value="critical">Critical</option><option value="warning" selected>Warning</option><option value="info">Information</option></select></p><p class="issue-description"><label for="description">Description</label><textarea name="description" id="description" rows="3" maxlength="1000" required></textarea></p><button class="danger">Dispatch Alert ↗</button></fieldset></form></section><section class="panel monthly-setup"><h2>Monthly setup · ${esc(plantDate().slice(0,7))}</h2><p class="muted">${selected?.monthly_locked?`Saved ${dateTime(selected.monthly_set_at)} · Resets next month`:'Set opening stock and OEM requirement once per month.'}</p><form id="monthly-form" class="entry-form"><fieldset ${!selected||selected.monthly_locked?'disabled':''}>${numberInput('opening_stock','Opening stock (units)',v.opening_stock)}${numberInput('oem_requirement','OEM requirement (units)',v.oem_requirement)}<button class="primary">Save Monthly Settings</button></fieldset></form></section><section class="panel downloads"><h2>Download reports</h2><p class="muted">Filtered daily records and browser-local audit entries with full date and time.</p><button class="download" data-export="production">↓ Download Dated Production Log CSV</button><button class="download" data-export="alerts">↓ Download Dated Alert Log CSV</button></section></div>`;
}
function render() {
  while(charts.length) charts.pop().destroy();
  const current=screen();
  if(current!=='shop-floor' && current!=='he')renderFilters();
  document.body.dataset.screen=current;
  const isFloor=current==='shop-floor';
  displayedFloorDate=isFloor?plantDate():null;
  displayedControlDate=current==='control-end'?plantDate():null;
  const summary=isFloor?service.floorSnapshot():current==='line-metrics'?metrics.summary(filters):null;
  // Detach filter controls entirely on Shop Floor; restore the same form on reporting/control screens.
  if(isFloor || current==='he')filtersForm.remove();
  else if(!filtersForm.isConnected)document.getElementById('storage-note').before(filtersForm);
  document.getElementById('storage-note').hidden=current!=='control-end';
  document.getElementById('workbook-source').hidden=current!=='line-metrics';
  workbookButton.hidden=current!=='he' && (current!=='line-metrics' || Boolean(snapshotVersion || sharedWorkbookVersion));
  document.title=`${titles[current]} · TSB PRODUCTION`;
  document.getElementById('page-title').textContent=titles[current];
  document.getElementById('updated').textContent=`Updated ${dateTime(new Date().toISOString())}`;
  document.querySelectorAll('nav a').forEach(a=>{a.classList.toggle('selected',a.hash===`#${current}`);if(a.hash===`#${current}`)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  if(current==='line-metrics') metricsView(summary);
  else if(current==='he') heView();
  else if(current==='shop-floor') floorView(summary);
  else if(current==='control-end') controlView();
  else content.innerHTML='<section class="panel coming"><span class="coming-icon">✧</span><p class="eyebrow">AI ANALYTICS</p><h2>Coming Soon / On Hold</h2><p>Production insights will be available here in a future release.</p></section>';
}
function saveFilters() {
  const params=new URLSearchParams(filters);
  history.replaceState(null,'',`${location.pathname}?${params}#${screen()}`);
}
function exportCSV(kind) {
  const safe=value=>{let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
  const csv='\uFEFF'+service.exportRows(activeFilters(),kind).map(row=>row.map(safe).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=`${kind}-${screen()==='control-end'?plantDate():filters.month}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
filtersForm.addEventListener('submit',event=>{
  event.preventDefault();const values=Object.fromEntries(new FormData(filtersForm));
  if(screen()!=='control-end'&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(values.month))return;
  filters={...filters,...values};saveFilters();render();
});
for (const key of ['line','product']) filtersForm.elements[key].addEventListener('change',()=>{
  filters={...filters,...Object.fromEntries(new FormData(filtersForm))};
  if(key==='line')filters.product='';filters.model='';saveFilters();render();
});
document.getElementById('theme').addEventListener('click',()=>{
  const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;
  try{localStorage.setItem('tsb-theme',theme);}catch{/* Theme still works for this session. */}
  if(service)render();
});
content.addEventListener('change',async event=>{
  if(screen()==='he'){
    const field=event.target;
    if(field.id==='he-workbook-file'){
      const file=field.files[0];
      if(!file)return;
      field.disabled=true;
      try {
        const workbook=readHeWorkbook(await file.arrayBuffer());
        let saved=true;
        try { localStorage.setItem(HE_STORAGE_KEY,JSON.stringify(workbook)); }
        catch { saved=false; }
        setHeWorkbook(workbook);
        if(screen()==='he'){
          render();
          if(saved)document.getElementById('message').hidden=true;
          else message('HE figures loaded, but browser storage is unavailable. Upload again after reloading.',true);
        }
      } catch(error) {
        if(screen()==='he')message(error.message,true);
      } finally {
        field.disabled=false;
        field.value='';
      }
      return;
    }
    if(!field.closest('#he-filters'))return;
    const {name,value}=field;
    if(name==='view'){
      [heFilters.month,heFilters.period]=value.split(':');
      heFilters.week='1';
    } else {
      heFilters[name]=value;
      if(name==='product')heFilters.model='';
    }
    render();
    document.querySelector(`#he-filters [name="${name}"]`).focus();
    return;
  }
  if(event.target.id==='alert-filter'){alertState=event.target.value;render();}
  if(event.target.id==='status'){
    const form=event.target.form;form.elements.running.checked=event.target.value==='running';
    form.elements.running.disabled=event.target.value==='unknown';
    form.elements.stop_reason.required=['stopped','maintenance'].includes(event.target.value);
  }
  if(event.target.id==='running')event.target.form.elements.stop_reason.required=!event.target.checked;
});
content.addEventListener('click',event=>{
  const exportButton=event.target.closest('[data-export]');if(exportButton)exportCSV(exportButton.dataset.export);
  const resolveButton=event.target.closest('[data-resolve]');
  if(resolveButton)try{service.resolveAlert(filters,resolveButton.dataset.resolve);render();message('Alert marked resolved in this browser.');}catch{message('Unable to save. Allow browser storage and try again.',true);}
});
content.addEventListener('submit',event=>{
  event.preventDefault();const form=event.target;
  const values=Object.fromEntries(new FormData(form));
  try{
    if(form.id==='control-form'){
      for(const key of ['target','line_off']) values[key]=values[key]?.trim()?Number(values[key]):NaN;
      values.running=form.elements.running.checked;service.saveControl(activeFilters(),values);
    }else if(form.id==='monthly-form'){
      for(const key of ['opening_stock','oem_requirement'])values[key]=values[key]?.trim()?Number(values[key]):NaN;
      service.saveMonthly(activeFilters(),values);
    }else if(form.id==='alert-form') service.saveAlert(activeFilters(),values); else return;
    render();message(form.id==='control-form'?'Today’s daily values saved and Shop Floor updated.':form.id==='monthly-form'?'Monthly settings saved. No daily re-entry is needed.':'Alert dispatched and timestamped in this browser.');
  }catch(error){message(error.name==='QuotaExceededError'||error.name==='SecurityError'?'Unable to save. Allow browser storage or free space, then try again.':error.message,true);}
});
window.addEventListener('hashchange',()=>{if(service){document.getElementById('message').hidden=true;render();}else showLoadingScreen();});
window.addEventListener('storage',event=>{if(service&&event.key===STORAGE_KEY){service.repo.sync();render();}});

async function loadWorkbook(file,handle) {
  const tables=readWorkbook(await file.arrayBuffer(),service.repo.catalog);
  metrics.workbook=tables;
  localWorkbook=true;
  workbookHandle=handle;
  workbookStamp=`${file.lastModified}/${file.size}`;
  workbookStatus.textContent='';
  if(screen()==='line-metrics')render();
}

async function refreshSharedWorkbook() {
  if(localWorkbook || readingWorkbook || refreshingSharedWorkbook || screen()!=='line-metrics')return;
  refreshingSharedWorkbook=true;
  try {
    const signal=AbortSignal.timeout(16000);
    const snapshotHeaders=snapshotVersion?{'If-None-Match':snapshotVersion}:{};
    const snapshot=await fetch('/api/workbook-snapshot',{cache:'no-store',headers:snapshotHeaders,signal});
    if(localWorkbook || readingWorkbook)return;
    const snapshotStatus=()=>`Saved workbook · Synced ${dateTime(snapshotImportedAt)}${snapshot.headers.get('X-Workbook-Sync')==='stale'?' · Live sync unavailable':''}`;
    if(snapshot.status===304){
      workbookStatus.textContent=snapshotStatus();
      return;
    }
    if(snapshot.status===200){
      const {tables,imported_at}=await snapshot.json();
      if(localWorkbook || readingWorkbook)return;
      metrics.workbook=tables;
      snapshotVersion=snapshot.headers.get('ETag');
      snapshotImportedAt=imported_at;
      workbookStatus.textContent=snapshotStatus();
      if(screen()==='line-metrics')render();
      return;
    }
    const snapshotUnavailable=snapshot.status===404 ||
      (snapshot.status===503 && (await snapshot.json()).code==='not-configured');
    if(!snapshotUnavailable && snapshot.status!==204)throw new Error('Workbook storage unavailable');
    if(snapshotVersion)return;
    if(!sharedWorkbook){
      if(snapshot.status===204)workbookStatus.textContent='Waiting for the connected Excel workbook. No shared data is saved yet.';
      return;
    }
    const headers=sharedWorkbookVersion ? {'If-None-Match':sharedWorkbookVersion} : {};
    const response=await fetch('/api/workbook',{cache:'no-store',headers,signal});
    if(localWorkbook || readingWorkbook)return;
    if(response.status===304){
      workbookStatus.textContent=sharedWorkbookUpdated;
      return;
    }
    if(response.status===404 || (response.status===503 && (await response.json()).code==='not-configured')){
      sharedWorkbook=false;
      workbookStatus.textContent=snapshot.status===204?'Waiting for the connected Excel workbook. No shared data is saved yet.':'Shared workbook is not configured. Open DATA_TSB.xlsx to preview it in this browser.';
      return;
    }
    if(!response.ok)throw new Error('Shared workbook unavailable');
    const tables=await response.json();
    if(localWorkbook || readingWorkbook)return;
    metrics.workbook=tables;
    sharedWorkbookVersion=response.headers.get('ETag');
    sharedWorkbookUpdated=`Shared workbook · Updated ${dateTime(new Date().toISOString())}`;
    workbookStatus.textContent=sharedWorkbookUpdated;
    if(screen()==='line-metrics')render();
  } catch {
    if(!localWorkbook && !readingWorkbook)workbookStatus.textContent=(snapshotVersion || sharedWorkbookVersion)?'Shared workbook is temporarily unavailable. Showing the last loaded figures.':'Waiting for the shared workbook. You can open a local copy to preview it.';
  } finally {
    refreshingSharedWorkbook=false;
  }
}

async function readWorkbookFile(action) {
  if(readingWorkbook || !metrics)return;
  readingWorkbook=true;
  workbookButton.disabled=true;
  try {
    await action();
  } catch(error) {
    if(error.name!=='AbortError')workbookStatus.textContent=`Workbook could not be updated. ${error.message} The last loaded figures are kept.`;
  } finally {
    readingWorkbook=false;
    workbookButton.disabled=false;
  }
}

workbookButton.addEventListener('click',()=>{
  if(screen()==='he'){
    document.getElementById('he-workbook-file').click();
    return;
  }
  if(!window.showOpenFilePicker){
    workbookInput.click();
    return;
  }
  readWorkbookFile(async()=>{
    let handle;
    try {
      [handle]=await window.showOpenFilePicker({types:[{description:'Excel workbook',accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}}]});
    } catch(error) {
      if(error.name!=='SecurityError')throw error;
      workbookInput.click();
      return;
    }
    await loadWorkbook(await handle.getFile(),handle);
  });
});
workbookInput.addEventListener('change',()=>{
  const file=workbookInput.files[0];
  workbookInput.value='';
  if(file)readWorkbookFile(()=>loadWorkbook(file,null));
});

async function init(){
  showLoadingScreen();
  try{const theme=localStorage.getItem('tsb-theme');if(['dark','light'].includes(theme))document.documentElement.dataset.theme=theme;}catch{}
  try{
    const stored=JSON.parse(localStorage.getItem(HE_STORAGE_KEY));
    if(Array.isArray(stored?.tables?.daily)&&stored.tables.plans?.length&&Array.isArray(stored.catalog?.model_codes)){
      setHeWorkbook(stored);
    }
  }catch{/* An unavailable or invalid local workbook can be replaced on the HE screen. */}
  const responses=await Promise.all([fetch('/data/demo.json'),fetch('/data/catalog.json')]);
  if(responses.some(response=>!response.ok))throw new Error('Dashboard data or variant catalog could not be loaded.');
  const [seed,catalog]=await Promise.all(responses.map(response=>response.json()));
  service=new ProductionService(new ProductionRepository(seed,catalog));
  metrics=new WorkbookMetrics(service.repo);
  const params=new URLSearchParams(location.search);
  for(const key of Object.keys(filters))if(params.has(key))filters[key]=params.get(key);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(filters.month))filters.month='2026-10';
  if(!['month','quarter','week'].includes(filters.period))filters.period='month';
  if(!/^[1-6]$/.test(filters.week))filters.week='1';
  if(!service.data.lines.some(l=>String(l.id)===filters.line))filters.line='';
  if(!service.data.products.some(p=>String(p.id)===filters.product&&(!filters.line||String(p.line_id)===filters.line)))filters.product='';
  if(filters.model&&!service.modelOptions(filters).includes(filters.model)) {
    filters.model=service.models(filters)[0]?.model_code??'';
  }
  if(!service.repo.persistent)document.getElementById('storage-note').textContent='Browser storage is unavailable or invalid. Allow storage to save changes.';
  render();
  setInterval(()=>{
    if(screen()!=='line-metrics')return;
    if(!localWorkbook){refreshSharedWorkbook();return;}
    if(!workbookHandle)return;
    readWorkbookFile(async()=>{
      const file=await workbookHandle.getFile();
      if(`${file.lastModified}/${file.size}`!==workbookStamp)await loadWorkbook(file,workbookHandle);
    });
  },5000);
  await refreshSharedWorkbook();
  setInterval(()=>{if(screen()==='shop-floor'){service.repo.sync();render();}},30000);
  setInterval(()=>{if(screen()==='control-end'&&displayedControlDate!==plantDate()){service.repo.sync();render();}if(screen()==='shop-floor'){if(displayedFloorDate!==plantDate()){service.repo.sync();render();}else updateFloorClock();}},1000);
}
init().catch(error=>{
  content.innerHTML=`<section class="panel"><h2>Unable to load dashboard</h2><p>${esc(error.message)}</p><p>Serve the public folder over HTTP, or refresh your Vercel deployment.</p></section>`;
}).finally(()=>{
  document.getElementById('loading-screen').setAttribute('aria-hidden','true');
  document.getElementById('dashboard').inert=false;
  document.body.classList.remove('is-loading');
});
