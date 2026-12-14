export function nextComfortChange(settings, now = new Date()) {
  if (!settings.enabled) return "Schedule saved. Turn on to follow it.";
  if (settings.override) return "Paused until you choose Automatic.";
  const changes = [["Day", settings.day], ["Evening", settings.evening]].map(([name, time]) => {
    const [hour, minute] = time.split(":").map(Number);
    const date = new Date(now);
    date.setHours(hour, minute, 0, 0);
    if (date <= now) date.setDate(date.getDate() + 1);
    return { name, date };
  }).sort((a, b) => a.date - b.date);
  const next = changes[0];
  const tomorrow = next.date.toDateString() !== now.toDateString();
  return next.name + (tomorrow ? " tomorrow at " : " at ") + next.date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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
function zonedParts(now, zone, clock = zoneClock(zone)) {
  return Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
}
export function scheduleFor(settings, now = new Date()) {
  const zone = settings.zone || localZone;
  const p = zonedParts(now, zone);
  const result = { date: Date.UTC(p.year, p.month - 1, p.day) / 86400000, day: settings.day, evening: settings.evening, zone, minute: p.hour * 60 + p.minute, fallback: false };
  if (settings.scheduleMode !== "solar") return result;
  const date = Date.UTC(p.year, p.month - 1, p.day);
  const g = 2 * Math.PI / 365 * (date - Date.UTC(p.year, 0, 1)) / 86400000;
  const eq = 229.18 * (.000075 + .001868*Math.cos(g) - .032077*Math.sin(g) - .014615*Math.cos(2*g) - .040849*Math.sin(2*g));
  const dec = .006918 - .399912*Math.cos(g) + .070257*Math.sin(g) - .006758*Math.cos(2*g) + .000907*Math.sin(2*g) - .002697*Math.cos(3*g) + .00148*Math.sin(3*g);
  const rad = Math.PI / 180, lat = settings.latitude * rad;
  const cosine = (Math.cos(90.833 * rad) - Math.sin(lat)*Math.sin(dec)) / (Math.cos(lat)*Math.cos(dec));
  if (!Number.isFinite(cosine) || Math.abs(cosine) >= 1) return { ...result, fallback: true };
  const noon = 720 - 4 * settings.longitude - eq, delta = Math.acos(cosine) / rad * 4;
  const eventClock = (utcMinutes, offset) => {
    const e = zonedParts(new Date(date + Math.round(utcMinutes + (offset || 0)) * 60000), zone);
    return minuteClock(e.hour * 60 + e.minute);
  };
  const day = eventClock(noon - delta, settings.dayOffset), evening = eventClock(noon + delta, settings.eveningOffset);
  return day === evening ? { ...result, fallback: true } : { ...result, day, evening };
}
// Resolve once when the user pauses. Walk real minutes so a missing wall time
// ends at the first valid minute and a repeated hour never extends the pause.
export function nextDayStart(settings, now) {
  let schedule = scheduleFor(settings, now);
  const date = schedule.date + Number(schedule.minute >= clockMinutes(schedule.day));
  const clock = zoneClock(schedule.zone);
  const first = Math.floor(now.getTime() / 60000) + 1;
  for (let minute = first; minute < first + 27 * 60; minute++) {
    const instant = minute * 60000;
    const p = zonedParts(instant, schedule.zone, clock);
    if (Date.UTC(p.year, p.month - 1, p.day) / 86400000 < date) continue;
    if (schedule.date !== date) schedule = scheduleFor(settings, new Date(instant));
    if (p.hour * 60 + p.minute >= clockMinutes(schedule.day)) return instant;
  }
  throw new Error("Day start unavailable. Choose a shorter pause.");
}

export function isDayAt({ day, evening }, minute) {
  const start = clockMinutes(day), end = clockMinutes(evening);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}


// The theme changes at the boundary. Color travels between targets inside
// each interval. Compress both fades proportionally on very short nights.
const span = (a, b) => (b - a + 1440) % 1440;
function envelope(start, end, t, rise, fall) {
  const length = span(start, end), elapsed = span(start, t);
  if (!length || elapsed >= length) return 0;
  const scale = Math.min(1, length / (rise + fall || 1));
  const x = Math.min(rise ? elapsed / (rise * scale) : 1,
    fall ? (length - elapsed) / (fall * scale) : 1, 1);
  return x * x * (3 - 2 * x);
}

// Keep the peak within this night's usable interval. Early/late peaks compress
// the nearest fade so the two channels meet the requested time without a step.
export function peakMinute(s, prefs) {
  const start = clockMinutes(s.evening), length = span(start, clockMinutes(s.day));
  const desired = prefs.peakTime || prefs.learnedPeak || (prefs.sleepEnabled && prefs.bedtime);
  const offset = desired && span(start, clockMinutes(desired));
  const midpoint = Math.round(length / 2);
  return (start + (offset > 0 && offset < length ? offset : midpoint)) % 1440;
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
  const night = !isDayAt(s, m);
  const { strength, dayStrength = 0, fade = 60, morningFade = 60,
    sleepEnabled, bedtime, wake, sleepStrength } = prefs;
  const start = clockMinutes(s.evening), end = clockMinutes(s.day);
  const limit = Math.max(0, Math.min(prefs.amplifier || 0, 4 * strength, 500 - strength));
  const peak = peakMinute(s, prefs);
  const before = span(start, peak), after = span(peak, end);
  const anchored = before > 0 && after > 0;
  const elapsed = span(start, m);
  const smartEvening = anchored && fade === "smart";
  const smartMorning = anchored && morningFade === "smart";
  const rise = fade === "smart" ? 60 : fade;
  const fall = morningFade === "smart" ? 60 : morningFade;
  const building = smartEvening && elapsed < before;
  const atPeak = anchored && Math.floor(m) === peak;
  const returning = smartMorning && night && elapsed >= before && !atPeak;
  const split = anchored && (limit > 0 || smartEvening || smartMorning);
  const evening = building ? smartRise(elapsed, before) :
    envelope(start, end, m, smartEvening ? before : split ? Math.min(before, rise) : rise,
      smartMorning ? after : split ? Math.min(after, fall) : fall);
  const base = dayStrength + (strength - dayStrength) * evening;
  const sleep = sleepEnabled ? envelope(clockMinutes(bedtime), clockMinutes(wake), m, rise, fall) : 0;
  const target = sleep ? base + (sleepStrength - base) * sleep : base;
  const phase = sleep > 0 ? "Bedtime" : returning ? "Morning" : night ? "Evening" : "Day";

  const taper = returning && !sleep;
  const level = (building || returning) && !sleep && dayStrength < strength
    ? Math.max(taper ? dayStrength + 0.1 : dayStrength, Math.min(strength - 0.1, Math.round(target * 10) / 10))
    : Math.round(target);

  // Multiplying both morning fades drains the amplifier early. Let it trail
  // the base by up to five points on its own scale instead.
  const ramp = returning ? 0.8 + 0.2 * evening : anchored ? envelope(start, end, m, before, after) : 0;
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
  const start = clockMinutes(s.evening), end = clockMinutes(s.day);
  const night = s.date - Number(s.minute < start);
  const rows = (saved?.zone === s.zone && Array.isArray(saved.rows) ? saved.rows : [])
    .filter(row => Array.isArray(row) && Number.isInteger(row[0]) &&
      row[0] > s.date - 15 && row[0] <= s.date && Number.isInteger(row[1]) &&
      row[1] >= 0 && row[1] < 1440);
  const dark = !isDayAt(s, s.minute);
  if (dark && active) {
    const bucket = Math.floor(s.minute / 15) * 15;
    const minute = span(start,bucket) < span(start,end) ? bucket : start;
    const previous = rows.find(row => row[0] === night);
    if (!previous) rows.push([night, minute]);
    else if (span(start, minute) > span(start, previous[1])) previous[1] = minute;
  }
  const history = { zone: s.zone, rows: rows.slice(-14) };
  const offsets = history.rows.filter(([date]) => date < (dark ? night : night + 1))
    .map(([, minute]) => span(start, minute))
    .filter(n => n > 0 && n < span(start, end))
    .sort((a,b) => a-b);
  if (offsets.length < 3) return {history, count:offsets.length, peak:null};
  const middle = Math.floor(offsets.length / 2);
  const median = (offsets[middle] + offsets[Math.floor((offsets.length - 1) / 2)]) / 2;
  return { history, count: offsets.length,
    peak: minuteClock(start + median) };
}
