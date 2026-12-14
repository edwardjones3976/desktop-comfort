import { clockMinutes, isDayAt, localZone, minuteClock, scheduleFor, scheduledLight, validZone } from "./comfort-model.js?v=2";
import {drawSky} from "./sky.js";


const $ = (id) => document.getElementById(id);
const day = $("comfort-day"), evening = $("comfort-evening"), strength = $("comfort-strength");
const amplifier = $("comfort-amplifier");
let warmth = strength.valueAsNumber + amplifier.valueAsNumber;
const modes = [...document.querySelectorAll('input[name="appearance"]')];
let state = null, busy = false, uncertain = false, editVersion = 0, dirtySchedule = false;
let pendingStrength = null, strengthDirty = false, dragging = false, settleTimer, minuteTimer;
let refreshGeneration = 0;
const scheduleFields = ["schedule-mode", "zone", "latitude", "longitude", "day-offset", "evening-offset"].map((key) => $("comfort-" + key));
const [scheduleMode, zone, latitude, longitude, dayOffset, eveningOffset] = scheduleFields;
const scrub = $("comfort-scrub"), autoplay = $("comfort-autoplay");
const [fade,morningFade,dayStrength,sleepEnabled,bedtime,wake,sleepStrength] =
  ["fade","morning-fade","day-strength","sleep-enabled","bedtime","wake","sleep-strength"].map(id=>$("comfort-"+id));
scheduleFields.push(fade,morningFade,dayStrength,sleepEnabled,bedtime,wake,sleepStrength);
for (const input of [fade,morningFade]) {
  for (const n of [0,15,30,60,90,120]) input.add(new Option(n ? n+" min" : "Instant",n));
}
let scrubbing=false, locating=false, playing=false, playbackTimer, elapsed=0;
let timelineSchedule, prefs, plot, graphKey, eventKey;
const scheduleDraft = () => ({
  scheduleMode:scheduleMode.value, zone:zone.value.trim(),
  latitude:Number.isFinite(latitude.valueAsNumber) ? latitude.valueAsNumber : null,
  longitude:Number.isFinite(longitude.valueAsNumber) ? longitude.valueAsNumber : null,
  dayOffset:dayOffset.valueAsNumber, eveningOffset:eveningOffset.valueAsNumber,
  fade:Number(fade.value), morningFade:Number(morningFade.value), dayStrength:dayStrength.valueAsNumber,
  sleepEnabled:sleepEnabled.checked, bedtime:bedtime.value, wake:wake.value, sleepStrength:sleepStrength.valueAsNumber
});
const canvas=$("sky");
function timeline() {
  if (!state) return;
  const saved = state.schedule;
  const draft = {...scheduleDraft(), day:day.value, evening:evening.value, strength:warmth};
  const valid = validZone(draft.zone) && draft.day && draft.evening && draft.day!==draft.evening
    && scheduleFields.every(f=>f.disabled || f.validity.valid)
    && (!draft.sleepEnabled || draft.bedtime!==draft.wake);
  prefs = valid ? draft : {...state.settings,strength:warmth};
  const s = timelineSchedule = valid ? scheduleFor(draft) : saved;
  const key = JSON.stringify([s.day,s.evening,s.minute,canvas.clientWidth,canvas.clientHeight,window.devicePixelRatio,prefs]);
  if(key!==graphKey || !plot){
    plot=drawSky(canvas,s,prefs);
    graphKey=key;
  }
  const marks=[["Day",s.day],["Evening",s.evening]];
  if(prefs.sleepEnabled)marks.push(["Bed",prefs.bedtime],["Wake",prefs.wake]);
  if(eventKey!==JSON.stringify(marks)){
    eventKey=JSON.stringify(marks);
    $("events").replaceChildren(...marks.map(([name,time])=>{
      const b=document.createElement("button");
      b.type="button"; b.textContent=name+" "+time;
      b.onclick=()=>{scrub.value=clockMinutes(time);seek();};
      return b;
    }));
  }
  $("comfort-solar-times").textContent = !valid ? "Invalid schedule. Showing saved times."
    : s.fallback ? "Solar times unavailable. Using fixed hours." : "";
  renderTimelineMinute();
  const nextDay = !isDayAt(saved,saved.minute);
  const tomorrow = clockMinutes(nextDay?saved.day:saved.evening)<=saved.minute;
  const following = tomorrow ? scheduleFor(state.settings,new Date(Date.now()+(2160-saved.minute)*60000)) : saved;
  $("comfort-next").textContent=!state.settings.enabled ? "Off" : state.settings.override ? "Manual" :
    (nextDay?"Light":"Dark")+(tomorrow?" tomorrow at ":" at ")+(nextDay?following.day:following.evening);
}
new ResizeObserver(()=>timeline()).observe(canvas);

