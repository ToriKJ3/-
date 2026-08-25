/* =========================================================================
 *  app.js — 룰렛 · 영양 분석 · 건강 한끼 조합
 * ========================================================================= */
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = a => a[Math.floor(Math.random() * a.length)];
const round = (v, d = 0) => { const p = 10 ** d; return Math.round(v * p) / p; };

/* ─────────────────────────── 영양 계산 공통 ─────────────────────────── */

/** 탄·단·지의 에너지 비율(%) */
function macroPct(n) {
  const kc = n.carb * 4, kp = n.protein * 4, kf = n.fat * 9;
  const tot = kc + kp + kf || 1;
  return { carb: kc / tot * 100, protein: kp / tot * 100, fat: kf / tot * 100 };
}

/** 여러 음식의 영양을 합산 */
function sumNutrition(items) {
  const t = { kcal: 0, carb: 0, protein: 0, fat: 0, fiber: 0, sodium: 0 };
  MICRO_KEYS.forEach(k => t[k] = 0);
  items.forEach(it => {
    t.kcal += it.kcal; t.carb += it.carb; t.protein += it.protein;
    t.fat += it.fat; t.fiber += it.fiber; t.sodium += it.sodium;
    MICRO_KEYS.forEach(k => t[k] += it.micro[k]);
  });
  return t;
}

/**
 * 한 끼 건강 점수 (100점)
 *  40 에너지적정비율 / 25 나트륨 / 20 비타민·무기질 / 15 식이섬유
 */
function healthScore(n, share = 1 / 3) {
  const mic = n.micro || n;              // 단일 메뉴(.micro) / 합산 결과(평탄화) 모두 지원
  const mp = macroPct(n);
  const naTarget = DV.sodium * share;        // 기본 667mg
  const fiberTarget = DV.fiber * share;      // 기본 8.3g
  const microTarget = 100 * share;           // 기본 33%

  // 1) 에너지적정비율
  let macro = 0;
  ['carb', 'protein', 'fat'].forEach(k => {
    const [lo, hi] = KDRI[k], v = mp[k];
    if (v >= lo && v <= hi) macro += 1;
    else {
      const d = v < lo ? lo - v : v - hi;
      macro += Math.max(0, 1 - d / 15);
    }
  });
  const sMacro = macro / 3 * 40;

  // 2) 나트륨
  const sNa = n.sodium <= naTarget ? 25
            : Math.max(0, 25 - (n.sodium - naTarget) / naTarget * 22);

  // 3) 비타민·무기질 충족률
  const cov = MICRO_KEYS.reduce((a, k) => a + Math.min(1, (mic[k] || 0) / microTarget), 0) / MICRO_KEYS.length;
  const sMicro = cov * 20;

  // 4) 식이섬유
  const sFiber = Math.min(1, n.fiber / fiberTarget) * 15;

  const total = clamp(Math.round(sMacro + sNa + sMicro + sFiber), 0, 100);
  return {
    total, macro: mp, cov,
    parts: { macro: sMacro, sodium: sNa, micro: sMicro, fiber: sFiber },
    targets: { naTarget, fiberTarget, microTarget }
  };
}

function grade(score) {
  if (score >= 80) return { g: 'A', c: 'var(--green)', t: '아주 균형 잡힌 한 끼' };
  if (score >= 65) return { g: 'B', c: 'var(--blue)',  t: '괜찮은 선택, 약간만 보완하면 완벽' };
  if (score >= 50) return { g: 'C', c: 'var(--accent2)', t: '무난하지만 보완이 필요' };
  if (score >= 35) return { g: 'D', c: 'var(--accent)', t: '영양 불균형이 뚜렷' };
  return { g: 'E', c: 'var(--red)', t: '가끔만 즐기고 다음 끼니를 가볍게' };
}

/* ─────────────────────────── 룰렛 탭 ─────────────────────────── */

const state = {
  cats: new Set(CATEGORIES),
  allergens: new Set(),
  maxKcal: 1000, maxNa: 3000,
  noSpicy: false, vegOnly: false, healthyBias: false,
  wheelItems: [], rotation: 0, spinning: false,
  history: JSON.parse(localStorage.getItem('mr_history') || '[]')
};

