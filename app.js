"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const api = window.EV_CONFIG?.databaseURL;
  const validDb = typeof api === "string" && /^https:\/\/[a-z0-9.-]+\.(?:firebasedatabase\.app|firebaseio\.com)\/?$/i.test(api);
  const cloudUrl = validDb ? api.replace(/\/$/, "") + "/stations/EV-001/latest.json" : null;
  const MAX_AGE=12000, MAX_POINTS=50;
  const charts = [
    ["temperature", "temperatureChart", "tempLatest", "°C", "#fbab69"],
    ["voltage", "voltageChart", "voltageLatest", "V", "#72b6ff"],
    ["current", "currentChart", "currentLatest", "mA", "#c399ff"],
    ["power", "powerChart", "powerLatest", "mW", "#57d69a"]
  ];
  let mode="cloud",latest=null,cloudLatest=null,cloudFetchedAt=0;
  let port=null,reader=null,serialActive=false,buffer="",polling=false;
  let readings=[];
  const msg = s => {$("notice").textContent=s;};
  function connection(t,ok){$("connection").textContent=t;$("connectionDot").className="dot "+(ok?"online":"offline");}
  function format(n,dp=2){return typeof n==="number"&&Number.isFinite(n)?n.toFixed(dp):"—";}
  function status(id,val){
    const name=val==="NORMAL"?"NORMAL":val==="ABNORMAL"?"ABNORMAL":val==="UNAVAILABLE"?"NOT AVAILABLE":"UNKNOWN";
    $(id).textContent=name;
    $(id).className="status "+(val==="NORMAL"?"normal":val==="ABNORMAL"?"abnormal":"");
  }
  function display(d){
    for(const [key] of charts)$(key).textContent=format(d[key]);
    status("hardware",d.status);status("ai",d.aiStatus);
    $("updated").textContent="Last sensor update: "+new Date(d.timestamp).toLocaleString();
    if(!readings.length||readings.at(-1).timestamp!==d.timestamp){
      readings.push(d);if(readings.length>MAX_POINTS)readings.shift();draw();
    }
  }
  function setMode(v){
    mode=v;readings=[];latest=null;
    $("cloudMode").classList.toggle("selected",v==="cloud");
    $("connectUsb").classList.toggle("selected",v==="usb");
    $("modeDescription").textContent=v==="cloud"?"Cloud monitoring: ESP32 → Java RMI → Firebase → website":"Direct USB monitoring: ESP32 → this browser (Chrome/Edge on this laptop)";
    $("aiDescription").textContent=v==="cloud"?"Actual Random Forest AI result from Java via Firebase":"Weka Random Forest runs in Java, not in the USB browser mode";
    $("source").textContent=v==="cloud"?"JAVA / RMI / CLOUD":"DIRECT ESP32 USB";
    for(const [key,,latestEl] of charts){$(key).textContent="—";$(latestEl).textContent="—";}
    status("hardware","UNKNOWN");status("ai",v==="usb"?"UNAVAILABLE":"UNKNOWN");draw();
    if(v==="usb")msg("USB mode: select the ESP32 COM port. Close Java Dashboard and Arduino Serial Monitor first; only one app can use the serial port.");
    else msg("Cloud mode: Java Dashboard AND CloudPublisher must be running on the laptop to upload new readings.");
    updateState();
  }
  function updateState(){
    if(!latest){connection(mode==="usb"?(serialActive?"USB · WAITING":"USB · DISCONNECTED"):"CLOUD · WAITING",false);$("age").textContent="—";return;}
    const age=Date.now()-latest.timestamp;
    const fresh=Number.isFinite(age)&&age>=0&&age<MAX_AGE&&(mode==="usb"?serialActive:Date.now()-cloudFetchedAt<MAX_AGE);
    $("age").textContent=age>=0?Math.floor(age/1000)+"s ago":"CLOCK MISMATCH";
    const fault=latest.status==="ABNORMAL"||latest.aiStatus==="ABNORMAL";
    connection(fresh?(fault?"LIVE · FAULT":"LIVE · HEALTHY"):(mode==="usb"?"USB · STALE":"OFFLINE / STALE"),fresh);
    const alert=$("alert");alert.className="alert "+(!fresh?"muted":fault?"abnormal":"");
    alert.textContent=!fresh?"No fresh readings. Check the ESP32 connection or running Java CloudPublisher.":fault?"⚠ ABNORMAL — actual hardware/AI detection. Check your equipment safely.":"✓ NORMAL — no anomaly detected in the latest measurements.";
  }
  async function fetchCloud(){
    if(mode!=="cloud"||polling)return;
    if(!cloudUrl){msg("Firebase cloud URL has not been configured.");return;}
    polling=true;
    try{
      const response=await fetch(cloudUrl+"?t="+Date.now(),{cache:"no-store"});
      if(!response.ok)throw Error("Firebase HTTP "+response.status);
      const d=await response.json();
      if(!d||typeof d!=="object"||!Number.isFinite(Number(d.timestamp)))throw Error("No published cloud data found");
      const result={timestamp:Number(d.timestamp),status:d.status,aiStatus:d.aiStatus};
      for(const [key] of charts){result[key]=Number(d[key]);if(!Number.isFinite(result[key]))throw Error("Invalid "+key);}
      cloudLatest=result;cloudFetchedAt=Date.now();
      if(mode==="cloud"){
        latest=result;display(result);$("notice").textContent="";
      }
    }catch(err){if(mode==="cloud")msg("Cloud data error: "+err.message);}
    finally{polling=false;updateState();}
  }
  // Direct USB sensor values use the EXACT 5-column CSV emitted by the existing Arduino sketch.
  // temperature,voltage,current,power,hardwareStatus; NO model-based AI is fabricated.
  function handleSerialLine(line){
    const parts=line.trim().split(",").map(x=>x.trim());
    if(parts.length!==5||!(["NORMAL","ABNORMAL"].includes(parts[4])))return;
    const nums=parts.slice(0,4).map(Number);
    if(nums.some(x=>!Number.isFinite(x)))return;
    if(mode!=="usb")return;
    const d={temperature:nums[0],voltage:nums[1],current:nums[2],power:nums[3],status:parts[4],aiStatus:"UNAVAILABLE",timestamp:Date.now()};
    latest=d;display(d);msg("");updateState();
  }
  async function closePort(){
    serialActive=false;
    try{await reader?.cancel();}catch(_e){}
    // readLoop owns releaseLock and close(); avoid racing with it.
    $("connectUsb").disabled=false;$("disconnectUsb").disabled=true;
  }
  async function readLoop(){
    try{
      while(serialActive&&port?.readable){
        reader=port.readable.getReader();
        try{
          while(serialActive){
            const {value,done}=await reader.read();
            if(done)break;
            buffer+=new TextDecoder().decode(value);
            if(buffer.length>8192)buffer=buffer.slice(-4096);
            let index;
            while((index=buffer.indexOf("\n"))>=0){const line=buffer.slice(0,index);buffer=buffer.slice(index+1);handleSerialLine(line);}
          }
        }finally{reader.releaseLock();reader=null;}
      }
    }catch(err){if(mode==="usb")msg("ESP32 USB read error: "+err.message);}
    finally{
      serialActive=false;
      try{await port?.close();}catch(_e){}
      port=null;$("connectUsb").disabled=false;$("disconnectUsb").disabled=true;
      if(mode==="usb")updateState();
    }
  }
  $("connectUsb").addEventListener("click",async()=>{
    if(!navigator.serial){msg("Direct USB requires desktop Google Chrome / Microsoft Edge on HTTPS.");return;}
    try{
      // Call requestPort directly during the click, so browser permission can be granted.
      const selected=await navigator.serial.requestPort();
      await selected.open({baudRate:115200});
      port=selected;serialActive=true;buffer="";
      setMode("usb");
      $("connectUsb").disabled=true;$("disconnectUsb").disabled=false;
      msg("ESP32 COM port opened. Waiting for valid CSV sensor readings at 115200 baud...");
      readLoop();
    }catch(err){msg("Cannot open ESP32: "+err.message+". Close Java Dashboard / Arduino Serial Monitor if they are using COM3.");}
  });
  $("disconnectUsb").addEventListener("click",async()=>{await closePort();msg("Disconnected from ESP32. Choose Live Cloud to view Firebase readings.");});
  $("cloudMode").addEventListener("click",async()=>{
    if(serialActive)await closePort();
    setMode("cloud");if(cloudLatest){latest=cloudLatest;display(latest);}updateState();fetchCloud();
  });
  function draw(){
    for(const [key,canvasId,labelId,unit,color] of charts){
      const canvas=$(canvasId),ctx=canvas.getContext("2d");if(!ctx)continue;
      const scale=devicePixelRatio||1,w=Math.max(canvas.clientWidth,250),h=Math.max(canvas.clientHeight,150);
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);ctx.setTransform(scale,0,0,scale,0,0);
      ctx.clearRect(0,0,w,h);const series=readings.filter(x=>Number.isFinite(x[key]));
      $(labelId).textContent=series.length?format(series.at(-1)[key])+" "+unit:"—";
      const left=51,right=13,top=12,bottom=22,gw=w-left-right,gh=h-top-bottom;
      let min=0,max=1;
      if(series.length){min=Math.min(...series.map(d=>d[key]));max=Math.max(...series.map(d=>d[key]));const pad=Math.max((max-min)*.3,Math.max(Math.abs(max),1)*.04);min-=pad;max+=pad;}
      ctx.font="10px system-ui";ctx.lineWidth=1;ctx.fillStyle="#8da3bf";ctx.strokeStyle="#304057";
      for(let i=0;i<4;i++){const y=top+gh*i/3;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w-right,y);ctx.stroke();ctx.fillText((max-(max-min)*i/3).toFixed(2),4,y+3);}
      if(!series.length)continue;
      ctx.beginPath();ctx.lineWidth=2.3;ctx.strokeStyle=color;
      series.forEach((d,i)=>{const x=left+(series.length===1?1:i/(series.length-1))*gw;const y=top+(max-d[key])/(max-min)*gh;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
      const end=series.at(-1),y=top+(max-end[key])/(max-min)*gh;
      ctx.beginPath();ctx.arc(left+gw,y,3.2,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    }
  }
  window.addEventListener("resize",draw);
  if(!navigator.serial){$("connectUsb").title="Requires desktop Chrome or Edge";}
  setMode("cloud");fetchCloud();
  setInterval(fetchCloud,3000);
  setInterval(updateState,1000);
})();
