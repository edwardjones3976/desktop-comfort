export function nextComfortChange(settings, now = new Date()) {
  if (!settings.enabled) return "Schedule saved. Turn on to follow it.";
  if (manualMode(settings, now)) {
    if (!settings.overrideUntil) return "Paused until you choose Automatic.";
    const end = scheduleFor(settings, new Date(settings.overrideUntil));
    return "Automatic " + (end.date > scheduleFor(settings, now).date ? "tomorrow " : "") + "at " + minuteClock(end.minute);
  }
  const next = nextChange(scheduleFor(settings, now));
  return next.name + (next.tomorrow ? " tomorrow at " : " at ") + next.time;
}
export const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const clockMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export function minuteClock(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return [Math.floor(m / 60), m % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
export function validZone(zone) {
  if (typeof zone !== "string" || !zone || zone.length > 80) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}
function zoneClock(zone) {
  return new Intl.DateTimeFormat("en", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" });
}
function zonedParts(now, clock) {
  return Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
}
// Project adjacent sunsets and sunrises onto one real-time axis. A DST change
// can happen on either side of midnight, including in the middle of a fade.
function clockChange(date, clock) {
  const base = date * 1440;
  function offset(minute) {
    const p = zonedParts(minute * 60000, clock);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000 - minute;
  }
  let low = base - 2880, high = base + 4320;
  const before = offset(low), after = offset(high);
  if (before === after) return null;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (offset(mid) === before) low = mid;
    else high = mid;
  }
  return { from: high + before - base, to: high + after - base, instant: high * 60000 };
}

export function scheduleFor(settings, now = new Date(), previewDate = null) {
  const zone = settings.zone || localZone, clock = zoneClock(zone);
  const p = zonedParts(now, clock);
  const date = previewDate ?? Date.UTC(p.year, p.month - 1, p.day) / 86400000;
  const today = dayTimes(settings, date, clock);
  const yesterday = dayTimes(settings, date - 1, clock);
  const tomorrow = dayTimes(settings, date + 1, clock);
  const change = clockChange(date, clock);
  return { date, zone, minute: p.hour * 60 + p.minute, ...today, previousEvening: yesterday.evening,
    nextDay: tomorrow.day, nextEvening: tomorrow.evening, change,
    secondHour: !!change && change.to < change.from && +now >= change.instant };
}
function dayTimes(settings, serial, clock) {
  const result = { day: settings.day, evening: settings.evening, fallback: false };
  if (settings.scheduleMode !== "solar") return result;
  const date = serial * 86400000;
  const year = new Date(date).getUTCFullYear();
  const g = 2 * Math.PI / 365 * (date - Date.UTC(year, 0, 1)) / 86400000;
  const eq = 229.18 * (.000075 + .001868*Math.cos(g) - .032077*Math.sin(g) - .014615*Math.cos(2*g) - .040849*Math.sin(2*g));
  const dec = .006918 - .399912*Math.cos(g) + .070257*Math.sin(g) - .006758*Math.cos(2*g) + .000907*Math.sin(2*g) - .002697*Math.cos(3*g) + .00148*Math.sin(3*g);
  const rad = Math.PI / 180, lat = settings.latitude * rad;
  const cosine = (Math.cos(90.833 * rad) - Math.sin(lat)*Math.sin(dec)) / (Math.cos(lat)*Math.cos(dec));
  if (!Number.isFinite(cosine) || Math.abs(cosine) >= 1) return { ...result, fallback: true };
  const noon = 720 - 4 * settings.longitude - eq, delta = Math.acos(cosine) / rad * 4;
  const eventClock = (utcMinutes, offset) => {
    const e = zonedParts(new Date(date + Math.round(utcMinutes + (offset || 0)) * 60000), clock);
    return minuteClock(e.hour * 60 + e.minute);
  };
  const day = eventClock(noon - delta, settings.dayOffset), evening = eventClock(noon + delta, settings.eveningOffset);
  return day === evening ? { ...result, fallback: true } : { ...result, day, evening };
}
// Missing times resolve to the next valid minute. A scheduled time in a
// repeated hour occurs once, while the live clock can visit that hour twice.
function elapsedMinute(s, minute, secondHour = false) {
  const c = s.change;
  if (!c) return minute;
  if (minute >= c.from) return c.from + Math.max(0, minute - c.to);
  if (secondHour && minute >= c.to) return minute + c.from - c.to;
  return minute;
}
function wallMinute(s, elapsed) {
  const c = s.change;
  return c && elapsed >= c.from ? elapsed + c.to - c.from : elapsed;
}
function nextBoundary(s, name) {
  const now = elapsedMinute(s, s.minute, s.secondHour);
  const today = elapsedMinute(s, clockMinutes(s[name]));
  const tomorrow = name === "day" ? s.nextDay : s.nextEvening;
  return today > now ? today : elapsedMinute(s, 1440 + clockMinutes(tomorrow));
}
export function nextChange(s) {
  const day = nextBoundary(s, "day"), evening = nextBoundary(s, "evening");
  const minute = wallMinute(s, Math.min(day, evening));
  return { name: day < evening ? "Day" : "Evening", tomorrow: minute >= 1440, time: minuteClock(minute) };
}
function boundaryTime(s, now, boundary) {
  const remaining = boundary - elapsedMinute(s, s.minute, s.secondHour);
  return (Math.floor(+now / 60000) + remaining) * 60000;
}
export function nextDayStart(settings, now) {
  const s = scheduleFor(settings, now);
  return boundaryTime(s, now, nextBoundary(s, "day"));
}
export function nextChangeTime(settings, now) {
  const s = scheduleFor(settings, now);
  return boundaryTime(s, now, Math.min(nextBoundary(s, "day"), nextBoundary(s, "evening")));
}

export function manualMode(settings, now) {
  const { override, overrideUntil } = settings;
  if (!["light","dark"].includes(override)) return null;
  if (overrideUntil === undefined) return override;
  // A broken or expired timer must never become a permanent hold.
  return Number.isSafeInteger(overrideUntil) && overrideUntil > +now &&
    overrideUntil <= +now + 27 * 3600000 ? override : null;
}

export function isDayAt(s, minute) {
  const start = elapsedMinute(s, clockMinutes(s.day)), end = elapsedMinute(s, clockMinutes(s.evening));
  const t = elapsedMinute(s, minute, s.secondHour);
  return s.day < s.evening ? t >= start && t < end : t >= start || t < end;
}

// The theme changes at the boundary. Color travels between targets inside
// each interval. Compress both fades proportionally on very short nights.
const span = (a, b) => (b - a + 1440) % 1440;
function envelope(start, end, t, rise, fall) {
  const length = end - start, elapsed = t - start;
  if (elapsed < 0 || elapsed >= length) return 0;
  const scale = Math.min(1, length / (rise + fall || 1));
  const x = Math.min(rise ? elapsed / (rise * scale) : 1,
    fall ? (length - elapsed) / (fall * scale) : 1, 1);
  return x * x * (3 - 2 * x);
}

function windowFor(s, time, start, end, overnight = false) {
  if (start > end) {
    if (time < elapsedMinute(s, end)) {
      start = (overnight && s.previousEvening ? clockMinutes(s.previousEvening) : start) - 1440;
    } else {
      end = (overnight && s.nextDay ? clockMinutes(s.nextDay) : end) + 1440;
    }
  }
  return { wallStart: start, start: elapsedMinute(s, start), end: elapsedMinute(s, end) };
}
function nightFor(s, time, prefs) {
  const { wallStart, start, end } = windowFor(s, time, clockMinutes(s.evening), clockMinutes(s.day), true);
  const desired = prefs.peakTime || prefs.learnedPeak || (prefs.sleepEnabled && prefs.bedtime);
  const chosen = desired && elapsedMinute(s, wallStart + span(wallStart, clockMinutes(desired)));
  const peak = desired && chosen > start && chosen < end ? chosen : start + Math.round((end - start) / 2);
  return { start, end, peak };
}
function chartPeak(s,prefs) {
  const peak = nightFor(s, elapsedMinute(s, 0), prefs).peak;
  if (peak >= elapsedMinute(s,0) && peak < elapsedMinute(s,1440)) return peak;
  const tonight = nightFor(s, elapsedMinute(s, clockMinutes(s.evening)), prefs).peak;
  if (tonight < elapsedMinute(s,1440)) return tonight;
  return elapsedMinute(s, wallMinute(s,tonight) % 1440);
}
export function peakMinute(s, prefs) {
  return wallMinute(s,chartPeak(s,prefs));
}

// Slider positions count real minutes since local midnight. Two occurrences
// of a repeated wall time must be independently selectable, even at the peak.
export function previewAxis(s,prefs) {
  const origin = elapsedMinute(s,0), c = s.change;
  const length = elapsedMinute(s,1440) - origin;
  const position = (minute,secondHour=false) => elapsedMinute(s,minute,secondHour) - origin;
  function at(index) {
    const minute = wallMinute(s,index + origin);
    const repeated = !!c && minute >= c.to && minute < c.from;
    return { minute, repeated, secondHour:repeated && index + origin >= c.from };
  }
  return { length, position, at, peak:chartPeak(s,prefs) - origin };
}

// Stop at midnight so the next frame can use the new date's solar times.
export function advancePreview(s, minute, due, prefs) {
  const from = elapsedMinute(s, minute, s.secondHour);
  const peak = nightFor(s, from, prefs).peak;
  const showPeak = prefs.amplifier || prefs.fade === "smart" || prefs.morningFade === "smart";
  const end = Math.min(from + due, elapsedMinute(s, 1440));
  const hit = !!showPeak && peak > from && peak <= end;
  const to = hit ? peak : end;
  const c = s.change;
  return { minute: wallMinute(s, to), step: to - from, hit,
    secondHour: !!c && c.to < c.from && to >= c.from };
}

// Keep a gentle response around dusk even on a long winter night. The first
// component changes fastest about 45 minutes in. The rest spans the night
// up to the personal peak. Both have zero slope at the ends.
function smartRise(elapsed, duration) {
  const x = elapsed / duration;
  const n = Math.max(2, duration / 45);
  const twilight = 1 - (1 + n * x) * (1 - x) ** n;
  return 0.45 * twilight + 0.55 * x * x * (3 - 2 * x);
}

export function warmthAt(s, m, prefs) {
  const time = elapsedMinute(s, m, s.secondHour);
  const night = !isDayAt(s, m);
  const { strength, dayStrength = 0, fade = 60, morningFade = 60,
    sleepEnabled, bedtime, wake, sleepStrength } = prefs;
  const { start, end, peak } = nightFor(s, time, prefs);
  const limit = Math.max(0, Math.min(prefs.amplifier || 0, 4 * strength, 500 - strength));
  const before = peak - start, after = end - peak;
  const anchored = before > 0 && after > 0;
  const elapsed = time - start;
  const smartEvening = anchored && fade === "smart";
  const smartMorning = anchored && morningFade === "smart";
  const rise = fade === "smart" ? 60 : fade;
  const fall = morningFade === "smart" ? 60 : morningFade;
  const building = night && smartEvening && elapsed < before;
  const atPeak = night && anchored && Math.floor(time) === peak;
  const returning = smartMorning && night && elapsed >= before && !atPeak;
  const split = anchored && (limit > 0 || smartEvening || smartMorning);
  const evening = building ? smartRise(elapsed, before) :
    envelope(start, end, time, smartEvening ? before : split ? Math.min(before, rise) : rise,
      smartMorning ? after : split ? Math.min(after, fall) : fall);
  const base = dayStrength + (strength - dayStrength) * evening;
  const rest = sleepEnabled && windowFor(s, time, clockMinutes(bedtime), clockMinutes(wake));
  const sleep = rest ? envelope(rest.start, rest.end, time, rise, fall) : 0;
  const target = sleep ? base + (sleepStrength - base) * sleep : base;
  const phase = sleep > 0 ? "Bedtime" : returning ? "Morning" : night ? "Evening" : "Day";

  const taper = returning && !sleep;
  const level = (building || returning) && !sleep && dayStrength < strength
    ? Math.max(taper ? dayStrength + 0.1 : dayStrength, Math.min(strength - 0.1, Math.round(target * 10) / 10))
    : Math.round(target);

  // Multiplying both morning fades drains the amplifier early. Let it trail
  // the base by up to five points on its own scale instead.
  const ramp = returning ? 0.8 + 0.2 * evening : anchored ? envelope(start, end, time, before, after) : 0;
  const amount = limit * (atPeak ? 1 : ramp * evening) * (1 - sleep);
  // Keep the bars distinct on their 100% and 400% scales until sunrise.
  const scale = taper ? 10 : 1;
  const reserve = atPeak ? 0 : 1;
  const units = Math.max(taper && limit ? 1 : 0, Math.round(amount * scale));
  const extra = Math.max(0, Math.min(units, (500 - level) * scale,
    (taper ? Math.round(level * 40) : Math.ceil(level * 4)) - reserve, limit * scale - reserve)) / scale;
  const combined = Math.round(level + extra);
  return { theme: night ? "dark" : "light", phase, base: level, amplifier: extra,
    strength: taper && dayStrength < strength ? Math.min(499, Math.max(dayStrength + 1, combined)) : combined };
}

export function scheduledLight(s, m, prefs) {
  const { theme, phase, strength } = warmthAt(s, m, prefs);
  return { theme, phase, strength };
}

// One quarter-hour bucket per night, scoped to this timezone. A night belongs
// to the date it started even if its last activity was after midnight.
export function nightHistory(s, saved, active = false) {
  const dark = !isDayAt(s, s.minute);
  const previous = s.minute < clockMinutes(s.evening);
  const overnight = dark && s.evening > s.day;
  const start = clockMinutes(overnight && previous && s.previousEvening || s.evening);
  const end = clockMinutes(overnight && !previous && s.nextDay || s.day);
  const night = s.date - Number(previous);
  const records = new Map();
  if (saved?.zone === s.zone && Array.isArray(saved.rows)) {
    for (const row of saved.rows) {
      if (!Array.isArray(row)) continue;
      const [date, minute] = row;
      if (Number.isInteger(date) && date > night - 14 && date <= night &&
          Number.isInteger(minute) && minute >= 0 && minute < 1440) records.set(date, minute);
    }
  }
  const paused = saved?.paused === true;
  const length = span(start, end);
  if (dark && active && !paused) {
    const bucket = Math.floor(s.minute / 15) * 15;
    const minute = span(start, bucket) < length ? bucket : start;
    const last = span(start, records.get(night));
    if (!records.has(night) || last >= length || span(start, minute) > last) records.set(night, minute);
  }
  // New pairs keep the stored snapshot intact for the write comparison.
  const rows = [...records].sort(([a], [b]) => a - b);
  const history = { zone: s.zone, rows, ...(paused && { paused }) };
  const completed = rows.filter(([date, minute]) => {
    const offset = span(start, minute);
    return (!dark || date < night) && offset > 0 && offset < length;
  });
  const result = { history, completed, count: completed.length, peak: null,
    tonight: dark ? records.get(night) : undefined };
  if (completed.length < 3) return result;
  const offsets = completed.map(([, minute]) => span(start, minute)).sort((a, b) => a - b);
  const middle = Math.floor(offsets.length / 2);
  const median = (offsets[middle] + offsets[Math.floor((offsets.length - 1) / 2)]) / 2;
  result.peak = minuteClock(start + median);
  return result;
}
