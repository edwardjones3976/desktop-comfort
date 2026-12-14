import {clockMinutes, minuteClock, warmthAt, previewAxis} from "./comfort-model.js?v=13";

export function drawSky(canvas, schedule, prefs, showNow = true) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const c = canvas.getContext("2d");
  c.scale(ratio,ratio);
  const axis = previewAxis(schedule,prefs);
  const {length:duration,position} = axis;
  const start = position(clockMinutes(schedule.day));
  const day = position(clockMinutes(schedule.evening)) - start +
    (schedule.day > schedule.evening ? duration : 0);
  const altitude = m => {
    const x = (m - start + duration) % duration;
    return x < day ? Math.sin(Math.PI * x / day) : -Math.sin(Math.PI * (x-day) / (duration-day));
  };
  const horizon = h * .59;
  // Daylight behind the hills, independent of the foreground warmth trace.
  const sky = c.createLinearGradient(0,0,w,0);
  const palette=[[-1,"#11122e"],[-.5,"#232046"],[-.28,"#51457e"],[-.1,"#be6b83"],
    [0,"#ff956d"],[.12,"#ffcc8c"],[.33,"#94bada"],[.68,"#4e92c6"],[1,"#346aad"]];
  const stops=[];
  for (const [a,color] of palette) {
    const offset=Math.asin(Math.abs(a))/Math.PI*(a<0 ? duration-day : day);
    const begin=a<0?start+day:start, length=a<0?duration-day:day;
    for(const m of [begin+offset,begin+length-offset])stops.push([(m%duration)/duration,color]);
  }
  stops.sort(([x],[y])=>x-y);
  const [first,fc]=stops[0], [last,lc]=stops.at(-1);
  const edge = (1-last)/(1-last+first);
  const seam=[1,3,5].map(i=>Math.round(parseInt(lc.slice(i,i+2),16)*(1-edge)+parseInt(fc.slice(i,i+2),16)*edge));
  sky.addColorStop(0,"rgb("+seam.join(",")+")");
  for(const [x,color] of stops)sky.addColorStop(x,color);
  sky.addColorStop(1,"rgb("+seam.join(",")+")");
  c.fillStyle = sky; c.fillRect(0,0,w,h);
  const glow = c.createLinearGradient(0,0,0,horizon);
  glow.addColorStop(0,"#12133350");glow.addColorStop(1,"#ffd6a73b");
  c.fillStyle = glow;c.fillRect(0,0,w,horizon);
  function dot(x,y,r,color) {
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
  }
  for(let i=1;i<165;i++) {
    const pos=(i*.618034)%1;
    if(altitude(pos*duration)<-.15)dot(pos*w, ((i*i*.341)%1)*horizon, i%4===1?1:.57, "#fdf6ffc0");
  }
  c.beginPath();
  for(let i=0;i<=720;i++){
    const a=altitude(i*duration/720);
    if(a<0)continue;
    const x=w*i/720, y=horizon-76*a;
    if(i===0 || altitude((i-1)*duration/720)<0)c.moveTo(x,y);
    else c.lineTo(x,y);
  }
  c.strokeStyle="#fff4d7a0";c.lineWidth=1.25;c.setLineDash([3,4]);c.stroke();c.setLineDash([]);
  for (let layer=0;layer<3;layer++) {
    c.beginPath();c.moveTo(0,h);
    for(let x=0;x<=w;x++){
      const a=x/w*19+layer*2;
      c.lineTo(x,horizon+layer*11-10+9*Math.cos(a)+5*Math.sin(a*2.31)+2*Math.cos(a*5));
    }
    c.lineTo(w,h);c.closePath();
    c.fillStyle=["#40335c85","#322851cd","#191831"][layer];c.fill();
  }
  const markers = [360,720,1080].map(minute => position(minute)/duration);
  const ticks = canvas.parentElement.parentElement.querySelector(".ticks");
  const firstTick = ticks.firstElementChild;
  firstTick.dataset.midnight ??= firstTick.textContent;
  firstTick.textContent = axis.at(0).minute ? minuteClock(axis.at(0).minute) : firstTick.dataset.midnight;
  markers.forEach((value,i) => ticks.children[i+1].style.left = value * 100 + "%");
  const now = position(schedule.minute,schedule.secondHour)/duration;
  if (showNow) markers.push(now);
  for(const fraction of markers){
    c.fillStyle=showNow && fraction===now?"#ffffff88":"#ffffff24";
    c.fillRect(Math.floor(w*fraction),0,1,h);
  }
  const max=Math.max(100,prefs.strength + Math.min(4*prefs.strength,prefs.amplifier||0),prefs.dayStrength,prefs.sleepEnabled?prefs.sleepStrength:0);
  const height = v => h-9-56*v/max;
  const firstPass = {...schedule,secondHour:false}, secondPass = {...schedule,secondHour:true};
  const points = Array.from({length:duration+1},(_,m)=>{
    const {minute,secondHour} = axis.at(m);
    return warmthAt(secondHour ? secondPass : firstPass,minute,prefs);
  });
  function trace(key,color,fill){
    c.beginPath();
    points.forEach((point,m)=>c.lineTo(m/duration*w,height(point[key])));
    c.strokeStyle=color;c.lineWidth=2;c.stroke();
    c.lineTo(w,h);c.lineTo(0,h);c.closePath();
    c.fillStyle=fill;c.fill();
  }
  trace("strength","#ffb67c","#ff8b4027");
  if(prefs.amplifier){
    trace("amplifier","#c2adff","#a08cff25");
    const peak=axis.peak;
    dot(w*peak/duration,height(points[peak].strength),4,"#ffcb92");
  }
  return {height, orbit:m=>horizon-15-61*Math.abs(altitude(m))};
}
