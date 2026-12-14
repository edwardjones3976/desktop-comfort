using System;
using System.Windows.Forms;

static class TrayScheduleTest {
    static void Check(bool ok, string what) {
        if (!ok) throw new InvalidOperationException(what);
    }

    [STAThread]
    static void Main() {
        using (var popup = new ContextMenuStrip()) {
            string command = null;
            var menu = popup.Items;
            var clock = new TraySchedule(menu, code => command = code);
            var auto = (ToolStripMenuItem)menu[menu.IndexOfKey("off") - 1];
            var pause = (ToolStripMenuItem)menu[0];
            var resume = (ToolStripMenuItem)menu[1];
            Check(!auto.Available && !pause.Enabled, "startup");

            clock.Update(new[] {"Off","off","0","Until sunrise","0","","07:00"});
            Check(!auto.Available && !pause.Enabled, "disabled");
            clock.Update(new[] {"On","dark","0","Until sunrise","0","","06:42"});
            Check(auto.Available && ((ToolStripMenuItem)menu["dark"]).Checked, "manual");
            Check(((ToolStripMenuItem)auto.DropDownItems[0]).Checked, "untimed");
            Check(auto.DropDownItems[3].Text.EndsWith("06:42"), "next change");
            var choices = new[] {"'manual'","15","60","'next'"};
            for (int i = 0; i < choices.Length; i++) {
                auto.DropDownItems[i].PerformClick();
                Check(command == "window.setReturnTimer(" + choices[i] + ")", "timer " + i);
            }
            foreach (var mode in new[] {"resume","dark","light","off"}) {
                menu[mode].PerformClick();
                Check(command == "window.choose('" + mode + "')", mode);
            }
            pause.DropDownItems[2].PerformClick();
            Check(command == "window.pauseTint('day')", "pause until sunrise");

            clock.Update(new[] {"Paused","light","200","Until day start","100","08:00","17:00"});
            Check(resume.Available && !pause.Available && auto.Text.EndsWith("08:00"), "both active");
            Check(!((ToolStripMenuItem)auto.DropDownItems[0]).Checked, "timed");
            Check(!clock.Due(99) && clock.Due(100) && !clock.Due(101) && clock.Due(200), "two deadlines");
            resume.PerformClick();
            Check(command == "window.pauseTint()", "resume tint");
            clock.Update(new[] {"Paused","dark","300","Until sunrise","300","09:00","17:00"});
            Check(clock.Due(310) && !clock.Due(311), "simultaneous deadlines after wake");
            clock.Update(new[] {"On","light","0","Until sunrise","500","09:00","17:00"});
            clock.Update(new[] {"On","resume","0","Until sunrise","0","","17:00"});
            Check(!auto.Available && !clock.Due(510), "canceled before deadline");
            clock.Update(new[] {"On","light","600","Until sunrise"});
            Check(!auto.Available && clock.Due(600), "old page on update");
        }
        Console.WriteLine("Tray commands, checked states, two independent timers, wake and cancellation passed.");
    }
}
