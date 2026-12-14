// Desktop Comfort schedule and display ownership.
import { scheduledLight, isDayAt, scheduleFor, validZone, nextDayStart, nextChangeTime, manualMode } from "./comfort-model.js?v=13";
export const comfortDefaults = Object.freeze({ enabled: false, day: "07:00", evening: "20:00", strength: 85, override: null });
const validTime = (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const validStrength = (value) => Number.isInteger(value) && value >= 0 && value <= 500;
const bounded = (n, max) => Number.isFinite(n) && Math.abs(n) <= max;
const validAmplifier = n => Number.isInteger(n) && n >= 0 && n <= 400;
const validFade = n => n === "smart" || [0, 15, 30, 60, 90, 120].includes(n);
const smartFades = { fade: "smart", morningFade: "smart" };
const factoryWarmth = { strength: comfortDefaults.strength, amplifier: 0 };
function warmthProfile({ strength, amplifier = 0, fade, morningFade, override, overrideUntil }) {
  return { strength, amplifier, fade, morningFade, override, ...(overrideUntil && { overrideUntil }) };
}
function defaultProfile(s) {
  return { ...(s.warmthDefaults || factoryWarmth), ...smartFades, override: null };
}
const matchesDefaults = (s, defaults) => Object.keys(defaults).every(k => s[k] === defaults[k]);
function lightingOptions(s) {
  const validSleep = validTime(s.bedtime) && validTime(s.wake) && s.bedtime !== s.wake;
  return {
    peakTime: validTime(s.peakTime) ? s.peakTime : null,
    fade: validFade(s.fade) ? s.fade : 60,
    morningFade: validFade(s.morningFade) ? s.morningFade : 60,
    dayStrength: validStrength(s.dayStrength) ? s.dayStrength : 0,
    sleepEnabled: s.sleepEnabled === true && validSleep && validStrength(s.sleepStrength),
    bedtime: validSleep ? s.bedtime : "23:00", wake: validSleep ? s.wake : "07:00",
    sleepStrength: validStrength(s.sleepStrength) ? s.sleepStrength : 125
  };
}
function scheduleOptions(s) {
  const location = bounded(s.latitude, 90) && bounded(s.longitude, 180);
  return { ...lightingOptions(s), scheduleMode: s.scheduleMode === "solar" && location ? "solar" : "fixed",
    zone: validZone(s.zone) ? s.zone : null,
    latitude: location ? s.latitude : null, longitude: location ? s.longitude : null,
    dayOffset: Number.isInteger(s.dayOffset) && bounded(s.dayOffset, 120) ? s.dayOffset : 0,
    eveningOffset: Number.isInteger(s.eveningOffset) && bounded(s.eveningOffset, 120) ? s.eveningOffset : 0 };
}

function validProfile(saved) {
  return saved && validTime(saved.day) && validTime(saved.evening) &&
    saved.day !== saved.evening && validStrength(saved.strength);
}

export function normalizeComfortSettings(saved, now = new Date()) {
  if (!validProfile(saved)) {
    return { ...comfortDefaults, ...factoryWarmth, ...smartFades };
  }
  const override = manualMode(saved, now);
  const defaults = saved.warmthDefaults;
  const until = saved.pauseUntil;
  const paused = saved.enabled === true && Number.isSafeInteger(until)
    && until > now.getTime() && until <= now.getTime() + 27 * 3600000;
  const personal = validStrength(defaults?.strength) && defaults.strength <= 100 && validAmplifier(defaults.amplifier);
  return { ...(paused && { pauseUntil: until }), ...(personal && { warmthDefaults: { strength: defaults.strength, amplifier: defaults.amplifier } }),
    enabled: saved.enabled === true, day: saved.day, evening: saved.evening, strength: Math.min(100, saved.strength),
    amplifier: validAmplifier(saved.amplifier) ? saved.amplifier : Math.max(0, saved.strength - 100),
    override, ...(override && saved.overrideUntil && { overrideUntil: saved.overrideUntil }), ...scheduleOptions(saved) };
}

export function desktopComfortPreset(settings, now = new Date()) {
  if (!settings.enabled) return null;
  const manual = manualMode(settings, now);
  if (manual) return manual;
  const schedule = scheduleFor(settings, now);
  return isDayAt(schedule, schedule.minute) ? "light" : "dark";
}

export function appearanceMode({ enabled, override }) {
  return enabled ? override || "resume" : "off";
}

export function comfortSettingsForAction(previous, body, now = new Date()) {
  if (!body || !["save", "enable", "choose", "strength", "light", "dark", "resume", "off", "pauseTint", "resumeTint", "returnTimer"].includes(body.action)) {
    throw new Error("Choose a Desktop Comfort action.");
  }
  if (body.action === "save") {
    if (!validTime(body.day) || !validTime(body.evening) || body.day === body.evening
      || (body.strength !== undefined && !validStrength(body.strength))) {
      throw new Error("Choose two different times and a whole-number warmth from 0 to 500.");
    }
    const options = body.schedule === undefined ? {} : scheduleOptions({ ...previous, ...body.schedule });
    if (body.schedule && Object.keys(lightingOptions(previous)).some(key =>
        Object.hasOwn(body.schedule, key) && options[key] !== body.schedule[key])) {
      throw new Error("Check the fade lengths, warmth levels and sleep times.");
    }
    if (body.schedule !== undefined && (!body.schedule || !["fixed", "solar"].includes(body.schedule.scheduleMode)
        || options.scheduleMode !== body.schedule.scheduleMode || !options.zone
        || options.dayOffset !== body.schedule.dayOffset || options.eveningOffset !== body.schedule.eveningOffset)) {
      throw new Error("Check the time zone, location coordinates, and offsets (-120 to 120 minutes).");
    }
    return { ...previous, ...options, day: body.day, evening: body.evening,
      ...(body.strength === undefined ? {} : { strength: body.strength }) };
  }
  if (body.action === "strength") {
    if (!validStrength(body.strength)) throw new Error("Choose a whole-number warmth from 0 to 500.");
    const amplifier = body.amplifier ?? previous.amplifier ?? 0;
    if (!validAmplifier(amplifier) || body.strength + amplifier > 500)
      throw new Error("Check the amplifier and total warmth.");
    return { ...previous, strength: body.strength, amplifier };
  }
  const { overrideUntil, ...untimed } = previous;
  if (body.action === "returnTimer") {
    if (!previous.enabled || !manualMode(previous, now)) throw new Error("Select Day or Evening first.");
    if (body.duration === "manual") return untimed;
    if (![15, 60, "next"].includes(body.duration)) throw new Error("Choose when to return to Automatic.");
    return { ...untimed, overrideUntil: body.duration === "next" ? nextChangeTime(previous, now)
      : now.getTime() + body.duration * 60000 };
  }
  const { pauseUntil, ...active } = untimed;
  if (body.action === "choose") {
    const { mode } = body;
    if (!["off", "resume", "light", "dark"].includes(mode)) throw new Error("Choose an appearance mode.");
    if (mode === appearanceMode(previous)) return previous;
    return { ...active, enabled: mode !== "off", override: mode === "off" || mode === "resume" ? null : mode };
  }
  if (body.action === "off") return { ...active, enabled: false, override: null };
  if (body.action === "enable") return { ...active, enabled: true, override: null };
  if (!previous.enabled) throw new Error("Turn on Desktop Comfort first.");
  if (body.action === "resumeTint") {
    const { pauseUntil, ...resumed } = previous;
    return resumed;
  }
  if (body.action === "pauseTint") {
    if (![15, 60, "day"].includes(body.duration)) throw new Error("Choose a pause duration.");
    return { ...previous, pauseUntil: body.duration === "day"
      ? nextDayStart(active, now) : now.getTime() + body.duration * 60000 };
  }
  return { ...active, override: body.action === "resume" ? null : body.action };
}

// A malformed file must never become a fresh profile on the next tray click.
function storedSettings(text, local = false) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (!validProfile(value)) return null;
  if (value.override != null && !["light","dark"].includes(value.override)) return null;
  const normalized = normalizeComfortSettings(value);
  for (const key of Object.keys(normalized)) {
    // Legacy totals are split on read. Timers and their overrides may have expired.
    if (["strength","override","overrideUntil","pauseUntil","warmthDefaults"].includes(key)) continue;
    if (Object.hasOwn(value, key) && normalized[key] !== value[key]) return null;
  }
  if (value.warmthDefaults != null && !normalized.warmthDefaults) return null;
  if (local && value.undoRestore) normalized.undoRestore = value.undoRestore;
  return normalized;
}

