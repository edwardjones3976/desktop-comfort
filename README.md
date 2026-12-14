# Desktop Comfort

A Windows tray app for local theme and screen warmth schedules. Drag the timeline or play a day to preview a transition inside the app. Day, evening and optional bedtime use the same curve as the scheduler.

## Set up on this PC

Use a Windows x64 PC with the .NET SDK, .NET Framework 4.8 and Microsoft Edge WebView2 Runtime. Build in a user-writable, local checkout. In Command Prompt, from this repository, run

```bat
dotnet publish DesktopComfort.csproj -c Release -o "%LOCALAPPDATA%\Programs\Desktop Comfort"
"%LOCALAPPDATA%\Programs\Desktop Comfort\Desktop Comfort.exe" --shortcuts
```

Run the shortcut command once to add Desktop and Start menu entries and a Startup shortcut with `--tray`. Existing shortcuts to a different installation are preserved. Skip the command to run the executable directly without registering startup.

Open **Desktop Comfort**. The initial schedule is off. Choose fixed hours or solar times, confirm the time zone and enter local coordinates or use the location button. Save the schedule, then turn it on. Automatic follows the timeline. Day and Evening stay selected until you return to Automatic.

Closing the window leaves the app in the tray. **Quit Desktop Comfort** releases the display effect. To disable automatic launch, remove its shortcut from the current user's Startup folder.

## Update and privacy

Quit from the tray before publishing a newer build to the same directory. Keep the installation local to this computer. The app stores settings, prior settings, WebView data and diagnostics beside the executable. The build supplies none of those files. Solar times are computed locally. The location button uses the browser's location permission.

The color matrix is an approximation on the app's own scale. Another active screen filter can prevent application. The app reports a conflict when it detects one. Pause other automatic theme controllers before enabling this one.

## Check the schedule

Run `node --test schedule.test.mjs` with Node.js 22 or later. Tests use simulated displays. Microsoft WebView2 is restored from NuGet under its own license.