function passFilter(m) {
  if (!state.cats.has(m.cat)) return false;
  if (m.kcal > state.maxKcal) return false;
  if (m.sodium > state.maxNa) return false;
  if (state.noSpicy && m.tags.includes('매움')) return false;
  if (state.vegOnly && !m.veg) return false;
  if ([...state.allergens].some(a => m.allergens.includes(a))) return false;
  if (state.healthyBias && healthScore(m).total < 70) return false;
  return true;
}

function pool() { return MENUS.filter(passFilter); }

function pickWheelItems() {
  const p = pool();
  const shuffled = [...p].sort(() => Math.random() - 0.5);
  state.wheelItems = shuffled.slice(0, 12);
  $('#poolCount').textContent = `조건에 맞는 메뉴 ${p.length}개 · 판 위 ${state.wheelItems.length}개`;
  const none = state.wheelItems.length === 0;
  $('#spinBtn').disabled = none; $('#spinBtn2').disabled = none;
  $('#wheelHint').textContent = none
    ? '조건에 맞는 메뉴가 없습니다. 필터를 완화해 주세요.'
    : '필터로 후보를 좁힌 뒤 룰렛을 돌려보세요. 최대 12개가 판에 올라갑니다.';
  drawWheel();
}

/* ---- canvas wheel ---- */
const cv = $('#wheel'), ctx = cv.getContext('2d');
const SLICE_COLORS = ['#ff7a45','#ffb02e','#3ddc84','#4aa8ff','#a78bfa','#ff5c72',
                      '#f4845f','#ffd166','#5ad2a0','#6cb8ff','#c0a5ff','#ff8fa3'];

