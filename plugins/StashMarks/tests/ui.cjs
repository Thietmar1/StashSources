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
const patched = {};
w.PluginApi = {
  React:{Fragment:"fragment",createElement:(type,props,...children)=>({type,props,children})},
  patch:{before:(key,fn)=>patched[key]=fn,after:(key,fn)=>patched[key]=fn}
};
w.HTMLDialogElement.prototype.showModal = function(){ this.open = true; };
w.HTMLDialogElement.prototype.close = function(){ this.open = false; };
let task;
const saved = [], decisions = [];
let allowed = [{id:"1",name:"Walking"},{id:"2",name:"Running"}];
w.confirm=()=>true;
const markers = [{primary_tag:{id:"2"}, seconds:5, end_seconds:null}];
w.fetch = async (url, opts) => {
  assert.equal(url, "/graphql");
  const {query, variables:v} = JSON.parse(opts.body);
  parse(query);
  let data;
  if (v.args?.mode === "overview") data={runPluginOperation:{rows:[{sid:"7",title:"Test",quality:"low",
    status:"done",checked:0,total:2}],counts:{done:1},count:1,pending:2,allowed:true,quality:"low"}};
  else if (v.args?.mode === "enqueue") {task=v.args;data={runPluginTask:"4"};}
  else if (v.args?.mode === "decision") {decisions.push(v.args);data={runPluginOperation:{ok:true}};}
  else if (v.args?.mode === "tags") data = {runPluginOperation:{tags:allowed}};
  else if (v.args?.mode === "catalog") data = {runPluginOperation:{state:{}, root:"4200", duration:80000,
      profiles:{middle:[6000,320,3000,4],high:[2000,512,500,3]},groups:2,
      batch:{phase:"done",request:"batch1",fileId:"4",root:"4200",frames:12,
        suggestions:[{tag:"1",start:0,end:7000,score:72},{tag:"2",start:7000,end:11000,score:89}]},
      tags:[{id:"1",name:"Walking"},{id:"2",name:"Running"}], model:"demo", configured:true, fileId:"4"}};
  else if (v.args?.mode === "scan") {
    task = v.args;
    data = {runPluginTask:"7"};
  } else if (query.includes("findJob")) data = {findJob:{status:"FINISHED"}};
  else if (v.args?.mode === "status") data = {runPluginOperation:{request:task.request, phase:"done",
    fileId:"4",root:"4200",frames:31,suggestions:[{tag:"1",start:0,end:7000,score:82}]}};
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
  const quality = one("dialog:not(.sm-dashboard) .sm-controls select");
  assert.deepEqual([...quality.options].map(o=>o.value),["low","middle","high"]);
  assert.equal(quality.value,"middle");
  assert.match(d.body.textContent,/14 Stichproben · 2 Tag-Gruppen · 8 Modellanfragen/);
  quality.value = "high";
  button("Erste 30 s").click();
  assert.match(d.body.textContent,/15 Stichproben · 2 Tag-Gruppen · 10 Modellanfragen/);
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
  assert.match(one(".sm-row small").textContent,/bereits/);
  assert.equal(saved.length,0);
  const previous = allowed;
  allowed = allowed.slice(0,1);
  button("Speichern").click();
  await tick();
  assert.match(one(".sm-row small").textContent,/nicht mehr/);
  assert.equal(saved.length,0);
  allowed = previous;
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
  button("Stapel prüfen").click();
  button("Verwerfen").click();
  await tick();
  one('[aria-label="Markerende"]').value="10.5";
  button("Speichern").click();
  await tick();
  assert.equal(decisions.length,2);
  assert.equal(decisions[0].action,"reject");
  assert.equal(decisions[1].changes.end,10500);
  assert.equal(decisions[1].request,"batch1");
  button("Warteschlange").click();
  await tick();
  assert.equal(one(".sm-line a").pathname,"/scenes/7");
  assert.equal(one(".sm-line a").search,"?stashmarks=review");
  button("Einreihen").click();
  await tick();
  assert.deepEqual(task,{mode:"enqueue",scope:"unseen",quality:"low",limit:5});
  assert.equal(patched["MainNavBar.MenuItems"]({children:"items"})[0].children.children[0],"items");
  assert.equal(patched.SceneList({selectedIds:new Set()},undefined,"original"),"original");
  const selection=patched.SceneList({selectedIds:new Set(["7","8"])},undefined,"original");
  assert.equal(selection.children[1],"original");
  selection.children[0].props.onClick();
  await tick();
  button("Einreihen").click();
  await tick();
  assert.deepEqual(task.ids,["7","8"]);
  assert.equal(task.scope,"selected");
  console.log("StashMarks review, preview, corrections and duplicate checks passed");
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>w.close());
