import { clockMinutes, advancePreview, nextChange, localZone, minuteClock, scheduleFor, warmthAt, validZone, peakMinute, previewAxis } from "./comfort-model.js?v=13";
import { historyFor, displayLearning } from "./learning.js?v=2";
import {drawSky} from "./sky.js?v=13";


const $ = (id) => document.getElementById(id);
const day = $("comfort-day"), evening = $("comfort-evening"), strength = $("comfort-strength");
const amplifier = $("comfort-amplifier");
let warmth = strength.valueAsNumber, boost = 0;
const timing=$("comfort-timing"), peak=$("comfort-peak");
const demo=$("demo-screen"), testWarmth=$("test-warmth");
const pauseTint=$("pause-tint"), resumeTint=$("resume-tint"), pauseOptions=$("pause-options");
const useWarmth=$("use-warmth"), restoreWarmth=$("restore-warmth");
const returnTimer=$("return-timer");
let returnTimeout;
let onScreen=null, adjusting=false, demoTimer, point;
const modes = [...document.querySelectorAll('input[name="appearance"]')];
let state = null, busy = false, uncertain = false, savedSchedule, dirtySchedule = false;
let pendingStrength = null, strengthDirty = false, dragging = false, settleTimer, minuteTimer;
let refreshGeneration = 0;
const scheduleFields = ["schedule-mode", "zone", "latitude", "longitude", "day-offset", "evening-offset"].map((key) => $("comfort-" + key));
const [scheduleMode, zone, latitude, longitude, dayOffset, eveningOffset] = scheduleFields;
const scrub = $("comfort-scrub"), autoplay = $("comfort-autoplay");
const [fade,morningFade,dayStrength,sleepEnabled,bedtime,wake,sleepStrength] =
  ["fade","morning-fade","day-strength","sleep-enabled","bedtime","wake","sleep-strength"].map(id=>$("comfort-"+id));
scheduleFields.push(timing,peak,fade,morningFade,dayStrength,sleepEnabled,bedtime,wake,sleepStrength);
fade.add(new Option("Smart · until peak", "smart"));
morningFade.add(new Option("Smart · from peak", "smart"));
const fadeValue = input => input.value === "smart" ? "smart" : Number(input.value);
for (const input of [fade,morningFade]) {
  for (const n of [0,15,30,60,90,120]) input.add(new Option(n ? n+" min" : "Instant",n));
}
let scrubbing=false, locating=false, playing=false, playbackFrame, elapsed=0;
let timelineSchedule, prefs, plot, graphKey, eventKey;
let todayDate, previewDate=null, axis;
const scheduleDraft = () => ({
  peakTime: timing.value==="custom" ? peak.value : null,
  scheduleMode:scheduleMode.value, zone:zone.value.trim(),
  latitude:Number.isFinite(latitude.valueAsNumber) ? latitude.valueAsNumber : null,
  longitude:Number.isFinite(longitude.valueAsNumber) ? longitude.valueAsNumber : null,
  dayOffset:dayOffset.valueAsNumber, eveningOffset:eveningOffset.valueAsNumber,
  fade:fadeValue(fade), morningFade:fadeValue(morningFade), dayStrength:dayStrength.valueAsNumber,
  sleepEnabled:sleepEnabled.checked, bedtime:bedtime.value, wake:wake.value, sleepStrength:sleepStrength.valueAsNumber
});
const scheduleInput = () => ({ action: "save", day: day.value, evening: evening.value, schedule: scheduleDraft() });
const canvas=$("sky");
const smartFade = p => p.fade === "smart" || p.morningFade === "smart";
function timeline(desired) {
  if (!state || store.repair) return;
  const saved = state.schedule;
  const draft = {...scheduleDraft(), day:day.value, evening:evening.value, strength:warmth,amplifier:boost};
  const valid = validZone(draft.zone) && draft.day && draft.evening && draft.day!==draft.evening
    && scheduleFields.every(f=>f.disabled || f.validity.valid)
    && (!draft.sleepEnabled || draft.bedtime!==draft.wake);
  prefs = valid ? draft : {...state.settings,strength:warmth,amplifier:boost};
  const today = valid ? scheduleFor(draft) : saved;
  todayDate = today.date;
  let s = previewDate === null || previewDate === todayDate
    ? {...today} : scheduleFor(prefs, new Date(), previewDate);
  const cursor = desired || axis?.at(scrub.valueAsNumber);
  const learned = historyFor(today);
  prefs.learnedPeak = learned.peak;
  axis = previewAxis(s,prefs);
  if (!axis.length) {
    previewDate += previewDate < timelineSchedule.date ? -1 : 1;
    s = scheduleFor(prefs,new Date(),previewDate);
    axis = previewAxis(s,prefs);
  }
  timelineSchedule = s;
  scrub.max = axis.length - 1;
  if (scrubbing && cursor) scrub.value = axis.position(cursor.minute,cursor.secondHour);
  const date = new Date(s.date * 86400000);
  const offset = s.date - todayDate;
  const label = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : offset === -1 ? "Yesterday"
    : date.toLocaleDateString(undefined, { timeZone:"UTC", month:"short", day:"numeric",
        year:date.getUTCFullYear() === new Date(todayDate * 86400000).getUTCFullYear() ? undefined : "numeric" });
  if ($("clock-view").textContent !== label) $("clock-view").textContent = label;
  $("jump-open").setAttribute("aria-label",label + " · Choose preview date and time");
  $("jump-open").title = date.toLocaleDateString(undefined, {timeZone:"UTC", dateStyle:"full"});
  const peakClock = minuteClock(axis.at(axis.peak).minute);
  const turn = $("clock-change");
  turn.hidden = axis.length === 1440;
  if (!turn.hidden) {
    const {from,to} = s.change;
    const duration = Math.floor(axis.length / 60) + "h" + (axis.length % 60 ? " " + axis.length % 60 + "m" : "");
    turn.textContent = duration + " day · " + minuteClock(from) + " → " + minuteClock(to);
    turn.onclick = () => {
      if (to >= 1440) previewDate = s.date + 1;
      seek({minute:to % 1440,secondHour:to < from});
    };
  }
  displayLearning(learned, state.settings, peakClock, dirtySchedule);
  const key = JSON.stringify([s,todayDate,canvas.clientWidth,canvas.clientHeight,window.devicePixelRatio,prefs]);
  if(key!==graphKey || !plot){
    plot=drawSky(canvas,s,prefs,s.date===todayDate);
    graphKey=key;
  }
  const held = state.settings.override === "dark";
  $("warmth-title").textContent = held ? "Manual warmth" : "Peak warmth";
  $("fade-mode").textContent = held ? "Evening · " + (warmth + boost)
    : smartFade(prefs) ? "Smart fade" : "Fixed fade";
  const total = warmth + boost;
  testWarmth.title = "Test warmth " + total + " on all screens for 3 seconds." +
    (total === 500 ? " Only red remains visible." : "") + " Esc to stop.";
  useWarmth.textContent = held ? "Resume schedule" : "Use now · " + (warmth + boost);
  useWarmth.title = held ? "Return to Automatic" : "Switch to Evening and hold both slider values";
  const solar = prefs.scheduleMode === "solar" && !s.fallback;
  const marks=[[solar && !prefs.dayOffset ? "Sunrise" : "Day",s.day],
    [solar && !prefs.eveningOffset ? "Sunset" : "Evening",s.evening]];
  if((boost || smartFade(prefs)) && warmth)marks.push(["Peak",peakClock]);
  if(prefs.sleepEnabled)marks.push(["Bed",prefs.bedtime],["Wake",prefs.wake]);
  for (const mark of marks) {
    if (mark[0] !== "Peak") mark[1] = minuteClock(axis.at(axis.position(clockMinutes(mark[1]))).minute);
  }
  if(eventKey!==JSON.stringify(marks)){
    eventKey=JSON.stringify(marks);
    $("events").replaceChildren(...marks.map(([name,time])=>{
      const b=document.createElement("button");
      b.type="button"; b.textContent=name+" "+time;
      b.onclick=()=>{scrub.value=name==="Peak" ? axis.peak : axis.position(clockMinutes(time));seek();};
      return b;
    }));
  }
  $("comfort-solar-times").textContent = !valid ? "Invalid schedule. Showing saved times."
    : s.fallback ? "Solar times unavailable. Using fixed hours."
    : (boost || smartFade(prefs)) && prefs.peakTime && prefs.peakTime!==peakClock ? "Peak adjusted to "+peakClock+"." : "";
  renderTimelineMinute();
  const next = nextChange(saved);
  $("comfort-next").textContent=!state.settings.enabled ? "Off" :
    state.settings.overrideUntil ? "Automatic at " + deadlineClock(state.settings.overrideUntil, saved) :
    state.settings.override ? "Manual" :
    (next.name==="Day"?"Light":"Dark")+(next.tomorrow?" tomorrow at ":" at ")+next.time;
}
new ResizeObserver(()=>timeline()).observe(canvas);

