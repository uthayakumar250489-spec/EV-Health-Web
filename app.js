"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const rawURL = window.EV_CONFIG && window.EV_CONFIG.databaseURL;
  const validURL = typeof rawURL === 'string' && /^https:\/\/[a-z0-9.-]+\.(?:firebasedatabase\.app|firebaseio\.com)\/?$/i.test(rawURL);
  const dbURL = validURL ? rawURL.replace(/\/$/, '') + '/stations/EV-001/latest.json' : null;
  const STORAGE = 'ev-health-guardian-pro-verified-v1';
  const MAX_HISTORY = 500, MAX_GRAPH = 70, MAX_AGE = 12000;
  const keys = [
    ['temperature','temperatureChart','temperatureLast','°C','#ff9b58'],
    ['voltage','voltageChart','voltageLast','V','#49c7ff'],
    ['current','currentChart','currentLast','mA','#ad8bff'],
    ['power','powerChart','powerLast','mW','#54e1a3']
  ];
  let history = [], running = true, simulation = false, simulationFault = false;
  let latest = null, realLatest = null, lastFetchTime = 0, inFlight = false;
  let graphAnim = null, graphAnimStart = 0;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE) || '[]');
    if (Array.isArray(parsed)) history = parsed.filter(validReading).sort((a,b)=>a.timestamp-b.timestamp).slice(-MAX_HISTORY);
  } catch (_) { history = []; }
  const toTime = t => new Date(t).toLocaleTimeString();
  const num = n => typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '—';
  function validReading(d) {
    if (!d || typeof d !== 'object' || !Number.isFinite(d.timestamp) || d.timestamp <= 0) return false;
    if (!['NORMAL','ABNORMAL'].includes(d.status)) return false;
    return keys.every(([key]) => typeof d[key] === 'number' && Number.isFinite(d[key]));
  }
  function saveHistory(){
    try { localStorage.setItem(STORAGE, JSON.stringify(history)); } catch (_) { /* Storage disabled: graphs still work in memory */ }
  }
  function addReading(d){
    if (!validReading(d)) return false;
    if (history.some(x => x.timestamp === d.timestamp)) return false;
    history.push(d);
    history.sort((a,b) => a.timestamp-b.timestamp);
    if (history.length > MAX_HISTORY) history.splice(0,history.length-MAX_HISTORY);
    saveHistory();
    return true;
  }
  const note = (message, kind='info') => { $('notice').textContent=message; $('notice').className='banner '+kind; };
  function classify(el,value){
    const label = value === 'NORMAL' ? 'NORMAL' : value === 'ABNORMAL' ? 'ABNORMAL' : value === 'SIMULATED ABNORMAL' ? 'SIMULATED FAULT' : 'UNKNOWN';
    el.textContent = label;
    el.className = 'classification '+(value === 'NORMAL' ? 'normal' : value === 'ABNORMAL' ? 'abnormal' : value === 'SIMULATED ABNORMAL' ? 'simulated' : '');
  }
  function display(d){
    keys.forEach(([key,,label,unit])=>{
      $(key).textContent=num(d[key]);
      $(label).textContent=num(d[key])+' '+unit;
    });
    classify($('hardware'),d.status);classify($('ai'),d.aiStatus);
    $('updated').textContent='Last sensor update: '+new Date(d.timestamp).toLocaleString();
  }
  function pulseState(text,cls){$('connection').textContent=text;$('pulse').className='pulse '+cls;}
  function updateState(){
    if (simulation) {
      pulseState(simulationFault?'SIMULATION · FAULT':'SIMULATION · NORMAL',simulationFault?'fault':'live');
      $('age').textContent='SIMULATED'; $('source').textContent='LOCAL SIMULATION';
      $('sourceText').textContent='No real hardware or email actions';
      $('alert').className='alert simulated';$('alertText').textContent=simulationFault
        ? 'SIMULATED FAULT — browser display only. No hardware, Firebase or email event was triggered.'
        : 'SIMULATED RECOVERY — browser display only. No hardware, Firebase or email event was triggered.';
      return;
    }
    $('source').textContent='FIREBASE / JAVA RMI'; $('sourceText').textContent='Actual published readings';
    if (!running) {
      pulseState('VIEW PAUSED','offline');$('age').textContent='PAUSED';$('alert').className='alert offline';
      $('alertText').textContent='Live website view paused. Java monitoring and email alerts are unaffected.';return;
    }
    if (!latest) {
      pulseState('WAITING FOR DATA','offline');$('age').textContent='—';$('alert').className='alert offline';
      $('alertText').textContent='No verified live sensor readings yet. Start Java Dashboard and CloudPublisher on your laptop.';return;
    }
    const age=Date.now()-latest.timestamp;
    const isFresh=Number.isFinite(age)&&age>=0&&age<MAX_AGE&&Date.now()-lastFetchTime<MAX_AGE;
    const fault=latest.status==='ABNORMAL'||latest.aiStatus==='ABNORMAL';
    $('age').textContent=age>=0?(Math.floor(age/1000)+'s ago'):'CLOCK ERROR';
    pulseState(isFresh?(fault?'LIVE · FAULT':'LIVE · HEALTHY'):'OFFLINE / STALE',isFresh?(fault?'fault':'live'):'offline');
    $('alert').className='alert '+(!isFresh?'offline':fault?'fault':'');
    $('alertText').textContent=!isFresh?
      'Last values are historical, not live. Check ESP32 USB, Java Dashboard and CloudPublisher.':
      fault?'FAULT DETECTED — actual hardware or Java AI classification is ABNORMAL.':
      'NORMAL | Live readings received. No anomaly detected in the latest measurement.';
  }
  async function poll(){
    if (!running||simulation||inFlight) return;
    if (!dbURL){note('Firebase URL is not configured. Check config.js.','warn');updateState();return;}
    inFlight=true;
    try {
      const controller = new AbortController();
      const timeout=setTimeout(()=>controller.abort(),9000);
      let response;
      try { response=await fetch(dbURL+'?t='+Date.now(),{cache:'no-store',signal:controller.signal}); }
      finally { clearTimeout(timeout); }
      if (!response.ok) throw new Error('Firebase HTTP '+response.status);
      const original=await response.json();
      if (!original||typeof original!=='object') throw new Error('No cloud readings available');
      const d={timestamp:Number(original.timestamp),status:original.status,aiStatus:original.aiStatus};
      for(const [key] of keys) d[key]=Number(original[key]);
      if(!validReading(d)) throw new Error('Cloud reading invalid or incomplete');
      if(!running||simulation)return;
      latest=d;realLatest=d;lastFetchTime=Date.now();
      if(addReading(d)) animateCharts();
      display(d);note('');
    } catch(e) {
      if(running&&!simulation)note('Cloud connection: '+e.message+'. Live charts use verified readings saved in this browser.','warn');
    } finally {inFlight=false;updateState();}
  }
  function timeGrid(ctx,x,y,width){
    ctx.strokeStyle='#32445d';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+width,y);ctx.stroke();
  }
  function chartSeries(){
    if(simulation && latest){return [latest];}
    return history.slice(-MAX_GRAPH);
  }
  function drawChart(key,canvasId,labelId,unit,color,progress=1){
    const canvas=$(canvasId),ctx=canvas.getContext('2d');if(!ctx)return;
    const rect=canvas.getBoundingClientRect();const w=Math.max(230,rect.width),h=Math.max(155,rect.height);
    const dpr=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    const arr=chartSeries().filter(p=>Number.isFinite(p[key]));
    if(!arr.length){ctx.fillStyle='#6b84a2';ctx.font='12px Segoe UI, sans-serif';ctx.textAlign='center';ctx.fillText('Chart begins when live readings arrive',w/2,h/2);return;}
    const left=50,right=12,top=12,bottom=27,gWidth=w-left-right,gHeight=h-top-bottom;
    const values=arr.map(p=>p[key]),lo=Math.min(...values),hi=Math.max(...values);
    const padding=Math.max((hi-lo)*.3,Math.max(Math.abs(hi),1)*.035);
    const min=lo-padding,max=hi+padding,span=Math.max(max-min,.00001);
    ctx.font='10px Segoe UI, sans-serif';ctx.textAlign='left';ctx.fillStyle='#839ab7';
    for(let i=0;i<4;i++){
      const y=top+gHeight*i/3;
      timeGrid(ctx,left,y,gWidth);
      ctx.fillText((max-span*i/3).toFixed(2),3,y+3);
    }
    const duration=arr[arr.length-1].timestamp-arr[0].timestamp;
    const pointAt=(p,i)=>({x:left+(duration>0?(p.timestamp-arr[0].timestamp)/duration:i/Math.max(1,arr.length-1))*gWidth,y:top+(max-p[key])/span*gHeight});
    const pts=arr.map(pointAt);
    const last=pts[pts.length-1];
    // Line for real measured time points only; single reading is a single dot, not a fabricated trend.
    if(pts.length>1){
      const endIndex=Math.max(1,Math.ceil((pts.length-1)*progress));
      const gradient=ctx.createLinearGradient(0,top,0,top+gHeight);gradient.addColorStop(0,color+'33');gradient.addColorStop(1,color+'03');
      ctx.beginPath();ctx.moveTo(pts[0].x,top+gHeight);
      ctx.lineTo(pts[0].x,pts[0].y);
      for(let i=1;i<=endIndex;i++)ctx.lineTo(pts[i].x,pts[i].y);
      ctx.lineTo(pts[endIndex].x,top+gHeight);ctx.closePath();ctx.fillStyle=gradient;ctx.fill();
      ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
      for(let i=1;i<=endIndex;i++)ctx.lineTo(pts[i].x,pts[i].y);
      ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.strokeStyle=color;ctx.shadowColor=color+'40';ctx.shadowBlur=10;ctx.stroke();ctx.shadowBlur=0;
    }
    const shown=pts.length>1?pts[Math.max(1,Math.ceil((pts.length-1)*progress))]:last;
    ctx.beginPath();ctx.arc(shown.x,shown.y,4,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    ctx.strokeStyle='#142237';ctx.lineWidth=2;ctx.stroke();
    ctx.textAlign='left';ctx.fillStyle='#7791af';ctx.font='10px Segoe UI, sans-serif';
    ctx.fillText(toTime(arr[0].timestamp),left,h-8);
    ctx.textAlign='right';ctx.fillText(toTime(arr[arr.length-1].timestamp),w-right,h-8);
  }
  function renderCharts(progress=1){for(const [key,id,label,unit,color] of keys)drawChart(key,id,label,unit,color,progress);}
  function animateCharts(){
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){renderCharts();return;}
    if(graphAnim!==null)cancelAnimationFrame(graphAnim);
    graphAnimStart=performance.now();
    const step=now=>{const t=Math.min(1,(now-graphAnimStart)/650);renderCharts(1-Math.pow(1-t,3));graphAnim=t<1?requestAnimationFrame(step):null;};
    graphAnim=requestAnimationFrame(step);
  }
  function setButtons(){
    $('start').disabled=running&&!simulation;
    $('stop').disabled=!running||simulation;
    $('simulate').textContent=simulation?'↺ SIMULATE RECOVERY':'⚠ SIMULATE FAULT';
    $('resume').hidden=!simulation;
  }
  function restore(){
    simulation=false;running=true;latest=realLatest;
    $('modeExplanation').textContent='Live cloud telemetry from ESP32 → Java RMI → Firebase';
    $('hardwareNote').textContent='Hardware-side operating status';
    $('aiNote').textContent='Classification calculated locally by Java';
    if(latest)display(latest);
    else{classify($('hardware'),'UNKNOWN');classify($('ai'),'UNKNOWN');}
    note('Returned to live cloud view. Awaiting fresh verified data.','info');
    renderCharts();updateState();setButtons();poll();
  }
  function simulate(){
    if(!simulation){simulation=true;simulationFault=true;}else{simulationFault=!simulationFault;}
    const now=Date.now(),fault=simulationFault;
    latest={timestamp:now,temperature:fault?46:28.4,voltage:fault?2.6:3.29,current:fault?1:6.1,power:fault?2.6:20,status:fault?'ABNORMAL':'NORMAL',aiStatus:'UNKNOWN'};
    display(latest);
    classify($('hardware'),fault?'SIMULATED ABNORMAL':'NORMAL');
    classify($('ai'),'UNKNOWN');
    $('aiNote').textContent='No Weka AI inference performed in this browser simulation';
    $('hardwareNote').textContent='DISPLAY TEST ONLY — not an ESP32 sensor event';
    $('modeExplanation').textContent='LOCAL PRESENTATION SIMULATION ONLY — Firebase, Java, hardware and email are unaffected';
    note('SIMULATION ONLY: This does not send fault/recovery emails or change the Java application. Click RETURN TO LIVE to resume.', 'warn');
    renderCharts();updateState();setButtons();
  }
  function openHistory(){
    $('historyRows').textContent='';
    const frag=document.createDocumentFragment();
    const rows=history.slice().reverse();
    if(!rows.length){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=7;td.textContent='No verified readings saved in this browser yet.';tr.append(td);frag.append(tr);}
    for(const d of rows){const tr=document.createElement('tr');const vals=[new Date(d.timestamp).toLocaleString(),...keys.map(([key])=>num(d[key])),d.status,d.aiStatus||'UNKNOWN'];for(const v of vals){const td=document.createElement('td');td.textContent=v;tr.append(td);}frag.append(tr);}
    $('historyRows').append(frag);$('historyCount').textContent=history.length+' verified browser readings';$('historyDialog').showModal();
  }
  function exportCSV(){
    const head=['Timestamp','Temperature_C','Voltage_V','Current_mA','Power_mW','Hardware_Status','AI_Status'];
    const rows=history.map(d=>[new Date(d.timestamp).toISOString(),d.temperature,d.voltage,d.current,d.power,d.status,d.aiStatus||'UNKNOWN']);
    const csv=[head,...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='EVHealthGuardian_BrowserHistory.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  $('start').addEventListener('click',()=>{running=true;simulation=false;latest=realLatest;note('Live cloud view started. Java Dashboard and CloudPublisher must already be running on the laptop.','info');setButtons();updateState();poll();});
  $('stop').addEventListener('click',()=>{running=false;note('Website live view paused. This does not stop the Java server or email monitoring.','info');setButtons();updateState();});
  $('simulate').addEventListener('click',simulate);
  $('resume').addEventListener('click',restore);
  $('history').addEventListener('click',openHistory);
  $('closeHistory').addEventListener('click',()=>$('historyDialog').close());
  $('exportCsv').addEventListener('click',exportCSV);
  $('historyDialog').addEventListener('click',event=>{if(event.target===$('historyDialog'))$('historyDialog').close();});
  window.addEventListener('resize',renderCharts);
  for(const id of ['.metric','.chart-card','.status-card'])document.querySelectorAll(id).forEach((el,i)=>{el.classList.add('fade-up');el.style.animationDelay=(i*0.06)+'s';});
  renderCharts();setButtons();updateState();
  if(history.length){note('Saved graph history loaded from this browser. New measurements appear when the cloud publisher is running.','info');renderCharts();}
  poll();setInterval(poll,2500);setInterval(updateState,1000);
})();
