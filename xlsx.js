const {zipSync}=require('fflate');

const xml=s=>String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const col=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
const dayDiff=(d,reference=new Date().toISOString().slice(0,10))=>d?Math.round((new Date(d+'T00:00:00')-new Date(reference+'T00:00:00'))/864e5):null;
const average=xs=>xs.length?Math.round(xs.reduce((n,a)=>n+(+a.progress||0),0)/xs.length):0;
const status=m=>{if(m.done)return 'Achieved';const n=dayDiff(m.date);return n===null?'No date':n<0?`${-n} days late`:n===0?'Due today':`${n} days left`};

function sheetXml(rows){
 const maxCols=Math.max(1,...rows.map(row=>row.length));
 const data=rows.map((row,ri)=>`<row r="${ri+1}">${row.map((v,ci)=>{
  if(v===null||v===undefined||v==='')return '';
  const ref=col(ci+1)+(ri+1);
  return typeof v==='number'&&Number.isFinite(v)?`<c r="${ref}" t="n"><v>${v}</v></c>`:`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
 }).join('')}</row>`).join('');
 return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${col(maxCols)}${rows.length}"/><sheetData>${data}</sheetData></worksheet>`;
}
function workbookXml(sheets){
 return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`;
}
function buildWorkbook(sheets){
 const files={
  '[Content_Types].xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  '_rels/.rels':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':workbookXml(sheets),
  'xl/_rels/workbook.xml.rels':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`,
 };
 sheets.forEach((s,i)=>files[`xl/worksheets/sheet${i+1}.xml`]=sheetXml(s.rows));
 return zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,new TextEncoder().encode(v)])),{level:6});
}
function globalWorkbook(db){
 const projects=db.projects||[],contacts=db.contacts||[];
 const projectRows=[['Project ID','Project name','Description','Responsible','Country','Start date','End date','Meeting participants','Meeting notes','Action count','Completed actions','Average advancement (%)','Planning status']];
 const actionRows=[['Project ID','Project name','Action ID','Creation date','Subject','Author','Comments','Responsible','Achievement date','Due date','Days left / result','Advancement (%)']];
 const milestoneRows=[['Project ID','Project name','Milestone ID','Milestone','Date','Achieved','Status','Days from date']];
 for(const p of projects){
  const actions=p.actions||[],milestones=p.milestones||[];
  const late=milestones.some(m=>!m.done&&dayDiff(m.date)<0);
  projectRows.push([p.id,p.name,p.description,p.responsible,p.country,p.start,p.end,p.attendees,p.notes,actions.length,actions.filter(a=>a.progress>=100).length,average(actions),late?'Delayed':'On track']);
  for(const a of actions){const n=dayDiff(a.due,a.completedAt||new Date().toISOString().slice(0,10));const result=n===null?'':a.completedAt?(n<0?`${-n} day${n===-1?'':'s'} late`:n===0?'On due date':`${n} day${n===1?'':'s'} early`):`${n} day${Math.abs(n)===1?'':'s'}${n<0?' overdue':''}`;actionRows.push([p.id,p.name,a.id,a.created,a.subject,a.author,a.comments,a.responsible,a.completedAt,a.due,result,Number(a.progress)||0])}
  for(const m of milestones)milestoneRows.push([p.id,p.name,m.id,m.name,m.date,m.done?'Yes':'No',status(m),dayDiff(m.date)]);
 }
 const participantRows=[['Participant ID','Name','Email'],...contacts.map(c=>[c.id,c.name,c.email])];
 return buildWorkbook([
  {name:'Projects',rows:projectRows},
  {name:'Action plan',rows:actionRows},
  {name:'Milestones',rows:milestoneRows},
  {name:'Participants',rows:participantRows},
 ]);
}
module.exports={globalWorkbook};
