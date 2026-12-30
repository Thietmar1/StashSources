const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let JSDOM;
try { ({JSDOM} = require('jsdom')); }
catch { ({JSDOM} = require(require.resolve('jsdom', {paths:[path.join(__dirname,'../../../.verification')]}))); }
const {window:w} = new JSDOM('<body><video></video></body>', {url:'http://localhost/scenes/7',runScripts:'outside-only'});
const d = w.document, tick = () => new Promise(resolve => setImmediate(resolve));
const field = n => d.querySelector(`[data-f="${n}"]`);
const button = n => d.querySelector(`[data-a="${n}"]`);
const ctx = new Proxy({}, {get:(target,key) => target[key] || (()=>{}),set:(t,k,v)=>(t[k]=v,true)});
w.HTMLCanvasElement.prototype.getContext = () => ctx;
w.HTMLDialogElement.prototype.show = function(){this.open=true;};
w.ResizeObserver = class {observe(){} disconnect(){}};
w.requestAnimationFrame = () => 1; w.cancelAnimationFrame=()=>{};
w.confirm=()=>true;
let actions=[{at:0,pos:50},{at:100,pos:60},{at:200,pos:40},{at:300,pos:50}], revision='r1', saves=0, conflict=false;
w.fetch=async (url,options)=>{
  assert.equal(url,'/graphql');
  const {variables:{args}}=JSON.parse(options.body);
  assert.equal(args.scene_id,'7');
  let value;
  if(args.mode==='editor_load') value={script:{version:'1.0',actions,metadata:{keep:true}},revision,filename:'test.funscript',duration:1};
  else {
    assert.equal(args.mode,'editor_save');
    assert.equal(args.revision,revision);
    if(conflict) value={error:'Script changed since loading'};
    else {saves++; actions=args.actions; revision=`r${saves+1}`; value={saved:true,revision};}
  }
  return {ok:true,json:async()=>({data:{runPluginOperation:value}})};
};
async function click(name) { button(name).click(); await tick(); await tick(); }
async function main(){
  w.eval(fs.readFileSync(path.join(__dirname,'../editor.js'),'utf8'));
  w.FunscriptOllamaEditor.open('7'); await tick(); await tick();
  assert.match(d.body.textContent,/test.funscript/);
  assert.equal(button('save').disabled,true);
  field('start').value='0.1';field('end').value='0.2';field('value').value='200';
  await click('apply');
  assert.equal(button('save').disabled,false);
  await click('undo'); await click('redo'); await click('save');
  assert.equal(saves,1); assert.deepEqual(actions.map(p=>p.pos),[50,70,30,50]);
  assert.equal(button('save').disabled,true);
  // Invalid timing must leave the script intact and display an actionable error.
  field('tool').value='offset';field('value').value='-200'; await click('apply');
  assert.match(d.querySelector('.fo-status').textContent,/aufsteigende/);
  assert.equal(button('save').disabled,true);
  field('tool').value='amplitude';field('value').value='110'; await click('apply');
  conflict=true; await click('save');
  assert.match(d.querySelector('.fo-status').textContent,/changed since loading/);
  assert.equal(saves,1); assert.equal(button('save').disabled,false);
  // Cancellation keeps edits; closing after accepting removes the editor.
  w.confirm=()=>false; await click('close'); assert.ok(d.querySelector('dialog'));
  w.confirm=()=>true; await click('close'); assert.equal(d.querySelector('dialog'),null);
  w.close(); console.log('Editor UI load, selected transform, undo/redo, save, conflict and close: passed');
}
main().catch(e=>{console.error(e);w.close();process.exitCode=1;});