export function scheduleCopy(settings, includeLocation = false) {
  const profile = normalizeComfortSettings({ ...settings, enabled:false, override:null });
  if (!includeLocation) Object.assign(profile, {
    scheduleMode:"fixed", zone:null, latitude:null, longitude:null, dayOffset:0, eveningOffset:0
  });
  return profile;
}

export function reviewSchedule(text, previous, replaceDefaults = false) {
  const file = storedSettings(text);
  if (!file) throw new Error("Choose a valid Desktop Comfort settings file.");
  const next = scheduleCopy(file, true);
  if (!replaceDefaults && previous.warmthDefaults) next.warmthDefaults = previous.warmthDefaults;
  // A portable file leaves the receiving PC’s saved location available for solar mode.
  if (next.latitude == null && previous.latitude != null) {
    next.latitude = previous.latitude;
    next.longitude = previous.longitude;
    next.dayOffset = previous.dayOffset;
    next.eveningOffset = previous.eveningOffset;
  }
  return next;
}

export function createSettingsStore(host) {
  let repair = null, observed, lastGood;
  const off = profile => comfortSettingsForAction(normalizeComfortSettings(profile), {action:"off"});
  function save(settings) {
    if (host.Read() !== observed) throw new Error("Settings changed. Check again.");
    host.Save(JSON.stringify(settings,null,2));
  }
  return {
    get repair() { return repair; },
    get fresh() { return observed === "{}" && !lastGood; },
    read() {
      let raw;
      try { raw = host.Read(); }
      catch {
        repair = { unavailable:true };
        return null;
      }
      // The Windows host returns "{}" when no preferences exist yet.
      if (raw === observed && repair && !repair.unavailable) return null;
      observed = raw;
      const saved = storedSettings(raw,true);
      if (saved || (raw === "{}" && !lastGood)) {
        lastGood = saved;
        repair = null;
        return saved;
      }
      repair = lastGood ? { source:"session", settings:off(lastGood) } : {};
      return null;
    },
    write(settings) {
      if (repair) throw new Error("Check your saved settings first.");
      save(settings);
    },
    select(text) {
      if (repair?.unavailable || (!repair && !this.fresh)) throw new Error("Check your saved settings first.");
      const profile = text === undefined ? normalizeComfortSettings(null) : storedSettings(text);
      if (!profile) throw new Error("Choose a valid Desktop Comfort settings file.");
      repair = {source:text === undefined ? "defaults" : "file", settings:off(profile)};
    },
    begin() {
      // Never offer a previous choice after the next file fails to open.
      if (!repair?.unavailable && (this.fresh || repair)) repair = {};
    },
    cancel() {
      if (this.fresh) repair = null;
    },
    recover() {
      if (!repair?.settings) throw new Error("Check your saved settings first.");
      save(repair.settings);
      const restored = storedSettings(host.Read());
      if (!restored || JSON.stringify(restored) !== JSON.stringify(normalizeComfortSettings(repair.settings))) {
        throw new Error("Couldn’t verify the saved file.");
      }
      lastGood = restored;
      repair = null;
    }
  };
}