function renderTimelineMinute() {
  if(!timelineSchedule)return;
  if(!scrubbing)scrub.value=timelineSchedule.minute;
  const minute=scrub.valueAsNumber, clock=minuteClock(minute);
  const offset=scrubbing ? 0 : new Date().getUTCSeconds()/60;
  const point=scheduledLight(timelineSchedule,minute+offset,prefs);
  const previewing=scrubbing || dirtySchedule;
  $("clock-view").textContent=previewing ? "Schedule preview" : state.settings.override ? "Automatic schedule" : "Today";
  $("comfort-scrub-label").value=clock;
  $("strength-view").textContent=point.phase+" · Warmth "+point.strength;
  scrub.setAttribute("aria-valuetext",clock+" "+$("strength-view").textContent);
  $("needle").style.left=(minute/1440*100)+"%";
  if(plot) {
    $("needle").firstElementChild.style.top=plot.height(point.strength)+"px";
    const orb=$("orb");
    orb.style.left="clamp(15px,"+minute/1440*100+"%,100% - 15px)";
    orb.style.top=plot.orbit(minute)+"px";
    orb.classList.toggle("moon",point.theme==="dark");
  }
  $("comfort-now").disabled=!scrubbing;
  const manual=!previewing && state.settings.override;
  const theme=manual||point.theme;
  const level=manual ? (manual==="dark"?warmth:0) : point.strength;
  $("comfort-preview").dataset.theme=theme;
  $("comfort-preview").setAttribute("aria-label", (theme==="dark"?"Dark":"Light")+" preview, warmth "+level);
  applyPreviewTint(level);
}
function applyPreviewTint(value) {
  const stops = [[0, 1, 1], [70, .79, .58], [100, .55, .20], [150, .30, .05], [300, .10, .01], [500, 0, 0]];
  const upper = stops.findIndex(([max], index) => index > 0 && value <= max);
  const [low, green, blue] = stops[upper - 1];
  const [high, nextGreen, nextBlue] = stops[upper];
  const fraction = (value - low) / (high - low);
  const tint = $("preview-tint");
  tint.style.backgroundColor = `rgb(255 ${255 * (green + (nextGreen - green) * fraction)} ${255 * (blue + (nextBlue - blue) * fraction)})`;
  tint.style.opacity = value ? "1" : "0";
}

function renderWarmth(value) {
  strength.value = Math.min(100, value);
  amplifier.value = Math.max(0, value - 100);
  $("comfort-strength-label").value = strength.value + "%";
  strength.setAttribute("aria-valuetext", strength.value + "%");
  $("comfort-amplifier-label").value = "+" + amplifier.value + "%";
  $("comfort-amplifier-note").textContent = value >= 100 ? "Total "+value : "Unlocks at 100%.";
  amplifier.setAttribute("aria-valuetext", "+" + amplifier.value + "%, " + value + "% total");
}

function preview() {
  renderWarmth(warmth);
  timeline();
}

function controls() {
  const blocked = !state || busy || state.busy || uncertain;
  $("comfort-enabled").disabled = blocked;
  modes.forEach((input) => { input.disabled = blocked || !state?.settings.enabled; });
  day.disabled = evening.disabled = !state;
  scheduleFields.forEach((field) => { field.disabled = !state; });
  $("bed-fields").hidden=!sleepEnabled.checked;
  for (const field of [bedtime,wake,sleepStrength]){
    field.required=sleepEnabled.checked;
    field.disabled=!state || !sleepEnabled.checked;
  }
  for (const field of [latitude,longitude,dayOffset,eveningOffset])field.disabled=!state || scheduleMode.value!=="solar";
  $("comfort-solar").hidden = scheduleMode.value !== "solar";
  $("comfort-day-label").textContent = scheduleMode.value === "solar" ? "Fallback day starts" : "Day starts";
  $("comfort-evening-label").textContent = scheduleMode.value === "solar" ? "Fallback evening starts" : "Evening starts";
  $("comfort-locate").disabled = !state || locating;
  latitude.required = longitude.required = scheduleMode.value === "solar";
  $("comfort-save").disabled = blocked || !dirtySchedule;
  // Warmth stays editable during its own operation; later values replace the pending value.
  strength.disabled = !state || uncertain || Boolean(state.busy) || playing;
  amplifier.disabled = strength.disabled || warmth < 100;
  autoplay.disabled = !state;
  $("warmth-state").hidden = playing;
  $("warmth-preview-state").hidden = !playing;
  $("schedule-state").textContent = dirtySchedule ? "Unsaved changes" : "";
}

