import assert from "node:assert/strict";
import { test } from "node:test";


import { comfortDefaults, normalizeComfortSettings, desktopComfortPreset, comfortSettingsForAction, createComfortController, createSettingsStore, scheduleCopy, reviewSchedule } from "./web/controller.js";
import { previewAxis, advancePreview, nextDayStart, nextChange, nextComfortChange, scheduleFor, clockMinutes, scheduledLight, warmthAt, peakMinute, nightHistory } from "./web/comfort-model.js";

test("timeline warmth ramps to the saved evening strength and returns to neutral", () => {
  const schedule = { day: "08:00", evening: "20:00" };
  const at = (time) => scheduledLight(schedule, clockMinutes(time), {strength:500}).strength;
  assert.deepEqual(["12:00", "20:00", "20:30", "21:00", "00:00", "07:30", "08:00"].map(at),
    [0, 0, 250, 500, 500, 250, 0]);
  const shortNight = { day: "00:15", evening: "23:45" };
  assert.deepEqual([1430, 0, 10, 15].map((minute) => scheduledLight(shortNight, minute, {strength:85}).strength),
    [22, 85, 22, 0]);
});

test("solar schedule uses selected zone, seasonal daylight, offsets and polar fallback", () => {
  const s = { ...comfortDefaults, enabled: true, zone: "America/Los_Angeles", scheduleMode: "solar", latitude: 34.05, longitude: -118.24, dayOffset: 0, eveningOffset: 0 };
  const summer = new Date("2026-06-21T19:00:00Z"), winter = new Date("2026-12-21T20:00:00Z");
  const june = scheduleFor(s, summer), december = scheduleFor(s, winter);
  assert.equal(june.minute, 720);
  assert.equal(december.minute, 720);
  assert.ok(clockMinutes(june.day) < 370 && clockMinutes(june.evening) > 1190);
  assert.ok(clockMinutes(december.evening) < 1030);
  assert.equal(clockMinutes(scheduleFor({ ...s, dayOffset: 30 }, summer).day), clockMinutes(june.day) + 30);
  assert.equal(scheduleFor({ ...s, latitude: 89 }, summer).fallback, true);
  assert.equal(desktopComfortPreset(s, summer), "light");
  assert.equal(desktopComfortPreset({ ...s, override: "dark" }, summer), "dark");
  for (const invalid of [{ zone: "Invalid/Zone" }, { latitude: 91 }, { eveningOffset: 121 }]) {
    assert.throws(() => comfortSettingsForAction(s, { action: "save", day: s.day, evening: s.evening, schedule: { ...s, ...invalid } }));
  }
});

const at = (h, m = 0) => new Date(2026, 10, 12, h, m);
function fixture(settings = {}) {
  let stored = { ...comfortDefaults, ...settings }, warm = { active: false, strength: null };
  const calls = [], audits = [];
  const deps = {
    now: () => at(21), read: async () => stored, write: async (value) => { stored = value; },
    capture: async () => ({ foreground: { pid: 42 }, game: { detected: false } }),
    warmth: () => warm,
    setWarmth: async (strength) => { calls.push(["warmth", strength]); warm = { active: strength > 0, strength }; },
    setTheme: async (theme) => { calls.push(["theme", theme]); }, audit: async (entry) => audits.push(entry)
  };
  return { deps, calls, audits, controller: createComfortController(deps), settings: () => stored };
}

test("Automatic rechecks the schedule after desktop detection crosses a boundary", async () => {
  for (const [before, after, theme] of [[at(6, 59), at(7), "light"], [at(19, 59), at(20), "dark"]]) {
    const f = fixture({ enabled: true, override: "dark", strength: 150 });
    let time = before;
    f.deps.now = () => time;
    f.deps.capture = async () => {
      time = after;
      return { foreground: { pid: 42 }, game: { detected: false } };
    };
    const controller = createComfortController(f.deps);
    const result = await controller.set({ action: "resume" });
    assert.equal(result.applied.theme, theme);
    assert.equal(result.applied.strength, 0);
    assert.deepEqual(f.calls.filter(([op]) => op === "theme"), [["theme", theme]]);
  }
});

test("opt-in default and complete warmth bounds at the action boundary", () => {
  assert.equal(normalizeComfortSettings(null).enabled, false);
  assert.equal(comfortDefaults.strength, 85);
  for (const value of [0, 70, 85, 100, 150, 300, 500]) assert.equal(comfortSettingsForAction(comfortDefaults, { action: "strength", strength: value }).strength, value);
  for (const value of [-1, 501, 1.1, "85", null, NaN, Infinity]) {
    assert.throws(() => comfortSettingsForAction(comfortDefaults, { action: "strength", strength: value }));
    assert.throws(() => comfortSettingsForAction(comfortDefaults, { action: "save", day: "07:00", evening: "20:00", strength: value }));
  }
  assert.throws(() => comfortSettingsForAction(comfortDefaults, { action: "save", day: "07:00", evening: "07:00" }));
  assert.throws(() => comfortSettingsForAction(comfortDefaults, { action: "save", day: "25:00", evening: "20:00" }));
  assert.throws(() => comfortSettingsForAction(comfortDefaults, { action: "dark" }));
});

test("schedule and midnight boundaries, manual persistence, and next change", () => {
  const s = { ...comfortDefaults, enabled: true };
  for (const [hour, minute, expected] of [[6, 59, "dark"], [7, 0, "light"], [19, 59, "light"], [20, 0, "dark"], [0, 0, "dark"]]) {
    assert.equal(desktopComfortPreset(s, at(hour, minute)), expected);
  }
  assert.equal(desktopComfortPreset({ ...s, day: "20:00", evening: "07:00" }, at(0)), "light");
  assert.equal(desktopComfortPreset({ ...s, override: "light" }, at(22)), "light");
  assert.match(nextComfortChange(s, at(21)), /Day tomorrow/);
  assert.match(nextComfortChange(s, at(7)), /Evening at/);
  assert.match(nextComfortChange({ ...s, override: "dark" }, at(7)), /Paused/);
});

test("warmth and schedule saves never enable a disabled integration or touch Windows", async () => {
  const f = fixture();
  assert.equal((await f.controller.set({ action: "strength", strength: 100 })).ok, true);
  await f.controller.set({ action: "save", day: "08:00", evening: "21:00" });
  assert.equal(f.settings().enabled, false);
  assert.equal(f.settings().strength, 100);
  assert.deepEqual(f.calls, []);
});

test("one tray choice from Off applies only the requested theme and warmth", async () => {
  for (const [mode, time, expected] of [
    ["light", at(4,45), [["warmth",0],["theme","light"]]],
    ["dark", at(12), [["theme","dark"],["warmth",500]]],
    ["resume", at(4,45), [["theme","dark"],["warmth",500]]]
  ]) {
    const f = fixture({ strength:100, amplifier:400, fade:"smart", morningFade:"smart", peakTime:"04:45" });
    const writes = [], save = f.deps.write;
    f.deps.write = s => { writes.push(s.override); return save(s); };
    f.deps.now = () => time;
    const app = createComfortController(f.deps);
    const result = await app.set({ action:"choose", mode });
    assert.equal(result.ok, true);
    assert.deepEqual(writes, [mode === "resume" ? null : mode]);
    assert.deepEqual(f.calls, expected);
    assert.equal(result.settings.peakTime, "04:45");
    await app.tick();
    assert.deepEqual(f.calls, expected);
  }
});

test("reselecting any checked tray mode preserves pauses, timers and the settings backup", async () => {
  for (const mode of ["off","light","dark","resume"]) {
    const f = fixture();
    const command = { action:"choose", mode };
    if (mode !== "off") {
      await f.controller.set(command);
      if (mode !== "resume") await f.controller.set({action:"returnTimer",duration:60});
      await f.controller.set({action:"pauseTint",duration:15});
    }
    const before = f.settings();
    f.calls.length = 0;
    const result = await f.controller.set(command);
    assert.equal(result.ok, true);
    assert.equal(result.saved, false);
    assert.equal(f.settings(), before);
    assert.deepEqual(f.calls, []);
  }
});