// Only local saves may offer Undo. Never let a backup or a stale timer re-enable a hold.
function undoProfile(settings, saved, now) {
  if (!saved || !matchesDefaults(settings,defaultProfile(settings)) ||
      !validStrength(saved.strength) || saved.strength > 100 || !validAmplifier(saved.amplifier) ||
      !validFade(saved.fade) || !validFade(saved.morningFade) ||
      ![null,"light","dark"].includes(saved.override)) return null;
  const override = settings.enabled ? manualMode(saved,now) : null;
  const previous = warmthProfile({...saved, override, overrideUntil:override && saved.overrideUntil});
  return matchesDefaults(previous,defaultProfile(settings)) ? null : previous;
}

export function createComfortController(deps) {
  const now = deps.now || (() => new Date());
  let busy = false;
  let retryAt = 0;
  let applied = { theme: null, strength: null, verifiedAt: null };
  let pendingReason = null;
  let problem = null;
  let status = "Not yet verified";
  async function read() {
    const raw = await deps.read();
    const date = now();
    const settings = normalizeComfortSettings(raw,date);
    return {settings,undo:undoProfile(settings,raw?.undoRestore,date)};
  }
  const target = (settings) => {
    const date = now();
    if (!settings.enabled) return { theme: null, strength: 0 };
    if (settings.pauseUntil > date.getTime()) {
      return { theme: desktopComfortPreset(settings, date), strength: 0, paused: true };
    }
    const manual = manualMode(settings, date);
    if (manual) return { theme: manual, timed: !!settings.overrideUntil,
      strength: manual === "dark" ? Math.min(500, settings.strength + (settings.amplifier || 0)) : 0 };
    const schedule = scheduleFor(settings, date);
    return scheduledLight(schedule, schedule.minute + date.getUTCSeconds() / 60,
      { ...settings, learnedPeak: deps.learnedPeak?.(schedule) });
  };
  let tintPaused = false, timedHold = false;
  function confirmed(wanted) {
    tintPaused = !!wanted.paused;
    timedHold = !!wanted.timed;
    pendingReason = null;
    problem = null;
    status = tintPaused ? "Tint paused" : appliedStatus(wanted);
  }
  const appliedStatus = ({ theme, phase }) => !theme ? "Off - owned changes released"
    : (phase || (theme === "light" ? "Day" : "Evening")) + " applied";
  const matches = (wanted, warm) => applied.verifiedAt && wanted.theme === applied.theme
    && wanted.strength === (warm.active ? warm.strength : applied.strength)
    && (!wanted.strength || warm.active);
  async function snapshot() {
    const {settings,undo} = await read();
    const warm = deps.warmth();
    const { theme, strength } = target(settings);
    const due = applied.verifiedAt && !pendingReason && !problem && !matches({ theme, strength }, warm);
    const defaults = defaultProfile(settings);
    const atDefaults = matchesDefaults(settings, defaults);
    return { ok: !problem, settings, defaults, atDefaults, canUndo: !!undo, undo, schedule: scheduleFor(settings, now()), preset: desktopComfortPreset(settings, now()), requested: { theme, strength },
      applied: { ...applied, strength: warm.active ? warm.strength : (applied.strength === 0 ? 0 : null) },
      warmthActive: warm.active, status: due ? "Update pending" : status,
      pendingReason: due ? "schedule" : pendingReason, problem, busy };
  }
  async function apply(settings, suppliedTelemetry) {
    const eased = await applyOnce(settings, suppliedTelemetry);
    // The clock can cross a level or a theme boundary while the tint eases back.
    if (eased && !matches(target(settings), deps.warmth())) await applyOnce(settings);
  }
  async function applyOnce(settings, suppliedTelemetry) {
    let wanted = target(settings);
    const warm = deps.warmth();
    if (matches(wanted, warm)) return confirmed(wanted);
    const telemetry = wanted.theme ? (suppliedTelemetry || await deps.capture()) : null;
    wanted = target(settings);
    // Apply during gameplay too — warmth/theme should stay available while gaming.
    // Only wait when there is no interactive desktop session to own the change.
    if (wanted.theme && !telemetry?.foreground?.pid) {
      pendingReason = "desktop-unavailable";
      status = "Waiting for the Windows desktop";
      return;
    }
    pendingReason = "applying";
    // Ease both directions on a timed return. Off and explicit pauses still release immediately.
    const returning = timedHold && !!wanted.phase;
    let from = returning ? (warm.active ? warm.strength : 0) : null;
    // A request for neutral colors can interrupt a fade before it reaches its target.
    if (!wanted.strength && await deps.setWarmth(0, from) === false) return;
    if (wanted.theme !== applied.theme || !applied.verifiedAt) {
      await deps.setTheme(wanted.theme);
      applied = { theme: wanted.theme, strength: wanted.strength ? null : 0, verifiedAt: now().toISOString() };
    }
    if (wanted.strength) {
      const soften = (settings.fade === "smart" || settings.morningFade === "smart") && !manualMode(settings, now()) && warm.active;
      if (!returning) from = tintPaused ? 0 : soften ? warm.strength : null;
      if (await deps.setWarmth(wanted.strength, from) === false) return;
    }
    applied = { theme: wanted.theme, strength: wanted.strength, verifiedAt: now().toISOString() };
    confirmed(wanted);
    await deps.audit({ level: "action", action: "desktop-comfort.apply", message: status,
      details: { theme: wanted.theme, strength: wanted.strength } });
    return from !== null;
  }
  async function failed(error) {
    problem = error?.message || "The display change could not be verified.";
    status = "Needs attention";
    pendingReason = "recovery";
    retryAt = now().getTime() + 60000;
    try { await deps.audit({ level: "warn", action: "desktop-comfort.apply", message: problem }); } catch { /* Keep the display failure visible even if audit storage is unavailable. */ }
  }
  return {
    get: snapshot,
    async set(body) {
      if (busy) return { ...await snapshot(), ok: false, message: "Desktop Comfort is busy. Wait for the current change to finish." };
      busy = true;
      let saved = false;
      try {
        const {settings:previous,undo} = await read();
        let settings;
        if (body?.action === "import") {
          if (JSON.stringify(previous) !== body.before) throw new Error("Settings changed. Open the file again.");
          settings = reviewSchedule(body.text, previous, body.replaceDefaults);
        } else if (body?.action === "defaults") {
          const { overrideUntil, ...untimed } = previous;
          const defaults = defaultProfile(previous);
          settings = matchesDefaults(previous,defaults) ? previous : {...untimed,...defaults};
        } else if (body?.action === "undoDefaults") {
          if (!undo) {
            throw new Error("The warmth settings have changed.");
          }
          settings = normalizeComfortSettings({ ...previous, ...undo }, now());
        } else {
          settings = comfortSettingsForAction(previous, body, now());
        }
        if (settings === previous) {
          if (problem || pendingReason) await apply(settings);
          return { ...await snapshot(), busy: false, saved };
        }
        // Persist a single recovery point in the same atomic save as the restored levels.
        const remember = body.action === "defaults" ? warmthProfile(previous)
          : ["pauseTint","resumeTint"].includes(body.action) ? undo : null;
        await deps.write(remember ? {...settings,undoRestore:remember} : settings);
        saved = true;
        if (body.action === "import" && JSON.stringify((await read()).settings) !== JSON.stringify(normalizeComfortSettings(settings))) {
          throw new Error("Couldn’t verify the imported settings. Check the saved file.");
        }
        problem = null;
        retryAt = 0;
        if (!settings.enabled && (["save", "strength", "defaults", "undoDefaults"].includes(body.action) ||
            (body.action === "import" && !previous.enabled && !applied.theme && !deps.warmth().active))) {
          return { ...await snapshot(), busy: false, saved, message: "Preference saved. Desktop Comfort remains off." };
        }
        await apply(settings);
        return { ...await snapshot(), busy: false, saved, message: pendingReason ? `Saved. ${status}.` : `${status}.` };
      } catch (error) {
        if (saved) await failed(error);
        return { ...await snapshot(), busy: false, ok: false, saved,
          message: saved ? problem : error.code ? "Preferences could not be saved. Check local disk space and app permissions." : error.message };
      } finally { busy = false; }
    },
    async tick(telemetry) {
      if (busy || now().getTime() < retryAt) return;
      busy = true;
      try {
        const {settings} = await read();
        if (settings.enabled || deps.warmth().active || applied.theme || problem) await apply(settings, telemetry);
      } catch (error) { await failed(error); }
      finally { busy = false; }
    }
  };
}
