/* ───────────────────────────────────────────────
   בחינת משקלות — the weights screen (weights.html)

   Recombines the inputs of the published score (hubs-data.js: `scoring` per hub,
   window.HUBS_SCORING) under other mode weights and other criterion weights, and
   shows how the ranking moves against the published one. Nothing here changes the
   published results; the map (index.html) does not read this file.

   The score, as in the HubPrioritizing pipeline:
     service (raw) = Σ √(lines of mode) × mode weight × (1 + 10 % × (modes − 1))
     service       = min-max of the raw value to 1–10 within the hub type
     final score   = Σ criterion score × criterion weight
─────────────────────────────────────────────── */
(function(root){
'use strict';

const MODES = [
  { key:'Funicular',       label:'כרמלית' },
  { key:'Cable Line',      label:'רכבלית' },
  { key:'BRT',             label:'BRT' },
  { key:'LRT',             label:'רק"ל' },
  { key:'Metro',           label:'מטרו' },
  { key:'Suburban Rail',   label:'רכבת פרברית' },
  { key:'Interurban Rail', label:'רכבת בינעירונית' },
  { key:'HighSpeed Rail',  label:'רכבת מהירה' },
];

/* The mode-weight scenarios. The first one is the model's current weights (MODE_WEIGHTS in
   HubPrioritizing src/config.py) and reproduces the published ranking; keep the two in step. */
const SCENARIOS = [
  { key:'current', name:'סולם 5–8 (המודל הנוכחי)', desc:'המשקלות של הדירוג הרשמי: BRT, רק"ל, רכבלית וכרמלית שווים.',
    weights:{ 'Funicular':5, 'Cable Line':5, 'BRT':5, 'LRT':5, 'Metro':6, 'Suburban Rail':6, 'Interurban Rail':7, 'HighSpeed Rail':8 } },
  { key:'scale', name:'סולם 2–8 (הקודם)', desc:'המשקלות הקודמים של המודל: כרמלית, רכבלית ו-BRT מתחת לרק"ל.',
    weights:{ 'Funicular':2, 'Cable Line':3, 'BRT':4, 'LRT':5, 'Metro':6, 'Suburban Rail':6, 'Interurban Rail':7, 'HighSpeed Rail':8 } },
  { key:'equal', name:'כל האמצעים שווים', desc:'כל קו נספר אותו דבר, בלי קשר לאמצעי.',
    weights:{ 'Funicular':1, 'Cable Line':1, 'BRT':1, 'LRT':1, 'Metro':1, 'Suburban Rail':1, 'Interurban Rail':1, 'HighSpeed Rail':1 } },
  { key:'groups', name:'שלוש קבוצות', desc:'מקומי, מטרופוליני וארצי. משקל שווה בתוך קבוצה, וכל קבוצה פי 2 מזו שמתחתיה.',
    groups:[
      { label:'מקומי',      weight:1, modes:['Funicular','Cable Line'] },
      { label:'מטרופוליני', weight:2, modes:['BRT','LRT','Metro','Suburban Rail'] },
      { label:'ארצי',       weight:4, modes:['Interurban Rail','HighSpeed Rail'] },
    ] },
];
SCENARIOS.forEach(s=>{
  if(s.groups){ s.weights={}; s.groups.forEach(g=>g.modes.forEach(m=>{ s.weights[m]=g.weight; })); }
});

const CRITERIA = [
  { key:'demand',   label:'ביקוש נוסעים',          hint:'תחזית נוסעים ל-2050' },
  { key:'service',  label:'שירות ומדרג אמצעים',    hint:'קווים, אמצעים וגיוון' },
  { key:'location', label:'מיקום',                 hint:'אזור בארץ וטבעת במטרופולין' },
  { key:'popEmp',   label:'אוכלוסייה ותעסוקה',     hint:'2050, עד 1.5 ק"מ' },
  { key:'terminal', label:'מסוף אוטובוסים',        hint:'מסוף בטווח 200 מ\'' },
];

const DIVERSITY_BONUS = 0.10;
const TIERS = ['ארצי','מטרופוליני','עירוני'];
/* Same areas as the ranking tables of the map (app.js: RANK_AREAS). */
const AREAS = [
  { name:'תל אביב', metros:['תל אביב'] },
  { name:'חיפה',    metros:['חיפה','צפון'] },
  { name:'ירושלים', metros:['ירושלים'] },
  { name:'באר שבע', metros:['באר שבע','מחוז דרום'] },
];

/* ── the calculation ── */

function serviceRaw(hub, modeWeights){
  let total=0;
  for(const [mode,n] of Object.entries(hub.scoring.lines)) total += Math.sqrt(n)*(modeWeights[mode]||0);
  return total*(1+DIVERSITY_BONUS*Math.max((hub.numModes||1)-1,0));
}

/* Min-max to 1–10 within each hub type; a type whose values are all equal gets 5.5. */
function serviceNorms(hubs, modeWeights){
  const raw=new Map(), range={};
  hubs.forEach(h=>{
    const v=serviceRaw(h,modeWeights); raw.set(h,v);
    const r=range[h.type]||(range[h.type]={lo:Infinity,hi:-Infinity});
    r.lo=Math.min(r.lo,v); r.hi=Math.max(r.hi,v);
  });
  const out=new Map();
  hubs.forEach(h=>{
    const r=range[h.type];
    out.set(h, r.hi>r.lo ? 1+(raw.get(h)-r.lo)*9/(r.hi-r.lo) : 5.5);
  });
  return out;
}

/* critWeights: {criterion: share} applied to every hub type, or null for the weights the
   published score was made with (per hub type). Shares are rescaled to sum to 1, so a
   partly allocated set still gives a score on the 1–10 scale. */
function scoreHubs(hubs, modeWeights, critWeights, publishedWeights){
  const service=serviceNorms(hubs, modeWeights);
  const out=new Map();
  hubs.forEach(h=>{
    const w=critWeights || (publishedWeights||{})[h.type];
    if(!w){ out.set(h,null); return; }
    const total=CRITERIA.reduce((s,c)=>s+(w[c.key]||0),0);
    if(!(total>0)){ out.set(h,null); return; }
    let score=0;
    CRITERIA.forEach(c=>{
      const v = c.key==='service' ? service.get(h) : h.scoring.norms[c.key];
      score += v*(w[c.key]||0);
    });
    out.set(h,{score:score/total, service:service.get(h)});
  });
  return out;
}

/* The ranking blocks: national hubs together, the others by area. */
function blocksOf(hubs){
  const blocks=[{tier:'ארצי', area:null, hubs:hubs.filter(h=>h.type==='ארצי')}];
  ['מטרופוליני','עירוני'].forEach(tier=>AREAS.forEach(a=>{
    blocks.push({tier, area:a.name, hubs:hubs.filter(h=>h.type===tier && a.metros.includes(h.metro))});
  }));
  return blocks.filter(b=>b.hubs.length);
}

/* Competition rank (1 + the number of hubs with a higher value) within a block. */
function rankBy(blockHubs, valueOf){
  const out=new Map();
  blockHubs.forEach(h=>{
    const v=valueOf(h);
    out.set(h, v==null ? null : 1+blockHubs.filter(o=>{ const ov=valueOf(o); return ov!=null && ov>v+1e-9; }).length);
  });
  return out;
}

/* Rows of every block: new rank and score next to the published ones. */
function evaluate(hubs, modeWeights, critWeights, publishedWeights){
  const scored=hubs.filter(h=>h.scoring && TIERS.includes(h.type));
  /* the service score is normalised over all hubs of a type, the unclassified ones included */
  const all=hubs.filter(h=>h.scoring);
  const res=scoreHubs(all, modeWeights, critWeights, publishedWeights);
  return blocksOf(scored).map(b=>{
    const now=rankBy(b.hubs, h=>res.get(h) && res.get(h).score);
    /* from the overall rank: the published score is stored to 3 decimals, which makes false ties */
    const base=rankBy(b.hubs, h=>h.rank==null ? null : -h.rank);
    const rows=b.hubs.map(h=>({
      hub:h, rank:now.get(h), baseRank:base.get(h),
      score:res.get(h) ? res.get(h).score : null,
      service:res.get(h) ? res.get(h).service : null,
      shift:(now.get(h)==null||base.get(h)==null) ? null : base.get(h)-now.get(h),
    })).sort((x,y)=>(x.rank??1e9)-(y.rank??1e9) || (x.baseRank??1e9)-(y.baseRank??1e9));
    return {tier:b.tier, area:b.area, rows};
  });
}

function summarize(blocks){
  const rows=blocks.flatMap(b=>b.rows).filter(r=>r.shift!=null);
  const moved=rows.filter(r=>r.shift!==0);
  return {
    hubs:rows.length,
    moved:moved.length,
    maxShift:rows.reduce((m,r)=>Math.max(m,Math.abs(r.shift)),0),
    newLeaders:blocks.filter(b=>b.rows.length && b.rows[0].baseRank!==1 && b.rows[0].rank===1).length,
  };
}

/* Keep the criterion shares within 100 %: a slider can take only what the others left. */
function clampShare(shares, key, value){
  const others=CRITERIA.reduce((s,c)=>s+(c.key===key?0:(shares[c.key]||0)),0);
  return Math.max(0, Math.min(Math.round(value), 100-others));
}

const api={MODES,SCENARIOS,CRITERIA,TIERS,AREAS,serviceRaw,serviceNorms,scoreHubs,blocksOf,rankBy,evaluate,summarize,clampShare};
if(typeof module!=='undefined' && module.exports){ module.exports=api; return; }
root.HubWeights=api;

/* ═══════════════ the page ═══════════════ */
if(typeof document==='undefined') return;

const HUBS=root.HUBS||[];
const PUBLISHED=(root.HUBS_SCORING||{}).weights||{};
const TIER_COLOR={'ארצי':'#B0432B','מטרופוליני':'#DD9326','עירוני':'#3E769E'};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id);

const DEFAULT_SHARE=100/CRITERIA.length;
const state={
  scenario:'current',
  custom:false,                         // false = the published criterion weights
  shares:Object.fromEntries(CRITERIA.map(c=>[c.key,DEFAULT_SHARE])),
  tier:'ארצי',
  area:'__all__',
};

function current(){
  const sc=SCENARIOS.find(s=>s.key===state.scenario);
  const crit=state.custom ? Object.fromEntries(CRITERIA.map(c=>[c.key,state.shares[c.key]/100])) : null;
  return evaluate(HUBS, sc.weights, crit, PUBLISHED);
}
const allocated=()=>CRITERIA.reduce((s,c)=>s+state.shares[c.key],0);

function renderScenarios(){
  $('scenarios').innerHTML=SCENARIOS.map(s=>{
    const body = s.groups
      ? s.groups.map(g=>`<div class="grp"><span class="w"><bdi dir="ltr">×${g.weight}</bdi></span><span class="gl">${esc(g.label)}</span>
          <span class="gm"><bdi>${g.modes.map(m=>esc(MODES.find(x=>x.key===m).label)).join(' · ')}</bdi></span></div>`).join('')
      : `<div class="mw">${MODES.map(m=>`<span><bdi>${esc(m.label)}</bdi> <b>${s.weights[m.key]}</b></span>`).join('')}</div>`;
    return `<label class="scn ${state.scenario===s.key?'on':''}">
      <input type="radio" name="scenario" value="${s.key}" ${state.scenario===s.key?'checked':''}>
      <span class="scn-h"><span class="radio"></span><span class="n">${esc(s.name)}</span></span>
      <span class="d">${esc(s.desc)}</span>${body}</label>`;
  }).join('');
  /* toggle the class instead of rebuilding, so the radio keeps the keyboard focus */
  $('scenarios').querySelectorAll('input').forEach(i=>i.onchange=()=>{
    state.scenario=i.value;
    $('scenarios').querySelectorAll('.scn').forEach(l=>l.classList.toggle('on', l.querySelector('input').checked));
    renderResults();
  });
}

function renderSliders(){
  $('sliders').innerHTML=CRITERIA.map(c=>`<div class="sl">
      <div class="sl-h"><span class="l">${esc(c.label)}</span><b id="v_${c.key}"></b></div>
      <input type="range" min="0" max="100" step="1" id="s_${c.key}" aria-label="${esc(c.label)}">
      <div class="sl-hint">${esc(c.hint)}</div></div>`).join('');
  CRITERIA.forEach(c=>{
    $('s_'+c.key).oninput=e=>{
      if(!state.custom){ state.custom=true; CRITERIA.forEach(x=>{ state.shares[x.key]=Math.round(state.shares[x.key]); }); }
      state.shares[c.key]=clampShare(state.shares, c.key, +e.target.value);
      syncSliders(); renderResults();
    };
  });
  $('btnReset').onclick=()=>{
    state.custom=false; CRITERIA.forEach(c=>{ state.shares[c.key]=DEFAULT_SHARE; });
    syncSliders(); renderResults();
  };
  syncSliders();
}

function syncSliders(){
  CRITERIA.forEach(c=>{
    $('s_'+c.key).value=state.shares[c.key];
    $('v_'+c.key).textContent=Math.round(state.shares[c.key])+'%';
  });
  const total=Math.round(allocated()), left=100-total;
  $('totalFill').style.width=total+'%';
  $('totalFill').classList.toggle('full', left===0);
  $('totalNum').textContent=total+'%';
  $('totalNote').textContent = !state.custom
    ? 'ברירת המחדל: המשקלות של הדירוג הרשמי, ממוצע של 10,000 מערכי משקלות אקראיים (כ-20% לכל קריטריון).'
    : left>0 ? `נותרו ${left}% להקצאה. עד שיוקצו, הציון מחושב יחסית לסך שהוקצה.`
    : 'הוקצו 100%. כדי להעלות קריטריון אחד צריך להוריד אחר.';
  $('btnReset').disabled=!state.custom;
}

const shiftCell=r=>{
  if(r.shift==null) return '<td class="shift">—</td>';
  if(r.shift===0) return '<td class="shift same">ללא שינוי</td>';
  const up=r.shift>0;
  return `<td class="shift ${up?'up':'down'}">${up?'▲':'▼'} ${Math.abs(r.shift)}</td>`;
};
const f2=v=>v==null?'—':v.toFixed(2);

function tableHTML(block){
  return `<table class="rk"><thead><tr>
      <th>דירוג</th><th>שינוי</th><th>שם המתח״ם</th><th>ציון</th><th>ציון שירות</th><th>דירוג רשמי</th><th>ציון רשמי</th>
    </tr></thead><tbody>${block.rows.map(r=>`<tr class="${r.shift?'moved':''}">
      <td class="rank">${r.rank??'—'}</td>${shiftCell(r)}
      <td class="name">${esc(r.hub.name)}</td>
      <td class="score">${f2(r.score)}</td>
      <td class="num">${f2(r.service)}</td>
      <td class="num">${r.baseRank??'—'}</td>
      <td class="num">${f2(r.hub.score)}</td>
    </tr>`).join('')}</tbody></table>`;
}

function visibleBlocks(blocks){
  return blocks.filter(b=>b.tier===state.tier && (state.tier==='ארצי' || state.area==='__all__' || state.area===b.area));
}

function renderResults(){
  const blocks=current();
  const sum=summarize(blocks);
  const empty=state.custom && allocated()===0;
  $('summary').innerHTML = empty
    ? `<div class="sum-empty">לא הוקצה משקל לאף קריטריון. הזיזו לפחות מחוון אחד כדי לקבל דירוג.</div>`
    : `<div class="stat"><span class="num">${sum.moved}</span><span class="lab">מתוך ${sum.hubs} מתח״מים שינו מקום</span></div>
       <div class="stat"><span class="num">${sum.maxShift}</span><span class="lab">התזוזה הגדולה ביותר (מקומות)</span></div>
       <div class="stat"><span class="num">${sum.newLeaders}</span><span class="lab">טבלאות שהמקום הראשון בהן התחלף</span></div>`;

  $('seg').innerHTML=TIERS.map(t=>`<button class="${state.tier===t?'on':''}" data-tier="${t}">
      <span class="dot" style="background:${TIER_COLOR[t]}"></span>${t}</button>`).join('');
  $('seg').querySelectorAll('button').forEach(b=>b.onclick=()=>{ state.tier=b.dataset.tier; state.area='__all__'; renderResults(); });

  const tierBlocks=blocks.filter(b=>b.tier===state.tier);
  $('areas').innerHTML = state.tier==='ארצי' ? '' :
    [{name:'__all__',label:'הכל',n:tierBlocks.reduce((s,b)=>s+b.rows.length,0)},
     ...tierBlocks.map(b=>({name:b.area,label:b.area,n:b.rows.length}))]
    .map(o=>`<button class="chip ${state.area===o.name?'on':''}" data-area="${esc(o.name)}">${esc(o.label)}<span class="cnt">${o.n}</span></button>`).join('');
  $('areas').querySelectorAll('button').forEach(b=>b.onclick=()=>{ state.area=b.dataset.area; renderResults(); });

  $('tables').innerHTML = empty ? '' : visibleBlocks(blocks).map(b=>{
    const moved=b.rows.filter(r=>r.shift).length;
    return `<section class="block">
      <div class="block-h"><span class="t">${esc(b.area||'ארצי')}</span><span class="ln"></span>
        <span class="c">${b.rows.length} מתח״מים · ${moved} שינו מקום</span></div>
      ${tableHTML(b)}</section>`;
  }).join('');
  $('btnCsv').disabled=empty;
}

function exportCSV(){
  const cell=v=>{ const s=String(v==null?'':v); return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; };
  const sc=SCENARIOS.find(s=>s.key===state.scenario);
  const lines=[['סיווג','אזור','דירוג','שינוי מול הרשמי','שם המתח״ם','ציון','ציון שירות','דירוג רשמי','ציון רשמי'].join(',')];
  current().forEach(b=>b.rows.forEach(r=>lines.push([b.tier,b.area||'ארצי',r.rank,r.shift,r.hub.name,
    r.score==null?'':r.score.toFixed(3), r.service==null?'':r.service.toFixed(3), r.baseRank, r.hub.score].map(cell).join(','))));
  lines.push('', cell('משקל האמצעים: '+sc.name+' ('+MODES.map(m=>m.label+' '+sc.weights[m.key]).join(', ')+')'));
  lines.push(cell('משקל הקריטריונים: '+(state.custom
    ? CRITERIA.map(c=>c.label+' '+Math.round(state.shares[c.key])+'%').join(', ')
    : 'המשקלות של הדירוג הרשמי (כ-20% לכל קריטריון)')));
  const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download='hub_ranking_weights_'+state.scenario+'.csv';
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
}

function init(){
  if(!HUBS.some(h=>h.scoring)){
    $('tables').innerHTML='<div class="sum-empty">קובץ הנתונים אינו כולל את רכיבי הציון. יש להריץ מחדש את scripts/generate_hubs_data.py.</div>';
    return;
  }
  renderScenarios(); renderSliders(); renderResults();
  $('btnCsv').onclick=exportCSV;
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();

})(typeof window!=='undefined'?window:globalThis);
