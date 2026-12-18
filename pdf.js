const PDFDocument=require('pdfkit'),path=require('path');
const ALSTOM_LOGO=path.join(__dirname,'public','logo.png');
const APPDEL_LOGO=path.join(__dirname,'public','appdel-mark.jpeg');
const today=()=>new Date().toISOString().slice(0,10);
const daysLeft=(d,reference=today())=>d?Math.round((new Date(d+'T00:00:00')-new Date(reference+'T00:00:00'))/864e5):null;
const PAL=['#5b5bd6','#2fb170','#e8a33d','#d9534f','#3aa7c9','#a05bd6','#8a8f99','#e06aa0'];

function header(doc,title,lines){
  const left=doc.page.margins.left,right=doc.page.width-doc.page.margins.right;
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(16).text(title,left+52,34,{width:right-left-104,align:'center'});
  doc.font('Helvetica').fontSize(9).fillColor('#667');
  doc.y=74;doc.x=left;
  for(const l of lines)doc.text(l);
  doc.moveDown(.5);
  doc.moveTo(left,doc.y).lineTo(right,doc.y).strokeColor('#1c2330').lineWidth(1.5).stroke();
  doc.moveDown(.6);
}
function footer(doc){
  const r=doc.bufferedPageRange();
  for(let i=0;i<r.count;i++){
    doc.switchToPage(i);
    const left=doc.page.margins.left,right=doc.page.width-doc.page.margins.right;
    try{doc.image(ALSTOM_LOGO,left,22,{fit:[76,38],align:'center',valign:'center'})}catch{}
    try{doc.image(APPDEL_LOGO,right-42,22,{fit:[38,38],align:'center',valign:'center'})}catch{}
    if(i>0){
      doc.fontSize(8).fillColor('#889').font('Helvetica')
        .text('by Abdelhadi BENALI',left,doc.page.height-26,{lineBreak:false})
        .text(`Page ${i} / ${r.count-1}`,0,doc.page.height-26,{align:'right',width:right,lineBreak:false});
    }
  }
}
function table(doc,cols,rows,opt={}){
  const x0=doc.page.margins.left,W=doc.page.width-x0-doc.page.margins.right,tot=cols.reduce((s,c)=>s+c.w,0);
  const ws=cols.map(c=>c.w/tot*W),pad=4;
  const rowH=(cells)=>Math.max(18,...cells.map((t,i)=>doc.heightOfString(String(t.text??t),{width:ws[i]-pad*2})+pad*2));
  const drawRow=(cells,y,h,o)=>{let x=x0;cells.forEach((t,i)=>{const c=typeof t==='object'?t:{text:t};
    const bg=c.bg||o.bg;if(bg)doc.rect(x,y,ws[i],h).fill(bg);
    doc.rect(x,y,ws[i],h).strokeColor('#dde').lineWidth(.5).stroke();
    doc.fillColor(c.color||o.color||'#1c2330').font(c.bold||o.bold?'Helvetica-Bold':'Helvetica').fontSize(9).text(String(c.text),x+pad,y+pad,{width:ws[i]-pad*2});x+=ws[i]});};
  const head=()=>{const y0=doc.y,h=rowH(cols.map(c=>c.h));drawRow(cols.map(c=>c.h),y0,h,{bg:'#eef0f5',bold:true,color:'#445'});doc.y=y0+h};
  head();
  for(const r of rows){const h=rowH(r);if(doc.y+h>doc.page.height-doc.page.margins.bottom-10){doc.addPage();doc.y=doc.page.margins.top;head()}
    const y0=doc.y;drawRow(r,y0,h,{});doc.y=y0+h}
  doc.x=x0;
}
function bars(doc,title,items,max,unit,x,y,w){
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(10).text(title,x,y,{width:w});y+=18;
  for(const it of items){doc.font('Helvetica').fontSize(8).fillColor('#334').text(it.n,x,y+3,{width:90,height:10,ellipsis:true,lineBreak:false});
    doc.rect(x+95,y,w-95-34,12).fill('#eceef4');
    if(max)doc.rect(x+95,y,(w-95-34)*it.v/max,12).fill(it.col||'#5b5bd6');
    doc.fillColor('#334').text(it.v+unit,x+w-30,y+3,{width:30,lineBreak:false});y+=17}
  return y;
}
function pie(doc,title,items,x,y){
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(10).text(title,x,y);y+=18;
  const cx=x+55,cy=y+55,r=52,tot=items.reduce((s,i)=>s+i.v,0);let a=-Math.PI/2;
  if(tot)for(const it of items){const b=a+it.v/tot*2*Math.PI;
    if(items.length===1)doc.circle(cx,cy,r).fill(it.col);
    else{doc.moveTo(cx,cy).lineTo(cx+r*Math.cos(a),cy+r*Math.sin(a));
      const n=Math.max(2,Math.ceil((b-a)/.1));for(let k=1;k<=n;k++){const t=a+(b-a)*k/n;doc.lineTo(cx+r*Math.cos(t),cy+r*Math.sin(t))}
      doc.closePath().fill(it.col)}a=b}
  let ly=y;for(const it of items){doc.rect(x+130,ly,9,9).fill(it.col);doc.fillColor('#334').font('Helvetica').fontSize(8).text(`${it.n}: ${it.v} (${Math.round(it.v/tot*100)}%)`,x+144,ly+1,{lineBreak:false});ly+=14}
  return y+115;
}
function hist(doc,title,items,x,y,w){
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(10).text(title,x,y);y+=18;
  const H=100,base=y+H+4,n=items.length||1,bw=Math.min(50,(w-10)/n-10);
  items.forEach((it,i)=>{const bx=x+10+i*(bw+10),h=it.v/100*H;doc.rect(bx,base-h,bw,h).fill(it.col);
    doc.fillColor('#334').font('Helvetica-Bold').fontSize(8).text(it.v+'%',bx-5,base-h-11,{width:bw+10,align:'center',lineBreak:false});
    doc.font('Helvetica').text(it.n,bx-5,base+3,{width:bw+10,align:'center',height:20,ellipsis:true})});
  doc.moveTo(x,base).lineTo(x+w,base).strokeColor('#99a').lineWidth(.5).stroke();
  return base+30;
}
const avg=l=>l.length?Math.round(l.reduce((s,a)=>s+a.progress,0)/l.length):0;

