const {JSDOM}=require("jsdom");
const {parse}=require("graphql");
const {readFileSync:read}=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const {filters,db,scenes}=require("./search.cjs");
const source=name=>read(path.join(__dirname,"..",name),"utf8");
const manifest=require("yaml").parse(source("StashDiscovery.yml"));
assert.equal(manifest.interface,"raw");
assert.equal(manifest.ui.javascript[0],"discovery.js");
const dom=new JSDOM("<!doctype html><body></body>",{url:"http://stash.test/scenes", runScripts:"outside-only"});
const w=dom.window,d=w.document,get=id=>d.getElementById("sd-"+id);
w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
let calls=0,pages=0;
w.fetch=async(url,params)=>{
  const {query,variables:v}=JSON.parse(params.body);
  assert.equal(url,"/graphql");parse(query);
  let data;
  if(query.includes("runPluginOperation")){
    assert.deepEqual(v,{args:{text:"test"}});calls++;
    data={runPluginOperation:{filters:{...filters,limit:20,favorite:false,unsupported:[],
      cast:["Max M","Profile "+(11999%2353)],exactCast:true,studios:["Haus"],excludeStudios:["Anderes"]}}};
  }else if(v.s) {
    assert.deepEqual(v.s,["12000"]);
    data={findScenes:{scenes:[{id:"12000",title:"<img src=x>",paths:{screenshot:"https://other.invalid/img"}}]},
      findPerformers:{performers:[]}};
  }else{
    const type=query.match(/find(Tags|Performers|Scenes|Studios)/)[1];
    if(type==="Scenes"){pages++;assert.match(query,/studio\{id\}/);}
    const rows=type==="Scenes"?scenes:type==="Tags"?db.tags:type==="Studios"?db.studios:db.people.map(p=>({...p,measurements:p.body?.shape==="pear"?"34-25-38":"35-30-35"}));
    data={["find"+type]:{[type.toLowerCase()]:rows.slice((v.page-1)*250,v.page*250),count:rows.length}};
  }
  return {ok:true,json:async()=>({data})};
};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  w.eval(source("discovery.js"));await tick();
  get("open").click();await tick();
  assert.match(get("coverage").textContent,/2353 von 2353/);
  get("text").value="test";get("ai").click();await tick();
  assert.equal(get("allTags").value,"draußen");
  assert.equal(get("cast").firstChild.value,"Max M");
  assert.equal(get("exactCast").checked,true);
  assert.equal(get("studios").firstChild.value,"Haus");
  get("go").click();await tick();
  assert.equal(get("status").textContent,"1 Szene · 1 passendes Profil");
  assert.equal(pages,48);assert.equal(calls,1);
  assert.equal(get("results").querySelectorAll("img").length,0);
  assert.match(get("results").textContent,/Testhaus.*Max Muster/);
  assert.equal(get("results").querySelector("a[href='/scenes/12000'] strong").textContent,"<img src=x>");
  get("go").click();await tick();assert.equal(pages,48);
  get("addCast").click();assert.equal(get("cast").children.length,3);
  get("form").reset();assert.equal(get("cast").children.length,2);
  assert.equal(get("cast").firstChild.value,"");assert.equal(get("exactCast").checked,false);
  get("excludeTags").value="Wrong";get("go").click();await tick();
  assert.match(get("status").textContent,/Unbekannter/);
  dom.window.close(); console.log("OK · DOM, YAML, GraphQL syntax, pagination, cache, image and text handling");
})().catch(err=>{console.error(err);process.exitCode=1;});
