const {projectPdf,globalPdf}=require('./pdf');
const {globalWorkbook}=require('./xlsx');
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const auth=require('./auth');
try{auth.configure(process.env)}catch(e){console.error('auth: '+e.message);process.exit(1)}
const DATA=process.env.DATA_FILE||path.join(__dirname,'data.json');
let db={projects:[],contacts:[]};
try{db=JSON.parse(fs.readFileSync(DATA,'utf8'))}catch{}
const MEETING_TAGS=new Set(['p','div','br','b','strong','i','em','u','s','strike','ul','ol','li','font','span','blockquote','h1','h2','h3','a']);
function meetingAttr(attrs,name){const m=attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,'i'));return m?(m[1]??m[2]??m[3]??''):''}
function sanitizeMeetingHtml(value){return String(value??'').replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|iframe|object|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi,(_,name,attrs)=>{const tag=name.toLowerCase();if(!MEETING_TAGS.has(tag))return '';const out=[];const escAttr=s=>s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');if(tag==='font'){const face=meetingAttr(attrs,'face');if(/^(Arial|Georgia|Times New Roman|Verdana|Courier New|Trebuchet MS)$/i.test(face))out.push(`face="${escAttr(face)}"`);const size=meetingAttr(attrs,'size');if(/^[1-7]$/.test(size))out.push(`size="${size}"`);const color=meetingAttr(attrs,'color');if(/^#[0-9a-f]{3,8}$/i.test(color))out.push(`color="${color}"`)}if(tag==='a'){const href=meetingAttr(attrs,'href');if(/^(https?:\/\/|mailto:)/i.test(href))out.push(`href="${escAttr(href)}"`)}if(tag==='p'||tag==='div'){const align=meetingAttr(attrs,'align');if(/^(left|center|right|justify)$/i.test(align))out.push(`align="${align.toLowerCase()}"`)}const style=meetingAttr(attrs,'style');if(style){const safe=[];for(const d of style.split(';')){const i=d.indexOf(':');if(i<0)continue;const k=d.slice(0,i).trim().toLowerCase(),v=d.slice(i+1).trim();if(['color','background-color'].includes(k)&&/^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|[a-z]{3,20})$/i.test(v))safe.push(`${k}:${v}`);else if(k==='font-family'&&/^(Arial|Georgia|Times New Roman|Verdana|Courier New|Trebuchet MS)$/i.test(v.replace(/["']/g,'')))safe.push(`${k}:${v}`);else if(k==='font-size'&&/^(?:[6-9]|[1-6][0-9]|7[0-2])(?:px|pt)$/i.test(v))safe.push(`${k}:${v}`);else if(k==='text-align'&&/^(left|center|right|justify)$/i.test(v))safe.push(`${k}:${v}`)}if(safe.length)out.push(`style="${escAttr(safe.join(';'))}"`)}return `<${tag}${out.length?' '+out.join(' '):''}>`}).replace(/<\/([a-z][a-z0-9]*)\s*>/gi,(_,name)=>MEETING_TAGS.has(name.toLowerCase())?`</${name.toLowerCase()}>`:'')}
for(const p of db.projects){p.milestones??=[];p.meetingNotesHtml=sanitizeMeetingHtml(p.meetingNotesHtml||'');p.meetingObject??='';p.projectNotes??=''}
for(const p of db.projects)for(const a of p.actions){a.subject??=a.title||'';a.author??='';a.comments??=a.notes||'';a.responsible??=a.owner||'';a.due??='';a.created??=new Date().toISOString().slice(0,10);a.completedAt??='';a.progress??=a.status==='done'?100:0}
db.contacts??=[];
const save=()=>fs.writeFileSync(DATA,JSON.stringify(db,null,1));
const id=()=>crypto.randomBytes(4).toString('hex');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json'};
const send=(r,c,b)=>{r.writeHead(c,{'Content-Type':'application/json'});r.end(JSON.stringify(b))};
const fail=(res,e)=>{console.error(e&&e.stack||e);if(!res.headersSent)send(res,500,{error:'internal error'})};
http.createServer((req,res)=>{try{
 auth.setHeaders(req,res);
 const stamp=()=>{const d=new Date(),z=n=>String(n).padStart(2,'0');return z(d.getDate())+z(d.getMonth()+1)+d.getFullYear()};
 const u=new URL(req.url,'http://x'),p=u.pathname.split('/').filter(Boolean);
 if(p[0]==='api'&&p[1]==='health')return send(res,200,{ok:1});
 if(p[0]==='api'){
  if(!auth.originOk(req))return send(res,403,{error:'forbidden'});
  if(p[1]==='session'&&p.length===2&&req.method==='GET')return send(res,200,{authenticated:!!auth.session(req)});
  const open=p.length===2&&req.method==='POST'&&(p[1]==='login'||p[1]==='logout');
  if(!open&&!auth.session(req))return send(res,401,{error:'unauthorized'});
 }
 if(p[0]==='api'&&p[1]==='transcribe'&&req.method==='POST'){
  const apiKey=process.env.OPENAI_API_KEY;
  if(!apiKey)return send(res,503,{error:'OpenAI API key is not configured'});
  const contentType=String(req.headers['content-type']||'');
  const match=contentType.match(/^multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;]+))/i);
  if(!match)return send(res,400,{error:'multipart form data required'});
  const boundary=match[1]||match[2];
  const chunks=[];let total=0,tooBig=false;
  req.on('data',chunk=>{total+=chunk.length;if(total>16*1024*1024){tooBig=true;res.setHeader('Connection','close');if(!res.headersSent)send(res,413,{error:'audio file exceeds 15 MB'});return}if(!tooBig)chunks.push(chunk)});
  req.on('end',async()=>{
   if(tooBig)return;
   try{
    const raw=Buffer.concat(chunks),marker=Buffer.from('--'+boundary);
    let file=null,fileType='',fileName='',pos=0;
    while((pos=raw.indexOf(marker,pos))!==-1){
     pos+=marker.length;
     if(raw.slice(pos,pos+2).toString()==='--')break;
     if(raw.slice(pos,pos+2).toString()==='\r\n')pos+=2;
     const end=raw.indexOf(Buffer.from('\r\n\r\n'),pos);if(end<0)break;
     const headers=raw.slice(pos,end).toString('utf8');
     const next=raw.indexOf(marker,end+4);if(next<0)break;
     let dataEnd=next;if(raw.slice(dataEnd-2,dataEnd).toString()==='\r\n')dataEnd-=2;
     if(/name="audio"/i.test(headers)){
      const fm=headers.match(/filename="([^"]*)"/i),tm=headers.match(/content-type:\s*([^\r\n]+)/i);
      fileName=fm?path.basename(fm[1]):'meeting.webm';fileType=tm?tm[1].trim().toLowerCase().split(';')[0].trim():'';
      file=raw.slice(end+4,dataEnd);break;
     }
     pos=next;
    }
    const allowed=new Set(['audio/webm','audio/mp4','audio/m4a','audio/ogg','audio/mpeg','audio/wav','audio/x-wav']);
    if(!file||!file.length)return send(res,400,{error:'audio file missing'});
    if(!allowed.has(fileType))return send(res,415,{error:'unsupported audio format: '+fileType});
    const ext=path.extname(fileName).toLowerCase();
    if(!['.webm','.mp4','.m4a','.ogg','.mp3','.wav','.mpeg','.mpga'].includes(ext))return send(res,415,{error:'unsupported audio filename'});
    const form=new FormData();
    form.append('file',new Blob([file],{type:fileType}),fileName);
    form.append('model','gpt-transcribe');
    form.append('languages[]','fr');
    form.append('prompt','Réunion professionnelle en français. Vocabulaire possible : Alstom, CND, COFREND, MI20, RER NG, chaudronnerie, métallurgie, qualité industrielle.');
    const upstream=await fetch('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+apiKey},body:form,signal:AbortSignal.timeout(180000)});
    const result=await upstream.json().catch(()=>({}));
    if(!upstream.ok){console.error('OpenAI transcription error:',upstream.status,result.error?.type||'unknown',result.error?.code||'no_code');return send(res,502,{error:'OpenAI '+upstream.status+': '+(result.error?.code||result.error?.type||'provider_error')})}
    return send(res,200,{text:result.text||''});
   }catch(e){console.error('transcription failed:',e.message);return send(res,500,{error:'transcription failed'})}
  });
  return;
 }
 if(p[0]==='api'&&p[1]==='export'&&p[2]==='excel'&&req.method==='GET'){
  const file=globalWorkbook(db);
  res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="project-management-export_${stamp()}.xlsx"`,'Content-Length':file.length});
  return res.end(file);
 }
 if(p[0]!=='api'){
  let f=path.join(__dirname,'public',u.pathname==='/'?'index.html':u.pathname);
  if(!f.startsWith(path.join(__dirname,'public'))||!fs.existsSync(f))f=path.join(__dirname,'public','index.html');
  res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'text/plain'});return fs.createReadStream(f).pipe(res);
 }
 let body='',size=0,tooBig=false;
 req.on('data',d=>{size+=d.length;if(size>auth.BODY_LIMIT){if(!tooBig){tooBig=true;res.setHeader('Connection','close');send(res,413,{error:'payload too large'})}return}body+=d});
 req.on('end',()=>{try{if(tooBig)return;
  let b={};try{b=JSON.parse(body||'{}')}catch{}
  if(p[0]==='api'&&p[1]==='login'&&p.length===2&&req.method==='POST')return auth.login(req,res,b);
  if(p[0]==='api'&&p[1]==='logout'&&p.length===2&&req.method==='POST')return auth.logout(req,res);
  if(p[1]==='report'&&req.method==='GET'){
   const pr=p[2]==='global'?null:db.projects.find(x=>x.id===p[2]);
   if(p[2]!=='global'&&!pr)return send(res,404,{error:'not found'});
   const name=(pr?'action-plan-'+pr.name:'global-report').replace(/[^\w-]+/g,'_')+'_'+stamp()+'.pdf';
   res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${name}"`});
   return (pr?projectPdf(pr,u.searchParams.get('q')||''):globalPdf(db.projects)).pipe(res);
  }
  if(p[1]==='contacts'){
   if(p.length===2&&req.method==='GET')return send(res,200,db.contacts);
   if(p.length===2&&req.method==='POST'){const c={id:id(),name:(b.name||'').trim(),email:(b.email||'').trim()};if(!c.name)return send(res,400,{error:'name required'});db.contacts.push(c);save();return send(res,201,c)}
   const c=db.contacts.find(x=>x.id===p[2]);if(!c)return send(res,404,{error:'not found'});
   if(req.method==='PUT'){const old=c.name;c.name=b.name??c.name;c.email=b.email??c.email;if(c.name!==old)for(const q of db.projects)for(const a of q.actions)if(a.responsible===old)a.responsible=c.name;save();return send(res,200,c)}
   if(req.method==='DELETE'){db.contacts=db.contacts.filter(x=>x!==c);save();return send(res,200,{})}
  }
  const pr=db.projects.find(x=>x.id===p[1]);
  if(p[1]==='health')return send(res,200,{ok:1});
  if(p.length===1&&req.method==='GET')return send(res,200,db.projects);
  if(p.length===1&&req.method==='POST'){const n={id:id(),name:b.name||'Untitled',description:b.description||'',responsible:b.responsible||'',country:b.country||'',notes:'',projectNotes:'',meetingNotesHtml:'',meetingObject:'',attendees:'',milestones:[],start:b.start||'',end:b.end||'',actions:[]};db.projects.push(n);save();return send(res,201,n)}
  if(!pr)return send(res,404,{error:'not found'});
  if(p.length===2){
   if(req.method==='PUT'){Object.assign(pr,{name:b.name??pr.name,description:b.description??pr.description,responsible:b.responsible??pr.responsible??'',country:b.country??pr.country??'',notes:b.notes??pr.notes??'',projectNotes:b.projectNotes??pr.projectNotes??'',meetingNotesHtml:b.meetingNotesHtml===undefined?pr.meetingNotesHtml:sanitizeMeetingHtml(b.meetingNotesHtml),meetingObject:b.meetingObject??pr.meetingObject??'',attendees:b.attendees??pr.attendees??'',start:b.start??pr.start,end:b.end??pr.end});save();return send(res,200,pr)}
   if(req.method==='DELETE'){db.projects=db.projects.filter(x=>x!==pr);save();return send(res,200,{})}
  }
  if(p[2]==='milestones'){
   pr.milestones??=[];
   if(p.length===3&&req.method==='POST'){const m={id:id(),name:b.name||'Milestone',date:b.date||'',done:!!b.done};pr.milestones.push(m);save();return send(res,201,m)}
   const m=pr.milestones.find(x=>x.id===p[3]);if(!m)return send(res,404,{error:'not found'});
   if(req.method==='PUT'){for(const k of['name','date','done'])if(b[k]!==undefined)m[k]=b[k];save();return send(res,200,m)}
   if(req.method==='DELETE'){pr.milestones=pr.milestones.filter(x=>x!==m);save();return send(res,200,{})}
  }
  if(p[2]==='actions'){
   if(p.length===3&&req.method==='POST'){const a={id:id(),created:new Date().toISOString().slice(0,10),subject:b.subject||'Untitled',author:b.author||'',comments:b.comments||'',responsible:b.responsible||'',due:b.due||'',progress:Math.max(0,Math.min(100,+b.progress||0)),completedAt:''};pr.actions.push(a);save();return send(res,201,a)}
   const a=pr.actions.find(x=>x.id===p[3]);if(!a)return send(res,404,{error:'not found'});
   if(req.method==='PUT'){for(const k of['subject','author','comments','responsible','due','progress','completedAt'])if(b[k]!==undefined)a[k]=k==='progress'?Math.max(0,Math.min(100,+b[k]||0)):b[k];if(a.progress<100)a.completedAt='';save();return send(res,200,a)}
   if(req.method==='DELETE'){pr.actions=pr.actions.filter(x=>x!==a);save();return send(res,200,{})}
  }
  send(res,400,{error:'bad request'});
 }catch(e){fail(res,e)}
 });
 }catch(e){fail(res,e)}}).listen(process.env.PORT||8080,'0.0.0.0',()=>console.log('up'));