function drawWheel() {
  const S = cv.width, R = S / 2 - 10, cx0 = S / 2, cy0 = S / 2;
  ctx.clearRect(0, 0, S, S);
  const n = state.wheelItems.length;

  // 바깥 테두리
  ctx.save();
  ctx.beginPath(); ctx.arc(cx0, cy0, R + 8, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fill();
  ctx.restore();

  if (!n) {
    ctx.save();
    ctx.beginPath(); ctx.arc(cx0, cy0, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(140,150,175,.18)'; ctx.fill();
    ctx.fillStyle = '#98a0b5'; ctx.font = '600 30px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('후보 없음', cx0, cy0);
    ctx.restore();
    return;
  }

  const seg = Math.PI * 2 / n;
  ctx.save(); ctx.translate(cx0, cy0); ctx.rotate(state.rotation);

  state.wheelItems.forEach((m, i) => {
    const a0 = i * seg, a1 = a0 + seg;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, a0, a1); ctx.closePath();
    ctx.fillStyle = SLICE_COLORS[i % SLICE_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 3; ctx.stroke();

    // 라벨 — 왼쪽 반원에서는 뒤집어 그려 항상 바로 읽히게 한다
    const mid = a0 + seg / 2;
    const flipped = ((mid + state.rotation) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const flip = flipped > Math.PI / 2 && flipped < Math.PI * 1.5;
    const font = getComputedStyle(document.body).fontFamily;
    const label = m.name.length > 9 ? m.name.slice(0, 8) + '…' : m.name;

    ctx.save();
    ctx.rotate(mid);
    if (flip) { ctx.rotate(Math.PI); ctx.textAlign = 'left'; }
    else ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const sgn = flip ? -1 : 1;
    ctx.fillStyle = '#1a1206';
    ctx.font = '900 30px ' + font;
    ctx.fillText(label, sgn * (R - 58), 2);
    ctx.font = '30px sans-serif';
    ctx.fillText(m.emoji, sgn * (R - 20), 2);
    ctx.font = '700 18px ' + font;
    ctx.fillStyle = 'rgba(26,18,6,.62)';
    ctx.fillText(m.kcal + ' kcal', sgn * (R - 58), 30);
    ctx.restore();
  });

  ctx.restore();

  // 중앙 허브 배경
  ctx.beginPath(); ctx.arc(cx0, cy0, R * 0.14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fill();
}

const easeOutQuart = t => 1 - Math.pow(1 - t, 4);

function spin() {
  if (state.spinning || !state.wheelItems.length) return;
  state.spinning = true;
  $('#spinBtn').disabled = true; $('#spinBtn2').disabled = true;

  const n = state.wheelItems.length, seg = Math.PI * 2 / n;
  const idx = Math.floor(Math.random() * n);
  const center = idx * seg + seg / 2;
  const desired = -Math.PI / 2 - center;                       // 포인터(위쪽)에 맞추기
  const TAU = Math.PI * 2;
  let delta = ((desired - state.rotation) % TAU + TAU) % TAU;
  const total = delta + TAU * (5 + Math.floor(Math.random() * 3));

  const start = state.rotation, t0 = performance.now(), DUR = 4300;
  (function frame(now) {
    const t = clamp((now - t0) / DUR, 0, 1);
    state.rotation = start + total * easeOutQuart(t);
    drawWheel();
    if (t < 1) requestAnimationFrame(frame);
    else {
      state.spinning = false;
      $('#spinBtn').disabled = false; $('#spinBtn2').disabled = false;
      showResult(state.wheelItems[idx]);
    }
  })(t0);
}

/* ---- 결과 렌더 ---- */
function macroBar(label, pct, gram, range, color) {
  const [lo, hi] = range;
  const inRange = pct >= lo && pct <= hi;
  const note = inRange
    ? `<div class="macro-note ok">✓ 권장 ${lo}–${hi}% 범위 안</div>`
    : `<div class="macro-note bad">${pct < lo ? '▼ 부족' : '▲ 초과'} — 권장 ${lo}–${hi}%</div>`;
  return `
    <div class="macro">
      <div class="macro-top"><span>${label}</span><b>${round(pct)}% · ${round(gram, 1)}g</b></div>
      <div class="macro-track">
        <div class="macro-band" style="left:${lo}%;width:${hi - lo}%"></div>
        <div class="macro-fill" style="width:${clamp(pct, 0, 100)}%;background:${color}"></div>
      </div>
      ${note}
    </div>`;
}

function microBars(n, target) {
  return `<div class="micro-grid">` + MICRO_KEYS.map(k => {
    const v = n[k], p = clamp(v, 0, 100);
    const col = v >= target ? 'var(--green)' : v >= target * 0.5 ? 'var(--accent2)' : 'var(--red)';
    return `<div class="micro">
      <div class="micro-top"><span>${MICRO_LABELS[k]}</span><b>${round(v)}%</b></div>
      <div class="micro-track"><div class="micro-mark"></div><div class="micro-fill" style="width:${p}%;background:${col}"></div></div>
    </div>`;
  }).join('') + `</div>`;
}

/** 부족 영양소를 메워줄 반찬 2가지 추천 */
function suggestPairing(n, share = 1 / 3) {
  const mic = n.micro || n;
  const need = {};
  MICRO_KEYS.forEach(k => need[k] = Math.max(0, 100 * share - (mic[k] || 0)));
  const needProtein = macroPct(n).protein < KDRI.protein[0];
  const needFiber = Math.max(0, DV.fiber * share - n.fiber);

  const cands = COMPONENTS.filter(c => ['veg', 'extra', 'protein'].includes(c.type) && c.name !== '국 없이');
  const scored = cands.map(c => {
    let s = 0;
    MICRO_KEYS.forEach(k => s += Math.min(need[k], c.micro[k]) * 1.0);
    s += Math.min(needFiber, c.fiber) * 6;
    if (needProtein && c.type === 'protein') s += c.protein * 2.2;
    if (!needProtein && c.type === 'protein') s -= 12;
    s -= c.kcal * 0.07;              // 열량은 최소한으로
    s -= Math.max(0, c.sodium - 250) * 0.03;
    return { c, s };
  }).sort((a, b) => b.s - a.s);

  return scored.slice(0, 3).map(x => x.c);
}

function buildTips(m, sc) {
  const mp = sc.macro, tips = [];
  if (mp.carb > KDRI.carb[1])
    tips.push({ t: `탄수화물 비중이 ${round(mp.carb)}%로 높습니다. 밥·면을 1/3 남기고 채소 반찬을 더하면 비율이 바로 잡힙니다.`, k: 'bad' });
  if (mp.carb < KDRI.carb[0])
    tips.push({ t: `탄수화물이 ${round(mp.carb)}%로 낮습니다. 잡곡밥 반 공기나 고구마를 곁들이세요.`, k: '' });
  if (mp.protein < KDRI.protein[0])
    tips.push({ t: `단백질이 ${round(mp.protein)}%로 권장 하한(10%)에 못 미칩니다. 계란찜·두부·닭가슴살 한 가지를 추가하세요.`, k: 'bad' });
  if (mp.protein >= KDRI.protein[0] && mp.protein <= KDRI.protein[1])
    tips.push({ t: `단백질 ${round(mp.protein)}% — 권장 범위(10–20%)를 충족합니다.`, k: 'good' });
  if (mp.fat > KDRI.fat[1])
    tips.push({ t: `지방이 ${round(mp.fat)}%로 초과입니다. 튀김옷·비계·크림 소스를 덜어내면 크게 줄어듭니다.`, k: 'bad' });
  if (m.sodium > 1200)
    tips.push({ t: `나트륨 ${m.sodium}mg — 하루 기준치의 ${round(m.sodium / DV.sodium * 100)}%입니다. 국물을 절반만 먹어도 30–40% 줄어듭니다.`, k: 'bad' });
  else if (m.sodium <= 900)
    tips.push({ t: `나트륨 ${m.sodium}mg으로 비교적 담백한 편입니다.`, k: 'good' });
  if (m.fiber < 5)
    tips.push({ t: `식이섬유가 ${m.fiber}g으로 적습니다. 샐러드·나물 한 접시를 더하세요.`, k: '' });
  const weak = MICRO_KEYS.filter(k => m.micro[k] < 15).map(k => MICRO_LABELS[k]);
  if (weak.length >= 3)
    tips.push({ t: `${weak.slice(0, 3).join(' · ')}이(가) 부족합니다. 제철 과일이나 진한 색 채소로 보완하세요.`, k: '' });
  return tips.slice(0, 5);
}

function showResult(m) {
  const sc = healthScore(m), g = grade(sc.total);
  const pct = m.kcal / DV.kcal * 100;
  const naPct = m.sodium / DV.sodium * 100;
  const pairs = suggestPairing(m);
  const C = 2 * Math.PI * 33;

  $('#resultEmpty').hidden = true;
  const body = $('#resultBody'); body.hidden = false;

  body.innerHTML = `
    <div class="res-head">
      <div class="res-emoji">${m.emoji}</div>
      <div>
        <div class="res-name">${m.name}</div>
        <div class="res-meta">${m.cat} · ${m.serving} · 1일 열량 기준치의 ${round(pct)}%</div>
      </div>
    </div>
    <div class="res-tags">${m.tags.map(t => `<span class="tag">#${t}</span>`).join('')}
      ${m.veg ? '<span class="tag">#채식가능</span>' : ''}</div>

    <div class="score-row">
      <div class="score-ring">
        <svg width="78" height="78">
          <circle cx="39" cy="39" r="33" fill="none" stroke="var(--line)" stroke-width="9"/>
          <circle cx="39" cy="39" r="33" fill="none" stroke="${g.c}" stroke-width="9"
                  stroke-linecap="round" stroke-dasharray="${C}"
                  stroke-dashoffset="${C * (1 - sc.total / 100)}"/>
        </svg>
        <div class="val"><b style="color:${g.c}">${sc.total}</b><span>건강점수</span></div>
      </div>
      <div class="score-text">
        <b style="color:${g.c}">${g.g}등급 — ${g.t}</b>
        <p>비율 ${round(sc.parts.macro)}/40 · 나트륨 ${round(sc.parts.sodium)}/25 · 미량영양 ${round(sc.parts.micro)}/20 · 섬유 ${round(sc.parts.fiber)}/15</p>
      </div>
    </div>

    <div class="kv-grid">
      <div class="kv"><b>${m.kcal}</b><span>kcal</span></div>
      <div class="kv"><b>${m.carb}g</b><span>탄수화물</span></div>
      <div class="kv"><b>${m.protein}g</b><span>단백질</span></div>
      <div class="kv"><b>${m.fat}g</b><span>지방</span></div>
      <div class="kv ${m.fiber >= 8 ? 'good' : ''}"><b>${m.fiber}g</b><span>식이섬유</span></div>
      <div class="kv ${m.sodium > 1200 ? 'warn' : m.sodium <= 800 ? 'good' : ''}"><b>${m.sodium}</b><span>나트륨 mg (${round(naPct)}%)</span></div>
    </div>

    <div class="sec-title">에너지적정비율 — 2025 KDRIs (초록 밴드 = 권장 범위)</div>
    ${macroBar('탄수화물', sc.macro.carb, m.carb, KDRI.carb, 'var(--accent2)')}
    ${macroBar('단백질',   sc.macro.protein, m.protein, KDRI.protein, 'var(--blue)')}
    ${macroBar('지방',     sc.macro.fat, m.fat, KDRI.fat, 'var(--purple)')}

    <div class="sec-title">비타민 · 무기질 충족률 (세로선 = 한 끼 목표 33%)</div>
    ${microBars(m.micro, sc.targets.microTarget)}

    <div class="sec-title">건강하게 먹는 법</div>
    <ul class="tips">${buildTips(m, sc).map(t => `<li class="${t.k}">${t.t}</li>`).join('')}</ul>

    <div class="sec-title">이렇게 곁들이면 균형이 맞습니다</div>
    <div class="pair-row">${pairs.map(p => `<div class="pair"><b>${p.emoji} ${p.name}</b><span>${p.serving} · ${p.kcal}kcal · 단백질 ${p.protein}g</span></div>`).join('')}</div>
  `;

  state.history.unshift({ name: m.name, emoji: m.emoji, kcal: m.kcal, score: sc.total, at: Date.now() });
  state.history = state.history.slice(0, 12);
  localStorage.setItem('mr_history', JSON.stringify(state.history));
  renderHistory();
}

function renderHistory() {
  const el = $('#historyList');
  if (!state.history.length) { el.innerHTML = '<p class="muted">아직 기록이 없습니다.</p>'; return; }
  el.innerHTML = state.history.map(h =>
    `<span class="hist">${h.emoji} ${h.name}<small>${h.kcal}kcal · ${h.score}점</small></span>`).join('');
}

/* ─────────────────────────── 건강 한끼 조합 ─────────────────────────── */

const GOAL_RATIO = {
  balance: { carb: 57, protein: 17, fat: 26, adj: 1.00, label: '균형 유지' },
  diet:    { carb: 50, protein: 20, fat: 30, adj: 0.85, label: '체중 감량' },
  muscle:  { carb: 53, protein: 20, fat: 27, adj: 1.10, label: '근육 증가' }
};

function readProfile() {
  const sex = $('#sexSeg .active').dataset.v;
  const age = +$('#age').value, h = +$('#height').value, w = +$('#weight').value;
  const act = +$('#activity').value, goal = $('#goal').value;
  const share = +$('#mealShare').value / 100;
  // Mifflin–St Jeor
  const bmr = 10 * w + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161);
  const tdee = bmr * act;
  const daily = tdee * GOAL_RATIO[goal].adj;
  const mealKcal = daily * share;
  return { sex, age, h, w, act, goal, share, bmr, tdee, daily, mealKcal, ratio: GOAL_RATIO[goal] };
}

function renderTargets() {
  const p = readProfile();
  const r = p.ratio;
  const g = k => round(p.mealKcal * r[k] / 100 / (k === 'fat' ? 9 : 4));
  $('#mealShareOut').textContent = round(p.share * 100) + '%';
  $('#targetStrip').innerHTML = `
    <div class="tgt"><b>${round(p.bmr)}</b><span>기초대사량 kcal</span></div>
    <div class="tgt"><b>${round(p.tdee)}</b><span>하루 소비 kcal</span></div>
    <div class="tgt hi"><b>${round(p.daily)}</b><span>${r.label} 목표 kcal/일</span></div>
    <div class="tgt hi"><b>${round(p.mealKcal)}</b><span>이 끼니 목표 kcal</span></div>
    <div class="tgt"><b>${g('carb')}g</b><span>탄수 ${r.carb}%</span></div>
    <div class="tgt"><b>${g('protein')}g</b><span>단백 ${r.protein}%</span></div>
    <div class="tgt"><b>${g('fat')}g</b><span>지방 ${r.fat}%</span></div>
    <div class="tgt"><b>${round(DV.sodium * p.share)}mg</b><span>나트륨 상한</span></div>`;
  return p;
}

const hState = { allergens: new Set() };

function compOk(c) {
  if ($('#hVegOnly').checked && !c.veg) return false;
  if ([...hState.allergens].some(a => c.allergens.includes(a))) return false;
  return true;
}

/** 조합 점수 — 목표 열량 · 에너지비율 · 미량영양 · 섬유 · 나트륨 */
function scoreMeal(items, p) {
  const n = sumNutrition(items);
  const r = p.ratio, lowNa = $('#hLowNa').checked;

  // 열량 (35)
  const kdev = Math.abs(n.kcal - p.mealKcal) / p.mealKcal;
  let s = Math.max(0, 35 * (1 - kdev / 0.22));

  // 에너지적정비율 (30)
  const mp = macroPct(n);
  let ms = 0;
  ['carb', 'protein', 'fat'].forEach(k => {
    let v = Math.max(0, 1 - Math.abs(mp[k] - r[k]) / 13);
    if (mp[k] < KDRI[k][0] || mp[k] > KDRI[k][1]) v *= 0.35;   // KDRIs 이탈은 강한 감점
    ms += v;
  });
  s += ms / 3 * 30;

  // 비타민·무기질 (20)
  const tgt = 100 * p.share;
  const cov = MICRO_KEYS.reduce((a, k) => a + Math.min(1, n[k] / tgt), 0) / MICRO_KEYS.length;
  s += cov * 20;

  // 식이섬유 (8)
  s += Math.min(1, n.fiber / (DV.fiber * p.share)) * 8;

  // 나트륨 (7)
  const naT = DV.sodium * p.share * (lowNa ? 0.75 : 1);
  s += n.sodium <= naT ? 7 : Math.max(-16, 7 - (n.sodium - naT) / naT * (lowNa ? 20 : 14));

  return { s, n, mp };
}

function composeMeal() {
  const p = renderTargets();
  const pools = {
    carb:    COMPONENTS.filter(c => c.type === 'carb'    && compOk(c)),
    protein: COMPONENTS.filter(c => c.type === 'protein' && compOk(c)),
    soup:    COMPONENTS.filter(c => c.type === 'soup'    && compOk(c)),
    veg:     COMPONENTS.filter(c => c.type === 'veg'     && compOk(c)),
    extra:   COMPONENTS.filter(c => c.type === 'extra'   && compOk(c))
  };
  if (!pools.carb.length || !pools.protein.length || pools.veg.length < 2) return null;

  const cands = [];
  for (let i = 0; i < 1600; i++) {
    const items = [rnd(pools.carb), rnd(pools.protein)];
    if (p.goal === 'muscle' && Math.random() < 0.45) {              // 근육 목표는 단백 반찬 2가지
      const p2 = rnd(pools.protein);
      if (p2.id !== items[1].id) items.push(p2);
    }
    if (pools.soup.length && Math.random() < 0.8) items.push(rnd(pools.soup));
    const v1 = rnd(pools.veg);
    let v2 = rnd(pools.veg);
    let guard = 0;
    while (v2.id === v1.id && guard++ < 20) v2 = rnd(pools.veg);
    items.push(v1); if (v2.id !== v1.id) items.push(v2);
    if (pools.veg.length > 3 && Math.random() < 0.35) {
      const v3 = rnd(pools.veg);
      if (!items.some(x => x.id === v3.id)) items.push(v3);
    }
    if (pools.extra.length && Math.random() < 0.85) items.push(rnd(pools.extra));

    const r = scoreMeal(items, p);
    cands.push({ items, ...r });
  }
  cands.sort((a, b) => b.s - a.s);
  // 상위권 중 무작위 — '룰렛'다운 다양성
  return { pick: cands[Math.floor(Math.random() * Math.min(6, cands.length))], p };
}

function renderMeal(res) {
  if (!res) {
    $('#mealResult').hidden = true;
    $('#mealEmptyCard').hidden = false;
    $('#mealEmptyCard').querySelector('p').innerHTML =
      '조건이 너무 좁아 한 상을 구성할 수 없습니다.<br />알레르기 제외 항목을 줄여 보세요.';
    return;
  }
  const { pick, p } = res;
  const n = pick.n, mp = pick.mp;
  const sc = healthScore(n, p.share), g = grade(sc.total);
  const naT = round(DV.sodium * p.share);
  const kdiff = round(n.kcal - p.mealKcal);
  const C = 2 * Math.PI * 33;

  const order = ['carb', 'protein', 'soup', 'veg', 'extra'];
  const sorted = [...pick.items].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))
                                .filter(x => x.name !== '국 없이');

  const verdicts = [];
  ['carb', 'protein', 'fat'].forEach(k => {
    const nm = { carb: '탄수화물', protein: '단백질', fat: '지방' }[k];
    const [lo, hi] = KDRI[k];
    if (mp[k] >= lo && mp[k] <= hi) verdicts.push(`${nm} ${round(mp[k])}%`);
  });

  $('#mealEmptyCard').hidden = true;
  const el = $('#mealResult'); el.hidden = false;

  el.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>🍽️ 오늘의 균형 한 상 — ${sorted.length}가지</h2>
        <span class="badge">${p.ratio.label} · 목표 ${round(p.mealKcal)} kcal</span>
      </div>
      <div class="plate">
        ${sorted.map(it => `
          <div class="dish">
            <div class="d-emoji">${it.emoji}</div>
            <div>
              <div class="d-role">${TYPE_LABEL[it.type]}</div>
              <div class="d-name">${it.name}</div>
              <div class="d-sub">${it.serving} · ${it.kcal} kcal</div>
              <div class="d-nut">탄 <i>${round(it.carb)}g</i> · 단 <i>${round(it.protein)}g</i> · 지 <i>${round(it.fat)}g</i> · Na <i>${it.sodium}mg</i></div>
            </div>
          </div>`).join('')}
      </div>
    </div>

    <div class="split2">
      <div class="card">
        <div class="card-head"><h2>⚖️ 에너지적정비율</h2><span class="badge">2025 KDRIs</span></div>
        <div class="score-row">
          <div class="score-ring">
            <svg width="78" height="78">
              <circle cx="39" cy="39" r="33" fill="none" stroke="var(--line)" stroke-width="9"/>
              <circle cx="39" cy="39" r="33" fill="none" stroke="${g.c}" stroke-width="9"
                      stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - sc.total / 100)}"/>
            </svg>
            <div class="val"><b style="color:${g.c}">${sc.total}</b><span>건강점수</span></div>
          </div>
          <div class="score-text">
            <b style="color:${g.c}">${g.g}등급 — ${g.t}</b>
            <p>총 ${round(n.kcal)} kcal (목표 대비 ${kdiff >= 0 ? '+' : ''}${kdiff} kcal)</p>
          </div>
        </div>
        ${macroBar('탄수화물', mp.carb, n.carb, KDRI.carb, 'var(--accent2)')}
        ${macroBar('단백질',   mp.protein, n.protein, KDRI.protein, 'var(--blue)')}
        ${macroBar('지방',     mp.fat, n.fat, KDRI.fat, 'var(--purple)')}
        <div class="kv-grid" style="margin-top:14px">
          <div class="kv ${n.fiber >= DV.fiber * p.share ? 'good' : ''}"><b>${round(n.fiber, 1)}g</b><span>식이섬유 / ${round(DV.fiber * p.share, 1)}g</span></div>
          <div class="kv ${n.sodium > naT ? 'warn' : 'good'}"><b>${round(n.sodium)}</b><span>나트륨 mg / ${naT}mg</span></div>
          <div class="kv"><b>${round(n.kcal)}</b><span>총 kcal</span></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>💊 비타민 · 무기질 충족률</h2><span class="badge">한 끼 목표 ${round(p.share * 100)}%</span></div>
        ${microBars(n, 100 * p.share)}
        <div class="verdict">
          ${verdicts.length === 3
            ? `<b>✓ 탄·단·지 세 영양소가 모두 권장 범위</b> 안에 들어옵니다 (${verdicts.join(' · ')}).`
            : `<b>일부 영양소가 권장 범위를 벗어났습니다.</b> 다시 돌려 다른 조합을 확인해 보세요.`}
          ${n.sodium <= naT ? ' 나트륨도 한 끼 상한 이내입니다.' : ` 나트륨이 상한보다 ${round(n.sodium - naT)}mg 높으니 국물을 남기세요.`}
          ${sc.cov >= 0.8 ? ' 비타민·무기질도 고르게 채워집니다.' : ' 부족한 미량영양소는 다음 끼니 과일·유제품으로 보완하세요.'}
        </div>
      </div>
    </div>`;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* 룰렛 느낌의 짧은 셔플 후 결과 표시 */
function rollMeal() {
  const btn = $('#composeBtn');
  btn.disabled = true; btn.textContent = '🎲 조합을 굴리는 중…';
  let ticks = 0;
  const iv = setInterval(() => {
    const r = composeMeal();
    if (r) renderMeal(r);
    if (++ticks >= 7) {
      clearInterval(iv);
      renderMeal(composeMeal());
      btn.disabled = false; btn.textContent = '🥗 건강 한끼 룰렛 돌리기';
    }
  }, 90);
}

/* ─────────────────────────── 초기화 ─────────────────────────── */

function initChips() {
  $('#catChips').innerHTML = CATEGORIES.map(c => `<button class="chip on" data-c="${c}">${c}</button>`).join('');
  $$('#catChips .chip').forEach(b => b.onclick = () => {
    const c = b.dataset.c;
    if (state.cats.has(c)) { state.cats.delete(c); b.classList.remove('on'); }
    else { state.cats.add(c); b.classList.add('on'); }
    pickWheelItems();
  });

  $('#allergenChips').innerHTML = ALLERGEN_LIST.map(a => `<button class="chip" data-a="${a}">${a}</button>`).join('');
  $$('#allergenChips .chip').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (state.allergens.has(a)) { state.allergens.delete(a); b.classList.remove('on'); }
    else { state.allergens.add(a); b.classList.add('on'); }
    pickWheelItems();
  });

  $('#hAllergenChips').innerHTML = ALLERGEN_LIST.map(a => `<button class="chip" data-a="${a}">${a}</button>`).join('');
  $$('#hAllergenChips .chip').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (hState.allergens.has(a)) { hState.allergens.delete(a); b.classList.remove('on'); }
    else { hState.allergens.add(a); b.classList.add('on'); }
  });
}

function initTabs() {
  $$('.tab').forEach(t => t.onclick = () => {
    $$('.tab').forEach(x => x.classList.remove('active'));
    $$('.panel').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    $('#panel-' + t.dataset.tab).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function initFilters() {
  $('#maxKcal').oninput = e => {
    state.maxKcal = +e.target.value;
    $('#maxKcalOut').textContent = state.maxKcal + ' kcal';
    pickWheelItems();
  };
  $('#maxNa').oninput = e => {
    state.maxNa = +e.target.value;
    $('#maxNaOut').textContent = state.maxNa + ' mg';
    pickWheelItems();
  };
  ['noSpicy', 'vegOnly', 'healthyBias'].forEach(id => {
    $('#' + id).onchange = e => { state[id] = e.target.checked; pickWheelItems(); };
  });
  $('#reshuffleBtn').onclick = pickWheelItems;
  $('#spinBtn').onclick = spin;
  $('#spinBtn2').onclick = spin;
  $('#clearHistory').onclick = () => {
    state.history = []; localStorage.removeItem('mr_history'); renderHistory();
  };
  cv.onclick = spin;
}

function initHealthy() {
  $$('#sexSeg button').forEach(b => b.onclick = () => {
    $$('#sexSeg button').forEach(x => x.classList.remove('active'));
    b.classList.add('active'); renderTargets();
  });
  ['age', 'height', 'weight', 'activity', 'goal', 'mealShare'].forEach(id => {
    $('#' + id).oninput = renderTargets;
    $('#' + id).onchange = renderTargets;
  });
  $('#composeBtn').onclick = rollMeal;
  $('#composeAgain').onclick = () => renderMeal(composeMeal());
  renderTargets();
}

function initAbout() {
  const rows = [
    ['열량', DV.kcal, 'kcal'], ['탄수화물', DV.carb, 'g'], ['단백질', DV.protein, 'g'],
    ['지방', DV.fat, 'g'], ['식이섬유', DV.fiber, 'g'], ['나트륨', DV.sodium, 'mg'],
    ['비타민 A', DV.vitA, 'μgRAE'], ['비타민 C', DV.vitC, 'mg'], ['비타민 D', DV.vitD, 'μg'],
    ['칼슘', DV.calcium, 'mg'], ['철', DV.iron, 'mg'], ['칼륨', DV.potassium, 'mg']
  ];
  $('#dvGrid').innerHTML = rows.map(r => `<div class="dv"><b>${r[1]}${r[2]}</b><span>${r[0]}</span></div>`).join('');
}

initTabs();
initChips();
initFilters();
initHealthy();
initAbout();
renderHistory();
pickWheelItems();
