import {workbookWeekOffset} from './data.js';

const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const normalize = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g,'');
const fieldByLabel = {
  lineoff:'line_off',
  kanban:'delivered',
  production:'actual',
  actualproduction:'actual',
  extendedhours:'extended_hours',
  downtime:'downtime_minutes',
  noofpartsrejected:'rejected'
};
const lineAliases = {acprod:'acprod',acprodd:'acprod',heprod:'heprod',ecprod:'ecprod'};
const productAliases = {hosetubehvac:'hosetubehvac',csm:'csmecm',ecm:'csmecm'};

function numeric(cell, field) {
  const value = cell?.v;
  if (typeof value === 'number' && Number.isFinite(value) && cell.t !== 'e') {
    const duration = /\[(?:h+|m+|s+)\]|h+:m+|m+:s+/i.test(cell.z ?? '');
    if (duration && field === 'downtime_minutes') return value*1440;
    if (duration && field === 'extended_hours') return value*24;
    return value;
  }
  if (typeof value !== 'string') return 0;
  const text = value.trim().replaceAll(',','');
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return Number(text);
  if (field === 'downtime_minutes' || field === 'extended_hours') {
    const match = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (match) {
      const minutes = Number(match[1])*60+Number(match[2])+Number(match[3] ?? 0)/60;
      return field === 'downtime_minutes' ? minutes : minutes/60;
    }
  }
  return 0;
}

function monthColumns(sheet, xlsx, lastColumn) {
  const months = [];
  let month;
  for (let col=3;col<=lastColumn;col++) {
    const value = row => sheet[xlsx.utils.encode_cell({r:row,c:col})]?.v;
    const header = /^(\w+)(?:\s+(\d{4}))?$/.exec(String(value(0) ?? '').trim().toLowerCase());
    const monthIndex = header ? monthNames.indexOf(header[1]) : -1;
    if (monthIndex>=0) {
      const year = Number(header[2] ?? 2026);
      const number = monthIndex+1;
      month = {key:`${year}-${String(number).padStart(2,'0')}`,days:[],opening:null,
        lastDay:new Date(Date.UTC(year,number,0)).getUTCDate(),
        offset:workbookWeekOffset(year,number)};
      months.push(month);
    }
    if (!month) continue;
    if (normalize(value(1))==='monthlyopeningstock') month.opening=col;
    const day=Number(value(1));
    if (Number.isInteger(day) && day>=1 && day<=month.lastDay) month.days.push({col,day});
  }
  return months;
}

export function readWorkbook(bytes, catalog, xlsx=globalThis.XLSX) {
  return readTables(xlsx.read(bytes,{type:'array',cellNF:true}),catalog,xlsx);
}

export function readLineWorkbook(bytes, line, xlsx=globalThis.XLSX) {
  const workbook=xlsx.read(bytes,{type:'array'});
  const key=normalize(line);
  const matchesLine=value=>{
    const name=normalize(value);
    return name===key || lineAliases[name]===`${key}prod`;
  };
  const catalog={lines:[{id:1,name:`${line} PROD`}],products:[],models:[],model_codes:[]};
  if(workbook.Sheets.Daily && workbook.Sheets.Plan)return readLineTables(workbook,xlsx,catalog,matchesLine,line);
  const name=workbook.SheetNames.find(matchesLine);
  if(!name)throw new Error(`Choose a workbook with a ${line} PROD sheet.`);
  const sheet=workbook.Sheets[name];
  const [header,...rows]=xlsx.utils.sheet_to_json(sheet,{header:1,blankrows:false});
  if(normalize(header?.[0])!=='product' || normalize(header?.[1])!=='model'){
    throw new Error(`The ${line} sheet needs Product and Model columns.`);
  }
  let product;
  for(const [rawProduct,rawModel] of rows){
    const productName=String(rawProduct??'').trim();
    const model=String(rawModel??'').trim();
    if(productName){
      product=catalog.products.find(item=>normalize(item.name)===normalize(productName));
      if(!product){
        product={id:catalog.products.length+1,line_id:catalog.lines[0].id,name:productName};
        catalog.products.push(product);
      }
    }
    if(!product || !model || catalog.models.some(item=>item.product_id===product.id && normalize(item.name)===normalize(model)))continue;
    const code=catalog.model_codes.find(code=>normalize(code)===normalize(model))??model;
    catalog.models.push({id:catalog.models.length+1,product_id:product.id,name:model,model_code:code});
    if(!catalog.model_codes.includes(code))catalog.model_codes.push(code);
  }
  const formatted=xlsx.read(bytes,{type:'array',cellNF:true,sheets:[name]});
  const tables=readTables({SheetNames:[name],Sheets:formatted.Sheets},catalog,xlsx,true);
  return {catalog,tables};
}

