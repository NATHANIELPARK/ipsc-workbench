// wb.js — 워크벤치 화면: 배치 기록(브라우저 저장) · 사진 판정(culture-assist 엔진) · qPCR(qpcr-assist 엔진) · 배치 리포트
(function () {
  "use strict";
  const APP_VERSION = "0.9.3";
  const INTERPRET_URL = "https://qpcr-assist-interpret.nathanielpark.workers.dev/";   // AI 해석 서버 (qpcr-assist와 같이 씀)
  const V = window.QEvidence, ev = { open: new Set(), lit: new Map(), ai: new Map() };   // 펼친 근거 · 논문 검색 결과 · AI 해석
  const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.29.0/dist/";
  const ENGINE = window.LOCAL_ORT
    ? { ortUrl: new URL(window.LOCAL_ORT + "ort.wasm.min.js", location.href).href, wasmPaths: new URL(window.LOCAL_ORT, location.href).href }
    : { ortUrl: ORT + "ort.wasm.min.js", wasmPaths: ORT };
  Object.assign(ENGINE, { pakoUrl: "https://cdn.jsdelivr.net/npm/pako@1.0.11/dist/pako_inflate.min.js", utifUrl: "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js" });
  const R = window.WBRules, Q = window.QEngine, $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };   // 사용자 시간대의 오늘 (UTC 기준이면 한국 0~9시에 하루 전 날짜가 됨)
  const uid = () => Math.random().toString(36).slice(2, 10);
  let animSig = null;                                   // 차트 움직임은 값이 바뀌었을 때 한 번만
  const LVL = { ok: "b-ok", warn: "b-warn", bad: "b-bad", info: "b-info" };
  $("#ver").textContent = "v" + APP_VERSION;

  // ---------------- 저장 (이 브라우저의 localStorage) ----------------
  const KEY = "wb.batches.v1";
  let batches = [], cur = null, tab = "overview", busy = false, imgMsg = "", qMsg = "", robot = "OT-2";
  try { robot = localStorage.getItem("wb.robot") || "OT-2"; } catch {}
  function load() { try { batches = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { batches = []; } }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(batches)); }
    catch (e) { alert("브라우저 저장 공간이 부족합니다. '기록 내보내기'로 파일을 받아 두고 오래된 배치를 지우세요."); }
  }
  const batch = () => batches.find((b) => b.id === cur);
  function newBatch(over = {}) {
    const b = Object.assign({ id: uid(), name: `배치 ${batches.length + 1}`, line: "", passage: "", method: "single", seeded: "", seedDate: today(), vessel: "6-well", memo: "",
      vesselCount: 1, nextVessel: "", nextCount: "", images: [], qpcr: [], log: [], orders: [], holds: [], created: new Date().toISOString() }, over);
    batches.unshift(b); cur = b.id; save(); return b;
  }

  // ---------------- 사진 엔진 (culture-assist worker) ----------------
  // 사진 여러 장을 동시에 처리: 작업 공간(worker)을 여러 개 띄워 나눠 맡긴다 (휴대폰 1개, PC 최대 4개 — 휴대폰은 메모리 한계 때문)
  const POOL_MAX = window.POOL_N || Math.max(1, Math.min(matchMedia("(pointer: coarse)").matches ? 1 : 4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
  const pool = []; let seq = 0; const pending = new Map();
  function spawn() {
    return new Promise((resolve) => {
      const w = new Worker("worker.js"); w.load = 0;
      w.onmessage = (e) => { const m = e.data; if (m.type === "ready") return resolve(w); if (m.type === "step") return; const p = pending.get(m.id); if (p) { pending.delete(m.id); w.load--; p(m); } };
      w.postMessage({ type: "init", cfg: Object.assign({ modelUrl: new URL("colony_unet.onnx", location.href).href, stateModelUrl: new URL("cellstate_backbone.onnx", location.href).href, stateHeadUrl: new URL("cellstate_head.json", location.href).href }, ENGINE) });
    });
  }
  function engine(n = 1) { n = Math.min(POOL_MAX, Math.max(1, n)); while (pool.length < n) pool.push(spawn()); return Promise.all(pool); }
  async function ask(msg) {
    const ws = await engine(), w = ws.reduce((a, b) => (a.load <= b.load ? a : b));
    return new Promise((res) => { const id = ++seq; w.load++; pending.set(id, res); w.postMessage(Object.assign({ id }, msg)); });
  }
  const dayFromName = (n) => { const m = n.replace(/\.[^.]+$/, "").match(/(?:^|[\s_\-()\[\]])D(\d{1,2})(?=$|[\s_\-()\[\].])/i); return m ? +m[1] : null; };
  const magFromName = (n) => (/(?<![\d^x.])(10|100)x(?![\d^])/i.test(n) ? 10 : /(?<![\d^x.])(4|40)x(?![\d^])/i.test(n) ? 4 : null);
  function thumb(view, W, H, w = 240) {
    const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d").putImageData(new ImageData(view, W, H), 0, 0);
    const t = document.createElement("canvas"), h = Math.round(H * w / W); t.width = w; t.height = h; t.getContext("2d").drawImage(c, 0, 0, w, h);
    return t.toDataURL("image/jpeg", 0.72);
  }
  async function addImages(files) {
    const b = batch(); if (!b || busy) return; busy = true;
    const imgs = [...files].filter((f) => /\.(jpe?g|png|bmp|webp|tiff?)$/i.test(f.name));
    const bar4 = +$("#bar4").value || 200, bar10 = +$("#bar10").value || 100, dayIn = $("#dayIn").value.trim(), magIn = +$("#magIn").value;
    const st = { set textContent(v) { imgMsg = v; const e = $("#imgStatus"); if (e) e.textContent = v; } };
    try {
      st.textContent = "판정 엔진을 불러오는 중… (처음 한 번)"; await engine(imgs.length);
      const one = async (f) => {
        const mag = magFromName(f.name) || magIn, day = dayFromName(f.name) ?? (dayIn === "" ? null : +dayIn);
        const rec = { id: uid(), name: f.name, mag, day, added: new Date().toISOString() };
        const pr = await ask({ type: "probe", file: f });
        if (pr.type === "error") { rec.error = pr.message; return rec; }
        rec.umPerPx = pr.umMeta || (pr.barPx ? (mag === 10 ? bar10 : bar4) / pr.barPx : null);
        if (!rec.umPerPx) { rec.error = "스케일 바를 찾지 못했습니다"; return rec; }
        rec.field = Math.round(rec.umPerPx * pr.W);
        const res = await ask({ type: mag === 10 ? "state" : "measure", file: f, umPerPx: rec.umPerPx, key: rec.id });
        if (res.type === "error") { rec.error = res.message; return rec; }
        rec.conf = res.conf; rec.n = res.n; rec.warn = !!res.warn;
        rec.colonies = (res.colonies || []).map((c) => ({ d_um: c.d_um, border: c.border }));
        if (mag === 10) {
          const c = { good: 0, bad: 0, over: 0, trans: 0, n: 0 };
          (res.regions || []).forEach((g) => { if (g.edge) return; c.n++; c[g.verdict]++; if (g.transition) c.trans++; });
          rec.regions = c;
        }
        rec.thumb = thumb(res.view, res.W, res.H);
        return rec;
      };
      // 끝나는 순서는 제각각이지만 목록에는 파일 순서대로 넣는다
      const slots = new Array(imgs.length); let next = 0, done = 0, flushed = 0;
      const has10 = imgs.some((f) => (magFromName(f.name) || magIn) === 10);
      const show = () => { st.textContent = `${done}/${imgs.length}장 판정 완료 — 동시에 ${Math.min(POOL_MAX, imgs.length)}장씩${has10 ? " (10X는 한 장에 수십 초)" : ""}`; };
      show();
      const runner = async () => {
        while (next < imgs.length) {
          const i = next++;
          try { slots[i] = await one(imgs[i]); } catch (e) { slots[i] = { id: uid(), name: imgs[i].name, error: e.message, added: new Date().toISOString() }; }
          done++;
          let moved = false; while (flushed < imgs.length && slots[flushed]) { b.images.push(slots[flushed++]); moved = true; }
          if (moved) { save(); render(); } show();
        }
      };
      await Promise.all(Array.from({ length: Math.min(POOL_MAX, imgs.length) }, runner));
      st.textContent = `${imgs.length}장 판정 완료`;
    } catch (e) { st.textContent = "오류: " + e.message; }
    busy = false; render();
  }

  // ---------------- qPCR (qpcr-assist 엔진) ----------------
  async function addQpcr(files) {
    const b = batch(); if (!b) return; const st = { set textContent(v) { qMsg = v; const e = $("#qStatus"); if (e) e.textContent = v; } };
    for (const f of files) {
      try {
        st.textContent = `${f.name} 읽는 중…`;
        addPlate(b, Q.parseFile(await f.arrayBuffer(), f.name, XLSX));
      } catch (e) { b.qpcr.push({ id: uid(), file: f.name, error: e.message, counts: { error: 1 } }); }
    }
    st.textContent = ""; relineage(b); save(); render();
  }
  function addPlate(b, plate) {
    const r = Q.analyzePlate(plate), counts = { error: 0, warn: 0, info: 0 };
    r.flags.forEach((f) => counts[f.level]++);
    b.qpcr.push({ id: uid(), file: plate.file, added: new Date().toISOString(), calibrator: r.calibrator, instRef: r.instRef, counts,
      flags: r.flags.filter((f) => f.level !== "info").slice(0, 30).map((f) => ({ level: f.level, text: `${f.sample !== "-" ? f.sample + " · " : ""}${f.target !== "-" ? f.target + " — " : ""}${f.text}` })),
      fold: r.fold.filter((x) => Number.isFinite(x.fold)).map((x) => ({ sample: x.sample, target: x.target, fold: +x.fold.toPrecision(5), foldSD: Number.isFinite(x.foldSD) ? +x.foldSD.toPrecision(4) : null })) });
  }
  function relineage(b) {                                    // 배치 안 qPCR 판을 모두 합쳐 3배엽 판정 (판마다 자기 기준 시료)
    const ok = b.qpcr.filter((x) => x.fold);
    const J = ok.length ? Q.judgeLineage(Q.merge(ok)) : [];
    b.qpcr.forEach((x) => delete x.lineage); if (ok[0]) ok[0].lineage = J;
  }

  // ---------------- 3배엽 판정의 근거 (사전) · 논문 찾기 · AI 해석 ----------------
  const cite = (k) => { const r = V.REFS[k]; return `<a href="https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/" target="_blank" rel="noopener" title="${esc(r.t)}">${esc(r.a)} ${r.y}, ${esc(r.j)}</a>`; };
  const cites = (ks) => (ks.length ? ` <span class="refs">${ks.map(cite).join(" · ")}</span>` : "");
  const offMarkers = (j) => (j.alarms || []).map((a) => a.text.split(" ")[0]);
  const evKey = (b, j) => b.id + "|" + j.sample + "|" + j.lineage;
  const AI_ERR = { quota_day: "오늘 무료 횟수(전체 10회)를 다 썼습니다. 내일 다시 눌러 주세요.", quota_ip: "오늘 이 네트워크에서 쓸 수 있는 횟수(3회)를 다 썼습니다.", no_evidence: "근거로 쓸 논문 초록을 찾지 못해 해석을 만들지 않았습니다.", input: "보낼 수 있는 마커가 없습니다.", upstream: "해석 서버가 응답하지 못했습니다. 잠시 뒤 다시 눌러 주세요." };
  const paper = (x) => `<li><a href="https://pubmed.ncbi.nlm.nih.gov/${esc(x.pmid)}/" target="_blank" rel="noopener">${esc(x.title)}</a><div class="muted">${[x.authors && x.authors.split(",").slice(0, 3).join(",") + (x.authors.split(",").length > 3 ? " 외" : ""), `${x.journal || ""} ${x.year || ""}`.trim()].filter(Boolean).map(esc).join(" · ")}</div></li>`;
  function litBlock(key) {
    const L = ev.lit.get(key); if (!L) return "";
    if (L.loading) return `<p class="muted small" role="status">찾는 중…</p>`;
    if (L.error) return `<p class="small" role="status">논문 검색에 연결하지 못했습니다 (${esc(L.error)}). 잠시 뒤 다시 눌러 주세요.</p>`;
    return L.groups.map((g) => `<h4>${g.title}</h4>${g.items.length ? `<ol class="lit">${g.items.map(paper).join("")}</ol>` : `<p class="muted small">찾은 논문이 없습니다.</p>`}<p class="muted q">검색식: ${esc(g.q)}</p>`).join("") + `<p class="muted small">PubMed의 관련도 순 결과입니다. 이 시료의 판정을 뒷받침한다는 뜻이 아니라 같은 마커와 배엽을 다룬 논문 목록입니다.</p>`;
  }
  function aiBlock(key) {
    const A = ev.ai.get(key); if (!A) return "";
    if (A.loading) return `<p class="muted small" role="status">해석을 쓰는 중… (10~20초)</p>`;
    if (A.error) return `<p class="small" role="status">${esc(AI_ERR[A.error] || AI_ERR.upstream)}</p>`;
    const body = esc(A.text).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/PMID:\s*(\d{5,9})/g, '<a class="refs" href="https://pubmed.ncbi.nlm.nih.gov/$1/" target="_blank" rel="noopener">PMID:$1</a>').split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
    return `<h4>AI 해석</h4><div class="aitext">${body}</div><h4>인용한 논문 ${A.refs.length}편${A.read ? ` (검색된 초록 ${A.read}편 중)` : ""}</h4><ol class="lit">${A.refs.map(paper).join("")}</ol>
      <p class="muted small">AI가 위 초록만 보고 쓴 글입니다. 틀릴 수 있으니 인용된 논문을 직접 확인하세요. 최종 판단은 연구자가 합니다.${Number.isFinite(A.left) ? ` 오늘 남은 무료 횟수 ${A.left}회.` : ""}</p>`;
  }
  function evidence(b, j) {
    const key = evKey(b, j), R0 = V.RULES;
    const rules = [R0.panel, ...((j.notes || []).some((n) => n.includes("Mesendoderm")) || j.lineage === "endoderm" ? [R0.mesendo] : []), R0.ddct, R0.ref, R0.cutoff];
    const ms = [...j.markers.map(([t]) => t), ...offMarkers(j)].filter((t, i, a) => V.MARKERS[t] && a.indexOf(t) === i);
    return `<details class="evid" data-ev="${esc(key)}"${ev.open.has(key) ? " open" : ""}><summary>근거</summary>
      <h4>적용한 규칙</h4><ul>${rules.map((r) => `<li>${esc(r.text)}${cites(r.refs)}</li>`).join("")}</ul>
      <h4>마커</h4><ul>${ms.map((t) => `<li><b>${esc(t)}</b> ${esc(V.MARKERS[t].role)}${cites(V.MARKERS[t].refs)}</li>`).join("")}</ul>
      <p class="noprint"><button type="button" data-lit="${esc(key)}">비슷한 조건의 논문 찾기</button> <span class="muted small">누르면 마커 이름과 배엽 이름만 PubMed로 보냅니다.</span></p>
      <div class="litout">${litBlock(key)}</div>
      <p class="noprint"><button type="button" data-ai="${esc(key)}">AI 해석 받기</button> <span class="muted small">누르면 배엽 이름, 판정, 마커 이름과 배수를 해석 서버로 보냅니다. 사진, 파일, 시료 이름은 보내지 않습니다. 하루 전체 10회까지 무료입니다.</span></p>
      <div class="aiout">${aiBlock(key)}</div></details>`;
  }
  const findJ = (key) => { const b = batch(); if (!b) return {}; const lin = (b.qpcr.find((x) => x.lineage) || {}).lineage || []; return { b, j: lin.find((x) => evKey(b, x) === key) }; };
  async function findLit(key) {
    const { j } = findJ(key); if (!j) return;
    const own = j.markers.filter(([, f]) => f >= 2).map(([t]) => t), q1 = V.buildQuery(own.length ? own : j.markers.map(([t]) => t), j.lineage), q2 = V.buildQuery(offMarkers(j), j.lineage);
    ev.lit.set(key, { loading: true }); render();
    try {
      const groups = [];
      if (q1) groups.push({ title: "해당 배엽 마커를 다룬 논문", q: q1, items: await V.search(q1, 5) });
      if (q1 && q2) await new Promise((r) => setTimeout(r, 500));
      if (q2) groups.push({ title: "함께 오른 다른 배엽 마커를 다룬 논문", q: q2, items: await V.search(q2, 5) });
      ev.lit.set(key, { groups });
    } catch (e) { ev.lit.set(key, { error: e.message || "오류" }); }
    render();
  }
  async function askAI(key) {
    const { b, j } = findJ(key); if (!j) return;
    const markers = Q.merge(b.qpcr.filter((x) => x.fold)).filter((r) => r.sample === j.sample && Q.lineageOf(r.target) && Number.isFinite(r.fold) && r.fold > 0).map((r) => [r.target, +r.fold.toPrecision(4)]).slice(0, 20);
    if (!markers.length) { ev.ai.set(key, { error: "input" }); return render(); }
    ev.ai.set(key, { loading: true }); render();
    try {
      const r = await fetch(INTERPRET_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lineage: j.lineage, verdict: j.verdict, markers }), referrerPolicy: "no-referrer", credentials: "omit" });
      const d = await r.json();
      ev.ai.set(key, d.text ? { text: String(d.text), refs: Array.isArray(d.refs) ? d.refs : [], read: +d.read || 0, left: +d.left } : { error: d.error || "upstream" });
    } catch (e) { ev.ai.set(key, { error: "upstream" }); }
    render();
  }
  document.addEventListener("click", (e) => { const d = e.target && e.target.dataset; if (!d) return; if (d.lit !== undefined) findLit(d.lit); if (d.ai !== undefined) askAI(d.ai); });
  document.addEventListener("toggle", (e) => { const k = e.target.dataset && e.target.dataset.ev; if (k === undefined) return; if (e.target.open) ev.open.add(k); else ev.open.delete(k); }, true);

  // ---------------- 화면 ----------------
  // 요약 + 작업 제안 + 보류 조건 (보류는 배치 기록에 남는다)
  function ctx(b) {
    b.orders = b.orders || []; b.holds = b.holds || [];
    const s = R.summarize(b), p = R.plan(b, s), open = R.syncHolds(b, p.holds, busy);
    if (open.some((h) => h.level === "bad")) s.status = "보류";
    const confirmed = new Set(b.orders.map((o) => o.key)), pending = p.suggestions.filter((x) => !confirmed.has(x.key));
    return { s, p, open, pending };
  }
  function renderList() {
    $("#exportAll").disabled = !batches.length;
    $("#batchList").innerHTML = batches.length ? batches.map((b) => { const s = ctx(b).s;
      return `<button class="batch-item ${b.id === cur ? "on" : ""}" data-b="${b.id}"><b>${esc(b.name)}</b><span>${esc(b.line || "세포주 미입력")}${b.passage ? " · P" + esc(b.passage) : ""} · ${esc(s.status)}</span></button>`; }).join("")
      : '<p class="small muted">아직 배치가 없습니다.</p>';
  }
  const field = (k, label, type = "text", extra = "") => `<label>${label}<input data-f="${k}" type="${type}" value="${esc(batch()[k])}" ${extra}></label>`;
  const LEAD = { "보류": "먼저 풀어야 할 조건이 있어 다음 단계로 넘기지 않습니다.", "3배엽 재확인 필요": "3배엽 판정에서 다시 확인할 시료가 있습니다.", "3배엽 확인": "세 배엽 모두 분화가 확인됐습니다.", "계대 시점": "계대할 시점입니다.", "배양 중": "배양 중입니다." };
  const RANK = { bad: 0, warn: 1, info: 2, ok: 3 };
  // 요약: 맨 위에 '지금 할 일'을 한 번만 보여 주고, 근거·보류 조건·작업 지시 제안은 접어 둔다. c가 없으면(리포트) 모두 펼친다.
  function overview(b, s, c) {
    const O = c ? "" : " open";
    const lvl = s.status === "3배엽 확인" ? "ok" : /재확인|보류/.test(s.status) ? "bad" : s.status === "계대 시점" ? "warn" : "info";
    const todo = [...s.todo].sort((x, y) => RANK[x.level] - RANK[y.level]);
    const notes = s.last ? [...(s.last.passage ? s.last.passage.notes : []), ...(s.last.size ? s.last.size.notes : []), ...(s.last.state ? s.last.state.notes : [])] : [];
    const holdBox = c && c.open.length ? `<details class="fold"${O}><summary>보류 조건 ${c.open.length}건과 해제 방법</summary><ul class="list">${c.open.map((h) => `<li class="${h.level}"><b>${esc(h.reason)}</b><div class="small">해제: ${esc(h.release)}</div></li>`).join("")}</ul><button class="link noprint" data-tab="orders">작업 지시 탭에서 처리하기 →</button></details>` : "";
    const nOrd = c ? c.pending.length + b.orders.filter((o) => !o.done).length : 0;
    const ordBox = nOrd ? `<details class="fold"${O}><summary>작업 지시 ${nOrd}건 (확정 ${b.orders.filter((o) => !o.done).length} · 제안 ${c.pending.length})</summary><ul class="list">${b.orders.filter((o) => !o.done).map((o) => `<li class="warn"><b>${esc(o.due || "날짜 미정")} · ${esc(o.title)}</b> <span class="small">(확정)</span></li>`).join("")}${c.pending.map((o) => `<li class="info">${esc(o.due || "날짜 미정")} · ${esc(o.title)} <span class="small">(제안)</span></li>`).join("")}</ul><button class="link noprint" data-tab="orders">작업 지시 탭에서 확정하기 →</button></details>` : "";
    const noteBox = notes.length ? `<details class="fold"${O}><summary>D${s.last.day} 판단 근거 ${notes.length}개</summary><ul class="list small">${notes.map((n) => `<li class="info">${esc(n)}</li>`).join("")}</ul></details>` : "";
    const tl = s.timeline.map((t) => `<tr><td><b>D${t.day}</b></td>
      <td class="num">${t.n4 ? `${R.pct(t.conf)} <span class="muted small">(${t.n4}장)</span>` : "-"}</td>
      <td>${t.size ? `<span class="badge ${LVL[t.size.level]}">${esc(t.size.verdict || "-")}</span>${t.size.median ? ` <span class="small muted">중앙값 ${R.fmt(t.size.median)} µm</span>` : ""}` : "-"}</td>
      <td>${t.state ? `<span class="badge ${LVL[t.state.level]}">${esc(t.state.verdict)}</span> <span class="small muted">${t.state.counts.n ? `good ${t.state.counts.good} · bad ${t.state.counts.bad} · 과밀 ${t.state.counts.over}` : ""}</span>` : '<span class="muted small">10X 사진 없음</span>'}</td>
      <td>${t.passage ? `<span class="badge ${LVL[t.passage.level]}">${esc(t.passage.action)}</span>${t.passage.next ? ` <span class="small muted">다음 ${R.fmt(t.passage.next)}/cm²</span>` : ""}` : "-"}</td></tr>`).join("");
    // 숫자 옆에 무엇을 쟀는지 보이게: 마지막 일차의 측정 사진(콜로니 표시)을 함께 둔다
    const shots = c && s.last ? b.images.filter((im) => im.day === s.last.day && im.thumb && !im.error).slice(0, 4) : [];
    const shotBox = shots.length ? `<div class="thumbs noprint">${shots.map((im) => `<figure><img src="${im.thumb}" alt="D${im.day} ${im.mag}X 측정 사진"><div>D${im.day} · ${im.mag}X · ${im.mag === 10 && im.regions ? `good ${im.regions.good} · bad ${im.regions.bad} · 과밀 ${im.regions.over}` : R.pct(im.conf)}</div></figure>`).join("")}</div>` : "";
    const lin = (b.qpcr.find((x) => x.lineage) || {}).lineage || [];
    const alarmCell = (j) => { const items = [...j.alarms.map((a) => `<li class="${a.level}">${esc(a.text)}</li>`), ...j.notes.map((n) => `<li class="info">${esc(n)}</li>`)];
      if (!items.length) return '<span class="muted small">없음</span>';
      const nb = j.alarms.filter((a) => a.level === "bad").length, nw = j.alarms.filter((a) => a.level === "warn").length, ni = j.notes.length;
      const sum = [nb ? `<span class="badge b-bad">경보 ${nb}</span>` : "", nw ? `<span class="badge b-warn">주의 ${nw}</span>` : "", ni ? `<span class="badge b-info">알림 ${ni}</span>` : ""].filter(Boolean).join(" ");
      return `<details class="fold" style="margin:0"${O}><summary>${sum}</summary><ul class="list small">${items.join("")}</ul></details>`; };
    const meta = [b.line ? esc(b.line) : "", b.passage ? "P" + esc(b.passage) : "", b.method === "clump" ? "clump" : "single cell"].filter(Boolean).join(" · ");
    const seed = [b.seedDate ? esc(b.seedDate) : "", b.seeded ? R.fmt(+b.seeded) + " cells/cm²" : ""].filter(Boolean).join(" · ");
    const lastTxt = s.last ? `D${s.last.day}${s.last.n4 ? " · 4X 면적 비율 " + R.pct(s.last.conf) : ""}` : "";
    const srow = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : "");
    const th = (h) => `<th${/비율|배수/.test(h) ? ' class="num"' : ""}>${h}</th>`;
    return `<div class="card"><h2>${esc(b.name)}</h2><dl class="sum">
      ${srow("상태", `<span class="badge ${LVL[lvl]}">${esc(s.status)}</span><div class="lead">${esc(LEAD[s.status] || "")}</div>`)}
      ${srow("세포주", meta)}${srow("파종", seed)}${srow("마지막 측정", lastTxt)}
      ${srow("지금 할 일", `<ul class="list">${todo.map((t) => `<li class="${t.level}">${esc(t.text)}</li>`).join("") || '<li class="info">할 일이 없습니다.</li>'}</ul>`)}</dl>
      ${holdBox}${ordBox}${noteBox}
    </div>
    <div class="card"><h2>배양 타임라인</h2>${tl ? `${growthChart(b, s)}<div class="scroll"><table><tr>${["일차", "4X 면적 비율", "콜로니 크기", "10X 세포 상태", "계대 판단"].map(th).join("")}</tr>${tl}</table></div>${shotBox}` : '<p class="muted small">사진을 넣으면 일차별로 쌓입니다.</p>'}</div>
    ${lin.length ? `<div class="card"><h2>3배엽 판정 (qPCR)</h2>${foldChart(lin)}<div class="scroll"><table><tr><th>시료</th><th>판정</th><th>해당 배엽 마커</th><th>다른 배엽 마커</th></tr>${lin.map((j) => `<tr><td><b>${esc(j.sample)}</b><div class="small muted">${j.lineage}</div></td><td><span class="badge ${{ pass: "b-ok", border: "b-warn", fail: "b-bad", none: "b-info" }[j.verdict]}">${Q.VERDICT[j.verdict]}</span></td><td class="small">${j.markers.map(([t, f]) => `${esc(t)} ×${f >= 100 ? f.toFixed(0) : f.toFixed(1)}`).join(", ")}</td><td>${alarmCell(j)}</td></tr>${V ? `<tr class="evrow"><td colspan="4">${evidence(b, j)}</td></tr>` : ""}`).join("")}</table></div></div>` : ""}`;
  }
  // ---------------- 차트 ----------------
  // 면적 비율 추이: 일차별 4X 면적 비율과 계대 범위(회색 띠). 색은 계대 판단이 주의·보류인 점에만 쓴다.
  function growthChart(b, s) {
    const P = s.timeline.filter((t) => t.n4 && Number.isFinite(t.conf)); if (!P.length) return "";
    const W = 640, H = 220, L = 50, Rm = 48, T = 14, B = 26, lo = R.CFG.target_low, hi = R.CFG.target_high;
    const d0 = Math.min(0, P[0].day), d1 = Math.max(P[P.length - 1].day, b.method === "clump" ? R.CFG.cycle_clump : R.CFG.cycle_single);
    const x = (d) => L + ((d - d0) / (d1 - d0 || 1)) * (W - L - Rm), y = (v) => T + (1 - Math.min(1, v)) * (H - T - B);
    const days = []; for (let d = d0; d <= d1; d++) days.push(d);
    const step = days.length > 12 ? 2 : 1, x0 = x(P[0].day), xr = x(P[P.length - 1].day) - x0 || 1;
    const last = P[P.length - 1];
    return `<figure class="chart" style="margin-left:0;margin-right:0"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="일차별 4X 면적 비율: ${P.map((t) => `D${t.day} ${R.pct(t.conf)}`).join(", ")}">
      <rect class="band" x="${L}" y="${y(hi)}" width="${W - L - Rm}" height="${y(lo) - y(hi)}"/>
      <text class="bandlab" x="${W - Rm + 6}" y="${y((lo + hi) / 2) + 4}">계대</text>
      ${[0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => `<g class="tick"><line class="${v ? "ax" : "base"}" x1="${L}" x2="${W - Rm}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text></g>`).join("")}
      ${days.filter((d, i) => i % step === 0).map((d) => `<text class="tick" x="${x(d)}" y="${H - 6}" text-anchor="middle">D${d}</text>`).join("")}
      <path class="ln" pathLength="1" d="${P.map((t, i) => `${i ? "L" : "M"}${x(t.day).toFixed(1)} ${y(t.conf).toFixed(1)}`).join(" ")}"/>
      ${P.map((t) => `<circle class="pt ${t.passage && /warn|bad/.test(t.passage.level) ? t.passage.level : ""}" style="--t:${((x(t.day) - x0) / xr).toFixed(3)}" cx="${x(t.day).toFixed(1)}" cy="${y(t.conf).toFixed(1)}" r="4"/>`).join("")}
      <text class="val" style="--t:1" x="${x(last.day)}" y="${y(last.conf) - 10}" text-anchor="middle">${R.pct(last.conf)}</text>
    </svg></figure>`;
  }
  // 해당 배엽 마커 배수: 로그 눈금 가로 막대. 세로 선이 판정 기준(×10), 기준을 넘은 막대만 진하게.
  function foldChart(lin) {
    const rows = lin.filter((j) => j.markers.length); if (!rows.length) return "";
    const mx = Math.max(10, ...rows.flatMap((j) => j.markers.map(([, f]) => f))), dec = Math.max(2, Math.ceil(Math.log10(mx)));
    const w = (f) => Math.max(0.6, Math.min(100, (Math.log10(Math.max(1, f)) / dec) * 100)).toFixed(1) + "%", thr = (100 / dec).toFixed(1) + "%";
    let i = 0;
    return `<div class="bars" style="--thr:${thr}" role="img" aria-label="시료별 해당 배엽 마커 배수 막대 그래프 (로그 눈금, 기준 10배)">${rows.map((j) => `<div class="grp"><span>${esc(j.sample)}</span><span class="badge ${{ pass: "b-ok", border: "b-warn", fail: "b-bad", none: "b-info" }[j.verdict]}">${Q.VERDICT[j.verdict]}</span></div>${j.markers.map(([t, f]) => { const k = i++; return `<span class="lab">${esc(t)}</span><span class="track"><span class="bar ${f >= 10 ? "on" : ""}" style="--w:${w(f)};--i:${k}"></span></span><span class="v" style="--i:${k}">×${f >= 100 ? f.toFixed(0) : f.toFixed(1)}</span>`; }).join("")}`).join("")}
      <span></span><span class="scale">${Array.from({ length: dec + 1 }, (_, k) => `<span>×${k < 3 ? 10 ** k : k === 3 ? "1k" : 10 ** (k - 3) + "k"}</span>`).join("")}</span><span></span><span class="cap">로그 눈금 · 세로 선은 판정 기준 ×10</span></div>`;
  }
  const vsel = (k, label, same = false) => `<label>${label}<select data-f="${k}">${same ? `<option value="" ${!batch()[k] ? "selected" : ""}>지금과 같게</option>` : ""}${Object.keys(R.VESSELS).map((v) => `<option ${batch()[k] === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>`;
  function infoTab(b) {
    return `<div class="card"><h2>배치 정보</h2><div class="grid">
      ${field("name", "배치 이름")}${field("line", "세포주")}${field("passage", "계대 번호(P)")}
      <label>배양 방식<select data-f="method"><option value="single" ${b.method === "single" ? "selected" : ""}>single cell</option><option value="clump" ${b.method === "clump" ? "selected" : ""}>clump</option></select></label>
      ${field("seeded", "파종 밀도 (cells/cm²)", "number", 'min="0" step="100"')}${field("seedDate", "파종일 (D0)", "date")}
      ${vsel("vessel", "지금 용기")}${field("vesselCount", "용기 수", "number", 'min="1" step="1"')}${vsel("nextVessel", "다음 계대 용기", true)}${field("nextCount", "다음 계대 용기 수", "number", 'min="1" step="1" placeholder="지금과 같게"')}
      </div><label class="small muted" style="display:block;margin-top:10px">메모<textarea data-f="memo" rows="2" style="width:100%">${esc(b.memo)}</textarea></label>
      <div class="row" style="margin-top:10px"><button id="delBatch" class="link">이 배치 지우기</button></div></div>`;
  }
  function photosTab(b) {
    const byDay = {}; b.images.forEach((im) => (byDay[im.day ?? "?"] = byDay[im.day ?? "?"] || []).push(im));
    return `<div class="card noprint"><h2>사진 넣기</h2>
      <label class="drop" id="imgDrop"><input type="file" id="imgFile" accept="image/*,.tif,.tiff" multiple class="vh">사진을 끌어다 놓거나 눌러서 고르세요 (JPG·PNG·TIFF, 4X·10X 섞어도 됨)</label>
      <div class="grid small" style="margin-top:10px">
        <label>4X 스케일 바 (µm)<input id="bar4" type="number" value="200"></label><label>10X 스케일 바 (µm)<input id="bar10" type="number" value="100"></label>
        <label>파일 이름에 일차(D7 등)가 없을 때<input id="dayIn" type="number" min="0" placeholder="일차"></label>
        <label>파일 이름에 배율이 없을 때<select id="magIn"><option value="4">4X</option><option value="10">10X</option></select></label></div>
      <p class="small muted">파일 이름의 D7, 4x/10x를 읽습니다. 같은 날 4X 2장 이상(권장 4장)과 10X 사진을 함께 넣으면 계대 판단·콜로니 크기·세포 상태가 모두 나옵니다.</p>
      <div class="status" id="imgStatus" role="status">${esc(imgMsg)}</div></div>
      ${Object.keys(byDay).sort((a, b) => (+a) - (+b)).map((d) => `<div class="card"><h3 style="margin-top:0">D${esc(d)}</h3><div class="thumbs">${byDay[d].map((im) => `<figure>${im.thumb ? `<img src="${im.thumb}" alt="">` : ""}<div>${esc(im.name)}</div><div>${im.mag}X · ${im.error ? `<span style="color:var(--bad)">${esc(im.error)}</span>` : im.mag === 10 && im.regions ? `good ${im.regions.good} · bad ${im.regions.bad} · 과밀 ${im.regions.over}` : `${R.pct(im.conf)} · 콜로니 ${im.n}`}</div><button class="link noprint" data-delimg="${im.id}">빼기</button></figure>`).join("")}</div></div>`).join("")}`;
  }
  function qpcrTab(b) {
    return `<div class="card noprint"><h2>qPCR 결과 넣기</h2>
      <label class="drop" id="qDrop"><input type="file" id="qFile" accept=".xls,.xlsx,.eds" multiple class="vh">장비 Results 내보내기 파일(.xls/.xlsx)이나 .eds 원본을 끌어다 놓거나 고르세요 — 배엽별로 나눠 잰 판을 함께 넣으면 시료 이름으로 합쳐 판정합니다</label>
      <div class="status" id="qStatus" role="status">${esc(qMsg)}</div></div>
      ${b.qpcr.map((q) => `<div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(q.file)}</h3><button class="link noprint" data-delq="${q.id}">빼기</button></div>
        <p class="small muted">${q.error ? esc(q.error) : `기준 시료 ${esc(q.calibrator)} · 오류 ${q.counts.error} · 경고 ${q.counts.warn} · 안내 ${q.counts.info}${q.instRef ? ` · 장비 분석 기준 유전자 ${esc(q.instRef)}` : ""}`}</p>
        <ul class="list small">${(q.flags || []).map((f) => `<li class="${f.level === "error" ? "bad" : f.level}">${esc(f.text)}</li>`).join("")}</ul></div>`).join("")}`;
  }
  function ordersTab(b, c) {
    const od = (o, conf) => `<li class="${o.done ? "ok" : conf ? "warn" : "info"}"><div class="row" style="justify-content:space-between"><b>${esc(o.due || "날짜 미정")} · ${esc(o.kind)} · ${esc(o.title)}</b>
        <span class="noprint">${conf ? (o.done ? `<span class="small">완료 ${esc(o.doneAt)}</span>` : `<button data-done="${esc(o.key)}">완료 처리</button> <button class="link" data-cancel="${esc(o.key)}">취소</button>`) : `<button class="primary" data-confirm="${esc(o.key)}">지시서로 확정</button>`}</span></div>
        <ul class="small" style="margin:4px 0 0 18px;padding:0">${o.details.map((d) => `<li style="border:none;background:none;padding:1px 0;margin:0">${esc(d)}</li>`).join("")}</ul>${conf && !o.done ? robotBox(b, o) : ""}</li>`;
    const released = b.holds.filter((h) => h.released).slice(-8).reverse();
    return `<div class="card"><h2>보류 조건</h2><p class="small muted">조건이 사라지면 자동으로 해제됩니다. 사람이 판단해 해제할 때는 이유를 남기고, 결정 기록에도 들어갑니다.</p>
      <ul class="list">${c.open.map((h) => `<li class="${h.level}"><div class="row" style="justify-content:space-between"><b>${esc(h.reason)}</b><button class="noprint" data-release="${esc(h.key)}">이유를 적고 해제</button></div><div class="small">해제 조건: ${esc(h.release)} · 시작 ${esc((h.opened || "").slice(0, 10))}</div></li>`).join("") || '<li class="ok">열린 보류 조건이 없습니다.</li>'}</ul>
      ${released.length ? `<details class="small" style="margin-top:8px"><summary>해제된 보류 ${released.length}건</summary><ul class="list">${released.map((h) => `<li class="info">${esc(h.reason)} — ${esc(h.releasedReason)} (${esc(h.released.slice(0, 10))})</li>`).join("")}</ul></details>` : ""}</div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">작업 지시</h2><button class="noprint" id="printOrders">지시서 인쇄</button></div>
      <p class="small muted">판정 결과에서 나온 제안을 확인하고 "지시서로 확정"하세요. 완료 처리하면 결정 기록에 남습니다. 배지 부피는 일반적인 값이니 실험실 SOP에 맞게 확인하세요.</p>
      <h3>확정된 지시</h3><ul class="list">${b.orders.filter((o) => !o.done).map((o) => od(o, true)).join("") || '<li class="info">없음</li>'}</ul>
      <h3>제안</h3><ul class="list">${c.pending.map((o) => od(o, false)).join("") || '<li class="info">지금 판정에서 나온 새 제안이 없습니다.</li>'}</ul>
      ${b.orders.some((o) => o.done) ? `<details class="small"><summary>완료된 지시 ${b.orders.filter((o) => o.done).length}건</summary><ul class="list">${b.orders.filter((o) => o.done).map((o) => od(o, true)).join("")}</ul></details>` : ""}</div>`;
  }
  function robotBox(b, o) {
    if (!window.WBRobot || !["계대", "배지 교체"].includes(o.kind)) return "";
    const r = WBRobot.forOrder(b, o, robot);
    if (!r.protocols.length) return `<div class="small muted noprint" style="margin-top:6px">로봇 프로토콜: ${esc(r.unsupported.join(", ") || "-")}는 아직 지원하지 않습니다 (6·12·24-well plate만).</div>`;
    return `<div class="noprint" style="margin-top:8px;padding:8px 10px;border:1px dashed var(--muted)"><div class="row small"><b>로봇 프로토콜</b>
      <select data-robot>${WBRobot.ROBOTS.map((x) => `<option ${x === robot ? "selected" : ""}>${x}</option>`).join("")}</select>
      ${r.protocols.map((p, i) => `<button data-proto="${esc(o.key)}|${i}">${esc(p.name)} .py</button>`).join("")}</div>
      ${r.protocols.map((p) => `<div class="small" style="margin-top:6px"><b>${esc(p.name)} 준비물</b><ul style="margin:2px 0 0 18px;padding:0">${p.prep.map((x) => `<li style="border:none;background:none;padding:0;margin:0">${esc(x)}</li>`).join("")}</ul>${p.est ? `<div data-est style="margin:3px 0 0 18px">${esc(p.est)}</div>` : ""}</div>`).join("")}
      <div class="small muted" style="margin-top:6px">Opentrons App에 올리면 시뮬레이션 후 실행합니다. 처음에는 물로 한 번 돌려 높이·속도를 확인하세요. 부피는 일반값이니 SOP에 맞게 확인하세요.${r.unsupported.length ? ` ${esc(r.unsupported.join(", "))}는 미지원.` : ""}</div></div>`;
  }
  function printOrders(b, c) {
    const css = [...document.querySelectorAll("style")].map((x) => x.textContent).join("\n");
    const rows = b.orders.filter((o) => !o.done);
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(b.name)} 작업 지시서</title><style>${css} main{max-width:820px;margin:0 auto;padding:24px} td{height:28px}</style></head><body><main>
      <h1>${esc(b.name)} — 작업 지시서</h1><p class="small muted">${esc(b.line || "")} ${b.passage ? "P" + esc(b.passage) : ""} · 파종일 ${esc(b.seedDate || "-")} · ${new Date().toLocaleString("ko-KR")} 출력</p>
      ${c.open.length ? `<h2>보류 조건</h2><ul class="list">${c.open.map((h) => `<li class="${h.level}">${esc(h.reason)} — 해제: ${esc(h.release)}</li>`).join("")}</ul>` : ""}
      <h2>지시</h2><table><tr><th>예정일</th><th>작업</th><th>내용</th><th>작업자</th><th>확인</th></tr>${rows.map((o) => `<tr><td>${esc(o.due || "-")}</td><td><b>${esc(o.kind)}</b><br>${esc(o.title)}</td><td class="small">${o.details.map(esc).join("<br>")}</td><td></td><td></td></tr>`).join("") || '<tr><td colspan="5">확정된 지시가 없습니다.</td></tr>'}</table>
      <p class="small muted">iPSC 배양·QC 워크벤치 v${APP_VERSION} · 연구용 보조 자료</p></main><script>print()<\/script></body></html>`;
    const w = window.open("", "_blank"); if (w) { w.document.write(html); w.document.close(); } else download(`${slug(b)}_work-orders_${today()}.html`, html, "text/html");
  }
  function logTab(b) {
    return `<div class="card"><h2>결정 기록</h2><p class="small muted">계대, picking, 보류, 폐기 같은 판단과 그 이유를 남깁니다. 배치 리포트에 그대로 들어갑니다.</p>
      <div class="row noprint"><input id="logDate" type="date" value="${today()}"><select id="logKind"><option>계대</option><option>배지 교체</option><option>picking</option><option>보류</option><option>재검</option><option>폐기</option><option>기타</option></select>
      <input id="logText" placeholder="내용과 이유" style="flex:1;min-width:200px"><button id="addLog" class="primary">기록</button></div>
      <ul class="list">${b.log.map((l, i) => `<li class="info"><b>${esc(l.date)} · ${esc(l.kind)}</b> ${esc(l.text)} <button class="link noprint" data-dellog="${i}">지우기</button></li>`).join("") || '<li class="info">아직 기록이 없습니다.</li>'}</ul></div>`;
  }
  // 처음 온 사람에게: 무엇을 하는 도구인지 세 줄 + 바로 눌러 볼 예시
  const WELCOME = `<div class="card welcome"><h2>배치를 만들거나 예시로 둘러보세요</h2>
    <div class="row"><button class="primary big" id="demoBig">예시 배치 보기</button><button class="big" id="newBig">새 배치 만들기</button></div></div>`;
  function render() {
    renderList();
    const b = batch(); if (!b) { $("#main").innerHTML = WELCOME; $("#demoBig").onclick = demo; $("#newBig").onclick = () => $("#newBatch").click(); return; }
    const c = ctx(b), s = c.s; save();
    const T = [["overview", "요약"], ["photos", `사진 ${b.images.length}`], ["qpcr", `qPCR ${b.qpcr.length}`], ["orders", `작업 지시${c.open.length + c.pending.length + b.orders.filter((o) => !o.done).length ? " " + (c.open.length + c.pending.length + b.orders.filter((o) => !o.done).length) : ""}`], ["log", `결정 기록 ${b.log.length}`], ["info", "배치 정보"]];
    const sig = tab !== "overview" ? null : b.id + "|" + s.timeline.map((t) => t.day + ":" + (t.n4 ? R.pct(t.conf) : "")).join(",") + "|" + JSON.stringify(((b.qpcr.find((x) => x.lineage) || {}).lineage || []).map((j) => j.markers));
    $("#main").classList.toggle("anim", sig !== null && sig !== animSig && !busy); if (sig !== null && !busy) animSig = sig;
    $("#main").innerHTML = `<div class="tabs">${T.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}<span style="flex:1"></span><button id="report" class="primary">배치 리포트</button></div>` +
      ({ overview: () => overview(b, s, c), photos: () => photosTab(b), qpcr: () => qpcrTab(b), orders: () => ordersTab(b, c), log: () => logTab(b), info: () => infoTab(b) }[tab])();
    wire(c);
  }
  function dropzone(zone, input, fn) {
    if (!zone) return;
    input.onchange = (e) => { fn([...e.target.files]); e.target.value = ""; };
    ["dragenter", "dragover"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add("over"); }));
    ["dragleave", "drop"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove("over"); }));
    zone.addEventListener("drop", (e) => fn([...e.dataTransfer.files]));
  }
  function wire(c) {
    const b = batch();
    const addLog = (kind, text) => { b.log.push({ date: today(), kind, text }); b.log.sort((a, x) => a.date.localeCompare(x.date)); };
    document.querySelectorAll("[data-confirm]").forEach((x) => (x.onclick = () => { const o = c.pending.find((p) => p.key === x.dataset.confirm); if (!o) return; b.orders.push(Object.assign({ confirmed: today() }, o)); save(); render(); }));
    document.querySelectorAll("[data-done]").forEach((x) => (x.onclick = () => { const o = b.orders.find((p) => p.key === x.dataset.done); if (!o) return; o.done = true; o.doneAt = today(); addLog(o.kind, `${o.title} 완료 — ${o.details[0] || ""}`); save(); render(); }));
    document.querySelectorAll("[data-cancel]").forEach((x) => (x.onclick = () => { b.orders = b.orders.filter((p) => p.key !== x.dataset.cancel); save(); render(); }));
    document.querySelectorAll("[data-release]").forEach((x) => (x.onclick = () => { const h = b.holds.find((p) => p.key === x.dataset.release && !p.released); if (!h) return; const why = prompt(`해제 이유를 적어 주세요:\n${h.reason}`); if (!why) return; h.released = new Date().toISOString(); h.manual = true; h.releasedReason = "수동 해제: " + why; addLog("보류 해제", `${h.reason} — ${why}`); save(); render(); }));
    if ($("#printOrders")) $("#printOrders").onclick = () => printOrders(b, c);
    document.querySelectorAll("[data-robot]").forEach((x) => (x.onchange = () => { robot = x.value; try { localStorage.setItem("wb.robot", robot); } catch {} render(); }));
    document.querySelectorAll("[data-proto]").forEach((x) => (x.onclick = () => {
      const [key, i] = x.dataset.proto.split("|"), o = b.orders.find((q) => q.key === key), p = WBRobot.forOrder(b, o, robot).protocols[+i];
      download(`${slug(b)}_${(o.due || today())}_${PROTO_NAME[p.name] || "protocol"}_${robot}.py`, p.py, "text/x-python");
    }));
    document.querySelectorAll("[data-tab]").forEach((x) => (x.onclick = () => { tab = x.dataset.tab; render(); }));
    document.querySelectorAll("[data-f]").forEach((x) => (x.onchange = () => { b[x.dataset.f] = x.value; save(); render(); }));
    dropzone($("#imgDrop"), $("#imgFile"), addImages); dropzone($("#qDrop"), $("#qFile"), addQpcr);
    document.querySelectorAll("[data-delimg]").forEach((x) => (x.onclick = () => { b.images = b.images.filter((i) => i.id !== x.dataset.delimg); save(); render(); }));
    document.querySelectorAll("[data-delq]").forEach((x) => (x.onclick = () => { b.qpcr = b.qpcr.filter((i) => i.id !== x.dataset.delq); relineage(b); save(); render(); }));
    document.querySelectorAll("[data-dellog]").forEach((x) => (x.onclick = () => { b.log.splice(+x.dataset.dellog, 1); save(); render(); }));
    if ($("#addLog")) $("#addLog").onclick = () => { const t = $("#logText").value.trim(); if (!t) return; b.log.push({ date: $("#logDate").value, kind: $("#logKind").value, text: t }); b.log.sort((a, c) => a.date.localeCompare(c.date)); save(); render(); };
    if ($("#delBatch")) $("#delBatch").onclick = () => { if (!confirm(`'${b.name}' 배치를 지울까요? 되돌릴 수 없습니다.`)) return; batches = batches.filter((x) => x.id !== b.id); cur = batches[0] ? batches[0].id : null; save(); render(); };
    $("#report").onclick = () => download(`${slug(b)}_batch-report_${today()}.html`, report(b), "text/html");
  }

  // ---------------- 배치 리포트 ----------------
  function report(b) {
    const c = ctx(b), s = c.s, css = [...document.querySelectorAll("style")].map((x) => x.textContent).join("\n");
    const parts = [overview(b, s), ordersTab(b, c), infoTab(b), logTab(b)];
    const qs = qpcrTab(b).replace(/<div class="card noprint">[\s\S]*?<div class="status" id="qStatus" role="status">[\s\S]*?<\/div><\/div>/, "");
    const imgs = b.images.length ? `<div class="card"><h2>사진 판정</h2><div class="thumbs">${b.images.map((im) => `<figure>${im.thumb ? `<img src="${im.thumb}">` : ""}<div>D${im.day ?? "?"} · ${im.mag}X · ${esc(im.name)}</div><div>${im.error ? esc(im.error) : im.mag === 10 && im.regions ? `good ${im.regions.good} · bad ${im.regions.bad} · 과밀 ${im.regions.over}` : `${R.pct(im.conf)} · 콜로니 ${im.n}`}</div></figure>`).join("")}</div></div>` : "";
    const body = (parts.join("") + imgs + qs).replace(/<div class="row noprint">[\s\S]*?<\/div>/g, "").replace(/<input[^>]*value="([^"]*)"[^>]*>/g, "<b>$1</b>").replace(/<input[^>]*>/g, "").replace(/<select[\s\S]*?<\/select>/g, (m) => { const o = /<option[^>]*selected[^>]*>([^<]*)</.exec(m); return `<b>${o ? o[1] : "-"}</b>`; }).replace(/<button[\s\S]*?<\/button>/g, "").replace(/<textarea[^>]*>([\s\S]*?)<\/textarea>/g, "$1");
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(b.name)} 배치 리포트</title><style>${css} main{max-width:1000px;margin:0 auto;padding:20px}</style></head><body><main>
      <h1>${esc(b.name)} — 배치 리포트</h1><p class="muted small">만든 시각 ${new Date().toLocaleString("ko-KR")} · iPSC 배양·QC 워크벤치 v${APP_VERSION} · 연구용 보조 자료이며 최종 판단은 연구자가 합니다.</p>${body}</main></body></html>`;
  }
  // 파일 이름은 영문·숫자만(일부 브라우저가 한글 이름을 'download'로 바꾸는 문제를 피함). 내용에는 한글 그대로.
  const slug = (b) => (b.name || "").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "batch-" + b.id;
  const PROTO_NAME = { "배지 교체": "feed", "계대 1부 수확": "passage1-harvest", "계대 2부 파종": "passage2-seed" };
  function download(name, text, type) {           // 링크를 문서에 붙였다 떼야 일부 브라우저가 파일 이름을 지킨다
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------------- 예시 배치 ----------------
  let demoBusy = false;
  async function demo() {
    if (demoBusy) return; demoBusy = true;
    try { await demoRun(); } finally { demoBusy = false; }
  }
  async function demoRun() {
    const b = newBatch({ name: "예시 배치", line: "예시 iPSC", passage: "20", method: "single", seeded: "10000", seedDate: today(), memo: "공개 예시: D7 4X 사진 3장 + 3배엽 qPCR 3판(세포주 이름을 지운 실제 값)" });
    tab = "overview"; render();
    (window.QDEMO || []).forEach((d) => addPlate(b, Q.parseRows(d.rows, d.name))); relineage(b); save(); render();
    const files = await Promise.all([1, 2, 3].map(async (i) => new File([await (await fetch(`examples/medium-${i}.jpg`)).blob()], `example D7 4x-${i}.jpg`, { type: "image/jpeg" })));
    tab = "photos"; render(); await addImages(files); tab = "overview"; render();
  }

  // ---------------- 연결 ----------------
  $("#newBatch").onclick = () => { newBatch(); tab = "info"; render(); };
  $("#batchList").onclick = (e) => { const x = e.target.closest("[data-b]"); if (x) { cur = x.dataset.b; tab = "overview"; render(); } };
  $("#exportAll").onclick = () => download(`ipsc_batches_${today()}.json`, JSON.stringify({ app: "ipsc-workbench", version: APP_VERSION, exported: new Date().toISOString(), batches }, null, 1), "application/json");
  $("#importBtn").onclick = () => $("#importFile").click();
  $("#importFile").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { const d = JSON.parse(await f.text()), list = d.batches || []; let n = 0;
      list.forEach((b) => { if (!batches.some((x) => x.id === b.id)) { batches.push(b); n++; } });
      save(); cur = cur || (batches[0] && batches[0].id); render(); alert(`배치 ${n}개를 불러왔습니다 (이미 있는 배치는 건너뜀).`);
    } catch (err) { alert("불러오지 못했습니다: " + err.message); }
  };
  $("#demoBatch").onclick = demo;

  // ---------------- 의견 보내기 (숫자·판정·적은 글만. 이름과 사진은 넣지 않는다) ----------------
  const FEEDBACK = { formUrl: "https://docs.google.com/forms/d/e/1FAIpQLSdimr_lyEyhXcFbP64QeKR0RFrb_3e5p4uhtYNCxvBsF4a3rw/viewform", entries: { summary: "entry.1893405636", comment: "entry.1725748936" } };
  function feedbackText() {
    const b = batch(), lines = [`tool: ipsc-workbench web ${APP_VERSION}`];
    if (b) {
      const s = ctx(b).s, lin = (b.qpcr.find((x) => x.lineage) || {}).lineage || [];
      lines.push(`batch: method ${b.method} | vessel ${b.vessel} | seeded ${b.seeded || "-"} /cm2 | status ${s.status}`);
      s.timeline.forEach((t) => lines.push(`D${t.day}: 4X ${t.n4 ? R.pct(t.conf) + " (" + t.n4 + ")" : "-"} | size ${t.size ? (t.size.verdict || "-") + (t.size.median ? " " + R.fmt(t.size.median) + "um" : "") : "-"} | 10X ${t.state ? t.state.verdict + (t.state.counts.n ? ` (good ${t.state.counts.good} bad ${t.state.counts.bad} over ${t.state.counts.over})` : "") : "-"} | passage ${t.passage ? t.passage.action : "-"}`));
      const errs = b.images.filter((i) => i.error).length; if (errs) lines.push(`image errors: ${errs}`);
      if (lin.length) lines.push("qPCR: " + lin.map((j) => `${j.lineage} ${j.verdict}${j.alarms.length ? " alarms " + j.alarms.length : ""}`).join("; "));
    } else lines.push("batch: none");
    lines.push(`comment: ${$("#fbCom").value.trim()}`);
    return lines.join("\n").slice(0, 1800);
  }
  const fbSync = () => { $("#fbPreview").textContent = feedbackText(); $("#fbSend").disabled = !$("#fbOk").checked; };
  $("#fbCom").oninput = fbSync; $("#fbOk").onchange = fbSync;
  $("#fbDet").ontoggle = fbSync;
  // 설명과 의견 칸은 화면에 깔지 않고 버튼으로 연다
  const openDlg = (id) => { const d = $(id); if (d.showModal) d.showModal(); else d.setAttribute("open", ""); };
  $("#helpBtn").onclick = () => openDlg("#helpDlg");
  $("#fbBtn").onclick = () => { fbSync(); openDlg("#fbDlg"); };
  document.querySelectorAll("dialog").forEach((d) => { d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close ? d.close() : d.removeAttribute("open"); }); });
  $("#fbSend").onclick = () => {
    if (!$("#fbOk").checked) return;
    const p = new URLSearchParams({ usp: "pp_url" }); p.set(FEEDBACK.entries.summary, feedbackText());
    if ($("#fbCom").value.trim()) p.set(FEEDBACK.entries.comment, $("#fbCom").value.trim());
    window.open(FEEDBACK.formUrl + "?" + p.toString(), "_blank", "noopener");
  };
  load(); cur = batches[0] ? batches[0].id : null; render();
})();
