"use strict";
(()=>{
 const db=window.EV_CONFIG?.databaseURL?.replace(/\/$/,"");
 const base=db+'/stations/EV-001';
 const el=id=>document.getElementById(id);let token=null,operatorEmail='',apiKey='',expiresAt=0;
 let mode='cloud',latest=null,sim=null,cloudAt=0,port=null,reader=null,usbActive=false,buf='',history=[],lastCmd='';
 const metrics=['temperature','voltage','current','power'];const colors=['#fb923c','#38bdf8','#a78bfa','#4ade80'];
 function note(t){el('message').textContent=t;}
 function status(id,s){const v=String(s||'UNKNOWN').toUpperCase();el(id).textContent=v;el(id).className=v==='NORMAL'?'normal':v==='ABNORMAL'?'abnormal':'';}
 function connection(online,fault){el('connection').textContent=online?(fault?'LIVE · FAULT':'LIVE · HEALTHY'):'OFFLINE / STALE';el('connection').className=online?'online':'offline';}
 function render(d,{simulated=false,usb=false}={}){
  latest=d;const timestamp=+d.timestamp,validAge=Date.now()-timestamp;
  for(const k of metrics){const n=Number(d[k]);el(k).textContent=Number.isFinite(n)?n.toFixed(2):'—';}
  status('hardware',d.status);status('ai',simulated?'SIMULATED':usb?'UNAVAILABLE':d.aiStatus);
  el('aiNote').textContent=simulated?'SIMULATION ONLY — not a real AI prediction':usb?'AI is available only through Java / Firebase':'Actual Java Weka Random Forest prediction';
  const fresh=simulated||(validAge>=0&&validAge<12000&&(usb?usbActive:Date.now()-cloudAt<12000));
  const fault=d.status==='ABNORMAL'||d.aiStatus==='ABNORMAL';connection(fresh,fault);
  el('updated').textContent=(simulated?'Simulated at: ':'Last sensor update: ')+new Date(timestamp).toLocaleString();
  const a=el('alert');a.className='alert '+(simulated?'sim':!fresh?'':fault?'abnormal':'normal');
  a.textContent=simulated?(fault?'SIMULATED FAULT — only a presentation test, not actual hardware':'SIMULATION RECOVERED — hardware unchanged'):!fresh?'No fresh sensor data. Check the laptop Java WebAgent and ESP32 connection.':fault?'⚠ ABNORMAL — actual hardware or AI anomaly detected':'✓ NORMAL | No anomaly detected';
  if(!simulated&&!usb&&(!history.length||history.at(-1).timestamp!==timestamp)){
    history.push({...d,simulated:false});history.sort((a,b)=>a.timestamp-b.timestamp);
    if(history.length>100)history.shift();draw();
  }
 }
 function draw(){for(let n=0;n<4;n++){
  const k=metrics[n],canvas=el(k+'Chart'),c=canvas.getContext('2d');const w=Math.max(280,canvas.clientWidth),h=Math.max(160,canvas.clientHeight),scale=devicePixelRatio||1;
  canvas.width=w*scale;canvas.height=h*scale;c.setTransform(scale,0,0,scale,0,0);c.clearRect(0,0,w,h);
  let samples=history.filter(d=>Number.isFinite(Number(d[k])));const end=samples.at(-1);el(k+'Last').textContent=end?Number(end[k]).toFixed(2)+[' °C',' V',' mA',' mW'][n]:'—';
  let min=samples.length?Math.min(...samples.map(x=>+x[k])):0,max=samples.length?Math.max(...samples.map(x=>+x[k])):1;const pad=Math.max((max-min)*.3,Math.max(Math.abs(max),1)*.05);min-=pad;max+=pad;
  const L=49,T=12,R=12,B=18,G=w-L-R,H=h-T-B;c.font='10px Segoe UI';c.fillStyle='#a4b9d5';c.strokeStyle='#314760';c.lineWidth=1;
  for(let i=0;i<4;i++){let y=T+H*i/3;c.beginPath();c.moveTo(L,y);c.lineTo(w-R,y);c.stroke();c.fillText((max-i*(max-min)/3).toFixed(2),2,y+3);}
  const pts=samples.map((d,i)=>({x:L+(samples.length===1?0.5:i/(samples.length-1))*G,y:T+(max-Number(d[k]))/(max-min)*H}));
  if(pts.length>1){
    const fill=c.createLinearGradient(0,T,0,T+H);fill.addColorStop(0,colors[n]+"32");fill.addColorStop(1,colors[n]+"03");
    c.beginPath();c.moveTo(pts[0].x,T+H);c.lineTo(pts[0].x,pts[0].y);
    pts.slice(1).forEach(pt=>c.lineTo(pt.x,pt.y));c.lineTo(pts.at(-1).x,T+H);c.closePath();c.fillStyle=fill;c.fill();
    c.strokeStyle=colors[n];c.lineWidth=2.5;c.lineJoin="round";c.beginPath();
    pts.forEach((pt,i)=>i?c.lineTo(pt.x,pt.y):c.moveTo(pt.x,pt.y));c.stroke();
  }
  if(pts.length){const last=pts.at(-1);c.beginPath();c.fillStyle=colors[n];c.arc(last.x,last.y,4,0,Math.PI*2);c.fill();}
  c.textAlign="left";c.font="10px Segoe UI";c.fillStyle="#8195b1";
  if(samples.length){const first=new Date(samples[0].timestamp).toLocaleTimeString(),last=new Date(samples.at(-1).timestamp).toLocaleTimeString();c.fillText(first,L,h-3);c.textAlign="right";c.fillText(last,w-R,h-3);}
  
 }}
 async function get(path,auth=false){const u=base+path+'.json'+(auth?'?auth='+encodeURIComponent(token):'?t='+Date.now());const r=await fetch(u,{cache:'no-store'});if(!r.ok)throw Error('Firebase HTTP '+r.status);return r.json();}
 async function put(path,value){if(!token)throw Error('Sign in required');const r=await fetch(base+path+'.json?auth='+encodeURIComponent(token),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});if(!r.ok)throw Error('Firebase write HTTP '+r.status);return r.json();}
 function authenticated(){return token&&Date.now()<expiresAt-60000;}
 function applyControlState(s){if(!s||typeof s!=='object')return;el('mailState').textContent=s.mailStatus?'Email notifications: '+s.mailStatus:'Email notifications: pending';el('ownerState').textContent='Java WebAgent: '+(s.agentOnline&&Date.now()-Number(s.lastHeartbeat)<12000?'CONNECTED':'OFFLINE')+' · Monitoring: '+(s.monitoring?'RUNNING':'STOPPED')+(s.message?' · '+s.message:'');
 if(lastCmd&&s.lastCommandId===lastCmd){note('Command result: '+(s.message||'Processed'));lastCmd='';}
 }
 let historyLoaded=false;
 async function hydrateHistory(){
  if(historyLoaded)return;
  try{
    const data=await get('/history');
    if(data&&typeof data==='object'){
      const rows=Object.values(data).filter(x=>x&&Number.isFinite(Number(x.timestamp))).map(x=>({...x,timestamp:Number(x.timestamp),temperature:Number(x.temperature),voltage:Number(x.voltage),current:Number(x.current),power:Number(x.power)})).filter(x=>metrics.every(k=>Number.isFinite(x[k])));
      const combined=[...rows,...history].sort((a,b)=>a.timestamp-b.timestamp),seen=new Set();
      history=combined.filter(x=>{if(seen.has(x.timestamp))return false;seen.add(x.timestamp);return true;}).slice(-100);
      draw();
    }
    historyLoaded=true;
  }catch(e){/* Bootstrap retry on next poll; charts still show fresh data */}
 }
 async function poll(){if(mode!=='cloud')return;await hydrateHistory();
  try{
   const [d,s,simulation]=await Promise.all([get('/latest'),get('/control/state'),get('/simulation')]);
   cloudAt=Date.now();applyControlState(s);
   sim=simulation&&simulation.active?simulation:null;el('simulate').textContent=sim?.active?'SIMULATE RECOVERY':'SIMULATE FAULT';
   if(sim){render(sim.reading,{simulated:true});el('source').textContent='Source: SIMULATION — clearly labeled, real sensors unchanged';}
   else if(d&&Number.isFinite(Number(d.timestamp))){render(d);el('source').textContent='Source: Java RMI / Firebase live sensors';}
   else note('No sensor data uploaded yet. Run Java WebAgent and start monitoring.');
  }catch(e){note('Cloud connection: '+e.message);connection(false,false)}
 }
 async function command(action){if(!authenticated()){el('loginDialog').showModal();note('Operator sign-in required to control the Java server');return;}
  if(mode!=='cloud'){note('Switch to LIVE CLOUD to use remote Java controls');return;}
  if(action==='SIM_FAULT'&&!confirm('Send a clearly labeled SIMULATED FAULT email? Real ESP32 readings are not changed.'))return;
  const id=crypto.randomUUID();lastCmd=id;
  try{await put('/control/request',{id,action,at:Date.now()});note('Sent '+action+' request to Java WebAgent; awaiting acknowledgement.');}
  catch(e){note('Control request failed: '+e.message);lastCmd='';}
 }
 el('start').onclick=()=>command('START');el('stop').onclick=()=>command('STOP');
 el('simulate').onclick=()=>command(sim?.active?'SIM_RECOVER':'SIM_FAULT');
 function setMode(m){mode=m;history=[];draw();if(m==='cloud'){note('Live cloud monitoring selected. Java WebAgent must run locally.');poll();}else note('Direct USB: hardware only. Java AI/email unavailable. Stop Java WebAgent monitoring before connecting USB.');}
 el('cloud').onclick=async()=>{if(usbActive)await disconnectUsb();setMode('cloud')};
 el('signIn').onclick=()=>el('loginDialog').showModal();el('cancelLogin').onclick=()=>el('loginDialog').close();
 el('loginForm').onsubmit=async e=>{e.preventDefault();const key=el('apiKey').value.trim(),email=el('email').value.trim(),pass=el('password').value;
  try{const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:pass,returnSecureToken:true})});
   const d=await r.json();if(!r.ok)throw Error(d?.error?.message||'Authentication failed');token=d.idToken;apiKey=key;operatorEmail=email;expiresAt=Date.now()+Number(d.expiresIn||3600)*1000;el('password').value='';el('loginDialog').close();el('signIn').hidden=true;el('signOut').hidden=false;note('Operator authenticated. Java WebAgent must be running to execute requests.');
  }catch(err){note('Operator login failed: '+err.message)}
 };
 el('signOut').onclick=()=>{token=null;expiresAt=0;el('signIn').hidden=false;el('signOut').hidden=true;note('Operator signed out');};
 el('history').onclick=async()=>{
  el('historyDialog').showModal();el('historyRows').textContent='';
  try{const data=await get('/history');const rows=Object.values(data||{}).filter(x=>x&&x.timestamp).sort((a,b)=>b.timestamp-a.timestamp).slice(0,100);window.evHistory=rows;for(const d of rows){const tr=document.createElement('tr');const vals=[new Date(d.timestamp).toLocaleString(),...metrics.map(k=>Number(d[k]).toFixed(2)),d.status,d.aiStatus];for(const v of vals){const td=document.createElement('td');td.textContent=v;tr.append(td);}el('historyRows').append(tr);}if(!rows.length)note('No cloud history yet; local SQLite history remains on laptop.');}
  catch(err){note('History error: '+err.message);}
 };
 el('closeHistory').onclick=()=>el('historyDialog').close();
 el('exportCsv').onclick=()=>{const rows=window.evHistory||[];const keys=['timestamp',...metrics,'status','aiStatus'];const content=[keys.join(','),...rows.map(d=>keys.map(k=>JSON.stringify(d[k]??'')).join(','))].join('\r\n');const blob=new Blob([content],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='EV-Health-Guardian-History.csv';a.click();URL.revokeObjectURL(a.href)};
 async function disconnectUsb(){usbActive=false;try{await reader?.cancel()}catch(e){}el('disconnectUsb').hidden=true;el('connectUsb').hidden=false;}
 el('disconnectUsb').onclick=async()=>{await disconnectUsb();note('USB disconnected; choose Live Cloud for Java AI and emails');};
 el('connectUsb').onclick=async()=>{
  if(!navigator.serial){note('Direct USB requires desktop Chrome or Edge over HTTPS');return;}
  try{const selected=await navigator.serial.requestPort();await selected.open({baudRate:115200});port=selected;usbActive=true;buf='';el('connectUsb').hidden=true;el('disconnectUsb').hidden=false;setMode('usb');reader=port.readable.getReader();
   while(usbActive){const {done,value}=await reader.read();if(done)break;buf+=new TextDecoder().decode(value);if(buf.length>10000)buf=buf.slice(-5000);let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i).trim();buf=buf.slice(i+1);const p=line.split(',').map(s=>s.trim());if(p.length!==5||!['NORMAL','ABNORMAL'].includes(p[4]))continue;const n=p.slice(0,4).map(Number);if(n.some(x=>!Number.isFinite(x)))continue;render({temperature:n[0],voltage:n[1],current:n[2],power:n[3],status:p[4],aiStatus:'UNAVAILABLE',timestamp:Date.now()},{usb:true});el('source').textContent='Source: Direct USB | NO JAVA AI / EMAIL';}}}
  catch(e){note('USB connection error: '+e.message+' · close Java Dashboard/WebAgent and Serial Monitor first')}
  finally{usbActive=false;try{reader?.releaseLock()}catch(e){}reader=null;try{await port?.close()}catch(e){}port=null;el('connectUsb').hidden=false;el('disconnectUsb').hidden=true;}
 };
 setInterval(poll,3000);setInterval(()=>{
  if(latest&&mode==='cloud'&&!sim?.active){const age=Date.now()-latest.timestamp;if(age>12000){connection(false,false);el('alert').className='alert';el('alert').textContent='STALE: last sensor update '+Math.floor(age/1000)+' seconds ago. Last values shown are historical, not live.';}}
  if(token&&!authenticated()){token=null;note('Operator session expired. Please sign in again.');el('signIn').hidden=false;el('signOut').hidden=true;}
 },1000);window.addEventListener('resize',draw);draw();poll();
})();