test("invalid tray modes and save failures cannot turn on the display", async () => {
  const f = fixture();
  for (const mode of [undefined,"save","enable","off ",null,42]) {
    assert.equal((await f.controller.set({action:"choose",mode})).ok, false);
  }
  f.deps.write = async () => { throw new Error("Storage unavailable"); };
  const failed = await f.controller.set({action:"choose", mode:"light"});
  assert.equal(failed.saved, false);
  assert.match(failed.message, /Storage/);
  assert.equal(f.settings().enabled, false);
  assert.deepEqual(f.calls, []);
});

test("a deferred tray choice resumes in that mode without applying Automatic", async () => {
  const f = fixture({strength:100, amplifier:400});
  f.deps.capture = async () => ({foreground:{}});
  const pending = await f.controller.set({action:"choose", mode:"light"});
  assert.equal(pending.pendingReason,"desktop-unavailable");
  assert.deepEqual(f.calls, []);
  await f.controller.tick({foreground:{pid:1}});
  assert.deepEqual(f.calls,[["warmth",0],["theme","light"]]);
});

test("an interrupted fade never confirms or logs a target the screen did not reach", async () => {
  for (const [hour, mode] of [[4,"light"],[12,"dark"]]) {
    const f = fixture({enabled:true, override:mode, overrideUntil:+at(hour,1), strength:100, amplifier:400});
    let time = at(hour);
    f.deps.now = () => time;
    const app = createComfortController(f.deps);
    await app.tick();
    const warm = f.deps.setWarmth;
    f.deps.setWarmth = async () => { await warm(60); return false; };
    time = at(hour,2);
    await app.tick();
    const state = await app.get();
    assert.equal(state.pendingReason,"applying");
    assert.equal(state.applied.strength,60);
    assert.equal(f.audits.length,1);
    f.deps.setWarmth = warm;
    const off = await app.set({action:"choose", mode:"off"});
    assert.equal(off.applied.strength,0);
    assert.equal(off.applied.theme,null);
    assert.equal(off.pendingReason,null);
  }
});

test("schedule copies opt in to solar location and never carry activity, timers or active modes", () => {
  const active = {...comfortDefaults, enabled:true, override:"dark", pauseUntil:Date.now()+30000,
    overrideUntil:Date.now()+45000, history:[223], zone:"Europe/Berlin", scheduleMode:"solar",
    latitude:52.5, longitude:13.4, dayOffset:15, eveningOffset:-25, strength:100, amplifier:400,
    peakTime:"04:45", fade:"smart", morningFade:"smart", warmthDefaults:{strength:90,amplifier:70}};
  for (const location of [false,true]) {
    const copy = scheduleCopy(active,location);
    assert.deepEqual([copy.zone,copy.latitude,copy.longitude,copy.dayOffset,copy.eveningOffset,copy.scheduleMode],
      location ? ["Europe/Berlin",52.5,13.4,15,-25,"solar"] : [null,null,null,0,0,"fixed"]);
    assert.equal(copy.enabled,false);
    assert.equal(copy.override,null);
    assert.ok(!("history" in copy || "pauseUntil" in copy || "overrideUntil" in copy));
    assert.equal(copy.peakTime,active.peakTime);
    assert.deepEqual(copy.warmthDefaults,active.warmthDefaults);
    assert.equal(warmthAt(copy,285,copy).strength,500);
    assert.deepEqual(reviewSchedule(JSON.stringify(copy),{}),copy);
  }
  assert.equal(active.override,"dark");
});

test("normal restore keeps local defaults unless explicitly replaced and releases the tint", async () => {
  const saved = {strength:100,amplifier:400};
  const f = fixture({enabled:true,override:"dark",strength:100,warmthDefaults:saved,
    latitude:50,longitude:3,dayOffset:10,eveningOffset:-5});
  await f.controller.tick();
  const base = (await f.controller.get()).settings;
  const next = { ...comfortDefaults, enabled:true, override:"dark", strength:75, amplifier:120,
    warmthDefaults:{strength:78,amplifier:13}, fade:"smart", morningFade:15, peakTime:"05:21" };
  const text = JSON.stringify(next);
  const preview = reviewSchedule(text,base);
  assert.deepEqual(preview.warmthDefaults,saved);
  assert.deepEqual(reviewSchedule(text,base,true).warmthDefaults,next.warmthDefaults);
  assert.deepEqual([preview.latitude,preview.longitude,preview.dayOffset,preview.eveningOffset],[50,3,10,-5]);
  assert.equal(f.settings().enabled,true);
  const result = await f.controller.set({action:"import",before:JSON.stringify(base),text});
  assert.equal(result.ok,true,result.message);
  assert.ok(result.saved);
  assert.deepEqual(result.settings,preview);
  assert.equal(result.settings.enabled,false);
  assert.equal(result.settings.override,null);
  assert.deepEqual(f.calls.slice(-2),[["warmth",0],["theme",null]]);
  assert.equal(result.canUndo,false);
});

test("stale reviews, malformed copies and failed writes never call the display", async () => {
  const f = fixture();
  const before = JSON.stringify((await f.controller.get()).settings);
  const text = JSON.stringify({...comfortDefaults,amplifier:150});
  const original = f.settings();
  for (const action of [{before:"{}",text},{before,text:"{}"},{before,text:'{"strength":100}'}]) {
    const result = await f.controller.set({action:"import",...action});
    assert.ok(!result.ok && !result.saved);
    assert.equal(f.settings(),original);
  }
  const failing = createComfortController({...f.deps,write:()=>{throw new Error("no room");}});
  assert.equal((await failing.set({action:"import",before,text})).saved,false);
  const dropped = createComfortController({...f.deps,write:()=>{}});
  const missing = await dropped.set({action:"import",before,text});
  assert.ok(!missing.ok);
  assert.match(missing.problem,/verify/);
  assert.deepEqual(f.calls,[]);
});

test("restoring into a disabled installation never touches the theme or tint", async () => {
  const f = fixture();
  const before = JSON.stringify((await f.controller.get()).settings);
  const text = JSON.stringify({...comfortDefaults,enabled:true,override:"dark",strength:100,amplifier:400});
  const result = await f.controller.set({action:"import",before,text});
  assert.ok(result.ok && result.saved);
  assert.equal(result.settings.enabled,false);
  assert.equal(result.settings.amplifier,400);
  assert.deepEqual(f.calls,[]);
});

test("a rejected second backup clears the first pending choice", () => {
  const store = createSettingsStore({Read:()=>"{",Save:()=>assert.fail("unexpected write")});
  store.read();
  store.select(JSON.stringify(comfortDefaults));
  store.begin();
  assert.throws(()=>store.select("invalid"));
  assert.throws(()=>store.recover());
});

test("a fresh start supports cancel, and a lost file offers the last working session", () => {
  let file = "{}";
  const store = createSettingsStore({Read:()=>file, Save:value=>{file=value;}});
  assert.equal(store.read(),null);
  assert.ok(store.fresh);
  store.begin();
  assert.throws(()=>store.select("{}"));
  store.select(JSON.stringify({...comfortDefaults,strength:250}));
  assert.deepEqual([store.repair.settings.strength,store.repair.settings.amplifier],[100,150]);
  store.cancel();
  assert.equal(store.repair,null);
  store.write(comfortDefaults);
  assert.equal(store.read().enabled,false);
  file = "{}";
  assert.equal(store.read(),null);
  assert.equal(store.repair.source,"session");
  assert.equal(store.repair.settings.enabled,false);
  store.recover();
  assert.equal(store.read().strength,85);
});

test("recovery is explicit, restores personal settings while off and never applies previous timers", async () => {
  const defaults = {strength:100, amplifier:400};
  const backup = JSON.stringify({...comfortDefaults, enabled:true, strength:100, amplifier:400, warmthDefaults:defaults,
    zone:"America/Los_Angeles", scheduleMode:"solar", latitude:34, longitude:-118, peakTime:"04:45",
    fade:"smart", morningFade:"smart", override:"dark", overrideUntil:Date.now()+600000, pauseUntil:Date.now()+900000});
  let file = "{", restores = 0;
  const store = createSettingsStore({Read:()=>file, Save:s=>{file=s; restores++;}});
  const f = fixture();
  const app = createComfortController({...f.deps, read:store.read, write:store.write});
  await app.tick();
  assert.throws(()=>store.recover());
  store.select(backup);
  assert.equal(store.repair.source,"file");
  assert.equal((await app.set({action:"choose",mode:"dark"})).ok,false);
  assert.equal(file,"{");
  assert.equal(restores,0);
  store.recover();
  assert.throws(()=>store.recover());
  assert.equal(restores,1);
  const restored = store.read();
  assert.equal(restored.enabled,false);
  assert.equal(restored.override,null);
  assert.equal(restored.overrideUntil,undefined);
  assert.equal(restored.pauseUntil,undefined);
  assert.deepEqual(restored.warmthDefaults,defaults);
  assert.deepEqual([restored.amplifier,restored.peakTime,restored.latitude,restored.morningFade],[400,"04:45",34,"smart"]);
  await app.tick();
  assert.deepEqual(f.calls,[]);
});

