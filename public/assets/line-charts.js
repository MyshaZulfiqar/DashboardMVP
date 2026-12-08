const blue='#6598ff', purple='#b297ff';
const colors={green:'#339271',amber:'#bf8b25',red:'#d25066',none:'#758198'};
const number=value=>new Intl.NumberFormat('en-GB',{maximumFractionDigits:1}).format(value);
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const total=(rows,key)=>rows.reduce((sum,row)=>sum+(row[key]??0),0);
const attainment=rows=>total(rows,'line_off')>0?100*total(rows,'actual')/total(rows,'line_off'):null;
export const attainmentTone=value=>value===null?'none':value>=100?'green':value>=90?'amber':'red';
const dateLabel=date=>date.slice(8,10)+'/'+date.slice(5,7);
const normalized=value=>String(value??'').toLowerCase().replace(/[^a-z0-9]+/g,'');
const noData=text=>`<p class="empty">${text}</p>`;
const stockLabel=(value)=>value===null?'—':`${number(value)} days`;

function panel(title,body,id='') {
  return `<section class="panel line-detail-panel" ${id?`id="${id}"`:''}><h2>${title}</h2>${body}</section>`;
}
const canvas=id=>`<div class="line-chart-wrap"><canvas id="${id}" role="img" aria-label="${id.replaceAll('-',' ')}"></canvas></div>`;

