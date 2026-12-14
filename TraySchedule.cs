using System;
using System.Windows.Forms;

// The page owns the saved schedule. Windows can wake it when a deadline passes while hidden.
internal sealed class TraySchedule {
    readonly ToolStripMenuItem pause = new ToolStripMenuItem("Pause tint");
    readonly ToolStripMenuItem resume = new ToolStripMenuItem("Resume tint");
    readonly ToolStripMenuItem automatic = new ToolStripMenuItem("Return to Automatic");
    readonly ToolStripItemCollection menu;
    long pauseUntil, returnAt;

    internal TraySchedule(ToolStripItemCollection menu, Action<string> run) {
        this.menu = menu;
        pause.Enabled = false;
        pause.DropDownItems.Add("15 minutes", null, (s,e) => run("window.pauseTint(15)"));
        pause.DropDownItems.Add("1 hour", null, (s,e) => run("window.pauseTint(60)"));
        pause.DropDownItems.Add("Until day start", null, (s,e) => run("window.pauseTint('day')"));
        resume.Available = false;
        resume.Click += (s,e) => run("window.pauseTint()");
        menu.Add(pause);
        menu.Add(resume);
        menu.Add(new ToolStripSeparator());
        foreach (string mode in new[] {"resume", "light", "dark"}) {
            string name = mode == "resume" ? "Automatic" : mode == "light" ? "Day" : "Evening";
            menu.Add(name, null, (s,e) => run("window.choose('" + mode + "')")).Name = mode;
        }
        automatic.Available = false;
        automatic.DropDownItems.Add("When I choose", null, (s,e) => run("window.setReturnTimer('manual')"));
        automatic.DropDownItems.Add("In 15 minutes", null, (s,e) => run("window.setReturnTimer(15)"));
        automatic.DropDownItems.Add("In 1 hour", null, (s,e) => run("window.setReturnTimer(60)"));
        automatic.DropDownItems.Add("Next change", null, (s,e) => run("window.setReturnTimer('next')"));
        menu.Add(automatic);
        menu.Add("Turn off", null, (s,e) => run("window.choose('off')")).Name = "off";
    }

    internal void Update(string[] fields) {
        if (fields.Length != 4 && fields.Length != 7) return;
        string mode = fields[1];
        bool paused = long.TryParse(fields[2], out pauseUntil) && pauseUntil > 0;
        resume.Available = paused;
        pause.Available = !paused;
        pause.Enabled = mode != "off";
        pause.DropDownItems[2].Text = fields[3];
        foreach (ToolStripItem item in menu) {
            var choice = item as ToolStripMenuItem;
            if (choice != null && !String.IsNullOrEmpty(choice.Name)) choice.Checked = choice.Name == mode;
        }

        automatic.Available = fields.Length == 7 && (mode == "light" || mode == "dark");
        returnAt = 0;
        if (!automatic.Available) return;
        bool timed = long.TryParse(fields[4], out returnAt) && returnAt > 0;
        automatic.Text = timed ? "Return to Automatic · " + fields[5] : "Return to Automatic";
        ((ToolStripMenuItem)automatic.DropDownItems[0]).Checked = !timed;
        automatic.DropDownItems[3].Text = "Next change · " + fields[6];
    }

    internal bool Due(long now) {
        bool tint = pauseUntil > 0 && pauseUntil <= now;
        bool mode = returnAt > 0 && returnAt <= now;
        if (tint) pauseUntil = 0;
        if (mode) returnAt = 0;
        return tint || mode;
    }
}