function renderTimelineMinute() {
  if(!timelineSchedule)return;
  if(!scrubbing)scrub.value=axis.position(timelineSchedule.minute,timelineSchedule.secondHour);
  const index = scrub.valueAsNumber;
  const {minute,repeated,secondHour} = axis.at(index);
  const clock = minuteClock(minute);
  const offset=scrubbing ? 0 : new Date().getUTCSeconds()/60;
  point=warmthAt({...timelineSchedule,secondHour},minute+offset,prefs);
  const previewing=scrubbing || dirtySchedule;
  const label = previewing ? "Preview" : !state.settings.enabled || state.settings.override ||
    state.settings.pauseUntil || state.problem || state.pendingReason ? "Schedule" : "";
  const context = repeated ? (secondHour ? "Second pass" : "First pass") : label;
  $("clock-context").textContent = context;
  $("comfort-scrub-label").value=clock;
  $("strength-view").textContent=point.phase+" · Warmth "+point.strength;
  scrub.setAttribute("aria-valuetext",[$("clock-view").textContent,clock,context,$("strength-view").textContent].filter(Boolean).join(" "));
  $("needle").style.left=(index/axis.length*100)+"%";
  if(plot) {
    $("needle").firstElementChild.style.top=plot.height(point.strength)+"px";
    const orb=$("orb");
    orb.style.left="clamp(15px,"+index/axis.length*100+"%,100% - 15px)";
    orb.style.top=plot.orbit(index)+"px";
    orb.classList.toggle("moon",point.theme==="dark");
  }
  $("comfort-now").disabled=!scrubbing;
  $("base-label").textContent = point.phase==="Day" ? "Day warmth" :
    point.phase==="Bedtime" ? "Bedtime warmth" : "Evening strength";
  $("level-base").max = point.base>100 ? 500 : 100;
  $("demo-base").value=point.base+"%";
  $("demo-amp").value="+"+point.amplifier+"%";
  $("level-base").value=point.base;
  $("level-amp").value=point.amplifier;
  $("sample-clock").textContent=clock;
  $("sample-theme").textContent=point.theme==="dark"?"Dark":"Light";
  $("comfort-preview").dataset.theme=point.theme;
  $("comfort-preview").setAttribute("aria-label",clock+" · "+point.phase+" · Warmth "+point.strength);
  if(onScreen === demo){
    try{
      host.Demo(point.strength);
      if(!host.Previewing())stopDemo();
    }catch(e){stopDemo(e.message);}
  }
  applyPreviewTint(onScreen ? 0 : point.strength);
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

function renderWarmth(value, extra) {
  strength.style.setProperty("--fill",value+"%");
  amplifier.style.setProperty("--fill",extra/4+"%");
  strength.value = Math.min(100, value);
  amplifier.value = extra;
  $("comfort-strength-label").value = value + "%";
  strength.setAttribute("aria-valuetext", value + "%");
  $("comfort-amplifier-label").value = "+" + extra + "%";
  $("comfort-amplifier-note").textContent = state?.settings.override !== "dark" && extra > 4*value
    ? "Scheduled maximum +" + (4*value) + "%." : "";
  amplifier.setAttribute("aria-valuetext", "+" + extra + "%");
}

function preview(desired) {
  renderWarmth(warmth,boost);
  timeline(desired);
}

function controls() {
  const blocked = !state || busy || state.busy || uncertain;
  $("comfort-enabled").disabled = blocked;
  pauseTint.disabled = resumeTint.disabled = blocked || !state?.settings.enabled || onScreen || adjusting;
  if (pauseTint.disabled || pauseTint.hidden) showPauses(false);
  returnTimer.disabled = blocked || !state?.settings.override || strengthDirty || adjusting || !!onScreen;
  modes.forEach((input) => { input.disabled = blocked || !state?.settings.enabled; });
  useWarmth.disabled = blocked || strengthDirty || !state?.settings.enabled || !!onScreen;
  testWarmth.disabled = onScreen !== testWarmth && (blocked || adjusting || strengthDirty || !!onScreen);
  restoreWarmth.disabled = blocked || strengthDirty || dirtySchedule || !!onScreen || (state.atDefaults && !state.canUndo);
  day.disabled = evening.disabled = !state;
  scheduleFields.forEach((field) => { field.disabled = !state; });
  peak.disabled=!state || timing.value!=="custom";
  peak.required=!peak.disabled;
  $("peak-field").hidden=timing.value!=="custom";
  demo.disabled = onScreen !== demo && (blocked || adjusting || !!onScreen);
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
  $("export-schedule").hidden = store.fresh;
  $("export-schedule").disabled = $("first-backup").disabled =
    blocked || dirtySchedule || strengthDirty || adjusting || !!onScreen || locating;
  $("discard-schedule").hidden = !dirtySchedule;
  $("restore-note").hidden = !dirtySchedule || (state?.atDefaults && !state?.canUndo);
  restoreWarmth.setAttribute("aria-describedby", $("restore-note").hidden ? "warmth-state" : "warmth-state restore-note");
  $("discard-schedule").disabled = blocked;
  // Warmth stays editable during its own operation; later values replace the pending value.
  strength.disabled = !state || uncertain || Boolean(state.busy) || onScreen;
  amplifier.disabled = strength.disabled;
  $("jump-open").disabled = !!onScreen || !state;
  autoplay.disabled = $("previous-day").disabled = $("next-day").disabled = !state;
  $("schedule-state").textContent = dirtySchedule ? "Unsaved changes" : "";
}

const fadeLabel = n => n === "smart" ? "Smart" : n ? n + " min" : "Instant";
function undoLabel(previous, schedule) {
  const mode = previous.override === "light" ? "Day" : previous.override === "dark" ? "Evening" : "Automatic";
  const until = previous.overrideUntil ? " until " + deadlineClock(previous.overrideUntil,schedule) : "";
  const levels = mode + until + " · " + previous.strength + "% and +" + previous.amplifier + "%";
  if (previous.fade === "smart" && previous.morningFade === "smart") return levels;
  return levels + " · Evening fade " + fadeLabel(previous.fade) + " · Morning fade " + fadeLabel(previous.morningFade);
}

function render(result) {
  if (store.repair) return;
  state = result;
  const s = result.settings;
  if (!dirtySchedule) {
    timing.value=s.peakTime?"custom":"adaptive";
    peak.value=s.peakTime || minuteClock(peakMinute(result.schedule,{ ...s,learnedPeak:historyFor(result.schedule).peak }));
    fade.value=s.fade??60; morningFade.value=s.morningFade??60; dayStrength.value=s.dayStrength??0;
    bedtime.value=s.bedtime||"23:00";wake.value=s.wake||"07:00";
    sleepStrength.value=s.sleepStrength??125; sleepEnabled.checked=!!s.sleepEnabled;
    day.value = s.day; evening.value = s.evening;
    scheduleMode.value = s.scheduleMode || "fixed"; zone.value = s.zone || localZone;
    latitude.value = s.latitude ?? ""; longitude.value = s.longitude ?? "";
    dayOffset.value = s.dayOffset ?? 0; eveningOffset.value = s.eveningOffset ?? 0;
    savedSchedule = JSON.stringify(scheduleInput());
  }
  if (!strengthDirty) { warmth = s.strength; boost = s.amplifier || 0; }
  $("comfort-enabled").checked = s.enabled;
  $("comfort-enabled-label").textContent = s.enabled ? "On" : "Off";
  modes.forEach((input) => { input.checked = input.value === (s.override || "resume"); });
  $("comfort-status").textContent = displayStatus(result);
  pauseTint.hidden = !!s.pauseUntil;
  resumeTint.hidden = !s.pauseUntil;
  $("pause-day").textContent = dayLabel(result);
  $("return-row").hidden = !s.enabled || !s.override;
  if (s.override) {
    const next = nextChange(result.schedule);
    $("return-next").textContent = "Next change · " + next.time;
    $("return-scheduled").hidden = !s.overrideUntil;
    if (s.overrideUntil) {
      const end = scheduleFor(s, new Date(s.overrideUntil));
      $("return-scheduled").textContent = (end.date > result.schedule.date ? "Tomorrow at " : "Today at ") +
        deadlineClock(s.overrideUntil, result.schedule);
    }
    returnTimer.value = s.overrideUntil ? "scheduled" : "manual";
  }
  restoreWarmth.textContent = result.canUndo ? "Undo restore" : "Restore defaults";
  const undo = result.canUndo && undoLabel(result.undo,result.schedule);
  restoreWarmth.title = undo ? "Restore " + undo
    : "Automatic · Smart fades · " + result.defaults.strength + "% and +" + result.defaults.amplifier + "%";

  $("warmth-state").textContent = strengthDirty ? "Saving…" : result.pendingReason ? "Pending"
    : undo ? "Previous · " + undo : "Defaults · " + result.defaults.strength + "% and +" + result.defaults.amplifier + "%";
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
  if (!document.hidden) minuteTimer = setTimeout(() => void window.tick(), 60000 - Date.now() % 60000 + 20);
}

import { appearanceMode, createComfortController, createSettingsStore, scheduleCopy, reviewSchedule } from "./controller.js?v=17";
const host=chrome.webview.hostObjects.sync.display;
function stopDemo(message = "") {
  if (!onScreen) return;
  clearTimeout(demoTimer);
  const button = onScreen;
  const quick = button === testWarmth;
  onScreen = null;
  try { host.EndDemo(); } catch (e) { message = e.message; }
  button.textContent = quick ? "Test for 3s" : "Try on screen";
  button.setAttribute("aria-pressed", "false");
  $(quick ? "test-note" : "demo-notice").textContent = message;
  applyPreviewTint(point.strength);
  $("comfort-status").textContent = displayStatus(state);
  controls();
}
function finishDemo() {
  stopDemo();
  // A pause can expire or Smart can advance during a preview.
  void window.tick();
}
function startDemo(button) {
  if (onScreen) { finishDemo(); return; }
  const quick = button === testWarmth;
  if (quick && playing) setPlayback(false);
  if (!quick && !scrubbing) seek();
  const notice = $(quick ? "test-note" : "demo-notice");
  const end = performance.now() + (quick ? 3000 : 30000);
  function countdown() {
    const left = end - performance.now();
    if (left <= 0) { finishDemo(); return; }
    const seconds = Math.ceil(left / 1000);
    button.textContent = (quick ? "Stop" : "End demo") + " · " + seconds + "s";
    demoTimer = setTimeout(countdown, left - (seconds - 1) * 1000);
  }
  try {
    if (quick) host.TestWarmth(warmth + boost);
    else host.BeginDemo(point.strength);
    onScreen = button;
    $("comfort-status").textContent = quick ? "Screen test · Warmth " + (warmth + boost) : "Screen preview";
    controls();
    button.setAttribute("aria-pressed", "true");
    notice.textContent = (quick ? "Testing warmth " + (warmth + boost) : "Screen preview") + " · Esc to restore";
    applyPreviewTint(0);
    countdown();
  } catch (e) {
    if (onScreen) stopDemo(e.message);
    else notice.textContent = e.message;
  }
}
demo.onclick = () => startDemo(demo);
testWarmth.onclick = () => startDemo(testWarmth);
function showPauses(open) {
  pauseOptions.hidden = !open;
  pauseTint.setAttribute("aria-expanded", String(open));
}
pauseTint.onclick = () => showPauses(pauseOptions.hidden);
window.pauseTint = duration => {
  showPauses(false);
  return apply(duration == null ? { action: "resumeTint" } : { action: "pauseTint", duration });
};
async function changePause(duration) {
  await window.pauseTint(duration);
  (resumeTint.hidden ? pauseTint : resumeTint).focus({ preventScroll: true });
}
resumeTint.onclick = () => void changePause();
window.setReturnTimer = duration => apply({action:"returnTimer", duration});
returnTimer.onchange = () => {
  const value = returnTimer.value;
  void window.setReturnTimer(value === "15" || value === "60" ? Number(value) : value);
};
for (const choice of pauseOptions.querySelectorAll("button")) {
  const value = choice.dataset.duration;
  choice.onclick = () => void changePause(value === "day" ? value : Number(value));
}
function dismissPauses(event) {
  if (!pauseOptions.hidden && !event.target.closest(".tint-actions")) showPauses(false);
}
document.addEventListener("pointerdown", dismissPauses);
document.addEventListener("focusin", dismissPauses);
window.addEventListener("blur", () => { showPauses(false); stopDemo(); });
window.addEventListener("pagehide",()=>stopDemo());
window.addEventListener("keydown", e => {
  if (e.key !== "Escape" || transfer.open || jumpDialog.open) return;
  if (onScreen === testWarmth) finishDemo();
  else if (pauseOptions.hidden) setPlayback(false, true);
  else { showPauses(false); pauseTint.focus(); }
});
// A hidden WebView can throttle a short timeout to a second. Ask Windows
// for the next step and keep a fallback if the host is reloading.
function fadeStep() {
  return new Promise(resolve => {
    if (!document.hidden) { setTimeout(resolve,32); return; }
    const fallback = setTimeout(finish,200);
    function finish() {
      clearTimeout(fallback);
      delete window.fadeStep;
      resolve();
    }
    window.fadeStep = finish;
    chrome.webview.postMessage("fade-step");
  });
}

const store = createSettingsStore(host);
const repairPanel = $("settings-repair"), restoreBackup = $("repair-apply");
function showRepair(repair) {
  const opened = repairPanel.hidden;
  $("main").hidden = !!repair;
  repairPanel.hidden = !repair;
  if (repair && transfer.open) transfer.close();
  if (repair && jumpDialog.open) jumpDialog.close();
  if (!repair) {
    if (!opened) $("comfort-enabled").focus();
    return;
  }
  if (opened) {
    clearTimeout(settleTimer);
    dragging = strengthDirty = false;
    pendingStrength = null;
    if (playing) setPlayback(false, true);
    $("repair-error").textContent = "";
    $("repair-title").focus();
  }
  const { unavailable, source, settings } = repair;
  $("repair-title").textContent = store.fresh ? "Review schedule" : "Recover your schedule";
  $("repair-why").textContent = unavailable ? "Desktop Comfort can’t open your settings. Check file access and try again." :
    store.fresh ? "Choose a Desktop Comfort settings file to review." :
    settings ? "Your saved settings couldn’t be loaded. Review this replacement." :
    "Choose previous.json from the Desktop Comfort folder or select a saved backup.";
  $("repair-preview").hidden = !settings;
  if (settings) {
    $("repair-source").textContent = source === "session" ? "Last working settings" :
      source === "defaults" ? "Default settings" : "Selected backup";
    $("repair-hours").textContent = settings.scheduleMode === "solar" ? "Sunrise and sunset" : settings.day + " – " + settings.evening;
    $("repair-peak").textContent = [settings.peakTime || "Adaptive", settings.zone].filter(Boolean).join(" · ");
    $("repair-strength").textContent = settings.strength + "%";
    $("repair-amp").textContent = "+" + settings.amplifier + "%";
  }
  $("repair-note").textContent = !settings ? "" :
    (store.fresh ? "" : "Saving replaces previous.json with the damaged file. ") +
    "Desktop Comfort will stay off until you turn it on.";
  $("repair-choose").hidden = !!unavailable;
  $("repair-defaults").hidden = !!unavailable || !!settings || store.fresh;
  $("repair-retry").textContent = store.fresh && !unavailable ? "Cancel" : "Check again";
  restoreBackup.hidden = !settings;
  restoreBackup.textContent = source === "defaults" ? "Save defaults" : "Restore settings";
  restoreBackup.disabled = host.Waiting();
}

const transfer = $("transfer"), fileStatus = $("file-status");
const includeLocation = $("include-location"), replaceDefaults = $("replace-defaults");
let review;
function scheduleRows(s) {
  const levels = value => value.strength + "% · +" + value.amplifier + "%";
  const offset = n => n > 0 ? "+" + n : String(n);
  return {
    "Timing": s.scheduleMode === "solar" ? "Sunrise / sunset" : "Fixed hours",
    "Day / evening": s.day + " / " + s.evening,
    "Time zone": s.zone?.replaceAll("_"," ").replaceAll("/"," / ") || "Local time",
    "Location": s.latitude == null ? "None" : s.latitude + ", " + s.longitude,
    "Offsets (min)": s.latitude == null ? "—" : offset(s.dayOffset) + " / " + offset(s.eveningOffset),
    "Peak": s.peakTime || "Adaptive",
    "Peak levels": levels(s),
    "Defaults": s.warmthDefaults ? levels(s.warmthDefaults) : "85% · +0%",
    "Evening fade": fadeLabel(s.fade),
    "Morning fade": fadeLabel(s.morningFade),
    "Day warmth": s.dayStrength,
    "Bedtime": s.sleepEnabled ? s.bedtime + " – " + s.wake + " · " + s.sleepStrength : "Off"
  };
}
function compareSchedules() {
  const {current, text} = review;
  const copying = text === undefined;
  review.next = copying ? scheduleCopy(current, includeLocation.checked) :
    reviewSchedule(text, current, replaceDefaults.checked);
  const before = scheduleRows(current), after = scheduleRows(review.next);
  const rows = $("transfer-rows");
  rows.replaceChildren();
  for (const [key, value] of Object.entries(before)) {
    if (key === "Offsets (min)" && value === "—" && after[key] === "—") continue;
    const row = rows.insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = key;
    row.append(heading);
    row.insertCell().textContent = value;
    const proposed = row.insertCell();
    proposed.textContent = after[key];
    proposed.classList.toggle("changed", value !== after[key]);
  }
  $("transfer-note").textContent = copying
    ? (includeLocation.checked ? "This copy contains your location settings. Keep it private." :
       current.scheduleMode === "solar" ? "This copy uses your fallback hours in local time." : "This copy follows the destination PC’s clock.") +
      " Screen effects start off. History and timers stay here."
    : "Restoring turns Desktop Comfort off and ends temporary holds. Your current settings replace previous.json.";
}
function openTransfer(text, name) {
  const copying = text === undefined;
  const current = state.settings;
  const proposed = copying ? null : reviewSchedule(text, current, true);
  review = {text, current};
  includeLocation.checked = replaceDefaults.checked = false;
  $("copy-choice").hidden = !copying || !(current.zone || current.latitude != null);
  $("import-choice").hidden = copying || !current.warmthDefaults ||
    JSON.stringify(current.warmthDefaults) === JSON.stringify(proposed.warmthDefaults);
  $("transfer-title").textContent = copying ? "Save a schedule copy" : "Review schedule";
  $("transfer-column").textContent = copying ? "Saved copy" : "After restore";
  $("transfer-file").textContent = name;
  $("confirm-transfer").textContent = copying ? "Download copy" : "Restore settings";
  compareSchedules();
  transfer.showModal();
}
includeLocation.onchange = replaceDefaults.onchange = compareSchedules;
$("cancel-transfer").onclick = () => transfer.close();
transfer.onclose = () => { if (!transfer.open) review = null; };
$("export-schedule").onclick = () => {
  fileStatus.textContent = "";
  openTransfer(undefined,"Desktop Comfort schedule.json");
};
$("confirm-transfer").onclick = async () => {
  const {text, current, next} = review;
  const overwrite = replaceDefaults.checked;
  transfer.close();
  if (text === undefined) {
    const link = document.createElement("a");
    link.download = $("transfer-file").textContent;
    link.href = URL.createObjectURL(new Blob([JSON.stringify(next,null,2)], {type:"application/json"}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),30000);
    fileStatus.textContent = "Check Downloads for your schedule.";
    return;
  }
  if ($("first-backup").disabled) {
    fileStatus.textContent = "Finish your edits and open the file again.";
    return;
  }
  const result = await apply({action:"import", before:JSON.stringify(current), text, replaceDefaults:overwrite});
  if (result?.saved && result.ok) {
    setPlayback(false,true);
    fileStatus.textContent = "Schedule restored. Desktop Comfort is off.";
    $("comfort-enabled").focus();
  } else {
    fileStatus.textContent = result?.message || "Check your schedule before trying again.";
  }
};

const fileInput = $("repair-file");
$("first-backup").onclick = () => {
  fileStatus.textContent = "";
  fileInput.click();
};
$("repair-choose").onclick = () => fileInput.click();
fileInput.onchange = async () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (!file) return;
  if (store.repair || store.fresh) {
    store.begin();
    showRepair(store.repair);
  }
  const active = store.repair;
  try {
    if (file.size > 65536) throw new Error();
    const text = await file.text();
    if (store.repair !== active) return;
    if (!active) {
      if (!$("first-backup").disabled) openTransfer(text, file.name);
      return;
    }
    store.select(text);
    $("repair-error").textContent = "";
    showRepair(store.repair);
    restoreBackup.focus();
  } catch {
    (active ? $("repair-error") : fileStatus).textContent = "Choose a valid Desktop Comfort settings file.";
  }
};
$("repair-defaults").onclick = () => {
  store.select();
  $("repair-error").textContent = "";
  showRepair(store.repair);
};
$("repair-retry").onclick = () => {
  store.cancel();
  $("repair-error").textContent = "";
  void window.tick();
};
restoreBackup.onclick = async () => {
  if (busy || ticking || !store.repair?.settings || host.Waiting()) return;
  restoreBackup.disabled = true;
  try {
    store.recover();
  } catch {
    $("repair-error").textContent = "Couldn’t restore settings. Check for file changes or low disk space, then check again.";
    restoreBackup.disabled = false;
    return;
  }
  await window.tick();
};

