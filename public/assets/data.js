/** Data boundary: replace this repository with a remote API without changing UI components. */
export const STORAGE_KEY = 'tsb-production-mvp2-workbook-v2';
export function plantDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const value = type => parts.find(part => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}
const isoDay = date => date.toISOString().slice(0, 10);
const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export function workbookWeekOffset(year,month) {
  const day=new Date(Date.UTC(year,month-1,1)).getUTCDay();
  // A leading Sunday belongs to Week 1 but does not create its own workweek.
  return day-1;
}
const monday = value => {
  const day = new Date(`${value}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return isoDay(day);
};
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const knownSum = (rows, field) => rows.length && rows.every(row => Number.isFinite(row[field])) ? sum(rows, field) : null;
const percent = (a, b) => b ? 100 * a / b : 0;

export class ProductionRepository {
  constructor(seed, catalog = null) {
    this.catalog=catalog;
    this.state = structuredClone(seed);
    this.persistent = true;
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (stored?.version === seed.version && ['lines','products','models','plans','daily','machines','alerts','entries'].every(key => Array.isArray(stored[key]))) this.state = stored;
    } catch { this.persistent = false; }
    this.mergeCatalog();
  }
  mergeCatalog() {
    if(!this.catalog)return;
    // Refresh the catalog independently of saved production, controller settings and alerts.
    for(const table of ['lines','products','models']) {
      for(const item of this.catalog[table]) {
        const existing=this.state[table].find(row=>row.id===item.id);
        if(existing)Object.assign(existing,structuredClone(item));
        else this.state[table].push(structuredClone(item));
      }
    }
  }
  persist() {
    // Don't silently pretend a write was saved when storage is unavailable.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    this.persistent = true;
  }
  transact(change) {
    const before = structuredClone(this.state);
    try { change(this.state); this.persist(); }
    catch (error) { this.state = before; throw error; }
  }
  sync() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (stored?.version === this.state.version && Array.isArray(stored.daily)) this.state = stored;
    } catch { /* Keep the last valid in-memory snapshot. */ }
    this.mergeCatalog();
  }
}

export class ProductionService {
  constructor(repository) { this.repo = repository; }
  get data() { return this.repo.state; }
  models(filters) {
    const productIds = this.data.products.filter(p => (!filters.line || String(p.line_id) === filters.line) && (!filters.product || String(p.id) === filters.product)).map(p => p.id);
    return this.data.models.filter(m => productIds.includes(m.product_id) && (!filters.model || m.model_code === filters.model || m.name === filters.model));
  }
  modelOptions(filters) {
    const codes = new Set(this.models({...filters,model:''}).map(model=>model.model_code));
    return this.repo.catalog.model_codes.filter(code=>codes.has(code));
  }
  entryModel(filters) {
    const models = this.models(filters);
    if (models.length === 1) return models[0];
    if (!filters.model || new Set(models.map(model=>model.product_id)).size !== 1) return null;
    return models.find(model=>model.name===filters.model) ?? null;
  }
  monthRows(filters) {
    const ids = this.models(filters).map(m => m.id);
    return this.data.daily.filter(r => ids.includes(r.model_id) && r.date.startsWith(filters.month));
  }
  weeks(filters) {
    return [...new Set(this.monthRows(filters).map(row => row.excel_week))].sort((a,b) => a-b);
  }
  rows(filters) {
    if (filters.period === 'day') {
      const ids = this.models(filters).map(model => model.id);
      return this.data.daily.filter(row => ids.includes(row.model_id) && row.date === filters.date);
    }
    if (filters.period === 'quarter') {
      const [year, month] = filters.month.split('-').map(Number);
      const start = Math.floor((month-1)/3)*3+1;
      const ids = this.models(filters).map(m=>m.id);
      return this.data.daily.filter(r=>ids.includes(r.model_id) && Number(r.date.slice(0,4))===year && Number(r.date.slice(5,7))>=start && Number(r.date.slice(5,7))<start+3);
    }
    const rows = this.monthRows(filters);
    if (filters.period !== 'week') return rows;
    return rows.filter(row => row.excel_week === Number(filters.week));
  }
  machines(filters) {
    const ids = this.models(filters).map(m => m.id);
    return this.data.machines.filter(m => ids.includes(m.model_id));
  }
  dateInScope(filters,value) {
    if(filters.period==='quarter') {
      return value.slice(0,4)===filters.month.slice(0,4) && Math.floor((Number(value.slice(5,7))-1)/3)===Math.floor((Number(filters.month.slice(5))-1)/3);
    }
    if(!value.startsWith(filters.month))return false;
    if(filters.period!=='week')return true;
    const [year,month]=filters.month.split('-').map(Number);
    const offset=workbookWeekOffset(year,month);
    return Math.max(1,Math.floor((Number(value.slice(8,10))-1+offset)/7)+1)===Number(filters.week);
  }
  alerts(filters, resolved = false) {
    const ids = this.models(filters).map(m => m.id);
    return this.data.alerts.filter(a => ids.includes(a.model_id) && this.dateInScope({...filters,period:filters.period==='quarter'?'quarter':'month'},a.reporting_month) && Boolean(a.resolved_at) === resolved).sort((a,b) => b.created_at.localeCompare(a.created_at));
  }
  label(modelId) {
    const model = this.data.models.find(m => m.id === modelId);
    const product = this.data.products.find(p => p.id === model.product_id);
    const line = this.data.lines.find(l => l.id === product.line_id);
    return { model: model.name, product: product.name, line: line.name };
  }
  summary(filters) {
    const rows = this.rows(filters), ids = this.models(filters).map(m => m.id);
    const months = [...new Set(rows.map(row=>row.date.slice(0,7)))].sort();
    const modelPlans = this.data.plans.filter(p=>ids.includes(p.model_id));
    const plans = modelPlans.filter(p=>months.includes(p.month.slice(0,7)));
    const monthlyOem = knownSum(modelPlans.filter(p=>p.month.slice(0,7)===filters.month),'oem_requirement');
    const total = {};
    for (const key of ['target','line_off','kanban','actual','delivered']) total[key] = sum(rows,key);
    for (const key of ['good','rejected','planned_minutes','downtime_minutes']) total[key] = knownSum(rows,key);
    // Opening inventory is a balance, not a quantity to sum over successive months.
    let opening = sum(plans.filter(p=>p.month.startsWith(months[0] || filters.month)), 'opening_stock');
    if (['week','day'].includes(filters.period) && rows.length) {
      const firstDate=rows[0].date;
      const prior=this.monthRows(filters).filter(row=>row.date<firstDate);
      opening += sum(prior,'actual')-sum(prior,'delivered');
    }
    const oem=['week','day'].includes(filters.period) ? total.target : sum(plans,'oem_requirement');
    const machines=this.machines(filters).filter(machine => filters.period!=='day' || (machine.updated_at && plantDate(new Date(machine.updated_at))===filters.date));
    const factorsKnown=rows.length && rows.every(r=>['planned_minutes','downtime_minutes','ideal_cycle_seconds','good','rejected'].every(k=>Number.isFinite(r[k])));
    let availability=null,performance=null,quality=null,oee=null;
    if (factorsKnown) {
      const operating=Math.max(0,total.planned_minutes-total.downtime_minutes);
      availability=total.planned_minutes ? operating/total.planned_minutes : 0;
      performance=operating ? Math.min(1,rows.reduce((n,r)=>n+(r.good+r.rejected)*r.ideal_cycle_seconds/60,0)/operating) : 0;
      quality=total.good+total.rejected ? total.good/(total.good+total.rejected) : 0;
      oee=availability*performance*quality*100;
      availability*=100;performance*=100;quality*=100;
    }
    const assumption=plans.length && plans.every(p=>p.assumed_efficiency===.8) ? 80 : null;
    return {...total,oem,monthly_oem:monthlyOem,opening,backlog:Math.max(0,oem-total.delivered),fg:opening+total.actual-total.delivered,
      attainment:percent(total.actual,total.target),coverage:percent(total.actual+opening,total.line_off),remaining:Math.max(0,total.target-total.actual),
      assumed_efficiency:assumption,availability,performance,quality,oee,has_data:rows.length>0,
      downtime_hours:total.downtime_minutes===null?null:total.downtime_minutes/60,
      running:machines.length?machines.filter(m=>m.running).length:null,machine_count:machines.length||null,
      unreported_models:ids.filter(id=>!machines.some(m=>m.model_id===id)).length,
      last_stop:machines.filter(m=>m.stopped_at && (filters.period!=='day' || plantDate(new Date(m.stopped_at))===filters.date)).sort((a,b)=>b.stopped_at.localeCompare(a.stopped_at))[0]||null};
  }
  charts(filters) {
    const rows=this.rows(filters), buckets=new Map();
    const weekly=filters.period==='week';
    const fields=['target','actual','good','rejected','delivered','downtime_minutes','predicted_downtime_minutes'];
    if (filters.period==='month') {
      for (const week of this.weeks(filters)) buckets.set(`W${week}`,[]);
    }
    if (weekly) {
      const [year,month]=filters.month.split('-').map(Number);
      const offset=workbookWeekOffset(year,month);
      const firstDay=(Number(filters.week)-1)*7-offset+1;
      const lastDay=new Date(Date.UTC(year,month,0)).getUTCDate();
      for (let day=Math.max(1,firstDay);day<=Math.min(lastDay,firstDay+5);day++) {
        buckets.set(new Date(Date.UTC(year,month-1,day)).getUTCDay(),[]);
      }
    }
    for (const row of rows) {
      const key=weekly?new Date(`${row.date}T00:00:00Z`).getUTCDay():filters.period==='quarter'?monday(row.date):`W${row.excel_week}`;
      if (key===0) continue;
      if (!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(row);
    }
    const keys=[...buckets.keys()].sort();
    const series={};
    for (const field of fields) series[field]=keys.map(key=>{
      const value=knownSum(buckets.get(key),field);
      return (value??0)/(field.includes('minutes')?60:1);
    });
    series.backlog=keys.map(key=>sum(buckets.get(key),'target')-sum(buckets.get(key),'delivered'));
    const labels=weekly?keys.map(day=>weekdays[day]):keys;
    return {labels,series};
  }
  floorSnapshot(now = new Date()) {
    const date=plantDate(now);
    const assignment=this.data.floor_display;
    // The floor never queries historical reports or takes its identity from URL filters.
    // An IoT adapter will supply date/model-scoped measurements here in a future release.
    return {date,identity:assignment?.identity||null,
      target:assignment?.date===date?assignment.target:null,
      configured_today:assignment?.date===date,
      published_at:assignment?.updated_at||null,
      production:null,downtime_minutes:null,oee:null};
  }
  controlInitial(filters) {
    const model=this.entryModel(filters);
    if(!model)return null;
    const today=plantDate(),month=today.slice(0,7);
    const row=this.data.daily.find(r=>r.model_id===model.id&&r.date===today&&r.recorded_at);
    const plan=this.data.plans.find(p=>p.model_id===model.id&&p.month===`${month}-01`&&p.controller_set_at);
    const machine=this.data.machines.find(m=>m.model_id===model.id&&m.updated_at&&plantDate(new Date(m.updated_at))===today);
    return {target:row?.target??0,line_off:row?.line_off??0,
      opening_stock:plan?.opening_stock??0,oem_requirement:plan?.oem_requirement??0,
      monthly_locked:Boolean(plan),monthly_set_at:plan?.controller_set_at||null,
      status:machine?.status||'unknown',running:machine?.running??null,stop_reason:machine?.stop_reason||'',
      effective_date:today,month};
  }
  saveMonthly(filters,values) {
    const model=this.entryModel(filters);
    if(!model)throw new Error('Select one product and model before saving.');
    for(const key of ['opening_stock','oem_requirement']) {
      if(!Number.isSafeInteger(values[key])||values[key]<0||values[key]>1000000000)throw new Error('Enter whole numbers from 0 to 1,000,000,000.');
    }
    this.repo.sync();
    const modelId=model.id,now=new Date().toISOString(),month=`${plantDate().slice(0,7)}-01`;
    if(this.data.plans.some(p=>p.model_id===modelId&&p.month===month&&p.controller_set_at))throw new Error('Monthly settings are already saved for this model. They unlock at the start of the next month.');
    this.repo.transact(state=>{
      let plan=state.plans.find(p=>p.model_id===modelId&&p.month===month);
      if(!plan){plan={id:crypto.randomUUID(),model_id:modelId,month,assumed_efficiency:null};state.plans.push(plan);}
      Object.assign(plan,{...values,controller_set_at:now,updated_at:now});
      state.entries.push({id:crypto.randomUUID(),model_id:modelId,created_at:now,payload:{...values,entry_type:'monthly_setup',effective_date:month}});
    });
  }
  saveControl(filters,values) {
    const model=this.entryModel(filters);
    if(!model)throw new Error('Select one product and model before saving.');
    for(const key of ['target','line_off']) {
      if(!Number.isSafeInteger(values[key])||values[key]<0||values[key]>1000000000)throw new Error('Enter whole numbers from 0 to 1,000,000,000.');
    }
    if(!['unknown','running','stopped','maintenance'].includes(values.status))throw new Error('Choose a valid line status.');
    if(values.running&&values.status!=='running')throw new Error('A running machine requires Running status.');
    if(values.status!=='unknown'&&(!values.running||values.status!=='running')&&!values.stop_reason.trim())throw new Error('Enter a reason when the machine is stopped.');
    if(values.stop_reason.length>200)throw new Error('Stop reason must be 200 characters or fewer.');
    const modelId=model.id,now=new Date().toISOString(),effectiveDate=plantDate(new Date(now));
    this.repo.sync();
    this.repo.transact(state=>{
      let row=state.daily.find(r=>r.model_id===modelId&&r.date===effectiveDate);
      if(!row){
        const day=Number(effectiveDate.slice(-2)),month=effectiveDate.slice(0,7);
        row={id:crypto.randomUUID(),model_id:modelId,date:effectiveDate,excel_week:Math.floor((day-1+(new Date(`${month}-01T00:00:00Z`).getUTCDay()+6)%7)/7)+1,target:0,line_off:0,kanban:0,actual:0,good:null,rejected:null,delivered:0,planned_minutes:null,downtime_minutes:null,ideal_cycle_seconds:null,predicted_downtime_minutes:null};
        state.daily.push(row);
      }
      Object.assign(row,{target:values.target,line_off:values.line_off,recorded_at:now});
      if(values.status!=='unknown'){
        let machine=state.machines.find(m=>m.model_id===modelId);
        if(!machine){machine={id:crypto.randomUUID(),model_id:modelId,name:`Operator station · ${this.label(modelId).model}`,running:null,stopped_at:null};state.machines.push(machine);}
        if(!values.running&&(machine.running!==false||!machine.updated_at||plantDate(new Date(machine.updated_at))!==effectiveDate))machine.stopped_at=now;
        Object.assign(machine,{running:values.running,status:values.status,stop_reason:values.stop_reason||machine.stop_reason||'',source:'operator',updated_at:now});
      }
      state.floor_display={date:effectiveDate,model_id:modelId,identity:this.label(modelId),target:values.target,updated_at:now};
      state.entries.push({id:crypto.randomUUID(),model_id:modelId,created_at:now,payload:{target:values.target,line_off:values.line_off,status:values.status,running:values.running,stop_reason:values.stop_reason,effective_date:effectiveDate,shop_floor_date:effectiveDate}});
    });
  }
  saveAlert(filters, values) {
    const model = this.entryModel(filters);
    if (!model) throw new Error('Select one product and model before dispatching.');
    if (!['Production','Safety','Quality','Maintenance'].includes(values.alert_type) || !['critical','warning','info'].includes(values.severity)) throw new Error('Select a valid alert type and severity.');
    if (!values.area.trim() || !values.description.trim() || values.area.length>100 || values.description.length>1000) throw new Error('Enter an affected area and description within the field limits.');
    this.repo.transact(state=>state.alerts.push({id:crypto.randomUUID(),model_id:model.id,reporting_month:`${filters.month}-01`,...values,created_at:new Date().toISOString(),resolved_at:null}));
  }
  resolveAlert(filters,id) {
    const alert = this.alerts(filters).find(a=>String(a.id)===id);
    if (alert) this.repo.transact(state=>{ state.alerts.find(a=>a.id===alert.id).resolved_at=new Date().toISOString(); });
  }
  exportRows(filters,kind) {
    const stamp = value => value ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value)) : 'TBD';
    const identity = id => {const l=this.label(id);return [l.line,l.product,l.model];};
    if (kind === 'alerts') return [['Timestamp (Asia/Karachi UTC+05)','Line','Product','Model','Type','Area / Machine','Description','Severity','Resolved timestamp'], ...[...this.alerts(filters),...this.alerts(filters,true)].map(a=>[stamp(a.created_at),...identity(a.model_id),a.alert_type,a.area,a.description,a.severity,a.resolved_at?stamp(a.resolved_at):''])];
    const ids=this.models(filters).map(m=>m.id);
    return [['Entry type','Timestamp (Asia/Karachi UTC+05)','Line','Product','Model','Reporting date','Target','Line Off','Kanban','Actual Production','Good','Rejected','Delivered','Downtime minutes','Operator values'],
      ...this.rows(filters).map(r=>['daily',stamp(r.recorded_at),...identity(r.model_id),r.date,r.target,r.line_off,r.kanban,r.actual,r.good??'TBD',r.rejected??'TBD',r.delivered,r.downtime_minutes??'TBD','']),
      ...this.data.entries.filter(e=>ids.includes(e.model_id)&&this.dateInScope(filters,e.payload.effective_date)).map(e=>['operator',stamp(e.created_at),...identity(e.model_id),e.payload.effective_date,e.payload.target,e.payload.line_off,e.payload.kanban,'','TBD','TBD','','TBD',JSON.stringify(e.payload)])];
  }
}

export class WorkbookMetrics extends ProductionService {
  workbook = {daily:[],plans:[]};

  get data() {
    return {...super.data,...this.workbook};
  }

  weeks(filters) {
    const [year,month]=filters.month.split('-').map(Number);
    const offset=workbookWeekOffset(year,month);
    const days=new Date(Date.UTC(year,month,0)).getUTCDate();
    return Array.from({length:Math.ceil((offset+days)/7)},(_,index)=>index+1);
  }

  summary(filters) {
    const summary=super.summary(filters);
    const rows=this.rows(filters);
    const monthRows=this.monthRows(filters);
    const ids=new Set(this.models(filters).map(model=>model.id));
    const plans=this.workbook.plans.filter(plan=>ids.has(plan.model_id));
    const monthlyPlans=plans.filter(plan=>plan.month.startsWith(filters.month));
    const monthlyOpening=sum(monthlyPlans,'opening_stock');
    const monthlyOem=knownSum(monthlyPlans,'oem_requirement')??sum(monthRows,'line_off');
    const oem=filters.period==='month'?monthlyOem:filters.period==='quarter'?
      knownSum(plans.filter(plan=>this.dateInScope(filters,plan.month)),'oem_requirement')??summary.line_off:summary.line_off;
    let opening=summary.opening;
    if (filters.period==='quarter') {
      const [year,month]=filters.month.split('-').map(Number);
      const firstMonth=`${year}-${String(Math.floor((month-1)/3)*3+1).padStart(2,'0')}`;
      opening=sum(plans.filter(plan=>plan.month.startsWith(firstMonth)),'opening_stock');
    } else if (!rows.length) {
      opening=monthlyOpening;
    }
    return {...summary,opening,
      oem,monthly_oem:monthlyOem,
      fg:opening+summary.actual-summary.delivered,
      backlog:oem-summary.delivered,
      coverage:percent(summary.actual+opening,summary.line_off),
      days_cover:summary.line_off?(summary.actual+monthlyOpening)/summary.line_off:0,
      extended_hours:sum(rows,'extended_hours'),
      downtime_hours:summary.downtime_hours??0,
      overall_efficiency:summary.oee??0};
  }
}

export class IoTIngestion {
  ingest(machineId,eventTime,payload) { throw new Error('IoT ingestion is on hold. Connect an authenticated API adapter here.'); }
}
