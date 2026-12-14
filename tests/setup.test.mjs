import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSettingsStore } from "../web/controller.js";

test("offline planner uses the packaged curve and exports a local, inactive Smart profile", async t => {
  const dir = mkdtempSync(join(tmpdir(), "comfort-"));
  const path = join(dir, "Start here.html");
  t.after(() => { unlinkSync(path); rmdirSync(dir); });
  execFileSync(process.execPath, ["setup/build.mjs", path], { windowsHide: true });
  const html = readFileSync(path, "utf8");
  assert.doesNotMatch(html, /(?:src|href)="(?!data:|#)/);
  const { imports } = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)[1]);
  const code = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  execFileSync(process.execPath, ["--check", "--input-type=module"], { input: code, windowsHide: true });
  const model = imports["comfort-model"];
  const module = async name => {
    const source = Buffer.from(imports[name].split(",")[1], "base64").toString();
    return import("data:text/javascript," + encodeURIComponent(source.replaceAll('"comfort-model"', JSON.stringify(model))));
  };
  await module("sky");
  const { warmthAt } = await import(model);
  const { normalizeComfortSettings } = await module("controller");
  const profile = normalizeComfortSettings({ ...normalizeComfortSettings(null),
    strength: 100, amplifier: 400, peakTime: "04:45" });
  let file = "{}";
  const store = createSettingsStore({ Read: () => file, Save: text => { file = text; } });
  store.read();
  store.select(JSON.stringify(profile));
  store.recover();
  const saved = store.read();
  assert.deepEqual(saved, profile);
  assert.equal(saved.enabled, false);
  assert.equal(saved.zone, null);
  assert.equal(warmthAt(saved, 285, saved).strength, 500);
  assert.equal(warmthAt(saved, 420, saved).strength, 0);
});