function readLineTables(workbook,xlsx,catalog,matchesLine,line) {
  const records=name=>workbook.Sheets[name]?xlsx.utils.sheet_to_json(workbook.Sheets[name]).filter(row=>matchesLine(row.Line)):[];
  const number=value=>Number.isFinite(Number(value))?Number(value):0;
  function dateValue(raw) {
    const parsed=typeof raw==='number'?xlsx.SSF.parse_date_code(raw,{date1904:workbook.Workbook?.WBProps?.date1904}):null;
    return parsed?`${parsed.y}-${String(parsed.m).padStart(2,'0')}-${String(parsed.d).padStart(2,'0')}`:String(raw??'').trim();
  }
  function modelId(row) {
    const productName=String(row.Product??'').trim(), name=String(row.Model??'').trim();
    if(!productName || !name)throw new Error(`A ${line} row is missing its Product or Model.`);
    let product=catalog.products.find(item=>normalize(item.name)===normalize(productName));
    if(!product){
      product={id:catalog.products.length+1,line_id:catalog.lines[0].id,name:productName};
      catalog.products.push(product);
    }
    let model=catalog.models.find(item=>item.product_id===product.id && normalize(item.name)===normalize(name));
    if(!model){
      const code=catalog.model_codes.find(code=>normalize(code)===normalize(name))??name;
      model={id:catalog.models.length+1,product_id:product.id,name,model_code:code};
      catalog.models.push(model);
      if(!catalog.model_codes.includes(code))catalog.model_codes.push(code);
    }
    return model.id;
  }
  const daily=records('Daily').map(row=>{
    const date=dateValue(row.Date);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error(`A ${line} daily row has an invalid date.`);
    const [year,month,day]=date.split('-').map(Number);
    const target=number(row.LineOff), delivered=number(row.Kanban);
    return {model_id:modelId(row),date,excel_week:Math.max(1,Math.floor((day-1+workbookWeekOffset(year,month))/7)+1),
      target,line_off:target,kanban:delivered,delivered,actual:number(row.Actual),good:number(row.Good),rejected:number(row.Reject),
      remark:String(row.Remarks??row.Remark??'').trim()};
  });
  const plans=records('Plan').map(row=>{
    const month=String(row.Month??'').trim();
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error(`A ${line} plan row has an invalid month.`);
    return {model_id:modelId(row),month:`${month}-01`,opening_stock:number(row.OpeningStock),oem_requirement:number(row.MonthlyRequirement)};
  });
  if(!daily.length || !plans.length)throw new Error(`No ${line} records were found in the Daily and Plan sheets.`);
  const events=records(workbook.Sheets.Breakup?'Breakup':'ExtHours').map(row=>{
    let model=String(row.Model??'').trim(), product=String(row.Product??'').trim();
    if(line==='EC'){
      // The ExtHours sheet combines the EC model code and product in one cell.
      const match=/^(046D|178B)\s+(Starter|Alternator)$/i.exec(model);
      if(match){
        product ||= match[2];
        const modelName=match[1].toUpperCase()==='046D'?'Yaris':'Corolla';
        if(catalog.models.some(item=>item.name===modelName))model=modelName;
      }
    }
    return {
      date:dateValue(row.Date),product,model,
      cause:String(row.Cause??row.Issue??'Unspecified').trim(),issue:String(row.Issue??row.Cause??'').trim(),
      jtms:number(row.JTMs),hours:number(row.TotalHours??row.Hours??number(row.JTMs)*number(row.HoursEach))
    };
  }).filter(event=>/^\d{4}-\d{2}-\d{2}$/.test(event.date));
  return {catalog,tables:{daily:daily.sort((a,b)=>a.date.localeCompare(b.date)),plans,events}};
}

function readTables(workbook,catalog,xlsx,heOnly=false) {
  const daily=[], plans=[], seen=new Set();
  for (const name of workbook.SheetNames) {
    const line=heOnly?catalog.lines[0]:catalog.lines.find(item=>normalize(item.name)===lineAliases[normalize(name)]);
    const sheet=workbook.Sheets[name];
    if (!line || !sheet['!ref']) continue;
    const last=xlsx.utils.decode_range(sheet['!ref']).e;
    const months=monthColumns(sheet,xlsx,last.c);
    if (!months.length) continue;
    const cell=(r,c)=>sheet[xlsx.utils.encode_cell({r,c})];
    let product, group;
    const groups=[];
    for (let row=2;row<=last.r;row++) {
      const productName=normalize(cell(row,0)?.v);
      if (productName) {
        const catalogName=heOnly?productName:(productAliases[productName] ?? productName);
        product=catalog.products.find(item=>item.line_id===line.id && normalize(item.name)===catalogName);
        group=null;
      }
      const code=normalize(cell(row,1)?.v);
      if (code) {
        const candidates=catalog.models.filter(item=>item.product_id===product?.id && normalize(item.model_code)===code);
        const model=candidates.find(item=>normalize(item.name)===code) ?? candidates[0];
        group=model ? {model,firstRow:row,fields:{}} : null;
        if (group) groups.push(group);
      }
      const field=fieldByLabel[normalize(cell(row,2)?.v)];
      if (group && field) group.fields[field]=row;
    }
    for (const {model,firstRow,fields} of groups) {
      for (const month of months) {
        const key=`${model.id}/${month.key}`;
        if (seen.has(key)) throw new Error(`Duplicate workbook section for ${model.model_code} in ${name}, ${month.key}.`);
        seen.add(key);
        const opening=month.opening===null ? 0 : numeric(cell(fields.line_off ?? firstRow,month.opening),'opening_stock');
        plans.push({model_id:model.id,month:`${month.key}-01`,opening_stock:opening});
        for (const {col,day} of month.days) {
          const record={model_id:model.id,date:`${month.key}-${String(day).padStart(2,'0')}`,excel_week:Math.max(1,Math.floor((day-1+month.offset)/7)+1)};
          for (const field of Object.values(fieldByLabel)) record[field]=fields[field]===undefined ? 0 : numeric(cell(fields[field],col),field);
          record.target=record.line_off;
          record.kanban=record.delivered;
          daily.push(record);
        }
      }
    }
  }
  if (!plans.length) throw new Error('No matching production tables were found in the workbook.');
  return {daily:daily.sort((a,b)=>a.date.localeCompare(b.date)),plans};
}
