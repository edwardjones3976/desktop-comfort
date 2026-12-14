# Desktop Comfort

A Windows tray app for local theme and screen warmth schedules. Drag the timeline or play a day to preview a transition inside the app. Day, evening and optional bedtime use the same curve as the scheduler.

## Plan a schedule offline

Open **Start here.html** from the extracted Windows ZIP in Edge or Chrome. For a source checkout, run `node setup/build.mjs` to create `bin/Start here.html`.

Drag the timeline, choose hours and adjust both sliders. **Use these levels as my defaults** sets the values that **Restore defaults** will bring back. **Save schedule** downloads a file with Smart fades and fixed hours that follow the destination PC’s clock. It contains no location or activity history.

On a fresh installation, choose **Schedule → Open backup**, select the downloaded file and review the settings. Choose **Restore settings**. The app stays off until you turn it on. For sunrise and sunset timing, set the location on that PC.

## Set up on this PC

Use a Windows x64 PC with the .NET SDK, .NET Framework 4.8 and Microsoft Edge WebView2 Runtime. Build in a user-writable, local checkout. In Command Prompt, from this repository, run

```bat
dotnet publish DesktopComfort.csproj -c Release -o "%LOCALAPPDATA%\Programs\Desktop Comfort"
"%LOCALAPPDATA%\Programs\Desktop Comfort\Desktop Comfort.exe" --shortcuts
```

Run the shortcut command once to add Desktop and Start menu entries and a Startup shortcut with `--tray`. Existing shortcuts to a different installation are preserved. Skip the command to run the executable directly without registering startup.

Open **Desktop Comfort**. The initial schedule is off. Choose fixed hours or solar times, confirm the time zone and enter local coordinates or use the location button. Save the schedule, then turn it on. Automatic follows the timeline. Day and Evening stay selected until you return to Automatic or a return timer ends.

While Desktop Comfort is off, right-click its tray icon to start directly in **Day**, **Evening** or **Automatic**. Choosing the checked mode preserves any pause and return timer. **Turn off**, **Day** and **Pause tint** can interrupt a fade to restore neutral colors.

Closing the window leaves the app in the tray. **Quit Desktop Comfort** releases the display effect. To disable automatic launch, remove its shortcut from the current user's Startup folder.

## Return to Automatic

Choose **Day** or **Evening**. Open **Return to Automatic** in the window or right-click the tray icon and open the same submenu. Choose **In 15 minutes**, **In 1 hour**, or **Next change**. The last option uses your saved schedule and time zone. **When I choose** keeps the manual setting indefinitely.

The header shows your active mode and warmth. The chart continues to show scheduled values. The app tracks the return timer and **Pause tint** separately, even while the window is hidden. A timed hold keeps its original deadline across restarts, schedule edits and clicks on the already selected tray mode.

Select **Automatic** to return early or **When I choose** to cancel the timer and keep the current appearance. Changing modes or switching off clears the timer.

## Pause tint

Select **Pause tint** at the top of the window or right-click the tray icon. Choose **15 minutes**, **1 hour**, or **Until sunrise**. With fixed hours, a sunrise offset, or fallback hours, the last option follows the next scheduled day start.

The pause removes Desktop Comfort’s tint while your Windows theme continues to follow the selected mode. The header and tray tooltip show when the tint returns. The timeline still previews the schedule. A pause survives an app restart and keeps its original deadline.

Choose **Resume tint** to return early. Automatic uses the current point on the curve. Manual Evening returns to the saved slider levels. Changing appearance mode or turning the app off cancels the pause.

## Warmth controls

**Automatic** follows the schedule. The sliders show your saved peak settings. The timeline meters show the levels at the selected time. Playing or dragging the timeline leaves the sliders alone.

**Test for 3s** briefly applies the exact sum of both sliders to all displays. The test leaves the theme, selected preview time, saved levels and mode intact. At 500 only red is visible. Select **Stop**, press Escape or switch windows to finish early. When the test ends, the app restores the prior tint and checks for any schedule changes.

**Use now** selects Evening and holds the exact sum of both sliders, including 100% and +400% for a total of 500. This switches Windows to dark mode and persists across restarts. **Resume schedule** returns to Automatic with your current slider values. **Day** keeps the screen neutral.

**Restore defaults** returns to Automatic, both Smart fades and this computer’s default peak values. Fresh installations use 85% and +0%. Location, peak timing, daytime warmth, bedtime and the on/off switch stay as configured. Save or discard pending schedule edits before restoring.

**Undo restore** brings back the previous levels, mode and fades, including after a restart. The values beneath the controls show what Undo will restore. Pausing and resuming tint keep Undo available. A timed mode that has expired returns to Automatic. A new schedule, mode or level change replaces the saved state and clears Undo.

This single undo entry stays in your local settings file. **Save a copy** omits it. Importing a backup or recovering a damaged schedule starts with no undo history.

## Preview and peak timing

Drag the marker, choose **Peak**, or select **Play day**. The clock, sample, bars and total follow the selected time. The orange line shows combined warmth. The violet line shows the amplifier. The two bars use separate scales, 0–100% for evening and 0–400% for the amplifier. The amplifier follows the evening fade, rises toward the peak, and tapers toward morning. In Automatic, a lower evening limit also limits the amplifier. An optional bedtime tint takes priority during its interval.

Select **Today** or the date above the chart to preview an exact date and time. The arrows move one day at a time. **Now** returns to the live schedule. Previewing leaves the Windows clock, saved settings and display alone unless you choose **Try on screen**.