function render(result) {
  state = result;
  const s = result.settings;
  if (!dirtySchedule) {
    fade.value=s.fade??60; morningFade.value=s.morningFade??60; dayStrength.value=s.dayStrength??0;
    bedtime.value=s.bedtime||"23:00";wake.value=s.wake||"07:00";
    sleepStrength.value=s.sleepStrength??125; sleepEnabled.checked=!!s.sleepEnabled;
    day.value = s.day; evening.value = s.evening;
    scheduleMode.value = s.scheduleMode || "fixed"; zone.value = s.zone || localZone;
    latitude.value = s.latitude ?? ""; longitude.value = s.longitude ?? "";
    dayOffset.value = s.dayOffset ?? 0; eveningOffset.value = s.eveningOffset ?? 0;
  }
  if (!strengthDirty) warmth = s.strength;
  $("comfort-enabled").checked = s.enabled;
  $("comfort-enabled-label").textContent = s.enabled ? "On" : "Off";
  modes.forEach((input) => { input.checked = input.value === (s.override || "resume"); });
  const applied = result.applied;
  const confirmed = applied?.verifiedAt && !result.problem && !result.pendingReason;
  $("comfort-status").textContent = confirmed && s.enabled
    ? (applied.theme === "dark" ? "Dark" : "Light") + " · " +
      (Number.isInteger(applied.strength) ? "Warmth " + applied.strength : "Tint unverified")
    : !s.enabled && !result.problem ? "Off" : result.status;
  $("appearance-note").textContent = s.override ? "Manual override" : "";

  $("warmth-state").textContent = strengthDirty ? "Saving…" : result.pendingReason ? "Pending" : "";
  const recovery = result.problem
    || (result.pendingReason === "desktop-unavailable"
      ? "Open Desktop Comfort in your signed-in Windows desktop."
      : "");
  $("comfort-recovery").hidden = !recovery;
  $("recovery-message").textContent = recovery;
  updateClock();
  preview();
  controls();
}

function updateClock() {
  timeline();
  clearTimeout(minuteTimer);
  if (!document.hidden) minuteTimer = setTimeout(() => void refresh(), 60000 - Date.now() % 60000 + 20);
}

import { createComfortController } from "./controller.js?v=2";
const host=chrome.webview.hostObjects.sync.display;
const engine=createComfortController({
 read:()=>JSON.parse(host.Read()),
 write:s=>host.Save(JSON.stringify(s,null,2)),
 capture:()=>({foreground:{pid:host.Active()?1:0}}),
 warmth:()=>{const strength=host.Warmth();return {active:strength>0,strength}},
 setWarmth:v=>host.Warm(v),
 setTheme:v=>host.Theme(v||""),
 audit:()=>{}
});
function report(s){
 const {preset,status,problem,warmthActive,applied,requested}=s;
 host.Report(JSON.stringify({timeline:2,preset,status,problem,warmthActive,applied,requested,at:new Date()}));
 chrome.webview.postMessage(status);
 return s;
}
async function request(body){
 if(host.Waiting()){
  const status="Waiting for the previous display controller to exit";
  if(body)throw new Error(status);
  return report({...await engine.get(),status,problem:"Close the previous controller or sign out to finish the switch.",pendingReason:"handoff"});
 }
 return report(await (body?engine.set(body):engine.get()));}
window.tick=async()=>{if(!host.Waiting())await engine.tick();await refresh();};
window.choose=async action=>{
 if(host.Waiting()){await refresh();return;}
 const s=await engine.get();
 if(action!=="off"&&!s.settings.enabled)await engine.set({action:"enable"});
 await engine.set({action});await refresh();
};
function showError(message) {
  $("comfort-recovery").hidden = false;
  $("recovery-message").textContent = message;
}

async function refresh() {
  if (busy || dragging || pendingStrength !== null) { updateClock(); return; }
  const generation = ++refreshGeneration;
  try {
    const result = await request();
    if (generation !== refreshGeneration || busy) return;
    if (uncertain && !result.busy) strengthDirty = false;
    uncertain = Boolean(result.busy);
    render(result);
    if (uncertain) showError("A display change is still running. Check status before trying again.");
  } catch (error) {
    if (generation !== refreshGeneration) return;
    uncertain = true;
    showError(error.message);
    controls();
  } finally { updateClock(); }
}

async function apply(body) {
  if (busy || uncertain) return;
  busy = true;
  refreshGeneration++;
  const scheduleVersion = editVersion;
  controls();
  $("comfort-feedback").textContent = body.action === "strength" ? "Saving warmth..." : "Applying...";
  try {
    const result = await request(body);
    if (body.action === "save" && result.saved && scheduleVersion === editVersion) dirtySchedule = false;
    if (body.action === "strength" && pendingStrength === null && warmth === body.strength) strengthDirty = false;
    if (!result.ok) {
      pendingStrength = null;
      strengthDirty = false;
    }
    render(result);
    $("comfort-feedback").textContent = result.ok ? (body.action === "save" ? "Saved" : "") : result.message;
    if (!result.ok) {
      showError(result.message || "This change could not be verified.");
    }
  } catch (error) {
    uncertain = true;
    pendingStrength = null;
    showError(error.message);
    $("comfort-feedback").textContent = "Result not yet verified.";
  } finally {
    busy = false;
    controls();
    if (pendingStrength !== null && !uncertain) {
      const value = pendingStrength;
      pendingStrength = null;
      void apply({ action: "strength", strength: value });
    }
  }
}

