import { isDayAt, minuteClock, nightHistory } from "./comfort-model.js?v=12";

const $ = id => document.getElementById(id);
const key = "comfort-night-hours-v1";
const panel = $("learning-panel"), show = $("show-learning"), pause = $("pause-learning");
const clear = $("reset-learning"), confirm = $("learning-confirm"), notice = $("learning-notice");
const dateLabel = new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric", timeZone:"UTC" });
let lastView, writeFailed = false;

function save(value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (writeFailed) notice.textContent = "";
    writeFailed = false;
    return true;
  } catch {
    writeFailed = true;
    notice.textContent = "Couldn’t save night history. Check local storage.";
    return false;
  }
}

export function historyFor(schedule, checkActivity) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {
    return { ...nightHistory(schedule), unreadable:true };
  }
  const active = checkActivity && saved?.paused !== true &&
    !isDayAt(schedule, schedule.minute) && checkActivity();
  const result = nightHistory(schedule, saved, active);
  if (active && JSON.stringify(result.history) !== JSON.stringify(saved)) save(result.history);
  result.hasHistory = !!saved?.rows?.length || result.history.rows.length > 0;
  return result;
}

export function displayLearning(learned, settings, peak, draft) {
  lastView = [learned, settings, peak, draft];
  const personal = $("comfort-timing").value === "custom";
  const { history, count, completed, unreadable, hasHistory, tonight } = learned;
  $("learning-info").hidden = personal && !hasHistory && !unreadable && panel.hidden;
  if ($("learning-info").hidden) return;
  const summary = learned.peak ? "Typical peak " + learned.peak : count + " of 3 nights";
  $("learning-state").textContent = unreadable ? "History unavailable" : writeFailed ? "History not saved" :
    personal ? "Learning off" : history.paused ? "Learning paused" : !settings.amplifier ? "Amplifier off" : summary;
  if (panel.hidden) return;
  $("learning-peak").textContent = personal ? "Personal peak " + peak :
    learned.peak ? "Peak " + peak : "Fallback peak " + peak;
  $("learning-count").textContent = learned.peak && !personal ? "Median of " + count + " nights" :
    count + (count === 1 ? " completed night" : " completed nights");
  $("learning-current").textContent = tonight == null ? "" : "This night so far · " + minuteClock(tonight);
  $("learning-nights").replaceChildren(...completed.map(([date,minute]) => {
    const item = document.createElement("li"), time = document.createElement("strong");
    time.textContent = minuteClock(minute);
    item.append(dateLabel.format(date * 86400000), time);
    return item;
  }));
  $("learning-reason").textContent =
    unreadable ? "Can’t read local history. Learning is suspended." :
    draft ? "Save or discard edits to manage history." :
    personal ? "Personal timing ignores night history." :
    history.paused ? (count ? "Saved nights still count while learning is paused." : "Resume to start learning again.") :
    !settings.enabled || settings.override ? "Learning requires Automatic." :
    !settings.amplifier ? "Learning requires an amplifier above 0%." :
    !learned.peak ? "Adaptive timing starts after three completed nights." : "";
  pause.textContent = history.paused ? "Resume learning" : "Pause learning";
  pause.hidden = personal;
  pause.disabled = unreadable || draft;
  clear.hidden = !unreadable && !hasHistory;
  clear.disabled = draft;
  if (draft || clear.hidden) askClear(false);
}

function askClear(asking) {
  confirm.hidden = !asking;
  $("learning-actions").hidden = asking;
}
function expand(open) {
  askClear(false);
  panel.hidden = !open;
  show.setAttribute("aria-expanded", String(open));
  if (open) displayLearning(...lastView);
  else {
    notice.textContent = "";
    $("learning-nights").replaceChildren();
    $("learning-current").textContent = "";
    if ($("comfort-timing").value === "custom" && !lastView[0].hasHistory && !lastView[0].unreadable) {
      $("learning-info").hidden = true;
      $("comfort-timing").focus({preventScroll:true});
    }
  }
}
function changeLearning(erase) {
  const [{history}] = lastView;
  const paused = erase || !history.paused;
  let value = {zone:history.zone, rows:[]};
  if (!erase) {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved?.rows)) value = {zone:saved.zone, rows:saved.rows};
    } catch {
      notice.textContent = "Couldn’t read night history.";
      return;
    }
  }
  if (!save({ ...value, ...(paused && {paused}) })) return;
  askClear(false);
  notice.textContent = erase ? "History cleared. Learning paused." : paused ? "Learning paused." : "Learning resumed.";
  (pause.hidden ? show : pause).focus({preventScroll:true});
  void window.tick();
}

show.onclick = () => expand(panel.hidden);
pause.onclick = () => changeLearning(false);
clear.onclick = () => { askClear(true); $("cancel-clear").focus(); };
$("clear-learning").onclick = () => changeLearning(true);
$("cancel-clear").onclick = () => { askClear(false); clear.focus(); };
panel.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  if (!confirm.hidden) $("cancel-clear").click();
  else { expand(false); show.focus(); }
});