The chart follows elapsed time in the schedule’s time zone. On a clock change day, select the clock change to jump to it. A skipped time moves to the next available minute. For a repeated time, choose **First pass** or **Second pass**. The slider visits both in order, including on a half-hour change.

A personal peak in a repeated interval occurs once on the first pass. The midpoint of a night can land on either pass. **Peak** and **Play day** follow the same occurrence as the live scheduler. Solar fades use sunset and sunrise from the same night.

**Evening fade → Smart · until peak** spreads the rise across the actual night. The first part follows dusk, then the bar continues toward the selected or learned peak. An earlier peak shortens the rise.

**Morning fade → Smart · from peak** eases both bars down to the start of day. The amplifier fades slightly faster. At sunrise (or your chosen day start) it reaches zero and the base reaches Day warmth. Both fades adapt to the selected or learned peak. New profiles start with both set to Smart. Existing fixed durations, Instant, bedtime tint and manual presets remain available.

**Try on screen** temporarily applies the selected tint to the Windows desktop. It leaves your saved schedule and Windows theme alone. Select **Now**, press Escape, switch windows or wait up to 30 seconds to restore the prior tint. At maximum warmth only red remains visible.

Choose **Adaptive** or **Personal peak** under Schedule, then save. A personal peak uses the selected time zone. A time outside the night falls back to the night midpoint. Check the preview after changing hours or location.

With Automatic enabled, a nonzero amplifier and Adaptive timing, the app checks for recent input during the night. It stores one last-active quarter-hour per night locally for up to 14 nights. It does not store keystrokes, window names or a detailed activity log. After three completed nights, the median last-active time sets the peak. Until then, the app uses bedtime if set, or the midpoint of the night. Other devices learn independently.

Under **Schedule**, open **Night history** to review the times behind the peak. Each date is the evening the night began. Activity after midnight updates that same night until day starts. The current night appears separately and does not affect its own peak.

**Pause learning** stops new activity checks and keeps eligible nights in the calculation. **Clear history → Clear and pause** removes the records on this PC and leaves learning paused across restarts. Choose **Resume learning** to start again. Personal peak ignores activity and lets you clear existing history without switching to Adaptive. Previously recorded times cannot be reconstructed.

## Move a schedule between PCs

In **Schedule**, save or discard pending edits. Choose **Save a copy**, check the comparison and select **Download copy**. The JSON file includes your saved levels, defaults, peak, fades and bedtime. Temporary modes, timers and night history stay on this PC.

By default a copy uses fixed hours on the destination PC’s clock. Solar schedules use the fallback hours. Select **Include location and time zone** to keep solar timing, offsets, coordinates and your chosen time zone. Keep that file private.

Choose **Open backup** to review the proposed changes. On an existing installation you can compare both schedules. Existing personal default levels stay in place unless you choose **Replace my default levels**. A file without coordinates keeps this PC’s saved coordinates available for solar mode.

**Cancel** or Escape closes the comparison without applying changes. **Restore settings** saves the schedule, ends any active holds and turns Desktop Comfort off. Turn it back on when ready. Your former settings replace `previous.json`, so keep a separate copy of any earlier backup you need.

## Recover a schedule

If settings become unreadable, Desktop Comfort stops applying the schedule. Tray commands cannot save over an invalid profile. **Check again** retries access without writing a file. If you still have the app open, the last working settings from this session may already be available to review.

Use **Choose backup** to select a valid Desktop Comfort JSON file. The previous save is normally named `previous.json` beside the executable. On a fresh installation, use **Open backup** under Schedule. If no usable backup is available, **Use defaults** lets you review a fresh profile.

Check the timing and levels, then choose **Restore settings** or **Save defaults**. The app stays off and drops manual holds and pause timers. Switch it on when ready. Saving uses normal backup rotation. If `settings.json` exists, it replaces `previous.json` even when damaged. Keep a separate copy of any file you want to retain before restoring. A fresh install and an empty `{}` file look identical to the Windows host at startup.

## Update and privacy

Quit from the tray before publishing a newer build to the same directory. Keep the installation local to this computer. The app stores settings, prior settings, WebView data and diagnostics beside the executable. The build supplies none of those files. Solar times are computed locally. The location button uses the browser's location permission.

The color matrix is an approximation on the app's own scale. Another active screen filter can prevent application. The app reports a conflict when it detects one. Pause other automatic theme controllers before enabling this one.

## Check the schedule

Run `node --test schedule.test.mjs tests/setup.test.mjs` with Node.js 22 or later. Tests use simulated displays. Microsoft WebView2 is restored from NuGet under its own license.

To check the Windows tray commands and deadlines without changing the display, run these commands from a Developer Command Prompt in the repository.

```bat
csc /nologo /codepage:65001 /platform:x64 /out:TrayScheduleTest.exe TraySchedule.cs tests\TrayScheduleTest.cs
TrayScheduleTest.exe
```

For a native timeout check, use an interactive Windows desktop. From a Developer Command Prompt in the repository, publish to a fresh local test directory and compile the probe beside the executable. The probe uses a separate controller at zero warmth and leaves the running app alone.

```bat
dotnet publish DesktopComfort.csproj -c Release -o bin\preview-check
csc /nologo /platform:x64 /out:bin\preview-check\PreviewTimeout.exe /reference:"bin\preview-check\Desktop Comfort.exe" tests\PreviewTimeout.cs
cd bin\preview-check
PreviewTimeout.exe
```