test("invalid settings and backups never become a normal save", () => {
  const good = {...comfortDefaults,enabled:true};
  for (const raw of ["","{","[]","{ }","null", ...[
    {strength:501}, {day:good.evening}, {amplifier:401}, {zone:"Bad/Zone"}, {override:"invalid"},
    {warmthDefaults:{strength:-1,amplifier:0}}, {scheduleMode:"solar"}, {fade:"smrt"}, {enabled:"yes"}
  ].map(bad=>JSON.stringify({...good,...bad}))]) {
    let restored;
    let file = raw;
    const store = createSettingsStore({Read:()=>file, Save:s=>{file=s;restored=JSON.parse(s);}});
    assert.equal(store.read(),null,raw);
    assert.throws(()=>store.select(raw));
    assert.equal(store.repair.settings,undefined);
    assert.throws(()=>store.write(good));
    store.select();
    store.recover();
    assert.equal(restored.enabled,false);
    assert.equal(restored.strength,comfortDefaults.strength);
  }
});

test("access failure is distinct from corruption and failed recovery remains retryable", () => {
  let locked = true, file = "{";
  const store = createSettingsStore({
    Read:()=>{if(locked)throw new Error("locked");return file;},
    Save:()=>{throw new Error("no space");}
  });
  assert.equal(store.read(),null);
  assert.equal(store.repair.unavailable,true);
  assert.throws(()=>store.recover(),/Check/);
  locked = false;
  store.read();
  store.select(JSON.stringify(comfortDefaults));
  assert.throws(()=>store.recover(),/no space/);
  file = JSON.stringify({...comfortDefaults,strength:37});
  assert.throws(()=>store.recover(),/changed/);
  assert.equal(store.read().strength,37);
  assert.equal(store.repair,null);
});

test("Day stays neutral while an Evening strength is saved", async () => {
  const f = fixture({ enabled: true, override: "light" });
  await f.controller.tick();
  f.calls.length = 0;
  const result = await f.controller.set({ action: "strength", strength: 100 });
  assert.equal(result.applied.theme, "light");
  assert.equal(result.applied.strength, 0);
  assert.equal(result.settings.override, "light");
  assert.deepEqual(f.calls, []);
});

test("manual preset survives saves, resume uses saved schedule, Off restores ownership", async () => {
  const f = fixture({ enabled: true });
  await f.controller.set({ action: "light" });
  await f.controller.set({ action: "save", day: "06:00", evening: "19:00" });
  assert.equal(f.settings().override, "light");
  const resumed = await f.controller.set({ action: "resume" });
  assert.equal(resumed.applied.theme, "dark");
  assert.equal(resumed.applied.strength, 85);
  const off = await f.controller.set({ action: "off" });
  assert.equal(off.settings.enabled, false);
  assert.equal(off.settings.strength, 85);
  assert.equal(off.settings.day, "06:00");
  assert.equal(off.applied.theme, null);
  assert.deepEqual(f.calls.slice(-2), [["warmth", 0], ["theme", null]]);
  assert.equal((await f.controller.set({ action: "enable" })).applied.theme, "dark");
});

test("gameplay still applies comfort; missing desktop defers without claiming success", async () => {
  const f = fixture();
  f.deps.capture = async () => ({ foreground: { pid: 42 }, game: { detected: true } });
  const duringGame = await f.controller.set({ action: "enable" });
  assert.equal(duringGame.pendingReason, null);
  assert.ok(duringGame.applied.theme, "gameplay must not block comfort apply");
  assert.equal(duringGame.applied.strength, duringGame.applied.theme === "dark" ? 85 : 0);
  assert.equal(duringGame.settings.enabled, true);
  assert.ok(f.calls.some((call) => call[0] === "theme"));
  f.calls.length = 0;
  await f.controller.tick({ foreground: {} });
  // Tick with no desktop should not claim a fresh success path when already applied;
  // a first apply with missing desktop still defers.
  const waiting = fixture();
  waiting.deps.capture = async () => ({ foreground: {} });
  const pending = await waiting.controller.set({ action: "enable" });
  assert.equal(pending.pendingReason, "desktop-unavailable");
  assert.equal(pending.applied.verifiedAt, null);
  assert.deepEqual(waiting.calls, []);
  await waiting.controller.tick({ foreground: { pid: 42 } });
  assert.equal((await waiting.controller.get()).applied.strength, 85);
});

test("failed tint retains verified theme but not a false verified warmth", async () => {
  const f = fixture({ enabled: true });
  f.deps.setWarmth = async () => { throw new Error("Another screen filter is active."); };
  const result = await f.controller.set({ action: "dark" });
  assert.equal(result.ok, false);
  assert.equal(result.saved, true);
  assert.equal(result.applied.theme, "dark");
  assert.equal(result.applied.strength, null);
  assert.equal(result.pendingReason, "recovery");
  assert.match(result.problem, /filter/);
  assert.equal(f.audits.at(-1).level, "warn");
});

test("one operation in flight, failures back off and no duplicate effects", async () => {
  const f = fixture();
  let release;
  f.deps.setTheme = () => new Promise((resolve) => { release = resolve; });
  const first = f.controller.set({ action: "enable" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await f.controller.set({ action: "strength", strength: 70 })).ok, false);
  assert.equal(f.settings().strength, 85);
  release();
  await first;
  f.calls.length = 0;
  await f.controller.tick();
  assert.deepEqual(f.calls, []);
  f.deps.setWarmth = async () => { f.calls.push("failed"); throw new Error("Timeout"); };
  await f.controller.set({ action: "strength", strength: 70 });
  await f.controller.tick();
  assert.equal(f.calls.length, 1);
});

test("sampled day, sunset, bedtime and dawn follow one curve", async () => {
  const f=fixture({enabled:true, day:"07:00", evening:"20:00", strength:100, fade:60, morningFade:30,
    sleepEnabled:true,bedtime:"23:00",wake:"06:00",sleepStrength:160});
  let time;
  f.deps.now=()=>time;
  const c=createComfortController(f.deps);
  for (const [h,m,level] of [[19,59,0],[20,0,0],[20,15,16],[20,30,50],[20,45,84],[21,0,100],
    [23,30,130],[0,0,160],[5,45,130],[6,0,100],[6,45,50],[7,0,0]]) {
    time=at(h,m);await c.tick();
    const snap=await c.get();
    assert.equal(snap.applied.strength, level);
    assert.equal(snap.applied.strength,scheduledLight(snap.schedule,h*60+m,snap.settings).strength);
  }
  assert.deepEqual(f.calls.filter(x=>x[0]==="theme").map(x=>x[1]),["light","dark","light"]);
});
test("instant fades, separate daytime tint and invalid bedtime",()=>{
  const s={day:"08:00",evening:"18:00"};
  const p={...s,fade:0,morningFade:0,dayStrength:20,strength:120};
  assert.equal(scheduledLight(s,1080,p).strength,120);
  assert.equal(scheduledLight(s,480,p).strength,20);
  for(const bad of [{fade:NaN},{sleepStrength:501},{bedtime:"23:00",wake:"23:00",sleepEnabled:true}])
    assert.throws(()=>comfortSettingsForAction(p,{action:"save",...s,schedule:{scheduleMode:"fixed",zone:"UTC",dayOffset:0,eveningOffset:0,...bad}}));
});
test("elapsed transition on resume and manual override precedence",async()=>{
  const f=fixture({enabled:true, strength:100, zone:"UTC"});
  let time=new Date("2026-12-31T18:00Z");
  f.deps.now=()=>time;
  const c=createComfortController(f.deps);
  await c.tick();time=new Date("2026-12-31T20:30Z");await c.tick();
  assert.equal((await c.get()).applied.strength,50);
  assert.equal((await c.set({action:"dark"})).applied.strength,100);
  assert.equal((await c.set({action:"light"})).applied.strength,0);
  assert.equal((await c.set({action:"resume"})).applied.strength,50);
});

