;(() => {
  "use strict";
  const labels = {pear:"Pear", hourglass:"Hourglass", rectangle:"Rectangle",
                  apple:"Apple", inverted:"Inverted Triangle"};
  const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g," ");
  const list = s => s.split(",").map(x=>x.trim()).filter(Boolean);
  function body(raw) {
    const s = String(raw || "").toUpperCase().replace(/[:：]/g,"").trim();
    const m = s.match(/B\s*(\d{2,3}(?:\.\d+)?).*?W\s*(\d{2,3}(?:\.\d+)?).*?H\s*(\d{2,3}(?:\.\d+)?)/)
      || s.replace(/\s+/g,"").match(/^(\d{2,3})[A-Q]{0,4}[-–/X](\d{2,3})[-–/X](\d{2,3})(?!\d)/);
    if (!m) return null;
    const values = m.slice(1).map(n=>Math.round(Number(n)));
    const [b,w,h] = values[0]>60 ? values.map(n=>Math.round(n/2.54*10)/10) : values;
    if (b<24 || b>60 || w<16 || w>60 || h<24 || h>70) return null;
    // Thresholds follow Performers Toolkit 0.70.0, rounded to tenths of an inch.
    let shape = "rectangle";
    if (w >= Math.max(b,h)-1) shape = "apple";
    else if (Math.round(10*(h-b)) >= 36) shape = "pear";
    else if (Math.round(10*(b-h)) >= 36) shape = "inverted";
    else if (b-w >= 9 || h-w >= 10) shape = "hourglass";
    return {shape, sizes:[b,w,h]};
  }
  function resolveNames(rows,names=[],kind) {
    return names.map(name=>{
      const key = norm(name);
      const exact = rows.filter(t=>norm(t.name+" #"+t.id)===key || norm(t.name)===key);
      const hit = exact.length ? exact : rows.filter(t=>(t.alias_list||t.aliases||[]).some(a=>norm(a)===key));
      if (hit.length!==1) throw Error((hit.length?"Mehrdeutiger":"Unbekannter")+" "+kind+" „"+name+"“. Bitte aus der Liste wählen.");
      return hit[0].id;
    });
  }
  function prepare(db,f) {
    const [all,any,no] = [f.allTags,f.anyTags,f.excludeTags].map(names=>resolveNames(db.tags,names,"Tag"));
    const required=resolveNames(db.people,f.cast,"Profilname");
    const studios=resolveNames(db.studios,f.studios,"Studioname");
    const blocked=resolveNames(db.studios,f.excludeStudios,"Studioname");
    if(studios.some(id=>blocked.includes(id))) throw Error("Ein Studio ist gleichzeitig gewählt und ausgeschlossen.");
    if(new Set(required).size!==required.length) throw Error("Eine Person ist mehrfach ausgewählt.");
    if(f.exactCast && !required.length) throw Error("Bitte zuerst die gewünschte Besetzung angeben.");
    if (all.some(id=>no.includes(id)) || (any.length && any.every(id=>no.includes(id))))
      throw Error("Die Tagfilter widersprechen sich.");
    if (f.maxHeight && f.minHeight>f.maxHeight) throw Error("Die Mindestgröße ist höher als die Obergrenze.");
    const pool = db.people.filter(p=>["FEMALE","TRANSGENDER_FEMALE"].includes(p.gender));
    let ref;
    if (norm(f.similar)) {
      const hits = pool.filter(p=>[p.name,p.name+" #"+p.id].map(norm).includes(norm(f.similar)));
      if (hits.length!==1 || !hits[0].body) throw Error("Eindeutiges Vergleichsprofil mit vollständigen Maßen auswählen.");
      ref = hits[0];
    }
    const people = new Map(), hair=f.hair.map(norm);
    const namedOnly=required.length && !(ref || f.group!=="both" || f.favorite || f.minHeight ||
      f.maxHeight || hair.length || f.shapes.length);
    const candidates=namedOnly?db.people.filter(p=>required.includes(p.id)):pool;
    for(const p of candidates) {
      if ((f.group!=="both" && f.group!==p.gender) || (f.favorite && !p.favorite)
        || (f.minHeight && !(p.height_cm>=f.minHeight))
        || (f.maxHeight && !(p.height_cm && p.height_cm<=f.maxHeight))
        || (hair.length && !hair.includes(norm(p.hair_color)))
        || (f.shapes.length && !f.shapes.includes(p.body?.shape))) continue;
      let similarity = 0;
      if(ref) {
        if(p.id===ref.id || !p.body) continue;
        const delta = p.body.sizes.map((v,i)=>Math.abs(v-ref.body.sizes[i])/4);
        if (p.height_cm && ref.height_cm) delta.push(Math.abs(p.height_cm-ref.height_cm)/10);
        similarity = 1/(1+delta.reduce((a,b)=>a+b,0)/delta.length);
      }
      people.set(p.id,{p,similarity,count:0});
    }
    return {people,all,any,no,ref,required,studios,blocked};
  }
  function match(scenes,plan,f) {
    const {people,all,any,no,ref,required,studios,blocked} = plan;
    const results=[];
    for (const s of scenes) {
      if (f.unseen==="only" && s.play_count!==0) continue;
      if ((studios.length && !studios.includes(s.studio?.id)) || blocked.includes(s.studio?.id)) continue;
      if (!required.every(id=>s.performers.some(p=>p.id===id)) ||
        (f.exactCast && s.performers.length!==required.length)) continue;
      const tags = new Set(s.tags.map(t=>t.id));
      if (no.some(id=>tags.has(id)) || !all.every(id=>tags.has(id)) ||
        (any.length && !any.some(id=>tags.has(id)))) continue;
      const cast = s.performers.map(p=>people.get(p.id)).filter(Boolean);
      if (!cast.length) continue;
      cast.forEach(h=>h.count++);
      const score = Math.max(...cast.map(h=>h.similarity))*100 +
        (f.unseen==="prefer" && s.play_count===0 ? 20 : 0) + (s.rating100||0)/10;
      results.push({s,cast,score});
    }
    const profiles = [...people.values()].filter(h=>h.count).sort((a,b)=>
      b.similarity-a.similarity || b.count-a.count || a.p.name.localeCompare(b.p.name));
    results.sort((a,b)=>b.score-a.score || Number(b.s.id)-Number(a.s.id));
    return {results,profiles,ref};
  }
  async function gql(query,variables={}) {
    const res = await fetch("/graphql",{method:"POST",credentials:"same-origin",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({query,variables})});
    if(!res.ok) throw Error("Stash meldet HTTP "+res.status+". Anmeldung und Server prüfen.");
    const data = await res.json();
    if(data.errors?.length) throw Error(data.errors[0].message);
    return data.data;
  }
  async function pages(type,fields,progress) {
    const key="find"+type, prop=type.toLowerCase(), rows=[];
    for(let page=1;;page++) {
      const result=(await gql("query($page:Int!){"+key+
        '(filter:{per_page:250,page:$page,sort:"id",direction:ASC}){count '+prop+"{id "+fields+"}}}",{page}))[key];
      rows.push(...result[prop]);
      progress(rows.length,result.count);
      if(rows.length>=result.count) break;
      if(!result[prop].length) throw Error("Unvollständige Stash-Antwort. Bitte erneut laden.");
    }
    if(new Set(rows.map(r=>r.id)).size!==rows.length) throw Error("Doppelte Treffer beim Laden. Bitte erneut laden.");
    return rows;
  }
  if (typeof document==="undefined") {
    if(typeof module!=="undefined") module.exports={body,prepare,match,pages};
    return;
  }

  function install() {
    if(document.getElementById("sd-open")) return;
    const make = (tag,txt,cls)=>{
      const el=document.createElement(tag);
      if(txt!=null) el.textContent=txt;
      if(cls) el.className=cls;
      return el;
    };
    const open=make("button","✦  KI-Suche");
    open.id="sd-open";
    const dialog=make("dialog");
    dialog.id="sd-panel";
    dialog.setAttribute("aria-label","Stash Discovery");
    dialog.innerHTML=`
      <header><strong>Stash Discovery</strong><button id="sd-close" aria-label="Schließen">×</button></header>
      <main>
        <label>Was suchst du?
          <textarea id="sd-text" maxlength="1200" rows="2" placeholder="Outdoor und POV, Pear oder Hourglass, bevorzugt ungesehen"></textarea>
        </label>
        <div class="sd-bar"><button id="sd-ai">Mit KI in Filter übersetzen</button>
        <small>Nur dieser Text geht an den konfigurierten Ollama-Server.</small></div>
        <p id="sd-note" role="status"></p>
        <form id="sd-form">
        <fieldset><legend>Gemeinsamer Auftritt · Alle gewählten Personen müssen mitspielen</legend>
          <div class="sd-fields" id="sd-cast"></div>
          <div class="sd-bar"><button type="button" id="sd-addCast">+ Person</button>
            <label class="sd-check"><input type="checkbox" id="sd-exactCast"> Nur diese Besetzung</label>
          </div>
        </fieldset>
        <div class="sd-fields">
          <fieldset><legend>Studio · Eines dieser Studios</legend><div id="sd-studios"></div>
            <button type="button" id="sd-addStudio">+ Studio</button></fieldset>
          <fieldset><legend>Studios ausschließen</legend><div id="sd-excludeStudios"></div>
            <button type="button" id="sd-addExcluded">+ Ausschluss</button></fieldset>
        </div>
        <datalist id="sd-allPeople"></datalist><datalist id="sd-studioOptions"></datalist>
        <fieldset><legend>Figurtyp · Mehrfachauswahl möglich</legend>
          <div class="sd-bar" id="sd-shapes"></div>
        </fieldset>
        <div class="sd-fields">
          <label>Alle Szenentags<input id="sd-allTags" list="sd-tags" placeholder="Outdoor, POV"></label>
          <label>Mindestens einer<input id="sd-anyTags" list="sd-tags" placeholder="Alternativen"></label>
          <label>Ausgeschlossene Tags<input id="sd-excludeTags" list="sd-tags"></label>
          <label>Darstellerinnen<select id="sd-group"><option value="both">Cis und trans</option><option value="FEMALE">Cis</option><option value="TRANSGENDER_FEMALE">Trans</option></select></label>
          <label>Ähnlich wie<input id="sd-similar" list="sd-people" placeholder="Profilname"></label>
          <label>Haarfarben<input id="sd-hair" list="sd-colors" placeholder="Black, Brown"></label>
          <label>Größe ab (cm)<input type="number" id="sd-minHeight" min="100" max="230"></label>
          <label>Größe bis (cm)<input type="number" id="sd-maxHeight" min="100" max="230"></label>
          <label>Wiedergabe<select id="sd-unseen"><option value="any">Alle</option><option value="prefer">Ungesehen bevorzugen</option><option value="only">Nur ungesehen</option></select></label>
          <label>Treffer je Liste<input type="number" min="1" max="100" id="sd-limit" required value="20"></label>
          <label class="sd-check"><input type="checkbox" id="sd-favorite"> Nur favorisierte Darstellerinnen</label>
        </div>
        <small>Tags und Haarfarben mit Komma trennen. Die Suche verwendet die sichtbaren Filter.</small>
        <datalist id="sd-tags"></datalist><datalist id="sd-people"></datalist><datalist id="sd-colors"></datalist>
        <div class="sd-bar sd-actions"><button type="submit" class="sd-primary" id="sd-go">Suchen</button>
        <button type="reset">Zurücksetzen</button><button type="button" id="sd-reload">Daten neu laden</button></div>
        </form>
        <small id="sd-coverage"></small><p role="status" id="sd-status"></p>
        <div id="sd-results"></div>
      </main>`;
    document.body.append(open,dialog);
    const get=id=>dialog.querySelector("#sd-"+id);
    const status=t=>get("status").textContent=t;
    const note=t=>get("note").textContent=t;
    const form=get("form"), output=get("results");
    const shapeBoxes=Object.entries(labels).map(([k,v])=>{
      const label=make("label",null,"sd-check"), cb=make("input");
      cb.type="checkbox"; cb.value=k;
      label.append(cb,v); get("shapes").append(label);
      return cb;
    });
    let db=null,busy=false,source=null;
    const multi=["cast","studios","excludeStudios"];
    function addEntry(key,value="") {
      const box=get(key);
      const input=make("input");
      input.setAttribute("list",key==="cast"?"sd-allPeople":"sd-studioOptions");
      input.placeholder=(key==="cast"?"Person ":key==="studios"?"Studio ":"Ausschluss ")+(box.children.length+1);
      input.setAttribute("aria-label",input.placeholder);
      input.value=value;
      box.append(input);
      return input;
    }
    function populate(f) {
      for (const key of multi) {
        get(key).replaceChildren();
        for(const v of f[key]||[]) addEntry(key,v);
        while(get(key).children.length<(key==="cast"?2:1)) addEntry(key);
      }
      get("exactCast").checked=!!f.exactCast;
    }
    populate({});
    for (const [btn,key] of [["addCast","cast"],["addStudio","studios"],["addExcluded","excludeStudios"]])
      get(btn).onclick=()=>addEntry(key).focus();
    const arrays=["allTags","anyTags","excludeTags","hair"];
    const simple=["group","unseen","similar","minHeight","maxHeight","limit"];
    function fill(f) {
      populate(f);
      for(const k of arrays) get(k).value=f[k].join(", ");
      for(const k of simple) get(k).value=f[k]||"";
      get("favorite").checked=f.favorite;
      shapeBoxes.forEach(c=>c.checked=f.shapes.includes(c.value));
    }
    function read() {
      const f={shapes:shapeBoxes.filter(c=>c.checked).map(c=>c.value),favorite:get("favorite").checked};
      f.exactCast=get("exactCast").checked;
      for(const k of multi) f[k]=[...get(k).children].map(el=>el.value.trim()).filter(Boolean);
      for(const k of arrays) f[k]=list(get(k).value);
      for(const k of simple) f[k]=get(k).type==="number"?Number(get(k).value):get(k).value.trim();
      return f;
    }
    function options(id,values) {
      const frag=document.createDocumentFragment();
      for(const v of values) {const opt=make("option");opt.value=v;frag.append(opt);}
      get(id).replaceChildren(frag);
    }
    async function run(fn) {
      if(busy) return;
      busy=true;
      const controls=[...form.elements,get("text"),get("ai")];
      controls.forEach(e=>e.disabled=true);
      try {await fn();}
      catch(e) {status(e.message||"Unbekannter Fehler");}
      finally {controls.forEach(e=>e.disabled=false);busy=false;}
    }
    async function load() {
      status("Lade Tags und Profile …");
      const tags=await pages("Tags","name aliases",(n,total)=>status("Tags "+n+" / "+total));
      const studios=await pages("Studios","name aliases",(n,total)=>status("Studios "+n+" / "+total));
      const people=await pages("Performers","name alias_list gender measurements height_cm hair_color favorite",
        (n,total)=>status("Profile "+n+" / "+total));
      const pool=people.filter(p=>["FEMALE","TRANSGENDER_FEMALE"].includes(p.gender));
      for(const p of pool) p.body=body(p.measurements);
      const known=pool.filter(p=>p.body);
      options("tags",tags.map(t=>t.name).sort());
      options("allPeople",people.map(p=>p.name+" #"+p.id).sort());
      options("studioOptions",studios.map(s=>s.name+" #"+s.id).sort());
      options("people",known.map(p=>p.name+" #"+p.id).sort());
      options("colors",[...new Set(pool.map(p=>p.hair_color).filter(Boolean))].sort());
      get("coverage").textContent=known.length+" von "+pool.length+" weiblichen Profilen mit auswertbaren Maßen · "+tags.length+" Tags";
      get("coverage").textContent+=" · "+studios.length+" Studios";
      db={people,tags,studios}; status("");
    }
    open.onclick=()=>{
      dialog.showModal();
      if(!db) run(load);
    };
    get("close").onclick=()=>dialog.close();
    get("reload").onclick=()=>run(async()=>{
      db=null;get("coverage").textContent="";output.replaceChildren();await load();
    });
    get("ai").onclick=()=>run(async()=>{
      const text=get("text").value.trim();
      if(!text) throw Error("Bitte zuerst eine Beschreibung eingeben.");
      status("Ollama liest die Beschreibung …");note("");output.replaceChildren();
      const start=Date.now();
      const timer=setInterval(()=>status("Ollama übersetzt die Suche · "+Math.floor((Date.now()-start)/1000)+" s"),1000);
      let data;
      try {
        data=await gql('mutation($args:Map!){runPluginOperation(plugin_id:"StashDiscovery",args:$args)}',{args:{text}});
      } finally { clearInterval(timer); }
      let a=data.runPluginOperation;
      if(typeof a==="string") a=JSON.parse(a);
      a=a?.output??a;
      if(!a?.filters) throw Error(a?.problem||"Plugin-Antwort fehlt. Python 3 und Konfiguration prüfen.");
      fill(a.filters);source=text;
      note(a.filters.unsupported.length?"Nicht umgesetzt: "+a.filters.unsupported.join(" · "):"Filter übernommen. Bitte prüfen und auf „Suchen“ klicken.");
      status("");
    });
    get("text").oninput=()=>{note("Text geändert. Für die Übernahme bitte erneut übersetzen.");output.replaceChildren();};
    form.onreset=()=>{populate({});get("text").value="";source=null;note("");status("");output.replaceChildren();};
    form.oninput=()=>{status("");output.replaceChildren();};
    function card(grid,type,id,title,detail,imageUrl) {
      const link=make("a",null,"sd-card");
      link.href="/"+type+"/"+encodeURIComponent(id);
      link.target="_blank";link.rel="noopener noreferrer";
      if(imageUrl) {
        try {
          const url=new URL(imageUrl,location.href);
          if(url.origin===location.origin) {
            const img=make("img");img.alt="";img.loading="lazy";img.src=url.href;
            img.onerror=()=>img.remove();link.append(img);
          }
        } catch { /* Continue without a preview. */ }
      }
      link.append(make("strong",title),make("small",detail));grid.append(link);
    }
    function profileText(p) {
      return [labels[p.body?.shape],p.measurements,p.height_cm?p.height_cm+" cm":"",p.hair_color].filter(Boolean).join(" · ");
    }
    async function render({results,profiles,ref},f) {
      status((results.length===1?"1 Szene":results.length+" Szenen")+" · "+
        (profiles.length===1?"1 passendes Profil":profiles.length+" passende Profile")+
        (ref?" · Vergleich mit "+ref.name:""));
      if(!results.length) return;
      const top=results.slice(0,f.limit), persons=profiles.slice(0,f.limit);
      const details=await gql(`query($s:[ID!],$p:[ID!],$n:Int!){
        findScenes(ids:$s,filter:{per_page:$n}){scenes{id title paths{screenshot}}}
        findPerformers(ids:$p,filter:{per_page:$n}){performers{id image_path}}
      }`,{s:top.map(h=>h.s.id),p:persons.map(h=>h.p.id),n:f.limit});
      const names=new Map(db.tags.map(t=>[t.id,t.name]));
      const studioNames=new Map(db.studios.map(t=>[t.id,t.name]));
      const performerNames=new Map(db.people.map(t=>[t.id,t.name]));
      const pg=make("div",null,"sd-grid sd-profiles"),sg=make("div",null,"sd-grid");
      for(const {p,count} of persons) {
        const image=details.findPerformers.performers.find(x=>x.id===p.id)?.image_path;
        card(pg,"performers",p.id,p.name,[profileText(p),count+" Treffer"].filter(Boolean).join(" · "),image);
      }
      for(const {s,cast} of top) {
        const detail=details.findScenes.scenes.find(x=>x.id===s.id);
        const info=[studioNames.get(s.studio?.id),
          s.performers.map(({id})=>{
            const shape=cast.find(h=>h.p.id===id)?.p.body?.shape;
            return (performerNames.get(id)||"#"+id)+(shape?" ("+labels[shape]+")":"");
          }).join(", "),
          s.play_count===0?"Ungesehen":"",s.rating100?s.rating100+"/100":"",
          s.tags.map(t=>names.get(t.id)).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
        card(sg,"scenes",s.id,detail?.title||"Szene #"+s.id,info,detail?.paths?.screenshot);
      }
      const group=make("details");group.append(make("summary","Profile anzeigen ("+persons.length+")"),pg);
      output.append(group,make("h3","Szenen ("+top.length+")"),sg);
      get("status").scrollIntoView?.({block:"start"});
    }
    form.onsubmit=e=>{
      e.preventDefault();
      run(async()=>{
        output.replaceChildren();
        if(get("text").value.trim() && source!==get("text").value.trim())
          throw Error("Zuerst mit KI übersetzen oder den Text für eine manuelle Suche leeren.");
        if(!db) await load();
        const f=read(), plan=prepare(db,f);
        if(!plan.people.size) {status("Kein passendes Profil. Bitte die Filter prüfen.");return;}
        if(!db.scenes) db.scenes=await pages("Scenes","play_count rating100 studio{id} tags{id} performers{id}",
          (n,total)=>status("Szenen "+n+" / "+total));
        await render(match(db.scenes,plan,f),f);
      });
    };
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",install,{once:true});
  else install();
})();