function submitWarmth() {
  clearTimeout(settleTimer);
  const value = warmth;
  if (!Number.isInteger(value) || value < 0 || value > 500) {
    showError("Choose a whole-number warmth from 0 to 500.");
    return;
  }
  if (!strengthDirty) return;
  pendingStrength = value;
  if (!busy && !uncertain) {
    pendingStrength = null;
    void apply({ action: "strength", strength: value });
  }
}

window.addEventListener("pointerup", () => { if (dragging) { dragging = false; submitWarmth(); } });
window.addEventListener("pointercancel", () => { if (dragging) { dragging = false; submitWarmth(); } });
for (const slider of [strength, amplifier]) {
  slider.addEventListener("pointerdown", () => { dragging = true; clearTimeout(settleTimer); });
  slider.addEventListener("input", () => {
    if (playing) return;
    warmth = strength.valueAsNumber + (strength.valueAsNumber === 100 ? amplifier.valueAsNumber : 0);
    controls();
    strengthDirty = true;
    preview();
    $("warmth-state").textContent = "Warmth change pending";
    clearTimeout(settleTimer);
    if (!dragging) settleTimer = setTimeout(submitWarmth, 167);
  });
  slider.addEventListener("blur", () => { if (strengthDirty && !dragging) submitWarmth(); });
}
function editSchedule() {
  dirtySchedule = true; editVersion++; wake.setCustomValidity(""); evening.setCustomValidity(""); controls(); timeline();
}
for (const input of [day, evening, ...scheduleFields]) input.addEventListener("input", editSchedule);
function syncPlaybackTimer(){
  clearTimeout(playbackTimer);
  if(!playing || document.hidden)return;
  playbackTimer=setTimeout(()=>{
    if((elapsed+=5)>=1440){setPlayback(false,true);return;}
    scrub.value=(scrub.valueAsNumber+5)%1440;
    renderTimelineMinute();
    syncPlaybackTimer();
  },75);
}
function setPlayback(enabled,now=false) {
  playing=enabled;
  if(now)elapsed=0;
  autoplay.textContent=enabled?"Ⅱ Pause":elapsed?"▶ Resume":"▶ Play day";
  autoplay.setAttribute("aria-pressed",String(enabled));
  scrubbing=!now;
  controls();preview();syncPlaybackTimer();
}
function seek(){elapsed=0;setPlayback(false);}
autoplay.addEventListener("click",()=>setPlayback(!playing));
scrub.addEventListener("input",seek);
$("comfort-now").addEventListener("click",()=>setPlayback(false,true));
$("comfort-locate").addEventListener("click", () => {
  const status = $("comfort-location-status");
  if (!navigator.geolocation) { status.textContent = "Location unavailable. Enter coordinates manually."; return; }
  locating = true; controls();
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    latitude.value = coords.latitude.toFixed(2); longitude.value = coords.longitude.toFixed(2);
    zone.value = localZone; locating = false; editSchedule();
    status.textContent = "Location found. Review the times and save.";
  }, () => {
    locating = false; controls();
    status.textContent = "Location unavailable or permission denied. Enter coordinates manually.";
  }, { timeout: 10000, maximumAge: 0 });
});
$("comfort-form").addEventListener("submit", (event) => {
  event.preventDefault();
  wake.setCustomValidity(sleepEnabled.checked && bedtime.value===wake.value ? "Choose different sleep and wake times." : "");
  evening.setCustomValidity(day.value === evening.value ? "Choose different Day and Evening times." : "");
  if (event.currentTarget.reportValidity()) void apply({ action: "save", day: day.value, evening: evening.value, schedule: scheduleDraft() });
});
$("comfort-enabled").addEventListener("change", () => void apply({ action: $("comfort-enabled").checked ? "enable" : "off" }));
modes.forEach((input) => input.addEventListener("change", () => { preview(); void apply({ action: input.value }); }));
$("comfort-refresh").addEventListener("click", () => void refresh());
document.addEventListener("visibilitychange", () => {
  syncPlaybackTimer();
  if (!document.hidden) void refresh(); else { setPlayback(false,true); clearTimeout(minuteTimer); }
});
window.addEventListener("pagehide", () => clearTimeout(playbackTimer));
window.addEventListener("pageshow", (event) => { if (event.persisted) { syncPlaybackTimer(); void refresh(); } });
void window.tick();
