import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {fileURLToPath} from "node:url";

const read = path => readFileSync(new URL(path, import.meta.url));
const output = process.argv[2] || fileURLToPath(new URL("../bin/Start here.html", import.meta.url));
if (!/\.html$/i.test(output)) throw new Error("Choose an HTML destination.");

// file:// pages cannot import neighboring modules. Embed the same sources the app uses.
const imports = {};
for (const name of ["comfort-model", "controller", "sky"]) {
  const source = read("../web/" + name + ".js").toString()
    .replace(/from "\.\/comfort-model\.js\?v=\d+"/g, 'from "comfort-model"');
  imports[name] = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
}
const page = read("start.html").toString()
  .replace("<!-- dependencies -->", '<script type="importmap">' + JSON.stringify({imports}) + '</script>')
  .replace("../web/sunset.png", "data:image/png;base64," + read("../web/sunset.png").toString("base64"));
mkdirSync(dirname(output), {recursive:true});
writeFileSync(output, page);
console.log(output);