const engine=createComfortController({
 learnedPeak:s=>historyFor(s).peak,
 read:store.read,
 write:store.write,
 capture:()=>({foreground:{pid:host.Active()?1:0}}),
 warmth:()=>{const strength=host.Warmth();return {active:strength>0,strength}},
 async setWarmth(value, previous) {
   // Ease large automatic changes and returns from a pause or timed hold.
   if (previous != null && Math.abs(value-previous)>8 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
     const start=performance.now();
     let last=previous;
     adjusting=true;
     controls();
     try {
       while (true) {
         await fadeStep();
         if (interruptFade) return false;
         const x=(performance.now()-start)/900;
         if (x>=1) break;
         const next=Math.round(previous+(value-previous)*x*x*(3-2*x));
         if (next!==last) { host.Warm(next); last=next; }
       }
     } finally {
       interruptFade=false;
       adjusting=false;
       controls();
     }
   }
   host.Warm(value);
 },
 setTheme:v=>host.Theme(v||""),
 audit:()=>{}
});
function dayLabel({settings, schedule}) {
  return settings.scheduleMode === "solar" && !settings.dayOffset && !schedule.fallback
    ? "Until sunrise" : "Until day start";
}

function deadlineClock(value, schedule) {
  const c = schedule.change;
  const repeat = c && (c.from - c.to) * 60000;
  const repeated = c && value >= c.instant - repeat && value < c.instant + repeat;
  return new Intl.DateTimeFormat("en", { timeZone: schedule.zone, hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZoneName: repeated ? "short" : undefined }).format(value);
}

