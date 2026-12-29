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
  function mount(id) {
    const key = "StashMarks:job:" + id;
    const dialog = element("dialog", undefined, "sm-review");
    const launch = button("StashMarks", open, "sm-launch");
    document.body.append(launch, dialog);
    const active = () => dialog.isConnected && sceneId() === id;
    const head = element("header");
    head.append(element("h2","StashMarks"), button("Schließen", () => dialog.close()));
    const meta = element("p", "Atlas wird geladen …");
    const controls = element("div", undefined, "sm-controls");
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
    dialog.append(head, meta, controls, status, rows);
    let info, job, timer, loading = false, saving = false, polling = false;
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
        meta.textContent = "Atlas Action #" + info.root + " · " + info.tags.length + " Tags · " +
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
        else show(info.state);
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
          show(s);
        } else if (["READY","RUNNING","STOPPING"].includes(findJob?.status)) {
          status.textContent = mine ? (s.phase === "refine" ? "Feinprüfung" : "Erkennung") +
            " · " + (s.completed || 0) + " / " + (s.total || "…") +
            " Bilder. Du kannst das Fenster schließen." : "Auftrag #" + job.id + " in Stash …";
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
          "Der Scan sendet Einzelbilder und Action-Tag-Namen an dein konfiguriertes Ollama. Nur Speichern legt Marker an.";
        return;
      }
      if (s.fileId !== info.fileId || s.root !== info.root) {
        status.textContent = "Datei oder Atlas-Gruppe geändert. Bitte neu scannen.";
        return;
      }
      status.textContent = s.frames + " Bilder · " + s.suggestions.length + " Vorschläge · " +
        (s.suggestions.length ? "Prüfe Tag und Zeiten in Sekunden. Nur Speichern legt Marker an." :
          "Ggf. höhere Qualität oder niedrigere Mindestkonfidenz testen.");
      for (const item of s.suggestions) suggestion(item);
    }
    function suggestion(item) {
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
      row.append(field("Action · " + item.score + " %", select),field("Start (s)",a),field("Ende (s)",b),
        preview,save,button("Verwerfen", () => row.remove()), note);
      rows.append(row);
      async function create() {
        if (saving || job || !active()) return;
        saving = true;
        busy(true);
        try {
          const tag = info.tags.find(t => t.id === select.value);
          if (!tag) throw Error("Ein Action-Tag auswählen.");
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
    return () => { clearTimeout(timer); dialog.remove(); launch.remove(); };
  }
  let current, cleanup;
  function route() {
    const id = sceneId();
    if (current === id || !document.body) return;
    cleanup?.();
    current = id;
    cleanup = id ? mount(id) : null;
  }
  route();
  setInterval(route, 800);
})();