test("seasonal clock changes keep a stable overnight tint outside the fades",()=>{
  const prefs={zone:"America/Los_Angeles",day:"07:00",evening:"20:00",strength:100,
    scheduleMode:"solar",latitude:34.05,longitude:-118.24,
    sleepEnabled:true,bedtime:"23:00",wake:"06:30",sleepStrength:135};
  for(const instant of ["2026-03-08T09:59Z","2026-03-08T10:00Z","2026-11-01T08:59Z","2026-11-01T09:00Z","2028-02-29T09:00Z"]){
    const s=scheduleFor(prefs,new Date(instant));
    assert.deepEqual(scheduledLight(s,s.minute,prefs),{theme:"dark",phase:"Bedtime",strength:135});
  }
});
test("bedtime tint can outlast the dark theme without shifting sunrise",()=>{
  const prefs={day:"06:00",evening:"20:00",strength:90,sleepEnabled:true,
    bedtime:"22:00",wake:"08:00",sleepStrength:120,morningFade:60};
  assert.deepEqual(scheduledLight(prefs,360,prefs),{theme:"light",strength:120,phase:"Bedtime"});
  assert.equal(scheduledLight(prefs,450,prefs).strength,60);
  assert.equal(scheduledLight(prefs,480,prefs).strength,0);
});

test("a fresh computer starts off without a transferred location", () => {
  const initial = normalizeComfortSettings({});
  assert.equal(initial.enabled, false);
  assert.equal(initial.override, null);
  assert.equal(initial.latitude ?? null, null);
  assert.equal(initial.longitude ?? null, null);
  assert.equal(desktopComfortPreset(initial), null);
  const saved = comfortSettingsForAction(initial, {action:"strength", strength:90});
  assert.equal(saved.enabled, false);
  assert.equal(saved.strength, 90);
});


test("the smaller bar stays behind on each scale and only peaks for the selected minute", () => {
  const s = {day:"07:30", evening:"18:20"};
  const p = {strength:100, amplifier:400, peakTime:"03:15"};
  let last = 0;
  for (let n=0; n<1440; n++) {
    const m=(1100+n)%1440;
    const sample=warmthAt(s,m,p);
    assert.equal(sample.strength, sample.base + sample.amplifier);
    assert.ok(sample.strength>=0 && sample.strength<=500);
    if (m===195) assert.equal(sample.amplifier,400);
    else if (sample.base) assert.ok(sample.amplifier/400 < sample.base/100);
    else assert.equal(sample.amplifier,0);
    if(n<=535)assert.ok(sample.amplifier>=last);
    else assert.ok(sample.amplifier<=last);
    last=sample.amplifier;
  }
  assert.equal(warmthAt(s,195.9,p).strength,500);
  assert.equal(warmthAt(s,450,p).strength,0);
  assert.equal(warmthAt(s,195,{...p,strength:45}).amplifier,180);
  assert.equal(warmthAt(s,195,{...p,strength:0}).strength,0);
});

test("adaptive timing uses completed nights, respects the date and ignores one late outlier", () => {
  let data;
  const s = {day:"07:30",evening:"17:42",zone:"UTC"};
  for(const [date,minute] of [[1,1063],[1,1200],[2,70],[3,310],[4,80]]) {
    const a=nightHistory({...s,date,minute},data,true);
    assert.equal(a.peak,null);
    data=a.history;
  }
  const next={...s,date:4,minute:1200};
  assert.equal(data.rows.length,3);
  const peak=nightHistory(next,data).peak;
  assert.equal(peak,"01:15");
  assert.equal(peakMinute(s,{learnedPeak:peak}),75);
  assert.equal(peakMinute(s,{learnedPeak:peak,peakTime:"02:00"}),120);
  assert.equal(nightHistory({...next,zone:"Asia/Tokyo"},data).peak,null);
  assert.equal(nightHistory({...next,date:20},data).peak,null);
  assert.deepEqual(nightHistory(next,{rows:["bad"]}).history.rows,[]);
});

test("last activity advances in storage across midnight without changing the saved snapshot", () => {
  const s = {zone:"UTC", day:"07:00", evening:"18:00", date:10};
  const saved = nightHistory({...s, minute:1262}, null, true).history;
  Object.freeze(saved.rows[0]);
  const later = nightHistory({...s, minute:1419}, saved, true);
  assert.deepEqual(saved.rows, [[10,1260]]);
  assert.deepEqual(later.history.rows, [[10,1410]]);
  const past = {...s, date:11, minute:87};
  const next = nightHistory(past, later.history, true);
  assert.deepEqual(next.history.rows, [[10,75]]);
  assert.equal(next.count, 0);
  for (const minute of [25,75,89])
    assert.deepEqual(nightHistory({...past, minute}, next.history, true).history, next.history);
  assert.deepEqual(nightHistory({...past, minute:420}, next.history, true).completed, [[10,75]]);
});

test("paused history still informs the peak, and clearing stays empty while paused", () => {
  const s = {zone:"UTC", day:"07:00", evening:"18:00", date:10, minute:1280};
  const saved = {zone:"UTC", rows:[[7,1365],[8,90],[9,75]], paused:true};
  const paused = nightHistory(s, saved, true);
  assert.deepEqual(paused.history, saved);
  assert.equal(paused.peak,"01:15");
  const empty = {...saved, rows:[]};
  assert.deepEqual(nightHistory(s, empty, true).history, empty);
  assert.equal(nightHistory({...s,zone:"Europe/Paris"}, saved, true).history.paused,true);
  const resumed = nightHistory(s, {...saved, paused:false}, true);
  assert.equal(resumed.history.rows.length,4);
  assert.deepEqual(resumed.completed,saved.rows);
});

test("one vote per night, never from a future or expired date", () => {
  const s = {zone:"UTC",day:"07:00",evening:"18:00",date:20,minute:68};
  const rows = [[4,15],[5,0],[6,45],[7,60],[7,90],[8,105],[19,15],[20,15],null,[9,-1],[10,1440]];
  const result = nightHistory(s, {zone:s.zone, rows});
  assert.deepEqual(result.completed, [[6,45],[7,90],[8,105]]);
  assert.equal(result.peak,"01:30");
  const full = Array.from({length:20}, (_,i)=>[i,15]);
  const last = nightHistory(s, {zone:s.zone,rows:full},true);
  assert.equal(last.history.rows.length, 14);
  assert.equal(last.count,13);
  assert.equal(nightHistory({...s,minute:420},last.history).count,14);
});

test("night shifts count only after day starts and ignore repeated clock hours", () => {
  const s = {zone:"UTC",day:"15:00",evening:"04:00",date:20,minute:485};
  const current = nightHistory(s, null, true);
  assert.deepEqual(current.history.rows,[[20,480]]);
  assert.equal(current.count,0);
  assert.equal(nightHistory({...s,minute:900},current.history).count,1);
  const p = {zone:"America/Los_Angeles",day:"07:00",evening:"19:00"};
  const first = scheduleFor(p,new Date("2026-11-01T08:48Z"));
  const second = scheduleFor(p,new Date("2026-11-01T09:05Z"));
  const saved = nightHistory(first,null,true).history;
  assert.deepEqual(nightHistory(second,saved,true).history,saved);
});

test("legacy totals split without a jump to maximum at dusk", async () => {
  const s={...comfortDefaults,enabled:true,strength:500,zone:"UTC"};
  const old=normalizeComfortSettings(s);
  assert.deepEqual([old.strength,old.amplifier],[100,400]);
  const f=fixture({...s,peakTime:"02:20"});
  let now=new Date("2026-06-11T02:20:15Z");
  f.deps.now=()=>now;
  const controller=createComfortController(f.deps);
  await controller.tick();
  assert.equal((await controller.get()).applied.strength,500);
  now=new Date("2026-06-11T20:30:00Z");
  await controller.tick();
  const status=await controller.get();
  assert.equal(status.applied.strength,warmthAt(status.schedule,1230,status.settings).strength);
  assert.ok(status.applied.strength<100);
  assert.throws(()=>comfortSettingsForAction(old,{action:"strength",strength:100,amplifier:401}));
  assert.throws(()=>comfortSettingsForAction(old,{action:"save",day:s.day,evening:s.evening,
    schedule:{zone:"UTC",peakTime:"25:10",scheduleMode:"fixed",dayOffset:0,eveningOffset:0}}));
});