function displayStatus({settings, schedule, applied, status, problem, pendingReason}) {
  if (problem || pendingReason) return status;
  if (!settings.enabled) return "Off";
  if (!applied.verifiedAt) return status;
  if (settings.pauseUntil) return "Tint paused until " + deadlineClock(settings.pauseUntil, schedule);
  let theme = applied.theme === "dark" ? "Dark" : "Light";
  if (settings.override) {
    const mode = settings.override === "dark" ? "Evening" : "Day";
    theme = settings.overrideUntil ? mode + " until " + deadlineClock(settings.overrideUntil, schedule) : "Manual " + mode;
  }
  return theme + " · " + (Number.isInteger(applied.strength) ? "Warmth " + applied.strength : "Tint unverified");
}

function report(s){
 showRepair(store.repair);
 if (store.repair) s = { ...s, status:"Check saved settings", problem:s.problem || "Open Desktop Comfort to recover your schedule." };
 const {preset,status,problem,warmthActive,applied,requested}=s;
 const {overrideUntil, pauseUntil} = s.settings;
 clearTimeout(returnTimeout);
 if (overrideUntil) returnTimeout = setTimeout(() => void window.tick(), Math.max(0, overrideUntil - Date.now()));
 const mode = store.repair ? "repair" : appearanceMode(s.settings);
 host.Report(JSON.stringify({timeline:17,preset,status,problem,warmthActive,applied,requested,mode,overrideUntil,pauseUntil,at:new Date()}));
 const deadline = overrideUntil ? deadlineClock(overrideUntil, s.schedule) : "";
 chrome.webview.postMessage([displayStatus(s), mode, pauseUntil || 0, dayLabel(s),
   overrideUntil || 0, deadline, nextChange(s.schedule).time].join("\n"));
 return s;
}
async function request(body){
 if(host.Waiting()){
  const status="Waiting for the previous display controller to exit";
  if(body)throw new Error(status);
  return report({...await engine.get(),status,problem:"Close the previous controller or sign out to finish the switch.",pendingReason:"handoff"});
 }
 return report(await (body?engine.set(body):engine.get()));}