function cover(doc,p){
  const W=doc.page.width,H=doc.page.height;
  doc.rect(0,0,W,14).fill('#1c2330');doc.rect(0,H-14,W,14).fill('#1c2330');
  
  doc.moveTo(W/2-40,200).lineTo(W/2+40,200).strokeColor('#5b5bd6').lineWidth(3).stroke();
  doc.fillColor('#667').font('Helvetica').fontSize(13).text('ACTION PLAN REPORT',0,225,{align:'center',width:W,characterSpacing:3});
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(34).text(p.name,80,262,{align:'center',width:W-160});
  const y=doc.y+14;
  if(p.description)doc.fillColor('#667').font('Helvetica').fontSize(13).text(p.description,120,y,{align:'center',width:W-240});
  doc.fillColor('#445').font('Helvetica').fontSize(12).text('Exported on '+today(),0,H-120,{align:'center',width:W});
  doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(14).text('Abdelhadi BENALI',0,H-98,{align:'center',width:W});
}
function projectPdf(p,q=''){
  const doc=new PDFDocument({size:'A4',layout:'landscape',margins:{top:72,bottom:36,left:36,right:36},bufferPages:true});
  const A=p.actions.filter(a=>(a.subject||'').toLowerCase().includes(q.toLowerCase()));
  cover(doc,p);doc.coverPage=true;doc.addPage();
  const late=(p.milestones||[]).some(m=>!m.done&&daysLeft(m.date)<0);
  header(doc,'Action plan - '+p.name,[p.description||'',`Responsible: ${p.responsible||'-'}   |   Country: ${p.country||'-'}`,`Planning status: ${late?'Delayed':'On track'}`,`Generated on ${today()}   |   Overall advancement: ${avg(p.actions)}%   |   ${A.length} action(s)${q?` (filter: "${q}")`:''}`].filter(Boolean));
  for(const [t,v] of [['Diffusion list',[...new Set(p.actions.map(a=>(a.responsible||'').trim()).filter(Boolean))].join(', ')],['Project notes',p.projectNotes]])if(v&&v.trim()){
    doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(11).text(t,doc.page.margins.left);doc.moveDown(.2);
    doc.font('Helvetica').fontSize(9).fillColor('#334').text(v.trim(),{width:doc.page.width-doc.page.margins.left-doc.page.margins.right});doc.moveDown(.8)}
  const ML=[...(p.milestones||[])].sort((a,b)=>(a.date||'9').localeCompare(b.date||'9'));
  const names=[...new Set(p.actions.map(a=>a.responsible||'Unassigned'))];
  const AC=names.map((n,i)=>{const l=p.actions.filter(a=>(a.responsible||'Unassigned')===n);return{n,v:l.length,pc:avg(l),col:PAL[i%PAL.length]}});
  if(ML.length){doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(11).text('Planning & Milestones');doc.moveDown(.3);
    table(doc,[{h:'Milestone',w:30},{h:'Date',w:10},{h:'Status',w:14}],ML.map(m=>{const n=daysLeft(m.date);
      const st=m.done?'Achieved':n===null?'No date':n<0?`${-n} day(s) late`:n===0?'Today':`${n} day(s) left`;
      const bg=m.done?'#c9efd8':n===null?undefined:n<0?'#fdecea':'#fff3c4',col=m.done?'#14693a':n===null?undefined:n<0?'#d62d20':'#7a5b00';
      return [m.name,m.date||'',{text:st,bg,color:col,bold:true}]}));
    doc.moveDown(1);}
  if(AC.length){
    const half=(doc.page.width-72)/2,x1=36,x2=36+half+10,w=half-10;
    let y=doc.y+6;if(y+170>doc.page.height-60){doc.addPage();y=doc.page.margins.top}
    doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(11).text('Per actor',x1,y);y+=20;
    pie(doc,'Actions per actor',AC,x1,y);hist(doc,'% of advancement per actor',AC.map(x=>({n:x.n,v:x.pc,col:x.col})),x2,y,w);
  }
  doc.addPage();doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(11).text('Action plan',doc.page.margins.left);doc.moveDown(.3);
  const rows=A.map(a=>{const n=daysLeft(a.due,a.completedAt||today()),done=a.progress>=100;
    const bg=done?'#c9efd8':undefined,col=done?'#14693a':undefined;
    const st=done&&a.completedAt?{t:'Achieved'}:done?{t:'Complete'}:daysLeft(a.due)<0?{t:'Late',bg:'#fee2e2',c:'#b91c1c'}:{t:'On going',bg:'#dbeafe',c:'#1d4ed8'};
    const dl=n===null?'':a.completedAt?(n<0?`${-n} day${n===-1?'':'s'} late`:n===0?'On due date':`${n} day${n===1?'':'s'} early`):`${n} day${Math.abs(n)===1?'':'s'}${n<0?' (overdue)':''}`;
    const dbg=done?bg:n===null?undefined:n<1?'#fdecea':n<=5?'#fff3c4':'#e3f6ec';
    const dcol=done?col:n===null?undefined:n<1?'#d62d20':n<=5?'#7a5b00':'#1b7a46';
    return [{text:a.created,bg,color:col},{text:a.subject,bg,color:col},{text:a.comments,bg,color:col},{text:a.responsible,bg,color:col},{text:a.due,bg,color:col},{text:st.t,bg:st.bg||bg,color:st.c||col,bold:true},{text:done?a.completedAt||'':'',bg,color:col},{text:dl,bg:dbg,color:dcol,bold:!done&&n!==null&&n<1},{text:a.progress+'%',bg,color:col}]});
  table(doc,[{h:'Creation date',w:7},{h:'Subject',w:18},{h:'Comments',w:15},{h:'Responsible',w:10},{h:'Due date',w:8},{h:'Status',w:8},{h:'Achievement date',w:9},{h:'Days left / result',w:11},{h:'% of advancement',w:8}],rows);
  if(!rows.length)doc.fillColor('#667').fontSize(10).text('No actions.');
  footer(doc);doc.end();return doc;
}
function globalPdf(projects){
  const doc=new PDFDocument({size:'A4',layout:'landscape',margins:{top:72,bottom:36,left:36,right:36},bufferPages:true});
  const all=projects.flatMap(p=>p.actions);
  header(doc,'Global report',[`Generated on ${today()}   |   ${projects.length} project(s)   |   ${all.length} action(s)   |   Overall advancement: ${avg(all)}%`]);
  table(doc,[{h:'Project',w:16},{h:'Responsible',w:10},{h:'Country',w:8},{h:'Actions',w:6},{h:'Completed (100%)',w:9},{h:'% of advancement',w:9},{h:'Planning status',w:10}],
    projects.map(p=>{const late=(p.milestones||[]).some(m=>!m.done&&daysLeft(m.date)<0);return [p.name,p.responsible||'',p.country||'',p.actions.length,p.actions.filter(a=>a.progress>=100).length,avg(p.actions)+'%',late?{text:'Delayed',bg:'#fff3c4',color:'#7a5b00',bold:true}:'On track']}));
  const withNotes=projects.filter(p=>p.projectNotes&&p.projectNotes.trim());
  if(withNotes.length){
    doc.addPage();doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(13).text('Project notes',36);doc.moveDown(.6);
    for(const p of withNotes){
      doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(10.5).text(p.name);doc.moveDown(.2);
      doc.font('Helvetica').fontSize(9).fillColor('#334').text(p.projectNotes.trim(),{width:doc.page.width-72});doc.moveDown(.9);
    }
  }
  const half=(doc.page.width-72)/2,x1=36,x2=36+half+10,w=half-10;
  doc.addPage();let y=doc.page.margins.top;
  const pv=projects.map(p=>({n:p.name,v:p.actions.length})),pp=projects.map(p=>({n:p.name,v:avg(p.actions),col:'#2fb170'}));
  const y1=bars(doc,'Number of actions per project',pv,Math.max(1,...pv.map(i=>i.v)),'',x1,y,w);
  const y2=bars(doc,'% of advancement per project',pp,100,'%',x2,y,w);
  y=Math.max(y1,y2)+24;
  const names=[...new Set(all.map(a=>a.responsible||'Unassigned'))];
  const AC=names.map((n,i)=>{const l=all.filter(a=>(a.responsible||'Unassigned')===n);return{n,v:l.length,pc:avg(l),col:PAL[i%PAL.length]}});
  if(AC.length){
    if(y+170>doc.page.height-60){doc.addPage();y=doc.page.margins.top}
    doc.fillColor('#1c2330').font('Helvetica-Bold').fontSize(13).text('Per actor',x1,y);y+=22;
    const a1=pie(doc,'Actions per actor',AC,x1,y),a2=hist(doc,'% of advancement per actor',AC.map(x=>({n:x.n,v:x.pc,col:x.col})),x2,y,w);
  }
  footer(doc);doc.end();return doc;
}
module.exports={projectPdf,globalPdf};
