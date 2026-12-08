import {ProductionRepository, ProductionService, WorkbookMetrics, STORAGE_KEY, plantDate} from './data.js';
import {readLineWorkbook, readWorkbook} from './workbook.js';
import {attainmentTone, renderLineCharts} from './line-charts.js';

const titles = {'shop-floor':'Shop Floor','control-end':'Control End','line-metrics':'Line Metrics',overview:'Overview',he:'HE',ac:'AC',ec:'EC','ai-analytics':'AI Analytics'};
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
const reportingFields=['month','period','week'];
function renderReportingFilters(container,report,selection,enabled=true) {
  const weeks=enabled?report.weeks(selection):[];
  if(enabled && !weeks.includes(Number(selection.week)))selection.week=String(weeks[0]||1);
  for(const name of reportingFields){
    const input=container.querySelector(`[name="${name}"]`);
    input.closest('label').hidden=!enabled;
    input.disabled=!enabled || (name==='week' && selection.period!=='week');
    if(!enabled)continue;
    if(name==='week')input.innerHTML=weeks.map(week=>`<option value="${week}">W${week}</option>`).join('');
    input.value=selection[name];
  }
}
function renderFilters() {
  const data=service.data;
  selectOptions(filtersForm.elements.line,data.lines,filters.line,'All lines');
  const products=data.products.filter(p=>!filters.line||String(p.line_id)===filters.line);
  selectOptions(filtersForm.elements.product,products,filters.product,'All products');
  const codes=service.modelOptions(filters);
  selectOptions(filtersForm.elements.model,codes.map(code=>({id:code,name:code})),filters.model,'All models');
  renderReportingFilters(filtersForm,metrics,filters,screen()!=='control-end');
}
function kpi(label,value,detail='',tone='') {
  return `<article class="kpi"><p>${label}</p><div class="kpi-value ${tone}">${n(value)}<span>units</span></div>${detail}</article>`;
}
function kpiProgress(value,total,label,rate=false) {
  const percent=total>0?value/total*100:0;
  return `<progress class="kpi-progress" ${rate?`data-attainment="${attainmentTone(total>0?percent:null)}"`:''} max="100" value="${Math.max(0,Math.min(100,percent))}" aria-label="${label}" aria-valuetext="${pct(percent)}"></progress><small>${pct(percent)} ${label}</small>`;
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
function metricsView(s) {
  content.innerHTML=`${metricCards(s,filters.month)}
  <div class="summary-strip"><span>Opening stock <b>${n(s.opening)} units</b></span><span>Stock coverage <b>${pct(s.coverage)}</b></span></div>
  ${window.Chart?'':'<p class="chart-note" role="status">Chart library unavailable. KPI data and CSV exports remain available.</p>'}
  <div class="metrics-layout"><div class="charts-column"><div class="main-charts">${chartCard('Line-off vs Production','target-chart','Units · selected period')}${chartCard('Line-off & Production Trend','production-trend','Green ahead · Red behind')}</div><div class="donut-grid">${chartCard('Production','production-donut','',true)}${chartCard('Backlog','backlog-chart',`OEM · ${n(s.oem)} units`,true)}${chartCard('Good Parts','good-chart','',true)}${chartCard('Rejected Parts','rejected-chart','',true)}${chartCard('Delivered','delivered-donut','',true)}</div></div><aside>${machinesPanel(s)}${alertsPanel()}</aside></div>`;
  drawCharts(s);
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
  const report=new WorkbookMetrics({catalog,state:{...catalog,machines:[],alerts:[]}});
  if(workbook)report.workbook=workbook.tables;
  content.innerHTML=`<div class="line-workbook">
    ${combined?'<input id="overview-workbook-file" type="file" accept=".xlsx" hidden>':''}
    <span role="status">${combined?(workbook.loaded.length===3?'HE, AC and EC loaded in this browser.':
      `${workbook.loaded.length?workbook.loaded.join(', ')+' loaded. ':''}Open the workbook to load all three lines.`):
      workbook?'Workbook loaded in this browser.':`Open the workbook from Overview to load ${titles[id]} figures.`}</span>
  </div>
  <div class="filters" id="${id}-filters">
    ${combined?'':'<label>Product<select name="product"></select></label><label>Model<select name="model"></select></label>'}
  </div>
  <div id="line-kpis"></div>
  <div id="line-details"></div>`;
  const lineForm=document.getElementById(`${id}-filters`);
  lineForm.append(...reportingFields.map(name=>filtersForm.elements[name].closest('label').cloneNode(true)));
  if(!combined){
    selectOptions(lineForm.querySelector('[name=product]'),catalog.products,filters.product,'All products');
    selectOptions(lineForm.querySelector('[name=model]'),report.modelOptions(filters).map(name=>({id:name,name})),filters.model,'All models');
  }
  renderReportingFilters(lineForm,report,filters);
  const summary=report.summary(filters);
  document.getElementById('line-kpis').innerHTML=metricCards(summary,filters.month,filters);
  charts.push(...renderLineCharts(document.getElementById('line-details'),report,filters,summary,combined));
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
  const line=reportScreen(current);
  if(current!=='shop-floor' && !line)renderFilters();
  document.body.dataset.screen=current;
  const isFloor=current==='shop-floor';
  displayedFloorDate=isFloor?plantDate():null;
  displayedControlDate=current==='control-end'?plantDate():null;
  const summary=isFloor?service.floorSnapshot():current==='line-metrics'?metrics.summary(filters):null;
  // Detach filter controls entirely on Shop Floor; restore the same form on reporting/control screens.
  if(isFloor || line)filtersForm.remove();
  else if(!filtersForm.isConnected)document.getElementById('storage-note').before(filtersForm);
  document.getElementById('storage-note').hidden=current!=='control-end';
  document.getElementById('workbook-source').hidden=current!=='line-metrics';
  workbookButton.hidden=current!=='overview' && (current!=='line-metrics' || Boolean(snapshotVersion || sharedWorkbookVersion));
  document.title=`${titles[current]} · TSB PRODUCTION`;
  document.getElementById('page-title').textContent=titles[current];
  document.getElementById('updated').textContent=`Updated ${dateTime(new Date().toISOString())}`;
  document.querySelectorAll('nav a').forEach(a=>{a.classList.toggle('selected',a.hash===`#${current}`);if(a.hash===`#${current}`)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  if(current==='line-metrics') metricsView(summary);
  else if(line) lineView(current,line);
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
  const page=screen();
  const line=reportScreen(page);
  if(line){
    const field=event.target;
    if(field.id==='overview-workbook-file'){
      const file=field.files[0];
      if(!file)return;
      field.disabled=true;
      try {
        const bytes=await file.arrayBuffer();
        const imports=Object.fromEntries(Object.keys(lineScreens).map(id=>[id,readLineWorkbook(bytes,titles[id])]));
        let saved=true;
        try { localStorage.setItem(LINE_WORKBOOK_STORAGE_KEY,JSON.stringify(imports)); }
        catch { saved=false; }
        for(const [id,workbook] of Object.entries(imports)){
          setLineWorkbook(lineScreens[id],workbook);
        }
        overview.filters.month='';
        if(reportScreen(screen())){
          render();
          if(saved)document.getElementById('message').hidden=true;
          else message(`${titles[page]} figures loaded, but browser storage is unavailable. Upload again after reloading.`,true);
        }
      } catch(error) {
        if(screen()===page)message(error.message,true);
      } finally {
        field.disabled=false;
        field.value='';
      }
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
  const page=screen();
  if(page==='overview'){
    document.getElementById('overview-workbook-file').click();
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
  let sharedImport;
  try { sharedImport=JSON.parse(localStorage.getItem(LINE_WORKBOOK_STORAGE_KEY)); }
  catch {/* Older per-line imports can still be loaded. */}
  for(const [id,line] of Object.entries(lineScreens)){
    try{
      const stored=sharedImport?.[id]??JSON.parse(localStorage.getItem(line.storageKey));
      if(Array.isArray(stored?.tables?.daily)&&stored.tables.plans?.length&&Array.isArray(stored.catalog?.model_codes)){
        setLineWorkbook(line,stored);
      }
    }catch{/* An unavailable or invalid local workbook can be replaced on its line screen. */}
  }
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