export function renderLineCharts(element,report,filters,summary,combined=false) {
  const rows=report.rows(filters);
  if(!rows.length){
    element.innerHTML=panel('Performance breakdown',noData('No workbook figures for this selection.'));
    return [];
  }
  const models=report.models(filters);
  const products=report.data.products.filter(product=>models.some(model=>model.product_id===product.id));
  const oneModel=Boolean(filters.model);
  const workingDay=date=>new Date(`${date}T00:00:00Z`).getUTCDay()!==0;
  const dates=[...new Set(rows.filter(row=>workingDay(row.date)).map(row=>row.date))].sort();
  const daily=dates.map(date=>rows.filter(row=>row.date===date));
  const modelGroups=models.map(model=>({
    label:report.label(model.id).model, model,
    rows:rows.filter(row=>row.model_id===model.id),
    summary:report.summary({...filters,product:String(model.product_id),model:model.model_code})
  }));
  const comparisonGroups=combined?report.data.lines.map(line=>{
    const lineFilters={...filters,line:String(line.id)};
    const ids=new Set(report.models(lineFilters).map(model=>model.id));
    return {label:line.name,rows:rows.filter(row=>ids.has(row.model_id)),summary:report.summary(lineFilters)};
  }):modelGroups;
  const sortAttainment=(a,b)=>(attainment(a.rows)??Infinity)-(attainment(b.rows)??Infinity);
  const productGroups=products.map(product=>({
    product,label:product.name,rows:rows.filter(row=>models.some(model=>model.id===row.model_id&&model.product_id===product.id))
  })).sort(sortAttainment);
  const rank=combined?[...comparisonGroups].sort(sortAttainment):oneModel?daily.map((rows,index)=>({label:dateLabel(dates[index]),rows})).sort(sortAttainment):filters.product?[...modelGroups].sort(sortAttainment):
    productGroups.flatMap(group=>[group,...modelGroups.filter(model=>model.model.product_id===group.product.id)
      .sort(sortAttainment).map(model=>({...model,label:`↳ ${model.label}`}))]);
  const heatmap=`<div class="line-table-wrap"><table class="attainment-heatmap"><thead><tr><th scope="col">${combined?'Line':'Model'}</th>${dates.map(date=>`<th scope="col" title="${date}">${dateLabel(date)}</th>`).join('')}</tr></thead><tbody>${comparisonGroups.map(group=>`<tr><th scope="row">${escape(group.label)}</th>${dates.map(date=>{
    const score=attainment(group.rows.filter(row=>row.date===date));
    const label=score===null?'No target':`${number(score)}%`;
    return `<td class="rating-${attainmentTone(score)}" title="${escape(group.label)} · ${date} · ${label}">${score===null?'—':label}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`;
  const matchingEvents=(report.workbook.events??[]).filter(event=>report.dateInScope(filters,event.date));
  const events=matchingEvents.filter(event=>{
    if(filters.product){
      const product=products[0];
      if(event.product && normalized(event.product)!==normalized(product?.name))return false;
      if(!event.product && report.data.products.length!==1 &&
        !models.some(model=>normalized(event.model)===normalized(model.name)))return false;
    }
    if(oneModel){
      const name=normalized(filters.model), candidate=normalized(event.model);
      return candidate===name || candidate.startsWith(name) && name.length>=4;
    }
    return true;
  });
  const causes=new Map();
  for(const event of events)causes.set(event.cause,(causes.get(event.cause)??0)+event.hours);
  const pareto=[...causes].sort((a,b)=>b[1]-a[1]);
  const eventTable=`<div class="line-table-wrap"><table><thead><tr><th>Date</th><th>Issue</th><th>JTMs</th><th>Hours</th></tr></thead><tbody>${events.map(event=>`<tr><td>${escape(event.date)}</td><td>${escape(event.issue||event.cause)}</td><td>${number(event.jtms)}</td><td>${number(event.hours)}</td></tr>`).join('')}</tbody></table></div>`;
  const cover=(groupSummary)=>groupSummary.line_off>0 && dates.length?groupSummary.fg/(groupSummary.line_off/dates.length):null;
  const safetyDays=dates.length*.2;
  const currentCover=cover(summary);
  const notes=[...new Set(rows.map(row=>row.remark).filter(Boolean))];
  if(!report.workbook.events)notes.push('Reopen the workbook to load extended-hours events into this browser.');
  const stockBridge=`<div class="fg-cover-gauge"><meter min="0" max="${Math.max(1,currentCover??0,safetyDays*2)}" value="${Math.max(0,currentCover??0)}" low="${safetyDays}" optimum="${Math.max(1,currentCover??0,safetyDays*2)}" aria-label="Finished goods days of cover"></meter><p>${stockLabel(currentCover)} · safety stock ${number(safetyDays)} days</p></div>
  <dl class="fg-stock-bridge">${[['Opening stock',summary.opening],['+ Production',summary.actual],['− Delivered',summary.delivered],['FG stock',summary.fg]].map(([label,value])=>`<div><dt>${label}</dt><dd>${number(value)}</dd></div>`).join('')}</dl>`;
  element.innerHTML=`<div class="line-detail-grid">
    ${panel('Line-off and production burn-up',canvas('line-burn-up'),'line-burn-up-panel')}
    ${panel('Kanban vs Actual',canvas('line-kanban'),'line-kanban-panel')}
    ${panel('FG Stock',oneModel?stockBridge:canvas('line-stock-cover'),'line-stock-panel')}
    ${panel(combined?'Attainment by line':oneModel?'Daily attainment':'Attainment',`<p class="line-chart-key"><span class="rating-green">100% or more</span><span class="rating-amber">90–99.9%</span><span class="rating-red">Below 90%</span></p>${canvas('line-attainment')}`,'line-attainment-panel')}
    ${panel('Remarks',notes.length?`<ul>${notes.map(note=>`<li>${escape(note)}</li>`).join('')}</ul>`:noData('No workbook remarks for this selection.'),'line-remarks-panel')}
    ${panel('Daily attainment heatmap',heatmap,'line-heatmap-panel')}
    ${panel('Extended hours',events.length?(oneModel?eventTable:canvas('line-hours-pareto')):noData('No extended-hours events match this selection.'),'line-hours-panel')}
  </div>`;
  if(!window.Chart)return [];
  Chart.defaults.color=getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  Chart.defaults.font.family='Inter, system-ui, sans-serif';
  Chart.defaults.font.size=10;
  const charts=[];
  const create=(id,type,labels,datasets,options={})=>{
    const target=document.getElementById(id);
    if(target)charts.push(new Chart(target,{type,data:{labels,datasets},options:{responsive:true,maintainAspectRatio:false,...options}}));
  };
  const trendDates=filters.period==='week'?dates:[...new Set(rows.map(row=>row.date))].sort();
  const trendDaily=trendDates.map((date,index)=>rows.filter(row=>
    (index===0 || row.date>trendDates[index-1]) && (index===trendDates.length-1 || row.date<=date)));
  const cumulative=key=>{
    let running=0;
    return trendDaily.map(day=>(running+=total(day,key)));
  };
  const required=cumulative('line_off'), actual=cumulative('actual');
  const dailyPace=actual.map((value,index)=>{
    const remainingDays=dates.filter(date=>date>trendDates[index]).length;
    return remainingDays?Math.max(0,required.at(-1)-value)/remainingDays:null;
  });
  const trend=[
    {label:'Cumulative Line-off',data:required,borderColor:blue,backgroundColor:blue},
    {label:'Cumulative Actual',data:actual,borderColor:purple,backgroundColor:purple,fill:{target:0,above:'transparent',below:'rgba(210,80,102,.28)'}}
  ];
  if(oneModel)trend.push({label:'Needed per day to finish',data:dailyPace,borderColor:colors.amber,borderDash:[4,4],yAxisID:'pace'});
  create('line-burn-up','line',trendDates.map(dateLabel),trend,{interaction:{mode:'index',intersect:false},scales:{
    y:{beginAtZero:true,title:{display:true,text:'Cumulative units'}},
    ...(oneModel?{pace:{position:'right',beginAtZero:true,title:{display:true,text:'Units/day'},grid:{drawOnChartArea:false}}}:{})
  }});
  const scores=rank.map(group=>attainment(group.rows));
  create('line-attainment','bar',rank.map(group=>group.label),[{label:'Attainment %',data:scores,backgroundColor:scores.map(value=>colors[attainmentTone(value)])}],{indexAxis:'y',scales:{x:{beginAtZero:true,suggestedMax:100}}});
  const compare=oneModel?daily:comparisonGroups.map(group=>group.rows);
  const kanban=[{label:'Kanban',data:compare.map(group=>total(group,'kanban')),backgroundColor:blue},{label:'Actual',data:compare.map(group=>total(group,'actual')),backgroundColor:purple}];
  if(oneModel)kanban.unshift({label:'Line-off',data:compare.map(group=>total(group,'line_off')),backgroundColor:colors.none});
  create('line-kanban','bar',oneModel?dates.map(dateLabel):comparisonGroups.map(group=>group.label),kanban);
  create('line-stock-cover','bar',comparisonGroups.map(group=>group.label),[
    {label:'FG cover (days)',data:comparisonGroups.map(group=>cover(group.summary)),backgroundColor:purple},
    {label:'20% safety stock (days)',data:comparisonGroups.map(group=>group.summary.line_off>0?safetyDays:null),backgroundColor:colors.amber}
  ]);
  let hoursAccumulated=0;
  const hoursTotal=pareto.reduce((sum,[,hours])=>sum+hours,0);
  create('line-hours-pareto','bar',pareto.map(([cause])=>cause),[
    {label:'Cumulative %',type:'line',data:pareto.map(([,hours])=>hoursTotal?100*(hoursAccumulated+=hours)/hoursTotal:0),borderColor:colors.amber,yAxisID:'percent'},
    {label:'Hours',data:pareto.map(([,hours])=>hours),backgroundColor:blue}
  ],{scales:{y:{beginAtZero:true},percent:{min:0,max:100,position:'right',grid:{drawOnChartArea:false}}}});
  return charts;
}