// A native deadline and the page timer can fire during the same fade.
let ticking;
window.tick = () => ticking ??= tick().finally(() => { ticking = null; });
async function tick() {
  if(onScreen && host.Previewing())return;
  stopDemo();
  if(!host.Waiting()){
    const settings=state?.settings;
    if(!store.repair && settings?.enabled && !settings.override && settings.amplifier && !settings.peakTime &&
       !scrubbing && !busy && !dirtySchedule){
      historyFor(scheduleFor(settings), () => host.RecentlyActive());
    }
    await engine.tick();
  }
  await refresh();
}
window.choose = mode => apply({action:"choose", mode});
function showError(message) {
  $("comfort-recovery").hidden = false;
  $("recovery-message").textContent = message;
}

async function refresh() {
  if (onScreen) return;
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

let applying, interruptFade = false;
function apply(body) {
  if (store.repair) return;
  // Tray commands can arrive while Windows is still easing back to Automatic.
  const pending = applying || ticking;
  if (pending) {
    if (adjusting && (body.action === "pauseTint" || body.action === "off" || body.action === "light" ||
        (body.action === "choose" && ["off", "light"].includes(body.mode)))) interruptFade = true;
    return pending.then(() => apply(body));
  }
  applying = applyChange(body).finally(() => { applying = null; });
  return applying;
}

async function applyChange(body) {
  stopDemo();
  if (busy || uncertain) return;
  busy = true;
  refreshGeneration++;
  controls();
  $("comfort-feedback").textContent = body.action === "strength" ? "Saving warmth..." : "Applying...";
  try {
    const result = await request(body);
    if (result.saved) fileStatus.textContent = "";
    if (body.action === "save" && result.saved) {
      savedSchedule = JSON.stringify(body);
      dirtySchedule = JSON.stringify(scheduleInput()) !== savedSchedule;
    }
    if (body.action === "strength" && pendingStrength === null && warmth === body.strength && boost === body.amplifier) strengthDirty = false;
    if (!result.ok) {
      pendingStrength = null;
      strengthDirty = false;
    }
    render(result);
    $("comfort-feedback").textContent = result.ok ? (body.action === "save" ? "Saved" : "") : result.message;
    if (!result.ok) {
      showError(result.message || "This change could not be verified.");
    }
    return result;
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
      void apply({ action: "strength", ...value });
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
  pendingStrength = {strength:value,amplifier:boost};
  if (!busy && !uncertain) {
    pendingStrength = null;
    void apply({ action: "strength", strength:value, amplifier:boost });
  }
}

window.addEventListener("pointerup", () => { if (dragging) { dragging = false; submitWarmth(); } });
window.addEventListener("pointercancel", () => { if (dragging) { dragging = false; submitWarmth(); } });
for (const slider of [strength, amplifier]) {
  slider.addEventListener("pointerdown", () => { dragging = true; clearTimeout(settleTimer); });
  slider.addEventListener("input", () => {
    warmth = strength.valueAsNumber; boost = amplifier.valueAsNumber;
    if (scrubbing) setPlayback(false,true);
    strengthDirty = true;
    controls();
    preview();
    $("warmth-state").textContent = "Saving…";
    clearTimeout(settleTimer);
    if (!dragging) settleTimer = setTimeout(submitWarmth, 167);
  });
  slider.addEventListener("blur", () => { if (strengthDirty && !dragging) submitWarmth(); });
}
$("discard-schedule").onclick = () => {
  dirtySchedule = false;
  wake.setCustomValidity("");
  evening.setCustomValidity("");
  $("comfort-feedback").textContent = "";
  render(state);
};
function editSchedule() {
  dirtySchedule = JSON.stringify(scheduleInput()) !== savedSchedule;
  fileStatus.textContent = "";
  if (!busy) $("comfort-feedback").textContent = "";
  wake.setCustomValidity(""); evening.setCustomValidity(""); controls(); timeline();
}
for (const input of [day, evening, ...scheduleFields]) input.addEventListener("input", editSchedule);
function syncPlayback() {
  cancelAnimationFrame(playbackFrame);
  if (!playing || document.hidden) return;
  // Keep the day near 22 seconds at any refresh rate. Yield at the peak
  // even when the browser coalesces several frames.
  const minutesPerMs = 1 / 15;
  let last = performance.now();
  function frame(now) {
    if (!playing || document.hidden) return;
    const due = Math.floor((now - last) * minutesPerMs);
    if (due > 0) {
      const cursor = axis.at(scrub.valueAsNumber);
      const next = advancePreview({...timelineSchedule,secondHour:cursor.secondHour}, cursor.minute, due, prefs);
      elapsed += next.minute - cursor.minute;
      if (elapsed >= 1440) { setPlayback(false,true); return; }
      last = next.hit ? now + 600 : last + next.step / minutesPerMs;
      if (next.minute >= 1440) {
        previewDate++;
        timeline({minute:next.minute % 1440,secondHour:next.secondHour});
      } else {
        scrub.value = axis.position(next.minute,next.secondHour);
        renderTimelineMinute();
      }
    }
    playbackFrame = requestAnimationFrame(frame);
  }
  playbackFrame = requestAnimationFrame(frame);
}
function setPlayback(enabled,now=false,desired) {
  playing=enabled;
  if(now){stopDemo();elapsed=0;previewDate=null;}
  else if (previewDate === null) {
    previewDate=timelineSchedule.date;
  }
  autoplay.textContent=enabled?"Ⅱ Pause":elapsed?"▶ Resume":"▶ Play day";
  autoplay.setAttribute("aria-pressed",String(enabled));
  scrubbing=!now;
  controls();preview(desired);syncPlayback();
}
function seek(desired) {
  previewDate ??= timelineSchedule.date;
  elapsed = 0;
  setPlayback(false,false,desired);
}
const jumpDialog = $("jump"), jumpDate = $("jump-date"), jumpTime = $("jump-time");
const jumpPass = $("jump-pass");
function checkJump() {
  const date = jumpDate.valueAsNumber / 86400000;
  const minute = jumpTime.valueAsNumber / 60000;
  const note = $("jump-note");
  note.textContent = "";
  $("jump-fold").hidden = true;
  $("jump-go").disabled = true;
  if (!jumpDate.validity.valid || !jumpTime.validity.valid) return;
  const s = scheduleFor(prefs,new Date(),date);
  const day = previewAxis(s,prefs);
  if (!day.length) {
    note.textContent = "This date was skipped in the selected time zone.";
    return;
  }
  const index = day.position(minute);
  const actual = day.at(index);
  if (index >= day.length) {
    note.textContent = "This time falls after the clock change into the next day.";
    return;
  }
  if (actual.minute !== minute) note.textContent = "Clocks skip this time. Preview starts at " + minuteClock(actual.minute) + ".";
  $("jump-fold").hidden = !actual.repeated;
  $("jump-go").disabled = false;
  return {date,minute:actual.minute,secondHour:actual.repeated && jumpPass.value==="second"};
}
$("jump-open").onclick = () => {
  if (playing) setPlayback(false);
  const cursor = axis.at(scrub.valueAsNumber);
  jumpDate.valueAsNumber = timelineSchedule.date * 86400000;
  jumpTime.value = minuteClock(cursor.minute);
  jumpPass.value = cursor.secondHour ? "second" : "first";
  $("jump-zone").textContent = timelineSchedule.zone.replaceAll("_"," ");
  checkJump();
  jumpDialog.showModal();
};
$("jump-form").oninput = checkJump;
$("jump-form").onsubmit = e => {
  e.preventDefault();
  const target = checkJump();
  if (!target) return;
  jumpDialog.close();
  previewDate = target.date;
  seek(target);
  scrub.focus({preventScroll:true});
};
$("jump-cancel").onclick = () => jumpDialog.close();
for (const [id, step] of [["previous-day",-1], ["next-day",1]]) {
  $(id).onclick = () => {
    previewDate = timelineSchedule.date + step;
    seek();
  };
}
useWarmth.onclick = () => {
  setPlayback(false, true);
  void apply({ action: state.settings.override === "dark" ? "resume" : "dark" });
};
restoreWarmth.onclick = () => {
  setPlayback(false, true);
  void apply({ action: state.canUndo ? "undoDefaults" : "defaults" });
};
autoplay.addEventListener("click",()=>setPlayback(!playing));
scrub.addEventListener("input", () => seek());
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
  if (event.currentTarget.reportValidity()) void apply(scheduleInput());
});
$("comfort-enabled").addEventListener("change", () => void apply({ action: $("comfort-enabled").checked ? "enable" : "off" }));
modes.forEach((input) => input.addEventListener("change", () => { preview(); void apply({ action: input.value }); }));
$("comfort-refresh").addEventListener("click", () => void window.tick());
document.addEventListener("visibilitychange", () => {
  syncPlayback();
  if (!document.hidden) void window.tick(); else { setPlayback(false,true); clearTimeout(minuteTimer); }
});
window.addEventListener("pagehide", () => cancelAnimationFrame(playbackFrame));
window.addEventListener("pageshow", (event) => { if (event.persisted) { syncPlayback(); void window.tick(); } });
void window.tick();
