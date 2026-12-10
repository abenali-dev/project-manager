const {projectPdf,globalPdf}=require('./pdf');
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const DATA=process.env.DATA_FILE||path.join(__dirname,'data.json');
let db={projects:[],contacts:[]};
try{db=JSON.parse(fs.readFileSync(DATA,'utf8'))}catch{}
for(const p of db.projects){p.milestones??=[]}
for(const p of db.projects)for(const a of p.actions){a.subject??=a.title||'';a.author??='';a.comments??=a.notes||'';a.responsible??=a.owner||'';a.due??='';a.created??=new Date().toISOString().slice(0,10);a.progress??=a.status==='done'?100:0}
db.contacts??=[];
const save=()=>fs.writeFileSync(DATA,JSON.stringify(db,null,1));
const id=()=>crypto.randomBytes(4).toString('hex');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const send=(r,c,b)=>{r.writeHead(c,{'Content-Type':'application/json'});r.end(JSON.stringify(b))};
const AUTH_USER=process.env.APP_USER||'admin',AUTH_PASS=process.env.APP_PASSWORD;
if(!AUTH_PASS)console.warn('APP_PASSWORD is not set: login is disabled until it is set');
const SECRET=process.env.SESSION_SECRET||crypto.randomBytes(32).toString('hex');
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('hex');
const eq=(a,b)=>{const x=crypto.createHash('sha256').update(String(a)).digest(),y=crypto.createHash('sha256').update(String(b)).digest();return crypto.timingSafeEqual(x,y)};
const mkToken=()=>{const e=String(Date.now()+7*864e5);return e+'.'+sign(e)};
const okToken=t=>{const[e,s]=(t||'').split('.');return !!s&&+e>Date.now()&&eq(sign(e),s)};
const cookie=req=>((req.headers.cookie||'').match(/(?:^|;\s*)sid=([^;]+)/)||[])[1];
const fails={};
http.createServer((req,res)=>{
 const u=new URL(req.url,'http://x'),p=u.pathname.split('/').filter(Boolean);
 if(p[0]==='api'&&p[1]==='health')return send(res,200,{ok:1});
 if(p[0]==='api'&&p[1]==='login'&&req.method==='POST'){let d='';req.on('data',x=>d+=x);return req.on('end',()=>{
  const ip=req.socket.remoteAddress,f=fails[ip]||{n:0,t:0};
  if(f.n>=5&&Date.now()-f.t<6e4)return send(res,429,{error:'Too many attempts, wait a minute'});
  let b={};try{b=JSON.parse(d||'{}')}catch{}
  if(AUTH_PASS&&eq(b.id||'',AUTH_USER)&&eq(b.password||'',AUTH_PASS)){delete fails[ip];
   res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':`sid=${mkToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${req.headers['x-forwarded-proto']==='https'?'; Secure':''}`});return res.end('{"ok":1}')}
  fails[ip]={n:f.n+1,t:Date.now()};send(res,401,{error:'Invalid ID or password'})})}
 if(p[0]==='api'&&p[1]==='logout'){res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'sid=; HttpOnly; Path=/; Max-Age=0'});return res.end('{}')}
 if(!okToken(cookie(req))){
  if(p[0]==='api')return send(res,401,{error:'auth'});
  if(['/logo.png'].includes(u.pathname)){res.writeHead(200,{'Content-Type':'image/png'});return fs.createReadStream(path.join(__dirname,'public',u.pathname)).pipe(res)}
  res.writeHead(200,{'Content-Type':'text/html'});return fs.createReadStream(path.join(__dirname,'public','login.html')).pipe(res);
 }
 if(p[0]!=='api'){
  let f=path.join(__dirname,'public',u.pathname==='/'?'index.html':u.pathname);
  if(!f.startsWith(path.join(__dirname,'public'))||!fs.existsSync(f))f=path.join(__dirname,'public','index.html');
  res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'text/plain'});return fs.createReadStream(f).pipe(res);
 }
 let body='';req.on('data',d=>body+=d);req.on('end',()=>{
  let b={};try{b=JSON.parse(body||'{}')}catch{}
  if(p[1]==='report'&&req.method==='GET'){
   const pr=p[2]==='global'?null:db.projects.find(x=>x.id===p[2]);
   if(p[2]!=='global'&&!pr)return send(res,404,{error:'not found'});
   const name=(pr?'action-plan-'+pr.name:'global-report').replace(/[^\w-]+/g,'_')+'.pdf';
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
  if(p.length===1&&req.method==='POST'){const n={id:id(),name:b.name||'Untitled',description:b.description||'',responsible:b.responsible||'',country:b.country||'',notes:'',attendees:'',milestones:[],start:b.start||'',end:b.end||'',actions:[]};db.projects.push(n);save();return send(res,201,n)}
  if(!pr)return send(res,404,{error:'not found'});
  if(p.length===2){
   if(req.method==='PUT'){Object.assign(pr,{name:b.name??pr.name,description:b.description??pr.description,responsible:b.responsible??pr.responsible??'',country:b.country??pr.country??'',notes:b.notes??pr.notes??'',attendees:b.attendees??pr.attendees??'',start:b.start??pr.start,end:b.end??pr.end});save();return send(res,200,pr)}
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
   if(p.length===3&&req.method==='POST'){const a={id:id(),created:new Date().toISOString().slice(0,10),subject:b.subject||'Untitled',author:b.author||'',comments:b.comments||'',responsible:b.responsible||'',due:b.due||'',progress:Math.max(0,Math.min(100,+b.progress||0))};pr.actions.push(a);save();return send(res,201,a)}
   const a=pr.actions.find(x=>x.id===p[3]);if(!a)return send(res,404,{error:'not found'});
   if(req.method==='PUT'){for(const k of['subject','author','comments','responsible','due','progress'])if(b[k]!==undefined)a[k]=k==='progress'?Math.max(0,Math.min(100,+b[k]||0)):b[k];save();return send(res,200,a)}
   if(req.method==='DELETE'){pr.actions=pr.actions.filter(x=>x!==a);save();return send(res,200,{})}
  }
  send(res,400,{error:'bad request'});
 });
}).listen(process.env.PORT||8080,'0.0.0.0',()=>console.log('up'));