test("Smart keeps building from dusk to the selected peak, including across midnight", () => {
  const s = { day:"07:10", evening:"17:20" };
  const p = { fade:"smart", peakTime:"03:40", strength:100, amplifier:400 };
  let last = { base:0, amplifier:0, strength:0 };
  for (let elapsed = 0; elapsed <= 620; elapsed++) {
    const minute = (1040 + elapsed) % 1440;
    const sample = warmthAt(s, minute, p);
    assert.ok(sample.base >= last.base && sample.base - last.base < 1, "minute " + minute);
    assert.ok(sample.amplifier >= last.amplifier);
    assert.ok(sample.strength >= last.strength && sample.strength - last.strength <= 3);
    assert.equal(sample.strength, Math.round(sample.base + sample.amplifier));
    if (elapsed < 620 && sample.base) {
      assert.ok(sample.base < 100 && sample.amplifier / 4 < sample.base);
    }
    last = sample;
  }
  assert.equal(last.strength, 500);
  const [early, middle, late] = [1100, 1320, 60].map(m => warmthAt(s,m,p).base);
  assert.ok(early > 10 && early < 40 && early < middle && middle < late && late < 100);
  assert.equal(warmthAt(s,1100,{...p,fade:60}).base,100);
  assert.equal(warmthAt(s,430,p).strength,0);
});

test("Smart adapts to the night without an amplifier and honors bedtime and short nights", () => {
  const s = { day:"05:30", evening:"19:00" };
  const p = { fade:"smart", dayStrength:10, strength:80, learnedPeak:"01:30" };
  assert.equal(warmthAt(s,1140,p).base,10);
  assert.equal(warmthAt(s,90,p).base,80);
  assert.ok(warmthAt(s,1320,p).base < warmthAt(s,1320,{...p,learnedPeak:"22:30"}).base);
  assert.equal(warmthAt(s,90,{...p,sleepEnabled:true,bedtime:"22:00",wake:"05:30",sleepStrength:110}).strength,110);
  const short = { evening:"23:50",day:"00:10" };
  assert.deepEqual([1430,1435,0,5,10].map(m=>warmthAt(short,m,p).strength),[10,45,80,45,10]);
});

test("Smart persists and matches the scheduler, manual mode and a fresh profile", async () => {
  assert.equal(normalizeComfortSettings({}).fade,"smart");
  assert.equal(normalizeComfortSettings({...comfortDefaults,fade:30}).fade,30);
  const f=fixture({enabled:true,zone:"UTC",strength:90});
  let date=new Date("2026-06-11T20:30:00Z");
  f.deps.now=()=>date;
  f.deps.learnedPeak=()=>"01:00";
  const ctl=createComfortController(f.deps);
  const saved=await ctl.set({action:"save",day:"06:00",evening:"20:00",
    schedule:{scheduleMode:"fixed",dayOffset:0,eveningOffset:0,zone:"UTC",fade:"smart"}});
  assert.equal(saved.saved,true);
  assert.equal(saved.settings.fade,"smart");
  const settings={...saved.settings,learnedPeak:"01:00"};
  assert.equal(saved.applied.strength,warmthAt(saved.schedule,1230,settings).strength);
  date=new Date("2026-06-12T00:08:15Z");
  await ctl.tick();
  const target=warmthAt(saved.schedule,8.25,settings).strength;
  assert.equal((await ctl.get()).applied.strength,target);
  assert.equal((await ctl.set({action:"dark"})).applied.strength,90);
  assert.equal((await ctl.set({action:"resume"})).applied.strength,target);
  assert.equal((await ctl.set({action:"off"})).applied.strength,0);
});

test("Smart morning eases both bars from peak to daybreak and preserves the evening", () => {
  const s = { evening:"17:30", day:"06:30" };
  const p = { strength:100, amplifier:400, peakTime:"04:30", fade:"smart", morningFade:"smart" };
  const fixed = { ...p, morningFade:60 };
  assert.deepEqual(warmthAt(s,90,p),warmthAt(s,90,fixed));
  let last = warmthAt(s,270,p);
  assert.equal(last.strength,500);
  for (let m=271; m<390; m++) {
    const a = warmthAt(s,m,p);
    assert.equal(a.phase,"Morning");
    assert.ok(a.base > 0 && a.base < 100 && a.base <= last.base);
    assert.ok(a.amplifier > 0 && a.amplifier <= last.amplifier && a.amplifier / 4 < a.base);
    assert.ok(a.strength > 0 && a.strength < 500 && last.strength - a.strength <= 7 && a.strength <= last.strength);
    last = a;
  }
  assert.deepEqual(warmthAt(s,330,p),{theme:"dark",phase:"Morning",base:50,amplifier:180,strength:230});
  assert.equal(warmthAt(s,330,fixed).base,100);
  assert.deepEqual(warmthAt(s,390,p),{theme:"light",phase:"Day",base:0,amplifier:0,strength:0});
});

test("Smart morning follows a learned peak across midnight and respects day and sleep targets", () => {
  const s = { evening:"20:15",day:"01:00" };
  const p = {strength:80,dayStrength:10,learnedPeak:"23:00",morningFade:"smart",fade:30};
  assert.deepEqual([1380,0,60].map(m=>warmthAt(s,m,p).base),[80,45,10]);
  assert.equal(warmthAt({...s,day:"03:00"},60,p).base,45);
  const sleep = {...p,sleepEnabled:true,bedtime:"22:00",wake:"02:00",sleepStrength:125};
  assert.equal(warmthAt(s,0,sleep).strength,125);
  const short = {...s,day:"23:10"};
  assert.deepEqual([1380,1385,1390].map(m=>warmthAt(short,m,p).base),[80,45,10]);
});

test("Smart morning saves, resumes at the current point and releases warmth at sunrise", async () => {
  assert.equal(normalizeComfortSettings({}).morningFade,"smart");
  assert.equal(normalizeComfortSettings({...comfortDefaults,morningFade:0}).morningFade,0);
  const f=fixture({enabled:true,zone:"UTC",strength:100,amplifier:400,fade:30});
  let date=new Date("2026-06-11T04:30:00Z");
  f.deps.now=()=>date;
  const ctl=createComfortController(f.deps);
  const saved=await ctl.set({action:"save",day:"06:30",evening:"20:00",
    schedule:{scheduleMode:"fixed",dayOffset:0,eveningOffset:0,zone:"UTC",morningFade:"smart",peakTime:"04:30"}});
  assert.equal(saved.saved,true);
  assert.equal(saved.settings.morningFade,"smart");
  assert.equal(saved.settings.fade,30);
  assert.equal(saved.applied.strength,500);
  date=new Date("2026-06-11T05:30:00Z");
  await ctl.tick();
  assert.equal((await ctl.get()).applied.strength,230);
  assert.equal((await ctl.get()).status,"Morning applied");
  date=new Date("2026-06-11T06:30:00Z");
  await ctl.tick();
  assert.deepEqual(f.calls.slice(-2),[["warmth",0],["theme","light"]]);
});

test("Evening holds exact slider values across a restart, then resumes the current schedule", async () => {
  const f=fixture({enabled:true,zone:"UTC",fade:"smart",morningFade:"smart",peakTime:"03:00"});
  let date = new Date("2026-01-22T12:00:00Z");
  f.deps.now=()=>date;
  const ctl=createComfortController(f.deps);
  await ctl.set({action:"strength",strength:100,amplifier:400});
  assert.equal((await ctl.set({action:"dark"})).applied.strength,500);
  const restarted=createComfortController(f.deps);
  await restarted.tick();
  assert.equal((await restarted.get()).applied.strength,500);
  assert.equal((await restarted.set({action:"strength",strength:20,amplifier:350})).applied.strength,370);
  assert.equal((await restarted.set({action:"light"})).applied.strength,0);
  assert.equal((await restarted.set({action:"dark"})).applied.strength,370);
  const active=await restarted.set({action:"resume"});
  assert.equal(active.applied.strength,0);
  assert.equal(active.settings.strength,20);
  assert.equal(active.settings.amplifier,350);
  date=new Date("2026-01-23T03:00:00Z");
  await restarted.tick();
  assert.equal((await restarted.get()).applied.strength,100);
});

