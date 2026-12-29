(() => {
  "use strict";
  if (window.__stashMarks) return;
  window.__stashMarks = true;
  const sceneId = () => location.pathname.match(/\/scenes\/(\d+)(?:\/|$)/)?.[1];
  function element(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, fn, cls) {
    const b = element("button", text, cls);
    b.type = "button";
    b.onclick = fn;
    return b;
  }
  function field(text, control) {
    const label = element("label", text);
    label.append(control);
    return label;
  }
  function seconds(ms, label) {
    const i = element("input");
    i.type = "number";
    i.step = "0.001";
    i.min = "0";
    i.value = String(ms/1000);
    i.setAttribute("aria-label", label);
    return i;
  }
  function range(a, b, max) {
    const start = Math.round(a.valueAsNumber*1000), end = Math.round(b.valueAsNumber*1000);
    if (!(0 <= start && start < end && end <= max))
      throw Error("Zeitbereich prüfen. Das Ende muss nach dem Start und innerhalb der Szene liegen.");
    return {start, end};
  }
  async function gql(query, variables) {
    const response = await fetch("/graphql", {method:"POST", credentials:"same-origin",
      headers:{"Content-Type":"application/json"}, body:JSON.stringify({query, variables})});
    if (!response.ok) throw Error("Stash meldet HTTP " + response.status);
    const result = await response.json();
    if (result.errors?.length) throw Error(result.errors[0].message);
    return result.data;
  }
  async function command(mode, extra={}) {
    const data = await gql('mutation($args:Map!){runPluginOperation(plugin_id:"StashMarks",args:$args)}',
      {args:{mode,...extra}});
    let value = data.runPluginOperation;
    if (typeof value === "string") value = JSON.parse(value);
    value = value?.output ?? value;
    if (!value || value.problem) throw Error(value?.problem || "Keine Antwort von StashMarks.");
    return value;
  }
  function speed(s) {
    return s.calls ? s.calls+" Anfragen · Ø "+Math.round(s.seconds/s.calls)+" s" : "";
  }
  function setupDashboard() {
    const panel = element("dialog", undefined, "sm-review sm-dashboard");
    document.body.append(panel);
    const head = element("header");
    head.append(element("h2","StashMarks · Warteschlange"), button("Schließen",()=>panel.close()));
    const summary = element("p"), details = element("p"), note = element("small");
    note.setAttribute("role","status");
    function options(entries) {
      const select = element("select");
      for (const [k,v] of Object.entries(entries)) select.add(new Option(v,k));
      return select;
    }
    const controls = element("div",undefined,"sm-controls");
    const scope = options({unseen:"Noch nicht analysiert",unmarked:"Ohne Marker",all:"Alle Szenen",selected:"Auswahl"});
    const quality = options({low:"Low / Fast",middle:"Middle",high:"High / Precise"});
    const limit = element("input");
    limit.type="number";
    limit.min="0";
    limit.value="5";
    limit.setAttribute("aria-label","Maximale Szenenzahl");
    limit.step="1";
    const submit = button("Einreihen",enqueue,"sm-primary");
    controls.append(field("Szenen",scope),field("Qualität",quality),field("Limit (0 = alle)",limit),submit);
    const bar = element("div",undefined,"sm-controls");
    const filter = options({all:"Alle Einträge",open:"Offene Vorschläge",active:"In Arbeit",done:"Fertig",error:"Fehler"});
    const pause = button("Pausieren",()=>action(paused?"resume":"pause"));
    const retry = button("Fehler wiederholen",()=>action("retry"));
    const prev = button("Zurück",()=>{page--;refresh();}), next = button("Weiter",()=>{page++;refresh();});
    const pageInfo = element("span");
    bar.append(field("Ansicht",filter),pause,retry,button("Aktualisieren",refresh),prev,pageInfo,next);
    const list = element("section");
    const hint = element("p","Stapel verarbeiten ganze Szenen und senden Einzelbilder und Tag-Namen an das eingestellte Ollama.");
    panel.append(head,summary,controls,hint,bar,details,note,list);
    let page=0, timer, paused=false, ids=[], configured=false, version=0, auto=false;
    const names = {queued:"Wartet",running:"Analyse",done:"Fertig",error:"Fehler",skipped:"Übersprungen"};
    filter.onchange = () => {page=0;refresh();};
    async function refresh() {
      const token=++version;
      clearTimeout(timer);
      if (!panel.open) return;
      try {
        const data = await command("overview",{page,filter:filter.value});
        if (token!==version || !panel.open) return;
        if (!configured) {
          quality.value = Object.hasOwn({low:1,middle:1,high:1},data.quality) ? data.quality : "low";
          if (data.limit != null) limit.value = data.limit;
          configured=true;
        }
        const c = data.counts;
        paused=data.paused;
        auto=data.auto;
        pause.textContent = paused?"Fortsetzen":"Pausieren";
        retry.hidden=!c.error;
        summary.textContent = (paused?"Pausiert":!data.allowed?"Außerhalb des Zeitfensters":
          (c.queued||c.running)?"Aktiv":"Bereit") + " · " + (c.queued||0) + " warten · " + (c.done||0) +
          " fertig · " + (c.error||0) + " Fehler · " + data.pending + " offene Vorschläge";
        hint.textContent = "Ganze Szenen · Einzelbilder und Tags unter #4200 an Ollama · " +
          (auto?"Automatisch speichern ab "+data.autoThreshold+" %":"Alle Vorschläge manuell prüfen") +
          (data.window?" · "+data.window+" (Serverzeit)":"");
        details.textContent = (data.notice||"") + (data.eta?" · Geschätzte Restlaufzeit " +
          (data.eta<3600?Math.ceil(data.eta/60)+" min":(data.eta/3600).toFixed(1)+" h"):"");
        const pages=Math.max(1,Math.ceil(data.count/25));
        if(page>=pages) {page=pages-1;return refresh();}
        pageInfo.textContent = (page+1)+" / "+pages;
        prev.disabled=page===0;
        next.disabled=page+1>=pages;
        list.replaceChildren();
        if (!data.rows.length) list.append(element("p","Keine Einträge in dieser Ansicht."));
        for(const row of data.rows) {
          const line=element("div",undefined,"sm-line");
          const link=element("a",row.title || "Szene "+row.sid);
          link.href="/scenes/"+row.sid+(row.status==="done"?"?stashmarks=review":"");
          link.target="_blank";
          link.rel="noopener";
          const phase = names[row.status]+(row.status==="running"?" "+Math.floor(row.progress*100)+" %":"");
          line.append(link,element("span",row.quality),element("span",phase),
            element("span",row.status==="done"?row.checked+" / "+row.total+" geprüft":speed(row)));
          if(row.problem) line.append(element("small",row.problem));
          list.append(line);
        }
      } catch(e) {note.textContent=e.message;}
      finally {if(token===version && panel.open) timer=setTimeout(refresh,10000);}
    }
    async function action(mode) {
      try {
        await command(mode);
        note.textContent = mode==="pause"?"Pause nach der aktuellen Bildgruppe.":"";
        await refresh();
      } catch(e) {note.textContent=e.message;}
    }
    async function enqueue() {
      if(!limit.checkValidity() || !Number.isInteger(limit.valueAsNumber) || limit.valueAsNumber<0) {
        note.textContent="Als Limit eine ganze Zahl ab 0 eintragen.";return;
      }
      if(scope.value==="selected" && !ids.length) {note.textContent="Zuerst Szenen in der Liste auswählen.";return;}
      if(!configured) return;
      const args={mode:"enqueue",scope:scope.value,quality:quality.value,limit:limit.valueAsNumber};
      if(scope.value==="selected") args.ids=ids;
      const count = args.limit ? "Bis zu "+args.limit+" Szenen" : "Alle passenden Szenen";
      if(!window.confirm(count+" einreihen? "+(auto?"Automatisches Speichern ist aktiv.":"Die Marker werden erst nach deiner Prüfung angelegt."))) return;
      submit.disabled=true;
      try {
        const result=await gql('mutation($args:Map!){runPluginTask(plugin_id:"StashMarks",description:"StashMarks · Auswahl laden",args_map:$args)}',{args});
        note.textContent="Auswahl wird in Stash eingelesen (Auftrag #"+result.runPluginTask+").";
        page=0;filter.value="active";
        await refresh();
      } catch(e) {note.textContent=e.message;}
      finally {submit.disabled=false;}
    }
    function open(selection=[]) {
      ids=selection;
      scope.options[3].disabled=!ids.length;
      scope.options[3].textContent="Auswahl ("+ids.length+")";
      if(ids.length) scope.value="selected";
      else if(scope.value==="selected") scope.value="unseen";
      note.textContent="";
      if(!panel.open) panel.showModal();
      refresh();
    }
    const api=window.PluginApi;
    if(api?.patch?.before && api.React) {
      const R=api.React;
      api.patch.before("MainNavBar.MenuItems", props=>[{...props,children:R.createElement(R.Fragment,null,
        props.children,R.createElement("button",{type:"button",className:"btn btn-link nav-link",onClick:()=>open()},"StashMarks"))}]);
      api.patch.after("SceneList",(props,...rest)=>{
        const result=rest[rest.length-1];
        const selected=Array.from(props.selectedIds || [],String);
        if (!selected.length) return result;
        return R.createElement(R.Fragment,null,R.createElement("button",{type:"button",className:"btn btn-secondary mb-2",
          onClick:()=>open(selected)},"StashMarks · "+selected.length+" ausgewählt"),result);
      });
      const wake=()=>{if(!document.hidden) command("wake").catch(()=>{});};
      setTimeout(wake,5000);
      setInterval(wake,120000);
    } else {
      document.body.append(button("Stapel",()=>open(),"sm-launch sm-queue"));
    }
    return open;
  }
  let dashboard;
  function mount(id) {
    const key = "StashMarks:job:" + id;
    const dialog = element("dialog", undefined, "sm-review");
    const launch = button("StashMarks", open, "sm-launch");
    document.body.append(launch, dialog);
    const active = () => dialog.isConnected && sceneId() === id;
    const head = element("header");
    const switchView=button("Stapel prüfen",()=>{
      if (!saving && !job) {batchMode=!batchMode;render();}
    });
    switchView.hidden=true;
    head.append(element("h2","StashMarks"),switchView,
      button("Warteschlange",()=>{dialog.close();dashboard();}), button("Schließen", () => dialog.close()));
    const meta = element("p", "Tag-Gruppe wird geladen …");
    const controls = element("div", undefined, "sm-controls");
    const estimate = element("p");
    const status = element("p");
    status.setAttribute("role","status");
    const rows = element("section");
    const quality = element("select");
    for (const [value,name] of [["low","Low / Fast"],["middle","Middle"],["high","High / Precise"]])
      quality.add(new Option(name,value));
    quality.value = "middle";
    const start = seconds(0,"Scan ab"), end = seconds(0,"Scan bis");
    const fresh = element("input");
    fresh.type = "checkbox";
    const run = button("Scan starten", scan, "sm-primary");
    dialog.append(head, meta, controls, estimate, status, rows);
    function updateEstimate() {
      const profile = info?.profiles?.[quality.value];
      if (!profile) return;
      const duration = Math.round((end.valueAsNumber-start.valueAsNumber)*1000);
      if (!(duration>0 && duration<=info.duration)) {estimate.textContent="";return;}
      const [step,,fine,group]=profile;
      const interval=Math.min(step,Math.max({low:5000,middle:2000,high:1000}[quality.value],Math.floor(duration/6)));
      const images=Math.ceil(duration/interval);
      const calls=Math.ceil(images/group)*info.groups;
      estimate.textContent=images+" Stichproben · "+info.groups+" Tag-Gruppen · "+calls+
        " Modellanfragen ohne Cache"+(fine?" plus Feinprüfung":" · Kurze Ereignisse können fehlen");
    }
    controls.addEventListener("input", updateEstimate);
    controls.addEventListener("click", updateEstimate);
    let info, job, timer, loading = false, saving = false, polling = false;
    let batchMode = new URLSearchParams(location.search).get("stashmarks")==="review";
    function render() {
      switchView.hidden=info.batch?.phase!=="done";
      if (switchView.hidden || job) batchMode=false;
      switchView.textContent=batchMode?"Zum Einzelscan":"Stapel prüfen";
      controls.hidden=batchMode;
      estimate.hidden=batchMode;
      updateEstimate();
      show(batchMode?info.batch:info.state);
    }
    async function operation(mode) {
      let value = (await gql('mutation($args:Map!){runPluginOperation(plugin_id:"StashMarks",args:$args)}',
        {args:{sceneId:id, mode}})).runPluginOperation;
      if (typeof value === "string") value = JSON.parse(value);
      value = value?.output ?? value;
      if (!value) throw Error("Keine Plugin-Antwort. Python und Stash-Protokoll prüfen.");
      if (value.problem && mode !== "status") throw Error(value.problem);
      return value;
    }
    function busy(value) {
      for (const n of controls.querySelectorAll("input,button,select")) n.disabled = value;
      run.disabled = value || !info.configured;
      rows.inert = value;
    }
    function fill(s) {
      if (!s?.quality || s.fileId !== info.fileId) return;
      quality.value = s.quality;
      start.value = s.start/1000;
      end.value = s.end/1000;
    }
    async function open() {
      if (!active()) return;
      dialog.showModal();
      if (loading) return;
      if (info) {
        if (job) poll();
        return;
      }
      loading = true;
      try {
        info = await operation("catalog");
        meta.textContent = "Tag-Gruppe #" + info.root + " · " + info.tags.length + " Tags · " +
          info.model + (info.configured ? "" : " · Bitte Ollama-Adresse konfigurieren und Seite neu laden.");
        end.value = info.duration/1000;
        fill(info.state);
        controls.replaceChildren(field("Qualität",quality),field("Von (s)",start),field("Bis (s)",end),
          button("Erste 30 s", () => {start.value=0; end.value=Math.min(30,info.duration/1000);}),
          button("Ganze Szene", () => {start.value=0; end.value=info.duration/1000;}),
          field("Neu berechnen",fresh),run);
        try { job = JSON.parse(localStorage.getItem(key)); } catch {}
        busy(!!job);
        if (job) poll();
        else render();
      } catch (e) { meta.textContent = e.message; }
      finally { loading = false; }
    }
    async function scan() {
      if (job || saving || !active()) return;
      try {
        const request = Date.now().toString(36) + Math.random().toString(36).slice(2);
        const args = {mode:"scan", sceneId:id, fileId:info.fileId, quality:quality.value,
          request, fresh:fresh.checked, ...range(start,end,info.duration)};
        if (rows.querySelector(".sm-row") &&
            !window.confirm("Die bisherige Vorschlagsliste und ungespeicherte Änderungen ersetzen?")) return;
        busy(true);
        status.textContent = "Auftrag wird eingereiht …";
        const data = await gql('mutation($args:Map!,$desc:String!){runPluginTask(plugin_id:"StashMarks",args_map:$args,description:$desc)}',
          {args, desc:"StashMarks · Szene " + id});
        job = {id:data.runPluginTask, request};
        try { localStorage.setItem(key,JSON.stringify(job)); } catch {}
        rows.replaceChildren();
        fresh.checked = false;
        poll();
      } catch (e) { status.textContent = e.message; busy(false); }
    }
    async function poll() {
      if (polling || !active() || !dialog.open || !job) return;
      clearTimeout(timer);
      polling = true;
      try {
        const {findJob} = await gql('query($id:ID!){findJob(input:{id:$id}){status}}',{id:job.id});
        const s = await operation("status");
        const mine = s.request === job.request;
        if (mine && ["done","error"].includes(s.phase)) {
          info.state=s;
          show(s);
        } else if (["READY","RUNNING","STOPPING"].includes(findJob?.status)) {
          status.textContent = mine ? (s.phase === "refine" ? "Feinprüfung" : "Erkennung") +
            " · " + (s.completed || 0) + " / " + (s.total || "…") +
            " Bilder · " + speed(s) + " · Du kannst das Fenster schließen." : "Auftrag #" + job.id + " in Stash …";
          return;
        } else {
          status.textContent = "Scan unterbrochen oder beendet. Mit gleichen Einstellungen fortsetzen. Stash-Protokoll prüfen.";
        }
        job = null;
        try { localStorage.removeItem(key); } catch {}
        busy(false);
      } catch (e) { status.textContent = e.message + " · Erneuter Abruf folgt."; }
      finally {
        polling = false;
        if (job && active() && dialog.open) timer = setTimeout(poll, 4500);
      }
    }
    function show(s) {
      rows.replaceChildren();
      if (s.problem) { status.textContent = s.problem; return; }
      if (s.phase !== "done") {
        status.textContent = s.phase ? "Unvollständiger Scan. Mit gleichen Einstellungen fortsetzen." :
          "Der Scan sendet Einzelbilder und Tag-Namen an dein konfiguriertes Ollama. Nur Speichern legt Marker an.";
        return;
      }
      const allowed = new Set(info.tags.map(t => t.id));
      if (s.fileId !== info.fileId || s.root !== info.root || s.suggestions.some(item => !allowed.has(item.tag))) {
        status.textContent = "Datei oder Tag-Gruppe geändert. Bitte neu scannen.";
        return;
      }
      status.textContent = s.frames + " Bilder · " + s.suggestions.length + " Vorschläge · " +
        (s.suggestions.length ? "Prüfe Tag und Zeiten in Sekunden. Nur Speichern legt Marker an." :
          "Ggf. höhere Qualität oder niedrigere Mindestkonfidenz testen.");
      if (batchMode) status.textContent="Stapel · "+Object.keys(s.decisions||{}).length+" / "+
        s.suggestions.length+" geprüft · Nur offene Vorschläge werden angezeigt.";
      if(s.calls) status.textContent += " · " + speed(s);
      s.suggestions.forEach((item,index)=>{if(!s.decisions?.[index]) suggestion(item,index);});
    }
    function suggestion(item,index) {
      const row = element("div", undefined, "sm-row");
      const select = element("select");
      select.add(new Option("Tag auswählen …",""));
      for (const t of info.tags) select.add(new Option(t.name,t.id));
      select.value = item.tag;
      const a = seconds(item.start, "Markerstart"), b = seconds(item.end, "Markerende");
      const note = element("small");
      const save = button("Speichern", create, "sm-primary");
      const preview = button("Ansehen", () => {
        try {
          const video = document.querySelector(".video-js video") || document.querySelector("video");
          if (!video || !active()) throw Error("Kein Videoplayer verfügbar.");
          video.currentTime = range(a,b,info.duration).start/1000;
          dialog.close();
        } catch (e) { note.textContent = e.message; }
      });
      row.append(field("Tag · " + item.score + " %", select),field("Start (s)",a),field("Ende (s)",b),
        preview,save,button("Verwerfen", () => batchMode ? decide("reject") : row.remove()), note);
      rows.append(row);
      async function decide(action) {
        if (saving || job || !active()) return;
        saving=true;busy(true);
        try {
          const args={sceneId:id,index,action,request:info.batch.request};
          if (action==="save") args.changes={tag:select.value,...range(a,b,info.duration)};
          await command("decision",args);
          (info.batch.decisions ||= {})[index]=true;
          const remaining=info.batch.suggestions.length-Object.keys(info.batch.decisions).length;
          status.textContent=(action==="save"?"Gespeichert":"Verworfen")+" · "+remaining+" offen";
          row.remove();
        } catch(e) {note.textContent=e.message;}
        finally {saving=false;busy(false);}
      }
      async function create() {
        if (batchMode) return decide("save");
        if (saving || job || !active()) return;
        saving = true;
        busy(true);
        try {
          const selected = select.value;
          if (!selected) throw Error("Einen Tag auswählen.");
          const tag = (await operation("tags")).tags.find(t => t.id === selected);
          if (!tag) throw Error("Tag nicht mehr in der Gruppe. Seite neu laden.");
          const times = range(a,b,info.duration);
          const input = {scene_id:id, primary_tag_id:tag.id, title:tag.name,
            seconds:times.start/1000, end_seconds:times.end/1000};
          const {findScene:scene} = await gql('query($id:ID!){findScene(id:$id){files{id duration} scene_markers{seconds end_seconds primary_tag{id}}}}',{id});
          if (!active() || scene?.files[0]?.id !== info.fileId || input.end_seconds > scene.files[0].duration)
            throw Error("Szene geändert. Seite neu laden.");
          if (scene.scene_markers.some(m => m.primary_tag.id === tag.id && m.seconds < input.end_seconds &&
              (m.end_seconds > m.seconds ? m.end_seconds > input.seconds : m.seconds >= input.seconds)))
            throw Error("Für diesen Tag existiert bereits ein Marker im Zeitbereich.");
          await gql('mutation($input:SceneMarkerCreateInput!){sceneMarkerCreate(input:$input){id}}',{input});
          row.replaceChildren(element("span", tag.name + " · " + input.seconds + "–" + input.end_seconds + " s gespeichert. Für die Markeransicht ggf. Seite neu laden."));
          row.className = "sm-saved";
        } catch (e) { note.textContent = e.message; }
        finally { saving = false; busy(false); }
      }
    }
    if(batchMode) open();
    return () => { clearTimeout(timer); dialog.remove(); launch.remove(); };
  }
  let current, cleanup;
  function route() {
    const id = sceneId();
    if (!document.body) return;
    if (!dashboard) dashboard=setupDashboard();
    if (current === id) return;
    cleanup?.();
    current = id;
    cleanup = id ? mount(id) : null;
  }
  route();
  setInterval(route, 800);
})();
