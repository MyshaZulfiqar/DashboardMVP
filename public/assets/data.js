export function workbookWeekOffset(year,month) {
  const day=new Date(Date.UTC(year,month-1,1)).getUTCDay();
  // A leading Sunday belongs to Week 1 but does not create its own workweek.
  return day-1;
}
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const knownSum = (rows, field) => rows.length && rows.every(row => Number.isFinite(row[field])) ? sum(rows, field) : null;

export class WorkbookMetrics {
  workbook = {daily:[],plans:[]};
  constructor(catalog){this.catalog=catalog;}
  get data(){return this.catalog;}
  models(filters) {
    const productIds = this.data.products.filter(p => (!filters.line || String(p.line_id) === filters.line) && (!filters.product || String(p.id) === filters.product)).map(p => p.id);
    return this.data.models.filter(m => productIds.includes(m.product_id) && (!filters.model || m.model_code === filters.model || m.name === filters.model));
  }
  modelOptions(filters) {
    const codes = new Set(this.models({...filters,model:''}).map(model=>model.model_code));
    return this.catalog.model_codes.filter(code=>codes.has(code));
  }
  weeks(filters) {
    const [year,month]=filters.month.split('-').map(Number);
    const offset=workbookWeekOffset(year,month);
    const days=new Date(Date.UTC(year,month,0)).getUTCDate();
    return Array.from({length:Math.ceil((offset+days)/7)},(_,index)=>index+1);
  }

  rows(filters){
    const ids=new Set(this.models(filters).map(model=>model.id));
    return this.workbook.daily.filter(row=>ids.has(row.model_id)&&this.dateInScope(filters,row.date));
  }
  monthRows(filters){
    return this.rows({...filters,period:'month'});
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
  label(modelId) {
    const model = this.data.models.find(m => m.id === modelId);
    const product = this.data.products.find(p => p.id === model.product_id);
    const line = this.data.lines.find(l => l.id === product.line_id);
    return { model: model.name, product: product.name, line: line.name };
  }
  summary(filters) {
    const rows=this.rows(filters);
    const monthRows=this.monthRows(filters);
    const ids=new Set(this.models(filters).map(model=>model.id));
    const plans=this.workbook.plans.filter(plan=>ids.has(plan.model_id));
    const monthlyPlans=plans.filter(plan=>plan.month.startsWith(filters.month));
    const monthlyOpening=sum(monthlyPlans,'opening_stock');
    const monthlyOem=knownSum(monthlyPlans,'oem_requirement')??sum(monthRows,'line_off');
    const line_off=sum(rows,'line_off'), actual=sum(rows,'actual'), delivered=sum(rows,'delivered');
    const oem=filters.period==='month'?monthlyOem:filters.period==='quarter'?
      knownSum(plans.filter(plan=>this.dateInScope(filters,plan.month)),'oem_requirement')??line_off:line_off;
    let opening=monthlyOpening;
    if(filters.period==='quarter'){
      const [year,month]=filters.month.split('-').map(Number);
      const firstMonth=`${year}-${String(Math.floor((month-1)/3)*3+1).padStart(2,'0')}`;
      opening=sum(plans.filter(plan=>plan.month.startsWith(firstMonth)),'opening_stock');
    }else if(filters.period==='week' && rows.length){
      const prior=monthRows.filter(row=>row.date<rows[0].date);
      opening+=sum(prior,'actual')-sum(prior,'delivered');
    }
    return {line_off,actual,delivered,opening,oem,monthly_oem:monthlyOem,
      fg:opening+actual-delivered,
      backlog:oem-delivered,
      days_cover:line_off?(actual+monthlyOpening)/line_off:0};
  }
}
