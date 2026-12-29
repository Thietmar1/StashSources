const assert=require("node:assert/strict");
const {body,prepare,match}=require("../discovery.js");
const sample={"34C-25-38":"pear","36-26-36":"hourglass","35-30-35":"rectangle",
  "34-34-35":"apple","39-28-34":"inverted","B86(E) W60 H98":"pear","86/60/98":"pear"};
for(const [raw,shape] of Object.entries(sample)) assert.equal(body(raw).shape,shape);
for(const raw of [null,"32C","90-60","0-0-0","34-00-38"]) assert.equal(body(raw),null);
const filters={allTags:["draußen"],anyTags:["POV","Studio"],excludeTags:["Cut"],
  shapes:["pear"],hair:["brown"],minHeight:155,maxHeight:170,group:"both",unseen:"only",similar:""};
const db={tags:["Outdoor","POV","Studio","Cut"].map((name,i)=>({id:String(i),name,aliases:i?[]:["Draußen"]})),
  people:Array.from({length:2353},(_,i)=>({id:String(i),name:"Profile "+i,
  gender:i%2?"FEMALE":"TRANSGENDER_FEMALE",hair_color:"Brown",height_cm:165,
  body:body(i===1?"35-30-35":"34C-25-38")}))};
db.people[2].hair_color="Blonde";
const row=(ids,ts=[0,1])=>({performers:ids.map(id=>({id:String(id)})),tags:ts.map(id=>({id:String(id)})),play_count:0});
const find=(f,scenes)=>match(scenes,prepare(db,f),f);
assert.equal(find(filters,[row([1,2]),row([0],[0]),row([0],[0,2,3]),row([0],[2]),{...row([0]),play_count:1}]).results.length,0);
assert.equal(find(filters,[row([0]),row([3])]).profiles.length,2);
assert.equal(find({...filters,group:"TRANSGENDER_FEMALE"},[row([0]),row([3])]).profiles.length,1);
assert.throws(()=>prepare(db,{...filters,excludeTags:["unknown"]}),/Unbekannter/);
assert.equal(find({...filters,similar:"Profile 0"},[row([0]),row([3])]).profiles[0].p.id,"3");
const scenes=Array.from({length:12000},(_,i)=>({...row([i%2353],i===11999?[0,1]:[0]),id:String(i+1)}));
assert.equal(find(filters,scenes).results[0].s.id,"12000");
db.studios=[{id:"s1",name:"Testhaus",aliases:["Haus"]},{id:"s2",name:"Anderes"}];
db.people.push({id:"m",name:"Max Muster",gender:"MALE",alias_list:["Max M"]},
  {id:"m2",name:"Kai",gender:"MALE",alias_list:["K"]});
const pair={...filters,cast:["Max M","Profile 0 #0"],studios:["Haus"],excludeStudios:["Anderes"]};
const duo={...row(["m",0]),studio:{id:"s1"}};
const trio={...row(["m",0,3]),studio:{id:"s1"}};
const other={...duo,studio:{id:"s2"}};
assert.equal(find(pair,[duo,trio,other,{...duo,studio:null},{...duo,...row([0])},{...duo,...row(["m",3])}]).results.length,2);
assert.equal(find({...pair,exactCast:true},[duo,trio]).results.length,1);
assert.equal(find({...pair,studios:[]},[duo,other]).results.length,1);
assert.equal(find({...pair,studios:["Testhaus","Anderes"],excludeStudios:[]},[duo,other]).results.length,2);
assert.equal(find({...pair,cast:["Profile 0","Profile 3"]},[trio]).results.length,1);
const noBody={...filters,shapes:[],hair:[],minHeight:0,maxHeight:0,cast:["Max Muster","Kai"],exactCast:true};
assert.equal(find(noBody,[row(["m","m2"]),row(["m",3,"m2"])]).results.length,1);
assert.throws(()=>prepare(db,{...pair,cast:["Max Muster","Max M"]}),/mehrfach/);
assert.throws(()=>prepare(db,{...pair,studios:["Anderes"]}),/gleichzeitig/);
assert.throws(()=>prepare(db,{...pair,cast:["Unknown"]}),/Unbekannter/);
assert.throws(()=>prepare(db,{...pair,studios:["Unknown"]}),/Unbekannter/);
assert.throws(()=>prepare(db,{...pair,cast:[],exactCast:true}),/Besetzung/);
scenes.at(-1).studio={id:"s1"};
scenes.at(-1).performers.push({id:"m"});
console.log("OK · studio inclusion/exclusion, aliases, exact and open cast, distinct IDs, mixed and same gender");
console.log("OK · shapes, aliases, cast, exclusions, reference, 12000 scenes / 2353 profiles");
module.exports={filters,db,scenes};
