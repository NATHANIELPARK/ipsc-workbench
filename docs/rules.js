// rules.js — 배치 하나의 기록으로 "지금 상태"와 "다음 할 일"을 정하는 규칙 (브라우저와 node 공용)
// 출처: culture-assist(계대 시점·파종 밀도, advisor.py), colony-qc(콜로니 크기·성장 기준선), 10X 세포 상태, qpcr-assist(3배엽 판정)
(function (root) {
  "use strict";
  const CFG = { target_low: 0.60, target_high: 0.80, cycle_single: 7, cycle_clump: 5, min_images: 2, spread_warn: 0.20,
    step_min: 0.5, step_max: 3.0, density_min: 1.0e4, density_max: 4.0e4, plan_target: 0.75 };
  // colony-qc 성장 기준선: ln(지름 µm) = a + b·일차 (good 콜로니 27개, 1×10⁴ cells/cm²)
  const GROWTH = { a: 4.2378751348795864, b: 0.29410387826161893, s: 0.24566699314860158 };
  const MIN_D = { clump: 500, single: 300 }, FRAG_UM = 80;
  const fmt = (x) => Math.round(x).toLocaleString("en-US");
  const pct = (x) => Math.round(x * 100) + "%";
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const median = (a) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : NaN; };

  // 면적 비율 → 다음 파종 밀도 (culture-assist와 같은 식: C = 1 − exp(−N·k), 일차 고정)
  function densityFor(m, seeded, target) { const k = -Math.log(1 - Math.min(Math.max(m, 0.005), 0.97)) / seeded; return -Math.log(1 - target) / k; }

  // 계대 판단 (advisor.py 이식). confs: 같은 날 4X 면적 비율들
  function passage(confs, seeded, method, day, c = CFG) {
    const cyc = c["cycle_" + method], out = { n: confs.length, notes: [], action: null, level: "info" };
    if (confs.length < c.min_images) { out.action = "판단 보류"; out.notes.push(`같은 날 4X 사진이 ${confs.length}장입니다. ${c.min_images}장 이상 넣으세요.`); if (!confs.length) return out; }
    const m = mean(confs), sp = confs.length > 1 ? Math.max(...confs) - Math.min(...confs) : null;
    let se = null; if (confs.length > 1) se = Math.sqrt(confs.reduce((a, b) => a + (b - m) ** 2, 0) / (confs.length - 1)) / Math.sqrt(confs.length);
    Object.assign(out, { mean: m, spread: sp });
    if (sp !== null && sp > c.spread_warn) out.notes.push(`사진 간 차이가 ${Math.round(sp * 100)}%p로 큽니다. 같은 plate의 다른 위치를 더 찍어 주세요.`);
    if (day !== null && day < cyc) {
      out.action = out.action || `배지 교체 — 계대일(D${cyc})까지 ${cyc - day}일`;
      if (m >= c.target_high) { out.action = "조기 계대 검토"; out.level = "warn"; out.notes.push(`D${day}인데 면적 비율이 ${pct(m)}로 이미 높습니다. 과밀 전에 계대하거나 다음에는 파종 밀도를 낮추세요.`); }
      return out;
    }
    const lo = c.target_low, hi = c.target_high;
    out.status = lo <= m && m <= hi ? "ok" : m < lo ? "low" : "high";
    out.action = out.action || "계대";
    out.level = out.status === "ok" ? "ok" : "warn";
    if (!seeded) { out.notes.push("파종 밀도를 넣으면 다음 파종 밀도를 제안합니다."); return out; }
    const mid = densityFor(m, seeded, Math.min(Math.max(c.plan_target, lo), hi));
    const f = mid / seeded, capped = Math.min(Math.max(f, c.step_min), c.step_max);
    out.next = seeded * capped;
    if (out.status === "ok") { out.notes.push("허용 범위 안입니다. 같은 밀도로 다시 심으세요."); out.next = seeded; }
    else {
      out.notes.push(`면적 비율 ${pct(m)} — 허용 범위(${pct(lo)}~${pct(hi)}) ${out.status === "low" ? "미달" : "초과"}. 모델 계산 ${fmt(mid)} cells/cm² (현재의 ${f.toFixed(1)}배).`);
      if (capped !== f) out.notes.push(`한 번에 ${c.step_max}배 넘게 바꾸지 않도록 ${fmt(seeded * capped)} cells/cm²로 제한했습니다.`);
      if (out.status === "low") out.notes.push("배양을 하루 더 늘리기보다 다음에는 파종 밀도를 높이고 배양 일수를 줄이는 쪽을 권합니다.");
    }
    if (!(c.density_min <= out.next && out.next <= c.density_max)) out.notes.push(`제안 밀도 ${fmt(out.next)}는 일반 범위(${fmt(c.density_min)}–${fmt(c.density_max)} cells/cm²) 밖입니다. 계대 주기도 함께 검토하세요.`);
    return out;
  }

  // 콜로니 크기 (colony-qc 규칙). cols: [{d_um, border}] 4X 사진들의 콜로니
  function colonySize(cols, day, method) {
    const out = { notes: [], level: "info" };
    if (day === null || day === undefined) { out.notes.push("배양 일수를 알 수 없어 콜로니 크기를 판정하지 않았습니다."); return out; }
    if (day <= 3) { out.verdict = "판정 보류"; out.notes.push("D3 이하(ROCK inhibitor 72시간 이내)는 콜로니 크기로 판정하지 않습니다."); return out; }
    const use = cols.filter((c) => !c.border && c.d_um >= FRAG_UM), ds = use.map((c) => c.d_um);
    out.n = ds.length; out.frag = cols.filter((c) => c.d_um < FRAG_UM).length;
    if (!ds.length) { out.verdict = "콜로니 없음"; out.level = "warn"; return out; }
    out.median = median(ds);
    const exp = Math.exp(GROWTH.a + GROWTH.b * day), lowLim = Math.exp(GROWTH.a + GROWTH.b * day - GROWTH.s);
    out.expected = exp;
    if (day >= 6) out.notes.push("D6 이후에는 콜로니가 서로 붙어 하나로 잡히기 쉬워 콜로니별 크기는 참고만 하세요(면적 비율로 판단).");
    if (day === 4) {
      const slow = ds.filter((d) => d < lowLim).length;
      out.verdict = out.median < lowLim ? "성장 지연" : "정상"; out.level = out.median < lowLim ? "warn" : "ok";
      out.notes.push(`D4 기대 지름 ${fmt(exp)} µm(−1σ ${fmt(lowLim)} µm) · 중앙값 ${fmt(out.median)} µm · 기준 미달 ${slow}/${ds.length}개`);
      return out;
    }
    const lim = MIN_D[method] || MIN_D.clump, small = ds.filter((d) => d < lim).length;
    out.verdict = small / ds.length > 0.5 ? "크기 미달" : "정상"; out.level = out.verdict === "정상" ? "ok" : "warn";
    out.notes.push(`D${day} 최소 지름 ${lim} µm(${method === "single" ? "single cell" : "clump"} 기준) · 중앙값 ${fmt(out.median)} µm · 미달 ${small}/${ds.length}개 · 성장 기준선 기대 ${fmt(exp)} µm`);
    return out;
  }

  // 10X 세포 상태 요약 (culture-assist 규칙)
  function cellState(images, day) {
    const out = { notes: [], level: "info", counts: { good: 0, bad: 0, over: 0, trans: 0, n: 0 } };
    if (!images.length) return null;
    if (day !== null && day !== undefined && day <= 3) { out.verdict = "판정 보류"; out.notes.push("D3 이하 10X 사진은 판정하지 않습니다 (ROCK inhibitor 72시간 이내)."); return out; }
    const c = out.counts;
    images.forEach((im) => { const r = im.regions || {}; ["good", "bad", "over", "trans", "n"].forEach((k) => (c[k] += r[k] || 0)); });
    const act = c.bad + c.over;
    if (!c.n) { out.verdict = "콜로니 없음"; return out; }
    if (!act) { out.verdict = "양호"; out.level = "ok"; return out; }
    if (act <= Math.max(1, Math.round(c.n * 0.1))) { out.verdict = "대체로 양호"; out.level = "ok"; out.notes.push(`조치 필요로 보이는 부분 ${act}곳(전체 ${c.n}곳 중) — 해당 칸을 직접 확인하세요.`); return out; }
    out.level = "warn";
    if (c.trans) out.notes.push(`과밀에서 분화로 넘어가는 중으로 보이는 부분 ${c.trans}곳 — 즉시 계대·picking을 권합니다.`);
    if (c.over) out.notes.push(`과밀로 보이는 부분 ${c.over}곳 — 계대가 필요합니다.`);
    if (c.bad) out.notes.push(`세포 상태 확인이 필요한 부분 ${c.bad}곳 — interaction 미흡이나 분화가 의심됩니다. 분화한 콜로니는 picking으로 제거하세요.`);
    out.verdict = c.over + c.trans >= c.bad ? "과밀" : "상태 확인 필요";
    return out;
  }

  // 배치 전체 → 날짜별 요약 + 지금 할 일
  function summarize(batch) {
    const days = [...new Set(batch.images.map((i) => i.day).filter((d) => d !== null && d !== undefined))].sort((a, b) => a - b);
    const timeline = days.map((d) => {
      const lo = batch.images.filter((i) => i.day === d && i.mag === 4 && Number.isFinite(i.conf)), hi = batch.images.filter((i) => i.day === d && i.mag === 10);
      return { day: d, n4: lo.length, n10: hi.length, conf: lo.length ? mean(lo.map((i) => i.conf)) : null,
        passage: lo.length ? passage(lo.map((i) => i.conf), batch.seeded, batch.method, d) : null,
        size: lo.length ? colonySize(lo.flatMap((i) => i.colonies || []), d, batch.method) : null,
        state: hi.length ? cellState(hi, d) : null };
    });
    const last = timeline[timeline.length - 1] || null, todo = [];
    if (!batch.images.length) todo.push({ level: "info", text: "배양 사진(4X 2장 이상, 가능하면 같은 날 10X)을 넣으세요." });
    if (last) {
      if (last.passage) todo.push({ level: last.passage.level, text: `D${last.day}: ${last.passage.action}` + (last.passage.next && last.passage.action === "계대" ? ` · 다음 파종 ${fmt(last.passage.next)} cells/cm²` : "") });
      if (last.size && last.size.level === "warn") todo.push({ level: "warn", text: `D${last.day} 콜로니 크기: ${last.size.verdict}` });
      if (last.state && last.state.level === "warn") todo.push({ level: "warn", text: `D${last.day} 세포 상태: ${last.state.verdict}` });
      if (last.day >= 7) todo.push({ level: "info", text: "D7 이후에는 세포 수 급증으로 노폐물이 쌓이고 pH가 낮아집니다. 배지 색을 확인하세요." });
    }
    const q = batch.qpcr || [];
    const lineage = q.flatMap((x) => x.lineage || []);
    if (q.some((x) => (x.counts || {}).error)) todo.push({ level: "bad", text: "qPCR 파일에 오류가 있습니다 (분석 전 내보내기 등) — 해당 파일을 확인하세요." });
    if (q.some((x) => (x.counts || {}).warn)) todo.push({ level: "warn", text: `qPCR 품질 경고 ${q.reduce((s, x) => s + ((x.counts || {}).warn || 0), 0)}건 — 기준 유전자 설정, 반복 차이, NC를 확인하세요.` });
    lineage.forEach((j) => {
      if (j.alarms && j.alarms.some((a) => a.level === "bad")) todo.push({ level: "bad", text: `${j.sample}: 다른 배엽 마커 이상 — 오염·시료 뒤바뀜 확인 후 재검` });
      else if (j.verdict === "border" || j.verdict === "fail") todo.push({ level: "warn", text: `${j.sample}: ${j.verdict === "border" ? "분화 경계 — ICC 등 추가 확인" : "분화 확인 안 됨"}` });
    });
    let status = "배양 중";
    if (lineage.length) status = lineage.every((j) => j.verdict === "pass") && !lineage.some((j) => j.alarms.some((a) => a.level === "bad")) ? "3배엽 확인" : "3배엽 재확인 필요";
    else if (last && last.passage && last.passage.action === "계대") status = "계대 시점";
    return { timeline, todo, status, last };
  }

  root.WBRules = { CFG, GROWTH, passage, colonySize, cellState, summarize, densityFor, fmt, pct };
})(typeof window !== "undefined" ? window : globalThis);
