const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const {parse} = require("graphql");
const yaml = require("yaml");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const manifest = yaml.parse(read("StashMarks.yml"));
assert.equal(manifest.name, "StashMarks");
const {window:w} = new JSDOM("<body><video></video></body>", {
  url:"http://localhost/scenes/7", runScripts:"outside-only"
});
const d = w.document;
const one = s => d.querySelector(s);
const button = name => [...d.querySelectorAll("button")].find(b => b.textContent === name);
const tick = () => new Promise(resolve => setImmediate(resolve));
w.HTMLDialogElement.prototype.showModal = function(){ this.open = true; };
w.HTMLDialogElement.prototype.close = function(){ this.open = false; };
let task;
const saved = [];
const markers = [{primary_tag:{id:"2"}, seconds:5, end_seconds:null}];
w.fetch = async (url, opts) => {
  assert.equal(url, "/graphql");
  const {query, variables:v} = JSON.parse(opts.body);
  parse(query);
  let data;
  if (v.args?.mode === "catalog") data = {runPluginOperation:{state:{}, root:"12", duration:80000,
      tags:[{id:"1",name:"Walking"},{id:"2",name:"Running"}], model:"demo", configured:true, fileId:"4"}};
  else if (v.args?.mode === "scan") {
    task = v.args;
    data = {runPluginTask:"7"};
  } else if (query.includes("findJob")) data = {findJob:{status:"FINISHED"}};
  else if (v.args?.mode === "status") data = {runPluginOperation:{request:task.request, phase:"done",
    fileId:"4",root:"12",frames:31,suggestions:[{tag:"1",start:0,end:7000,score:82}]}};
  else if (query.includes("findScene")) data = {findScene:{files:[{id:"4",duration:80}],scene_markers:markers}};
  else if (query.includes("sceneMarkerCreate")) {
    saved.push(v.input);
    data = {sceneMarkerCreate:{id:"11"}};
  } else throw Error(query);
  return {ok:true, json:async () => ({data})};
};
async function test() {
  w.eval(read(manifest.ui.javascript[0]));
  button("StashMarks").click();
  await tick();
  const quality = one(".sm-controls select");
  assert.deepEqual([...quality.options].map(o=>o.value),["low","middle","high"]);
  assert.equal(quality.value,"middle");
  quality.value = "high";
  button("Erste 30 s").click();
  button("Scan starten").click();
  await tick();
  assert.equal(task.end,30000);
  assert.equal(task.quality,"high");
  assert.equal(task.sceneId,"7");
  assert.equal(saved.length,0);
  const a = one('[aria-label="Markerstart"]'), b = one('[aria-label="Markerende"]');
  assert.equal(b.value, "7");
  one(".sm-row select").value="2";
  a.value="8";
  button("Speichern").click();
  await tick();
  assert.equal(saved.length,0);
  a.value="2.125";
  button("Speichern").click();
  await tick();
  assert.match(one("small").textContent,/bereits/);
  assert.equal(saved.length,0);
  markers[0].seconds=1;
  markers[0].end_seconds=4;
  button("Speichern").click();
  await tick();
  assert.equal(saved.length,0);
  a.value="4.25";
  b.value="6.5";
  button("Ansehen").click();
  assert.equal(one("video").currentTime,4.25);
  button("StashMarks").click();
  button("Speichern").click();
  await tick();
  assert.deepEqual(saved,[{scene_id:"7",primary_tag_id:"2",title:"Running",seconds:4.25,end_seconds:6.5}]);
  console.log("StashMarks review, preview, corrections and duplicate checks passed");
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>w.close());