test("Restore defaults changes only warmth and mode, and undo restores custom levels and fades", async () => {
  const personal={strength:100,amplifier:400};
  const f=fixture({enabled:true,zone:"UTC",scheduleMode:"solar",latitude:40,longitude:0,
    dayOffset:5,eveningOffset:15,peakTime:"03:40",strength:70,amplifier:240,override:"dark",
    dayStrength:12,fade:0,morningFade:30,sleepEnabled:true,bedtime:"22:00",wake:"03:00",
    sleepStrength:60,warmthDefaults:personal});
  f.deps.now=()=>new Date("2026-05-21T12:00:00Z");
  const ctl=createComfortController(f.deps);
  const before=(await ctl.get()).settings;
  const reset=await ctl.set({action:"defaults"});
  assert.deepEqual(reset.settings,{...before,...personal,fade:"smart",morningFade:"smart",override:null});
  assert.equal(reset.applied.strength,12);
  assert.equal(reset.atDefaults,true);
  assert.equal(reset.canUndo,true);
  await ctl.tick();
  const previous=await ctl.set({action:"undoDefaults"});
  assert.deepEqual(previous.settings,before);
  assert.equal(previous.applied.strength,310);
  await ctl.set({action:"defaults"});
  await ctl.set({action:"strength",strength:40,amplifier:70});
  assert.equal((await ctl.get()).canUndo,false);
  assert.equal((await ctl.set({action:"undoDefaults"})).ok,false);
  assert.equal(f.settings().strength,40);
});

test("Undo survives a restart and tint pauses and stays out of both schedule copies", async () => {
  const f=fixture({enabled:true,override:"dark",strength:53,amplifier:93,fade:15,morningFade:30,
    warmthDefaults:{strength:100,amplifier:400},zone:"UTC",peakTime:"04:45"});
  const original=(await f.controller.get()).settings;
  const initial=await f.controller.set({action:"defaults"});
  assert.ok(initial.canUndo);
  assert.deepEqual(f.settings().undoRestore,{strength:53,amplifier:93,fade:15,morningFade:30,override:"dark"});
  assert.equal(initial.settings.undoRestore,undefined);
  for (const location of [true,false]) assert.equal(scheduleCopy(f.settings(),location).undoRestore,undefined);
  const restart=()=>createComfortController(f.deps);
  const paused=await restart().set({action:"pauseTint",duration:15});
  assert.ok(paused.canUndo && paused.settings.pauseUntil);
  assert.equal((await restart().set({action:"resumeTint"})).canUndo,true);
  const again=await restart().set({action:"defaults"});
  assert.equal(again.saved,false);
  assert.equal(again.canUndo,true);
  const undone=await restart().set({action:"undoDefaults"});
  assert.deepEqual(undone.settings,original);
  assert.equal(f.settings().undoRestore,undefined);
  assert.equal((await restart().get()).canUndo,false);
});

test("a restarted undo keeps its original deadline and drops expired holds",async()=>{
  for (const minute of [5,16]) {
    const f=fixture({enabled:true,override:"dark",strength:62,amplifier:104});
    let clock=at(12);
    const restart=()=>createComfortController({...f.deps,now:()=>clock});
    const hold=await restart().set({action:"returnTimer",duration:15});
    await restart().set({action:"defaults"});
    clock=at(12,minute);
    const snapshot=await restart().get();
    assert.ok(snapshot.canUndo);
    assert.equal(snapshot.undo.override,minute<15?"dark":null);
    const undone=await restart().set({action:"undoDefaults"});
    assert.equal(undone.settings.override,minute<15?"dark":null);
    assert.equal(undone.settings.overrideUntil,minute<15?hold.settings.overrideUntil:undefined);
    assert.equal(undone.settings.amplifier,104);
  }
});

test("only a local, valid and current recovery point enables Undo", async () => {
  const old={strength:99,amplifier:245,override:null,fade:30,morningFade:"smart"};
  const defaults={...normalizeComfortSettings(null),enabled:true};
  for (const bad of [null,{},true,[],{...old,fade:"fast"},{...old,amplifier:401},
      {...old,strength:-1},{...old,override:"other"}]) {
    const f=fixture({...defaults,undoRestore:bad});
    assert.equal((await f.controller.get()).canUndo,false);
    assert.equal((await f.controller.set({action:"undoDefaults"})).saved,false);
    assert.deepEqual(f.calls,[]);
  }
  const f=fixture({...defaults,strength:50,undoRestore:old});
  assert.equal((await f.controller.get()).canUndo,false);
  const text=JSON.stringify({...defaults,undoRestore:{...old,day:"02:00",zone:"Asia/Tokyo"}});
  let raw=text;
  const host={Read:()=>raw,Save:s=>{raw=s;}};
  const storage=createSettingsStore(host);
  const app=createComfortController({...f.deps,read:storage.read,write:storage.write});
  assert.deepEqual((await app.get()).undo,old);
  assert.equal(reviewSchedule(text,defaults).undoRestore,undefined);
  raw="{";
  storage.read();
  assert.equal(storage.repair.settings.undoRestore,undefined);
  storage.select(text);
  storage.recover();
  assert.equal(JSON.parse(raw).undoRestore,undefined);
  assert.equal((await app.get()).canUndo,false);
});

test("disabled and failed saves protect the prior warmth and the pending undo",async()=>{
  const f=fixture({strength:53,amplifier:250,enabled:false});
  const app=createComfortController(f.deps);
  const reset=await app.set({action:"defaults"});
  assert.ok(reset.saved && reset.canUndo);
  const failed=createComfortController({...f.deps,write:()=>{throw Error("disk full");}});
  const blocked=await failed.set({action:"undoDefaults"});
  assert.ok(!blocked.saved && blocked.canUndo);
  const restored=await createComfortController(f.deps).set({action:"undoDefaults"});
  assert.equal(restored.settings.amplifier,250);
  assert.equal(restored.settings.enabled,false);
  assert.deepEqual(f.calls,[]);
});

test("New profiles and invalid local defaults keep the standard opt-in settings", async () => {
  const fresh=normalizeComfortSettings({});
  assert.equal(fresh.strength,85);
  assert.equal(fresh.amplifier,0);
  assert.equal(fresh.enabled,false);
  for (const warmthDefaults of [undefined,null,{strength:101,amplifier:400},{strength:100,amplifier:-1}]) {
    const f=fixture({enabled:false,fade:90,morningFade:15,strength:60,amplifier:100,warmthDefaults});
    const saved=await f.controller.get();
    assert.equal(saved.settings.fade,90);
    assert.equal(saved.settings.morningFade,15);
    const result=await f.controller.set({action:"defaults"});
    assert.equal(result.settings.strength,85);
    assert.equal(result.settings.amplifier,0);
    assert.equal(result.settings.enabled,false);
    assert.deepEqual(f.calls,[]);
  }
});

test("A clock change never reports a new tint as applied before the scheduler catches up", async () => {
  const f = fixture({ enabled: true, strength: 90, fade: 60 });
  let clock = at(20, 20);
  const controller = createComfortController({ ...f.deps, now: () => clock });
  await controller.tick();
  const first = await controller.get();
  clock = at(20, 21);
  const pending = await controller.get();
  assert.notEqual(pending.requested.strength, first.applied.strength);
  assert.equal(pending.applied.strength, first.applied.strength);
  assert.equal(pending.pendingReason, "schedule");
  assert.doesNotMatch(pending.status, /applied/i);
  await controller.tick();
  const updated = await controller.get();
  assert.equal(updated.pendingReason, null);
  assert.equal(updated.applied.strength, pending.requested.strength);
  assert.match(updated.status, /applied/i);
});

test("A tint pause leaves the theme, manual peak and schedule intact across restarts", async () => {
  let clock = at(22);
  const f = fixture({ enabled: true, strength: 100, amplifier: 400, override: "dark", peakTime: "04:45" });
  const deps = { ...f.deps, now: () => clock };
  const ctl = createComfortController(deps);
  await ctl.tick();
  const before = (await ctl.get()).settings;
  const paused = await ctl.set({ action: "pauseTint", duration: 15 });
  assert.equal(paused.status, "Tint paused");
  assert.deepEqual(paused.settings, { ...before, pauseUntil: +at(22, 15) });
  assert.equal(paused.applied.strength, 0);
  assert.deepEqual(f.calls, [["theme", "dark"], ["warmth", 500], ["warmth", 0]]);
  const restarted = createComfortController(deps);
  clock = new Date(+at(22, 15) - 1);
  await restarted.tick();
  assert.equal((await restarted.get()).applied.strength, 0);
  clock = at(22, 15);
  await restarted.tick();
  const after = await restarted.get();
  assert.deepEqual(after.settings, before);
  assert.equal(after.applied.strength, 500);
});

