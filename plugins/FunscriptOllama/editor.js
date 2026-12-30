/* Original primary-axis editor. No FunGen code or models. */
(function (root) {
  "use strict";
  const copy = a => a.map(p => ({ at: p.at, pos: p.pos }));
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  function validate(actions) {
    if (!Array.isArray(actions) || actions.length > 1000000) throw Error("Ungültige Punktliste (max. 1 Million).");
    let last = -1;
    return actions.map(p => {
      if (!p || !Number.isSafeInteger(p.at) || p.at < 0 || p.at <= last ||
          !Number.isFinite(p.pos) || p.pos < 0 || p.pos > 100) {
        throw Error("Punkte brauchen aufsteigende ganzzahlige Zeiten und Positionen von 0 bis 100.");
      }
      last = p.at;
      return { at: p.at, pos: p.pos };
    });
  }
  function transform(actions, kind, value, start, end) {
    const result = copy(actions);
    const selected = i => actions[i].at >= start && actions[i].at <= end;
    if (!Number.isFinite(value)) throw Error("Bitte eine gültige Zahl eingeben.");
    result.forEach((p, i) => {
      if (!selected(i)) return;
      if (kind === "amplitude") p.pos = clamp(50 + (p.pos - 50) * value / 100, 0, 100);
      if (kind === "invert") p.pos = 100 - p.pos;
      if (kind === "offset") p.at += Math.round(value);
      if (kind === "smooth") {
        // Time-weighted triangular neighbourhood, bounded to the selection.
        const radius = clamp(value, 0, 1000);
        let total = p.pos, weight = 1;
        for (const step of [-1, 1]) {
          for (let j = i + step; j >= 0 && j < actions.length && selected(j); j += step) {
            const distance = Math.abs(actions[j].at - p.at);
            if (distance >= radius) break;
            const w = 1 - distance / radius;
            total += actions[j].pos * w; weight += w;
          }
        }
        p.pos = total / weight;
      }
    });
    if (kind === "limit") {
      if (value <= 0) throw Error("Geschwindigkeitsgrenze muss positiv sein.");
      for (let i = 1; i < result.length; i++) {
        if (!selected(i)) continue;
        const step = value * (result[i].at - result[i - 1].at) / 1000;
        result[i].pos = clamp(result[i].pos, result[i - 1].pos - step, result[i - 1].pos + step);
      }
      // Respect the unedited point just after the selected region too.
      for (let i = result.length - 2; i >= 0; i--) {
        if (!selected(i)) continue;
        const step = value * (result[i + 1].at - result[i].at) / 1000;
        result[i].pos = clamp(result[i].pos, result[i + 1].pos - step, result[i + 1].pos + step);
      }
    }
    return validate(result);
  }
  function diagnose(actions, limit) {
    let speed = 0, violations = 0, pauses = 0, jitter = 0;
    const issues = [];
    actions.forEach((p, i) => {
      if (!i) return;
      const prev = actions[i - 1], dt = p.at - prev.at;
      const v = Math.abs(p.pos - prev.pos) * 1000 / dt;
      speed = Math.max(speed, v);
      if (v > limit + 1e-8) { violations++; if (issues.length < 50) issues.push({ at: p.at, label: "Geschwindigkeit" }); }
      if (dt >= 5000) pauses++;
      if (i > 1 && (p.pos - prev.pos) * (prev.pos - actions[i - 2].pos) < 0 &&
          Math.abs(p.pos - prev.pos) < 2) jitter++;
    });
    return { speed, violations, pauses, jitter, issues };
  }
  const api = { validate, transform, diagnose };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  root.FunscriptOllamaEditor = { ...api, open };
  async function operation(args) {
    const response = await fetch("/graphql", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: 'mutation($args:Map!){runPluginOperation(plugin_id:"FunscriptOllama",args:$args)}', variables: { args } }) });
    if (!response.ok) throw Error(`Stash antwortet mit HTTP ${response.status}`);
    const body = await response.json();
    if (body.errors?.length) throw Error(body.errors.map(e => e.message).join("; "));
    let value = body.data?.runPluginOperation;
    if (typeof value === "string") value = JSON.parse(value);
    if (!value || value.error) throw Error(value?.error || "Keine Antwort vom Plugin.");
    return value;
  }
  function open(sceneId) {
    if (document.querySelector(".fo-editor")) { document.querySelector(".fo-editor").focus(); return; }
    const panel = document.createElement("dialog");
    panel.className = "fo-editor";
    panel.setAttribute("aria-label", "Funscript Editor");
    // Static markup only; filenames, errors and metadata are inserted as text.
    panel.innerHTML = `
      <header><div><strong>Funscript Editor</strong><small>Primäre Achse · mit dem Stash-Video verbunden</small></div>
      <button data-a="close" aria-label="Editor schließen">×</button></header>
      <div class="fo-toolbar">
        <button data-a="load">Von Stash laden</button><label class="fo-file">Datei importieren<input type="file" accept=".funscript,.json"></label>
        <button data-a="save">In Stash speichern</button><button data-a="export">Kopie herunterladen</button>
        <button data-a="undo">Rückgängig</button><button data-a="redo">Wiederholen</button>
        <button data-a="play">Video abspielen / pausieren</button>
      </div>
      <p class="fo-status" role="status" aria-live="polite"></p>
      <div class="fo-toolbar"><label>Von (s) <input data-f="start" type="number" min="0" step="0.001" value="0"></label>
        <label>Bis (s) <input data-f="end" type="number" min="0" step="0.001" value="30"></label>
        <button data-a="all">Ganzes Script</button><button data-a="here">20 s um Videozeit</button>
        <span class="fo-time">Video: –</span></div>
      <canvas tabindex="0" aria-label="Script-Kurve: klicken wählt einen Punkt und springt im Video dorthin"></canvas>
      <div class="fo-legend"><span>━━ Bearbeitung</span><span>┄┄ Geladene Fassung</span><span>│ Videozeit</span></div>
      <div class="fo-toolbar"><label>Punktzeit (s) <input data-f="at" type="number" min="0" step="0.001"></label>
        <label>Position <input data-f="pos" type="number" min="0" max="100" step="1" value="50"></label>
        <button data-a="point">Punkt ändern</button><button data-a="add">Bei Videozeit hinzufügen</button><button data-a="delete">Punkt löschen</button></div>
      <div class="fo-toolbar"><label>Bereichswerkzeug <select data-f="tool">
        <option value="amplitude">Amplitude (%)</option><option value="offset">Zeitversatz (ms)</option>
        <option value="smooth">Glätten (ms)</option><option value="limit">Geschwindigkeit (Positionen/s)</option>
        <option value="invert">Invertieren</option></select></label>
        <label>Wert <input data-f="value" type="number" value="100" step="1"></label>
        <button data-a="apply">Auf sichtbaren Bereich anwenden</button>
        <label>Prüfgrenze (Pos./s) <input data-f="limit" type="number" min="1" value="300"></label></div>
      <p class="fo-diagnosis"></p><div class="fo-issues"></div>
      <footer>Kurve anklicken: Punkt wählen und Video suchen. Werkzeuge ändern nur den sichtbaren Zeitbereich. Speichern erstellt bei vorhandener Datei ein Backup. Keine Gerätesteuerung.</footer>`;
    document.body.append(panel);
    panel.querySelector("header small").textContent = `Szene #${sceneId} · Primäre Achse · mit dem Stash-Video verbunden`;
    panel.show();
    const $ = s => panel.querySelector(s), field = n => $(`[data-f="${n}"]`);
    const status = text => { $(".fo-status").textContent = text; };
    let script = { version: "1.0", inverted: false, range: 100, actions: [] };
    let baseline = [], revision = null, filename = `scene-${sceneId}.funscript`;
    let selected = -1, undo = [], redo = [], dirty = false, busy = false, duration = 0, frame;
    const video = () => root.location.pathname.replace(/\/$/, "") === `/scenes/${sceneId}` ? document.querySelector("video") : null;
    const bounds = () => {
      const start = Number(field("start").value) * 1000, end = Number(field("end").value) * 1000;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw Error("Zeitbereich: Bis muss größer als Von sein.");
      return [start, end];
    };
    function render() {
      const stats = diagnose(script.actions, Number(field("limit").value) || 300);
      $(".fo-diagnosis").textContent = `${script.actions.length.toLocaleString("de-DE")} Punkte · Max. ${stats.speed.toFixed(1)} Pos./s · ${stats.violations} Überschreitungen · ${stats.pauses} Punktabstände ≥ 5 s · ${stats.jitter} kleine Richtungswechsel (Prüfhinweise)`;
      $(".fo-issues").replaceChildren(...stats.issues.slice(0, 8).map(issue => {
        const b = document.createElement("button"); b.textContent = `${(issue.at / 1000).toFixed(2)} s: ${issue.label}`;
        b.onclick = () => { if (video()) video().currentTime = issue.at / 1000; field("start").value = Math.max(0, issue.at / 1000 - 5); field("end").value = issue.at / 1000 + 5; draw(); }; return b;
      }));
      panel.querySelectorAll("button").forEach(b => { b.disabled = busy && b.dataset.a !== "close"; });
      $('[data-a="undo"]').disabled = busy || !undo.length;
      $('[data-a="redo"]').disabled = busy || !redo.length;
      $('[data-a="save"]').disabled = busy || revision === null || !dirty || script.actions.length < 2;
      panel.classList.toggle("fo-dirty", dirty);
      draw();
    }
    function draw() {
      const canvas = $("canvas"), ctx = canvas.getContext("2d");
      if (!ctx) return;
      const width = Math.max(300, canvas.clientWidth), height = 190, ratio = root.devicePixelRatio || 1;
      if (canvas.width !== width * ratio || canvas.height !== height * ratio) { canvas.width = width * ratio; canvas.height = height * ratio; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height);
      let start, end; try { [start, end] = bounds(); } catch { return; }
      const x = t => 36 + (t - start) / (end - start) * (width - 48), y = p => 166 - p * 1.4;
      ctx.font = "11px sans-serif"; ctx.lineWidth = 1;
      for (const p of [0, 25, 50, 75, 100]) { ctx.strokeStyle = "#334155"; ctx.beginPath(); ctx.moveTo(36, y(p)); ctx.lineTo(width - 12, y(p)); ctx.stroke(); ctx.fillStyle = "#94a3b8"; ctx.fillText(String(p), 5, y(p) + 4); }
      ctx.fillStyle = "#cbd5e1"; ctx.fillText(`${(start/1000).toFixed(2)} s`, 36, 185); ctx.fillText(`${(end/1000).toFixed(2)} s`, width - 90, 185);
      ctx.save(); ctx.beginPath(); ctx.rect(36, 20, width - 48, 148); ctx.clip();
      function line(points, color, dashed) {
        ctx.strokeStyle = color; ctx.setLineDash(dashed ? [4, 4] : []); ctx.beginPath();
        // Include both adjacent points, and preserve the extrema of each pixel bucket.
        let first = points.findIndex(p => p.at >= start); if (first < 0) first = points.length;
        first = Math.max(0, first - 1);
        let bucket = [], column = null, begun = false;
        function flush() {
          if (!bucket.length) return;
          const candidates = [bucket[0], bucket[bucket.length - 1],
            bucket.reduce((a,b) => a.pos < b.pos ? a : b), bucket.reduce((a,b) => a.pos > b.pos ? a : b)];
          candidates.sort((a,b) => a.at - b.at);
          for (const p of candidates) { if (!begun) { ctx.moveTo(x(p.at), y(p.pos)); begun = true; } else ctx.lineTo(x(p.at), y(p.pos)); }
          bucket = [];
        }
        for (let i = first; i < points.length; i++) {
          const p = points[i], col = Math.floor(x(p.at));
          if (column !== col) { flush(); column = col; } bucket.push(p);
          if (p.at > end) break;
        }
        flush(); ctx.stroke(); ctx.setLineDash([]);
      }
      line(baseline, "#64748b", true); line(script.actions, "#38bdf8", false);
      const point = script.actions[selected];
      if (point) { ctx.fillStyle = "#fbbf24"; ctx.beginPath(); ctx.arc(x(point.at), y(point.pos), 5, 0, Math.PI*2); ctx.fill(); }
      const t = (video()?.currentTime || 0) * 1000;
      ctx.strokeStyle = "#fb7185"; ctx.beginPath(); ctx.moveTo(x(t), 20); ctx.lineTo(x(t), 168); ctx.stroke(); ctx.restore();
      $(".fo-time").textContent = video() ? `Video: ${(t/1000).toFixed(2)} s` : "Kein Stash-Video gefunden";
    }
    function choose(index) {
      selected = index;
      if (script.actions[index]) { field("at").value = script.actions[index].at / 1000; field("pos").value = script.actions[index].pos; }
      draw();
    }
    function change(next) {
      next = validate(next);
      if (duration && next.some(p => p.at > Math.round(duration * 1000) + 50)) throw Error("Punkt liegt hinter dem Videoende.");
      undo.push(copy(script.actions));
      while (undo.length > 20 || (undo.length > 1 && undo.reduce((n,a) => n+a.length, 0) > 2000000)) undo.shift();
      redo = [];
      script = { ...script, actions: next }; dirty = true; choose(-1); render(); status("Ungespeicherte Änderungen.");
    }
    function confirmDiscard() { return !dirty || root.confirm("Ungespeicherte Änderungen verwerfen? Zuvor bei Bedarf eine Kopie herunterladen."); }
    async function load() {
      if (!confirmDiscard()) return;
      const result = await operation({ mode: "editor_load", scene_id: sceneId });
      script = { ...result.script, actions: validate(result.script.actions) }; baseline = copy(script.actions);
      revision = result.revision; filename = result.filename; duration = result.duration;
      dirty = false; undo = []; redo = []; choose(-1);
      field("start").value = 0; field("end").value = Math.max(1, duration || script.actions.at(-1)?.at / 1000 || 30);
      status(`${filename} · ${revision === "missing" ? "Noch keine Datei; importieren oder Punkte hinzufügen." : "Geladen."}`);
    }
    function download() {
      if (script.actions.length < 2) throw Error("Mindestens zwei Punkte erforderlich.");
      const url = URL.createObjectURL(new Blob([JSON.stringify(script)], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = filename.replace(/\.funscript$/i, "") + ".edited.funscript"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      status("Kopie heruntergeladen. Die Datei in Stash wurde dadurch nicht geändert.");
    }
    $("canvas").onclick = e => {
      try {
        const [start, end] = bounds(), rect = e.currentTarget.getBoundingClientRect();
        const at = clamp(start + (e.clientX - rect.left - 36) / (rect.width - 48) * (end - start), start, end);
        let best = -1, distance = Infinity;
        script.actions.forEach((p, i) => { if (p.at >= start && p.at <= end && Math.abs(p.at - at) < distance) { best = i; distance = Math.abs(p.at - at); } });
        choose(best); if (video()) video().currentTime = (best < 0 ? at : script.actions[best].at) / 1000;
      } catch (e) { status(e.message); }
    };
    $("canvas").onkeydown = e => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key) || !script.actions.length) return;
      e.preventDefault();
      if (e.key === "Home") choose(0);
      else if (e.key === "End") choose(script.actions.length-1);
      else if (e.key === "ArrowLeft") choose(Math.max(0, selected-1));
      else if (e.key === "ArrowRight") choose(Math.min(script.actions.length-1, selected+1));
      if (selected >= 0 && video()) video().currentTime = script.actions[selected].at / 1000;
    };
    panel.addEventListener("change", () => { try { render(); } catch(e) { status(e.message); } });
    $("input[type=file]").onchange = async e => {
      if (busy) return;
      try {
        const file = e.target.files[0]; if (!file || !confirmDiscard()) return;
        if (file.size > 64*1024*1024) throw Error("Datei größer als 64 MiB.");
        busy = true; render();
        const imported = JSON.parse(await file.text());
        const points = validate(imported.actions);
        // Server metadata remains authoritative on save; imported metadata stays in downloads.
        change(points); script = { ...imported, actions: points }; baseline = copy(points);
        field("start").value = 0; field("end").value = Math.max(1, points.at(-1)?.at / 1000 || 30);
        status("Importiert. Beim Speichern in Stash bleiben die dortigen Metadaten erhalten.");
      } catch(e) { status(e.message); } finally { busy = false; e.target.value = ""; render(); }
    };
    function close() {
      if (!confirmDiscard()) return;
      cancelAnimationFrame(frame); root.removeEventListener("beforeunload", onLeave);
      observer.disconnect(); panel.remove();
    }
    const onLeave = e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    root.addEventListener("beforeunload", onLeave);
    panel.addEventListener("cancel", e => { e.preventDefault(); close(); });
    panel.addEventListener("click", async e => {
      const action = e.target.closest("button")?.dataset.a;
      if (!action || (busy && action !== "close")) return;
      try {
        if (action === "close") { if (busy) { status("Bitte laufenden Vorgang abwarten."); return; } close(); return; }
        if (action === "load") { busy = true; render(); await load(); }
        if (action === "save") {
          if (revision === null) throw Error("Zuerst die Szene von Stash laden.");
          busy = true; render();
          const result = await operation({ mode: "editor_save", scene_id: sceneId, revision, actions: script.actions });
          revision = result.revision; baseline = copy(script.actions); dirty = false; status("In Stash gespeichert. Vorhandene Datei wurde gesichert. Änderungen ggf. im Player neu laden.");
        }
        if (action === "export") download();
        if (action === "undo" && undo.length) { redo.push(copy(script.actions)); script.actions = undo.pop(); dirty = true; choose(-1); }
        if (action === "redo" && redo.length) { undo.push(copy(script.actions)); script.actions = redo.pop(); dirty = true; choose(-1); }
        if (action === "play") { if (!video()) throw Error("Kein Video gefunden."); if (video().paused) await video().play(); else video().pause(); }
        if (action === "all") { field("start").value = 0; field("end").value = Math.max(1, duration || script.actions.at(-1)?.at / 1000 || 30); }
        if (action === "here") { const t = video()?.currentTime || 0; field("start").value = Math.max(0, t - 10); field("end").value = t + 10; }
        if (action === "apply") change(transform(script.actions, field("tool").value, Number(field("value").value), ...bounds()));
        if (action === "point") { if (selected < 0) throw Error("Zuerst einen Punkt in der Kurve wählen."); const points = copy(script.actions); points[selected] = { at: Math.round(Number(field("at").value)*1000), pos: Number(field("pos").value) }; change(points); }
        if (action === "delete") { if (selected < 0) throw Error("Zuerst einen Punkt wählen."); change(script.actions.filter((_, i) => i !== selected)); }
        if (action === "add") { if (!video()) throw Error("Kein Video gefunden."); change([...copy(script.actions), { at: Math.round(video().currentTime*1000), pos: Number(field("pos").value) }].sort((a,b) => a.at-b.at)); }
      } catch(e) { status(e.message); } finally { busy = false; if (panel.isConnected) render(); }
    });
    const observer = new ResizeObserver(draw); observer.observe(panel);
    let lastPaint = 0, lastTime = -1;
    function tick(now) { if (!panel.isConnected) return; const t = video()?.currentTime;
      if (now-lastPaint > 100 && t !== lastTime) { draw(); lastPaint = now; lastTime = t; }
      frame = requestAnimationFrame(tick); }
    frame = requestAnimationFrame(tick);
    busy = true; render();
    load().catch(e => status(`Laden fehlgeschlagen: ${e.message}`)).finally(() => { busy = false; render(); });
  }
})(typeof window !== "undefined" ? window : globalThis);