test("Theme boundaries still apply while paused and resuming uses the current curve", async () => {
  let clock = at(19, 55);
  const f = fixture({ enabled: true, strength: 80, dayStrength: 10, fade: 60 });
  const ctl = createComfortController({ ...f.deps, now: () => clock });
  await ctl.tick();
  await ctl.set({ action: "pauseTint", duration: 60 });
  clock = at(20, 30);
  await ctl.tick();
  assert.equal((await ctl.get()).applied.theme, "dark");
  const edit = await ctl.set({ action: "strength", strength: 90 });
  assert.equal(edit.applied.strength, 0);
  const resumed = await ctl.set({ action: "resumeTint" });
  assert.equal(resumed.applied.strength, 50); // Halfway from 10 to 90.
  assert.equal(resumed.settings.override, null);
  assert.equal(resumed.settings.pauseUntil, undefined);
});

test("Until day start uses the next local sunrise, offsets and daylight-saving rules", () => {
  const profile = { ...comfortDefaults, enabled: true, zone: "America/Los_Angeles" };
  const until = (instant, extra) => comfortSettingsForAction({ ...profile, ...extra },
    { action: "pauseTint", duration: "day" }, new Date(instant)).pauseUntil;
  assert.equal(until("2026-03-08T07:55Z"), Date.parse("2026-03-08T14:00Z"));
  assert.equal(until("2026-03-08T09:40Z", { day: "02:30" }), Date.parse("2026-03-08T10:00Z"));
  assert.equal(until("2026-11-01T07:55Z", { day: "01:30" }), Date.parse("2026-11-01T08:30Z"));
  const solar = { ...profile, scheduleMode: "solar", latitude: 34, longitude: -118, dayOffset: 25 };
  const sunrise = until("2026-03-08T03:00Z", solar);
  const dawn = scheduleFor(solar, new Date("2026-03-08T19:00Z"));
  assert.equal(sunrise, Date.parse("2026-03-08T07:00Z") + clockMinutes(dawn.day) * 60000);
});

test("Invalid pauses fail closed and an explicit appearance change ends the pause", () => {
  const s = { ...comfortDefaults, enabled: true };
  const pause = duration => comfortSettingsForAction(s, { action: "pauseTint", duration });
  for (const x of [null, 0, -1, 16, "60", 9999]) assert.throws(() => pause(x));
  const held = pause(60);
  for (const action of ["light","dark","resume","off"]) {
    assert.equal(comfortSettingsForAction(held, { action }).pauseUntil, undefined);
  }
  for (const pauseUntil of [0, Infinity, Date.now() + 48 * 3600000, "tomorrow"]) {
    assert.equal(normalizeComfortSettings({ ...s, pauseUntil }).pauseUntil, undefined);
  }
});

test("A pause ending during a fade catches the next level without waiting for another tick", async () => {
  let clock = at(20, 29);
  const f = fixture({ enabled: true, strength: 100, fade: 60 });
  const ctl = createComfortController({
    ...f.deps, now: () => clock,
    setWarmth: async (value, from) => {
      await f.deps.setWarmth(value);
      if (from === 0) clock = at(20, 30);
    }
  });
  await ctl.set({ action: "pauseTint", duration: 15 });
  const { requested, applied, pendingReason } = await ctl.set({ action: "resumeTint" });
  assert.equal(requested.strength, 50);
  assert.equal(applied.strength, 50);
  assert.equal(pendingReason, null);
});

const pacific = { ...comfortDefaults, enabled: true, strength: 100, amplifier: 400,
  zone: "America/Los_Angeles", scheduleMode: "solar", latitude: 34.05, longitude: -118.24,
  peakTime: "04:45", fade: "smart", morningFade: "smart" };

test("one solar night stays continuous across midnight and both clock changes", () => {
  for (const utc of ["2026-03-08T08:00Z", "2026-03-08T10:00Z", "2026-11-01T07:00Z", "2026-11-01T09:00Z"]) {
    const time = Date.parse(utc);
    const before = scheduleFor(pacific, new Date(time - 1000));
    const after = scheduleFor(pacific, new Date(time));
    const a = warmthAt(before, before.minute + 59/60, pacific);
    const b = warmthAt(after, after.minute, pacific);
    assert.ok(Math.abs(a.strength - b.strength) <= 1, utc);
    assert.equal(nextChange(before).time, after.day);
    assert.equal(nextChange(before).tomorrow, after.minute === 0);
    assert.equal(nextDayStart(pacific, new Date(time-1000)), nextDayStart(pacific, new Date(time)));
    if (after.minute === 0) assert.deepEqual(warmthAt(before, 1440, pacific), b);
  }
});

test("every chart minute matches the live clock and tint on short, long and ordinary days", () => {
  const island = {...pacific,zone:"Australia/Lord_Howe",scheduleMode:"fixed"};
  for (const [settings,start,length] of [
    [pacific,"2026-03-08T08:00Z",1380],
    [pacific,"2026-11-01T07:00Z",1500],
    [island,"2026-04-04T13:00Z",1470],
    [island,"2026-10-03T13:30Z",1410],
    [pacific,"2026-11-02T08:00Z",1440]
  ]) {
    const midnight = Date.parse(start);
    const s = scheduleFor(settings,new Date(midnight));
    const axis = previewAxis(s,settings);
    assert.equal(axis.length,length);
    for (let i=0;i<length;i++) {
      const live = scheduleFor(settings,new Date(midnight+i*60000));
      const {minute,secondHour} = axis.at(i);
      assert.equal(live.date,s.date);
      assert.equal(minute,live.minute);
      assert.equal(axis.position(live.minute,live.secondHour),i);
      assert.equal(axis.position(minute,secondHour),i);
      assert.deepEqual(warmthAt({...s,secondHour},minute,settings),warmthAt(live,live.minute,settings));
    }
    assert.equal(scheduleFor(settings,new Date(midnight+length*60000)).date,s.date+1);
  }
});

test("an adaptive peak can land on the second pass while a chosen clock time uses the first", () => {
  const prefs = {...pacific,scheduleMode:"fixed",peakTime:null};
  const day = scheduleFor(prefs,new Date("2026-11-01T08:00Z"));
  const axis = previewAxis(day,prefs);
  assert.deepEqual(axis.at(axis.peak),{minute:60,repeated:true,secondHour:true});
  assert.equal(warmthAt(day,60,prefs).strength,451);
  assert.equal(warmthAt({...day,secondHour:true},60,prefs).strength,500);
  assert.equal(previewAxis(day,{...prefs,peakTime:"01:00"}).peak,60);
  const next = advancePreview(day,119,20,prefs);
  assert.equal(next.hit,true);
  assert.equal(axis.position(next.minute,next.secondHour),axis.peak);
});

test("missing clock times land on the next valid preview position", () => {
  const day = scheduleFor(pacific,new Date("2026-03-08T09:59Z"));
  const axis = previewAxis(day,{...pacific,peakTime:"02:30"});
  assert.equal(axis.at(axis.peak).minute,180);
  assert.equal(axis.position(150),120);
  assert.equal(axis.at(119).minute,119);
  assert.equal(axis.at(120).minute,180);
  const skipped = scheduleFor({...pacific,zone:"Pacific/Apia"},new Date(),Date.UTC(2011,11,30)/86400000);
  assert.equal(previewAxis(skipped,pacific).length,0);
});

test("playback skips missing minutes, repeats the fall hour and reaches the same peak and sunrise", () => {
  for (const [utc, expected, repeat] of [["2026-03-08T09:59Z", 180, false], ["2026-11-01T08:59Z", 60, true]]) {
    const s = scheduleFor(pacific, new Date(utc));
    const next = advancePreview(s, s.minute, 1, pacific);
    assert.equal(next.minute, expected);
    assert.equal(next.secondHour, repeat);
    const live = scheduleFor(pacific, new Date(Date.parse(utc) + 60000));
    const preview = { ...s, secondHour: next.secondHour };
    assert.deepEqual(warmthAt(preview, next.minute, pacific), warmthAt(live, live.minute, pacific));
    const peak = advancePreview(preview, next.minute, 400, pacific);
    assert.equal(peak.hit, true);
    assert.equal(peak.minute, 285);
    assert.equal(warmthAt(preview, peak.minute, pacific).strength, 500);
    assert.equal(warmthAt(preview, clockMinutes(preview.day), pacific).strength, 0);
  }
});

test("a fixed boundary inside a clock change fires once, at the first valid minute", () => {
  const spring = { ...pacific, scheduleMode: "fixed", day: "02:30" };
  const fall = { ...spring, day: "01:30" };
  const skipped = scheduleFor(spring, new Date("2026-03-08T09:55Z"));
  assert.deepEqual(nextChange(skipped), { name: "Day", time: "03:00", tomorrow: false });
  const repeated = scheduleFor(fall, new Date("2026-11-01T09:10Z"));
  assert.equal(scheduledLight(repeated, repeated.minute, fall).theme, "light");
  assert.deepEqual(nextChange(repeated), { name: "Evening", time: "20:00", tomorrow: false });
});

test("date previews use the same solar events as that date without moving the live clock", () => {
  const now = new Date("2026-03-08T07:59Z");
  const today = scheduleFor(pacific, now);
  const tomorrow = scheduleFor(pacific, now, today.date + 1);
  const live = scheduleFor(pacific, new Date("2026-03-08T08:00Z"));
  assert.equal(tomorrow.day, live.day);
  assert.equal(tomorrow.evening, live.evening);
  assert.equal(tomorrow.previousEvening, today.evening);
  assert.equal(advancePreview(today, 1439, 5, pacific).minute, 1440);
  assert.equal(today.minute, 1439);
  assert.equal(peakMinute(tomorrow, { ...pacific, peakTime: "02:30" }), 180);
});

test("a personal peak in a repeated hour occurs once and the morning continues", () => {
  const prefs = { ...pacific, peakTime: "01:30" };
  const first = scheduleFor(prefs, new Date("2026-11-01T08:30Z"));
  const second = scheduleFor(prefs, new Date("2026-11-01T09:30Z"));
  assert.equal(warmthAt(first, first.minute, prefs).strength, 500);
  assert.ok(warmthAt(second, second.minute, prefs).strength < 500);
  assert.equal(warmthAt(second, second.minute, prefs).phase, "Morning");
  assert.equal(advancePreview(second, 89, 5, prefs).hit, false);
});

test("manual Day returns to the current Smart tint at the original deadline across a restart", async () => {
  let clock = at(21);
  const f = fixture({ enabled:true, override:"light", strength:100, amplifier:400,
    fade:"smart", morningFade:"smart", peakTime:"04:45" });
  const deps = { ...f.deps, now:() => clock };
  const ctl = createComfortController(deps);
  await ctl.tick();
  const hold = await ctl.set({action:"returnTimer", duration:15});
  assert.equal(hold.settings.overrideUntil,+at(21,15));
  assert.equal(hold.applied.strength,0);
  clock = at(21,5);
  const edit = await ctl.set({action:"strength",strength:75,amplifier:120});
  assert.equal(edit.settings.overrideUntil,+at(21,15));
  const app = createComfortController(deps);
  clock = new Date(+at(21,15)-1);
  await app.tick();
  assert.equal((await app.get()).applied.theme,"light");
  clock = at(21,15);
  await app.tick();
  const after = await app.get();
  assert.equal(after.settings.override,null);
  assert.equal(after.settings.overrideUntil,undefined);
  assert.equal(after.applied.theme,"dark");
  assert.equal(after.applied.strength,warmthAt(after.schedule,21*60+15,after.settings).strength);
  assert.deepEqual([after.settings.strength,after.settings.amplifier],[75,120]);
});

test("tint pause and timed Evening end independently",async()=>{
  let clock = at(12);
  const f = fixture({enabled:true,override:"dark",strength:100,amplifier:400});
  const app = createComfortController({...f.deps, now:()=>clock});
  await app.tick();
  const timer = await app.set({action:"returnTimer",duration:15});
  assert.equal(timer.applied.strength,500);
  await app.set({action:"pauseTint",duration:60});
  assert.equal((await app.set({action:"resumeTint"})).settings.overrideUntil,+at(12,15));
  await app.set({action:"pauseTint",duration:60});
  clock=at(12,15);
  await app.tick();
  const state=await app.get();
  assert.equal(state.settings.override,null);
  assert.equal(state.settings.pauseUntil,+at(13));
  assert.equal(state.applied.theme,"light");
  assert.equal(state.applied.strength,0);
});

test("next change follows the next real solar event including a spring clock change",()=>{
  const p = {...pacific,override:"dark"};
  const now = new Date("2026-03-08T07:59Z");
  const hold=comfortSettingsForAction(p,{action:"returnTimer",duration:"next"},now);
  assert.equal(hold.overrideUntil,Date.parse("2026-03-08T14:14Z"));
  assert.equal(nextComfortChange(hold,now),"Automatic tomorrow at 07:14");
  const dawn=new Date(hold.overrideUntil);
  assert.equal(desktopComfortPreset(hold,dawn),"light");
  const sunset=comfortSettingsForAction({...p,override:"light"},{action:"returnTimer",duration:"next"},dawn);
  assert.equal(sunset.overrideUntil,Date.parse("2026-03-09T01:54Z"));
});

test("choosing an indefinite hold, changing mode or restoring defaults clears the timer",async()=>{
  const f=fixture({enabled:true,override:"dark"});
  const app=f.controller;
  const timer=await app.set({action:"returnTimer",duration:60});
  assert.equal(timer.settings.overrideUntil,+at(22));
  assert.equal((await app.set({action:"defaults"})).settings.overrideUntil,undefined);
  const undo=await app.set({action:"undoDefaults"});
  assert.deepEqual(undo.settings,timer.settings);
  const held=await app.set({action:"returnTimer",duration:"manual"});
  assert.equal(held.settings.overrideUntil,undefined);
  assert.equal(held.settings.override,"dark");
  for(const action of ["resume","light","dark","off"]) {
    assert.equal(comfortSettingsForAction(timer.settings,{action},at(21)).overrideUntil,undefined);
  }
});

test("invalid timers cannot create a permanent manual mode",()=>{
  const p={...comfortDefaults,enabled:true,override:"dark"};
  const body={action:"returnTimer",duration:15};
  for(const overrideUntil of [null,0,"later",+at(21),+at(21)+28*3600000]){
    assert.equal(normalizeComfortSettings({...p,overrideUntil},at(21)).override,null);
  }
  assert.throws(()=>comfortSettingsForAction({...p,override:null},body,at(21)));
  assert.throws(()=>comfortSettingsForAction(p,{...body,duration:500},at(21)));
});

test("a timed return eases from the applied tint in both directions and never delays Off", async()=>{
  for (const [mode,hour,from,to] of [["dark",12,500,0],["light",22,0,500]]) {
    let clock=at(hour);
    const f=fixture({enabled:true,override:mode,strength:100,amplifier:400,peakTime:"22:15"});
    const history=[];
    const app=createComfortController({...f.deps,now:()=>clock,setWarmth:async(v,start)=>{
      history.push([start,v]);
      await f.deps.setWarmth(v);
    }});
    await app.tick();
    await app.set({action:"returnTimer",duration:15});
    clock=at(hour,15);
    await app.tick();
    assert.deepEqual(history.at(-1),[from,to]);
    await app.set({action:"dark"});
    await app.set({action:"returnTimer",duration:60});
    await app.set({action:"off"});
    assert.deepEqual(history.at(-1),[null,0]);
  }
});

test("an expiring undo cannot revive a temporary manual setting", async()=>{
  let clock=at(12);
  const f=fixture({enabled:true,override:"dark",strength:98,amplifier:321});
  const app=createComfortController({...f.deps,now:()=>clock});
  await app.set({action:"returnTimer",duration:15});
  await app.set({action:"defaults"});
  clock=at(12,16);
  const undone=await app.set({action:"undoDefaults"});
  assert.equal(undone.settings.override,null);
  assert.equal(undone.settings.overrideUntil,undefined);
  assert.equal(undone.settings.amplifier,321);
  assert.equal(undone.applied.theme,"light");
});
