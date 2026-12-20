/* ───────────────────────────────────────────────
   מפת המתח״מים — dashboard logic
─────────────────────────────────────────────── */
const HUBS = window.HUBS || [];

/* classification config (ordered, top tier first) */
const CLASSES = [
  { key:"ארצי",        label:"ארצי",       color:"#B0432B" },
  { key:"מטרופוליני",  label:"מטרופוליני", color:"#DD9326" },
  { key:"עירוני",      label:"עירוני",     color:"#3E769E" },
  { key:"Not Hub",     label:"לא מסווג",   color:"#A9A192" },
];
const CLS_MAP = Object.fromEntries(CLASSES.map(c=>[c.key,c]));
/* Canonical display order for the well-known metros / modes; any extra value
   that shows up in the data (e.g. a new "מחוז דרום" metro) is appended so it
   stays visible and filterable instead of being silently dropped. */
const METRO_ORDER = ["תל אביב","חיפה","ירושלים","באר שבע","צפון"];
const MODE_ORDER  = ['רק"ל','BRT','מטרו','רכבת פרברית','רכבת בינעירונית','רכבת מהירה','רכבל','פוניקולר'];
/* Display-only aliases for transport modes. The raw value (kept in the data and
   used for filtering) stays the same; only the label shown to the user changes. */
const MODE_LABELS = { 'רכבל':'רכבלית', 'Cable Line':'רכבלית', 'פוניקולר':'כרמלית' };  // 'Cable Line': older exports
const modeLabel = m => MODE_LABELS[m] || m;
function withExtras(order, values){
  const extra = [...new Set(values)].filter(v => v && !order.includes(v));
  return [...order, ...extra];
}
const METROS = withExtras(METRO_ORDER, HUBS.map(h=>h.metro));
const MODES  = withExtras(MODE_ORDER, HUBS.flatMap(h=>(h.modes||"").split(',').map(s=>s.trim())));

/* ── helpers ── */
const nf = new Intl.NumberFormat('he-IL');
const fmt = n => (n==null||isNaN(n)) ? "—" : nf.format(Math.round(n));
const fmtc = n => { if(n==null||isNaN(n))return"—"; const a=Math.abs(n);
  if(a>=1e6)return (n/1e6).toFixed(1).replace(/\.0$/,'')+"M";
  if(a>=1e3)return (n/1e3).toFixed(a>=1e4?0:1).replace(/\.0$/,'')+"K"; return ""+Math.round(n); };
function splitLines(str){
  if(!str) return [];
  return str.split(/\)\s*,\s*/).map(s=>s.trim()).filter(Boolean).map(s=>s.endsWith(')')?s:s+')');
}
const esc = s => String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const escA = esc; // back-compat alias; both content and attribute contexts use full escaping
function textOn(hex){ const n=parseInt(hex.slice(1),16),r=(n>>16)&255,g=(n>>8)&255,b=n&255; return (0.299*r+0.587*g+0.114*b)/255>0.6?'#231b0e':'#fff'; }
function hubModes(h){
  const out=[]; (h.modes||"").split(',').map(s=>s.trim()).filter(Boolean).forEach(m=>{ if(!out.includes(m)) out.push(m); });
  return out;
}

/* ── radius scale (by log demand) ── */
const lds = HUBS.map(h=>h.logDemand).filter(v=>typeof v==='number');
const LD_MIN=Math.min(...lds), LD_MAX=Math.max(...lds);
const radiusFor = h => { const t=(h.logDemand-LD_MIN)/(LD_MAX-LD_MIN||1); return 5 + Math.pow(t,0.85)*15; };

/* ── contextual ranking ──
   ארצי → national rank (among national hubs);
   מטרופוליני / עירוני → rank within their type AND their area (metro). ── */
(function computeRanks(){
  const groups={};
  HUBS.forEach(h=>{
    let key;
    if(h.type==='ארצי') key='__national__';
    else if(h.type==='מטרופוליני'||h.type==='עירוני') key=h.type+'||'+h.metro;
    else key='__nothub__';
    (groups[key]=groups[key]||[]).push(h);
  });
  Object.values(groups).forEach(arr=>{
    arr.sort((a,b)=>(a.rank||9999)-(b.rank||9999));
    arr.forEach((h,i)=>{ h.gRank=i+1; h.gTotal=arr.length; });
  });
})();
function rankInfo(h){
  const ring=h.ring||'—';
  if(h.type==='ארצי')
    return {pill:`דירוג ארצי #${h.gRank}`, sub:`מתוך ${h.gTotal} מתח״מים ארציים · אזור ${ring}`};
  if(h.type==='מטרופוליני'||h.type==='עירוני'){
    const w=h.type==='מטרופוליני'?'מטרופוליניים':'עירוניים';
    return {pill:`דירוג ב${h.metro} #${h.gRank}`, sub:`מתוך ${h.gTotal} מתח״מים ${w} ב${h.metro} · אזור ${ring}`};
  }
  return {pill:`דירוג כללי #${h.rank??'—'}`, sub:`לא מסווג כמתח״ם · אזור ${ring}`};
}

/* ── state ── */
const state = {
  classes:new Set(["ארצי","מטרופוליני","עירוני"]),  // Not Hub off by default
  metros:new Set(METROS),
  modes:new Set(MODES),
  demandMin:0,
  rankMax:130,
  topN:null,        // quick contextual top-N filter (null | 10 | 20)
  selected:null,
};
const DEMAND_MAX = Math.max(...HUBS.map(h=>h.demand||0));
const RANK_MAX   = Math.max(...HUBS.map(h=>h.rank||0));
state.rankMax = RANK_MAX;

/* ── map ── */
const map = L.map('map',{zoomControl:false,attributionControl:true,minZoom:7,maxZoom:16}).setView([32.05,34.95],9);
const OSM_URL='https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTR='© OpenStreetMap contributors';
/* crossOrigin lets the PNG export draw the tiles onto a canvas without tainting it */
L.tileLayer(OSM_URL,{maxZoom:19,attribution:OSM_ATTR,className:'base-light',crossOrigin:'anonymous'}).addTo(map);

const overlayPane = map.createPane('hubs'); overlayPane.style.zIndex=620;
const uploadPane = map.createPane('uploads'); uploadPane.style.zIndex=540;

/* ── markers ── */
const markers = HUBS.map(h=>{
  const c = CLS_MAP[h.type]||CLS_MAP["Not Hub"];
  const m = L.circleMarker([h.lat,h.lng],{
    pane:'hubs', radius:radiusFor(h), fillColor:c.color, color:'#fff',
    weight:1.4, opacity:1, fillOpacity:.82
  });
  m.hub=h;
  m.bindTooltip(`<div>${esc(h.name)}</div><div class="tt-sub">${esc(rankInfo(h).pill)} · ${esc(c.label)} · ביקוש ${fmtc(h.demand)}</div>`,
    {className:'hub-tip',direction:'top',offset:[0,-4],opacity:1});
  m.on('click',()=>openDetail(h));
  m.on('mouseover',function(){ if(state.selected!==h) this.setStyle({weight:2.4,fillOpacity:.95}); });
  m.on('mouseout', function(){ if(state.selected!==h) this.setStyle({weight:1.4,fillOpacity:.82}); });
  return m;
});

const ALL_BOUNDS = L.latLngBounds(HUBS.map(h=>[h.lat,h.lng])).pad(0.08);
map.fitBounds(ALL_BOUNDS);

/* ── uploaded layers (persisted) ── */
const LS_KEY='hubDash.layers.v1';
let userLayers=[]; // {id,name,geojson,visible,leaf}
function loadUserLayers(){
  try{ const raw=JSON.parse(localStorage.getItem(LS_KEY)||'[]');
    raw.forEach(r=>addUserLayer(r.name,r.geojson,r.visible!==false,r.id,false)); }catch(e){}
}
function persistUserLayers(){
  localStorage.setItem(LS_KEY, JSON.stringify(userLayers.map(l=>({id:l.id,name:l.name,geojson:l.geojson,visible:l.visible}))));
}
function styleUpload(){ return {pane:'uploads',color:'#7A3FB0',weight:2.4,opacity:.85,fillColor:'#7A3FB0',fillOpacity:.12}; }
function addUserLayer(name,geojson,visible,id,persist=true){
  id=id||('L'+Date.now()+Math.random().toString(36).slice(2,6));
  const leaf=L.geoJSON(geojson,{
    pane:'uploads', style:styleUpload(),
    pointToLayer:(f,ll)=>L.circleMarker(ll,{pane:'uploads',radius:4,color:'#7A3FB0',weight:2,fillColor:'#fff',fillOpacity:1})
  });
  const layer={id,name,geojson,visible:visible!==false,leaf};
  userLayers.push(layer);
  if(layer.visible) leaf.addTo(map);
  if(persist) persistUserLayers();
  renderRail();
}
function removeUserLayer(id){
  const i=userLayers.findIndex(l=>l.id===id); if(i<0)return;
  map.removeLayer(userLayers[i].leaf); userLayers.splice(i,1); persistUserLayers(); renderRail();
}

/* ── built-in shared layers ──
   Defined in layers/layers.json and committed to the repo, so every viewer
   sees the same layers (unlike uploads, which stay in one browser).
   Manifest entry: { "id", "name", "file", "color", "visible" }. ── */
let builtinLayers=[]; // {id,name,color,visible,leaf,gj,modes,modeState}
const hasFill = f => !!(f && f.geometry && /Polygon/.test(f.geometry.type));
function styleBuiltin(color){
  return f => ({pane:'uploads',color,weight:2.4,opacity:.9,fillColor:color,fillOpacity:hasFill(f)?.14:0});
}

/* Lines that carry a `Mode` property render in black, encoding the planned mode
   as stroke width (thicker = higher-capacity mode). Anything outside the table
   below (Cable Line, Funicular, Unknown…) falls back to the thinnest tier. */
const LINE_MODE_ORDER = ['HighSpeed Rail','Interurban Rail','Suburban Rail','Metro','LRT','BRT','Cable Line','Funicular'];
const LINE_MODE_WIDTH = {
  'HighSpeed Rail':8, 'Interurban Rail':6, 'Suburban Rail':4.5, 'Metro':4.5, 'LRT':3, 'BRT':2,
};
const LINE_WIDTH_MIN = 1.2;
const lineMode  = f => (f && f.properties && f.properties.Mode) || 'Unknown';
const lineWidth = m => LINE_MODE_WIDTH[m] || LINE_WIDTH_MIN;
function styleLines(f){
  return {pane:'uploads', color:'#111', weight:lineWidth(lineMode(f)), opacity:.85, fillOpacity:0};
}
function orderModes(modes){
  return [...modes].sort((a,b)=>{
    const ia=LINE_MODE_ORDER.indexOf(a), ib=LINE_MODE_ORDER.indexOf(b);
    return (ia<0?99:ia)-(ib<0?99:ib) || a.localeCompare(b);
  });
}

/* Build the Leaflet layer for a built-in entry. A mode-aware layer (one whose
   features carry `Mode`) is styled by width and filtered by `modeState`; any
   other layer keeps the generic single-colour style. */
function buildBuiltinLeaf(layer){
  const {gj,color,modes,modeState}=layer;
  if(modes){
    return L.geoJSON(gj,{
      pane:'uploads',
      filter:f=>modeState.has(lineMode(f)),
      style:styleLines,
    });
  }
  return L.geoJSON(gj,{
    pane:'uploads', style:styleBuiltin(color),
    pointToLayer:(f,ll)=>L.circleMarker(ll,{pane:'uploads',radius:4,color,weight:2,fillColor:'#fff',fillOpacity:1})
  });
}

async function loadBuiltinLayers(){
  let manifest=[];
  try{ const r=await fetch('layers/layers.json',{cache:'no-cache'}); if(r.ok) manifest=await r.json(); }
  catch(e){ return; }
  if(!Array.isArray(manifest)) return;
  for(const m of manifest){
    if(!m||!m.file) continue;
    try{
      const r=await fetch('layers/'+m.file,{cache:'no-cache'}); if(!r.ok) continue;
      const gj=await r.json();
      const color=m.color||'#2E7D6B';
      const feats=(gj&&gj.features)||[];
      // Mode-aware only if at least one feature has a Mode; features missing it
      // collapse to "Unknown" so they stay filterable rather than vanishing.
      const hasModes=feats.some(f=>f&&f.properties&&f.properties.Mode);
      const modes=hasModes ? orderModes(new Set(feats.map(lineMode))) : null;
      const visible=m.visible!==false;
      const layer={id:m.id||('B'+Math.random().toString(36).slice(2,8)),
                   name:m.name||m.file, color, visible, gj,
                   modes, modeState:new Set(modes||[])};
      layer.leaf=buildBuiltinLeaf(layer);
      builtinLayers.push(layer);
      if(visible) layer.leaf.addTo(map);
    }catch(e){ /* skip a bad layer, keep the rest */ }
  }
  renderRail();
}

/* Rebuild a layer's geometry in place (used when its mode filter changes). */
function refreshBuiltinLeaf(layer){
  if(map.hasLayer(layer.leaf)) map.removeLayer(layer.leaf);
  layer.leaf=buildBuiltinLeaf(layer);
  if(layer.visible) layer.leaf.addTo(map);
}

/* ── filtering ── */
function passes(h){
  if(!state.classes.has(h.type)) return false;
  if(!state.metros.has(h.metro)) return false;
  const hm=hubModes(h);
  if(![...hm].some(m=>state.modes.has(m))) return false;
  if((h.demand||0) < state.demandMin) return false;
  if((h.rank||999) > state.rankMax) return false;
  // contextual quick filter: top-N within the hub's own ranking group
  // (national among national, metro/urban within their metro), so e.g. with
  // only "ארצי" selected, Top 10 shows the 10 highest-ranked national hubs.
  if(state.topN!=null && (h.gRank||9999) > state.topN) return false;
  return true;
}
function applyFilters(){
  let shown=0, demSum=0;
  markers.forEach((m,i)=>{
    const h=HUBS[i];
    if(passes(h)){ if(!map.hasLayer(m)) m.addTo(map); shown++; demSum+=h.demand||0; }
    else { if(map.hasLayer(m)) map.removeLayer(m); if(state.selected===h) closeDetail(); }
  });
  document.getElementById('mapCount').innerHTML = `מציג <b>${shown}</b> מתוך ${HUBS.length} מתח״מים`;
  document.getElementById('mastMeta').innerHTML = `
    <div class="mast-stat"><span class="num">${shown}</span><span class="lab">מתח״מים מוצגים</span></div>
    <div class="mast-div"></div>
    <div class="mast-stat"><span class="num">${fmtc(demSum)}</span><span class="lab">ביקוש יומי כולל</span></div>`;
}

/* ── detail drawer ── */
const detailEl=document.getElementById('detail');
/* Demand by mode (hubs-data.js "demandByMode", from hub_demand_by_mode.xlsx).
   Each mode keeps one colour on every hub; the eight hues are a validated
   categorical set. 'רכבת' is all rail (high-speed, interurban, suburban), which
   the pipeline reports as one mode. Buses, the Carmelit and any mode not listed are
   a neutral grey: minor modes, not a series. */
const SPLIT_COLORS = {'רק"ל':'#257de0','BRT':'#f47230','מטרו':'#00b894','רכבת פרברית':'#f2a600',
  'רכבת בינעירונית':'#ee7fac','רכבת מהירה':'#008a17','רכבל':'#6a4ce2','Cable Line':'#6a4ce2','רכבת':'#ec4647'};
const SPLIT_OTHER = '#938B7D';
const SPLIT_MINOR = 0.01, SPLIT_MINOR_LABEL = 'אחרים - פחות מ-1%';
const splitColor = m => SPLIT_COLORS[m] || SPLIT_OTHER;
const fmtPct = x => (x*100).toFixed(x>=0.1||x===0?0:1)+'%';
function demandByModeHTML(h){
  const parts=(h.demandByMode||[]).filter(p=>p.mode);
  if(!parts.length) return '';
  const total=parts.reduce((s,p)=>s+(p.demand||0),0);
  const sorted=[...parts].sort((a,b)=>(b.demand||0)-(a.demand||0));
  const tip=p=>`${modeLabel(p.mode)}: ${fmt(p.demand)} נוסעים (${total?fmtPct((p.demand||0)/total):'—'})`;
  // Modes with 1% or less of the hub's demand are folded into one "others" line.
  const isMinor=p=>total>0 && (p.demand||0)/total<=SPLIT_MINOR;
  const rows=sorted.filter(p=>!isMinor(p));
  const minor=sorted.filter(p=>isMinor(p) && p.demand>0);
  const minorSum=minor.reduce((s,p)=>s+p.demand,0);
  const minorTip=minor.map(tip).join(' · ');
  const segs=rows.filter(p=>p.demand>0).map(p=>
    `<i style="flex:${p.demand} 1 0;background:${splitColor(p.mode)}" title="${escA(tip(p))}"></i>`).join('')
    + (minor.length?`<i style="flex:${minorSum} 1 0;background:${SPLIT_OTHER}" title="${escA(minorTip)}"></i>`:'');
  const notes=[];
  if(total && h.demandShared>0) notes.push(`${fmtPct(h.demandShared/total)} מהביקוש בתחנות המשרתות כמה אמצעים וחולק ביניהם לפי מספר הקווים.`);
  if(rows.some(p=>p.mode==='רכבת')) notes.push('רכבת: כל שירותי הרכבת יחד (מהירה, בינעירונית, פרברית); הביקוש לא מחולק ביניהם.');
  if(h.demandOverride) notes.push('הביקוש עודכן ידנית באחת מתחנות המתח״ם; התיקון שויך לאמצעי של אותה תחנה.');
  return `
      <div class="dt-sec">
        <div class="h">ביקוש יומי לפי אמצעי</div>
        <div class="split-bar" role="img" aria-label="${escA(rows.map(tip).concat(minor.length?[SPLIT_MINOR_LABEL]:[]).join(' · '))}">${segs}</div>
        <div class="split-rows">${rows.map(p=>`
          <div class="split-row" title="${escA(tip(p))}">
            <i style="background:${splitColor(p.mode)}"></i>
            <span class="n">${esc(modeLabel(p.mode))}</span>
            <b>${fmt(p.demand)}</b>
            <span class="pct">${total?fmtPct((p.demand||0)/total):'—'}</span>
          </div>`).join('')}${minor.length?`
          <div class="split-row" title="${escA(minorTip)}">
            <i style="background:${SPLIT_OTHER}"></i>
            <span class="n">${SPLIT_MINOR_LABEL}</span>
            <b>${fmt(minorSum)}</b>
            <span class="pct"></span>
          </div>`:''}
        </div>
        ${notes.length?`<div class="split-note">${notes.map(esc).join(' ')}</div>`:''}
      </div>`;
}
function radiusCharts(h){
  const rings=[
    {l:'0–500 מ׳',  pop:h.pop_0_500,    emp:h.emp_0_500},
    {l:'500–1,000 מ׳',pop:h.pop_500_1000, emp:h.emp_500_1000},
    {l:'1,000–1,500 מ׳',pop:h.pop_1000_1500,emp:h.emp_1000_1500},
  ];
  // Each metric gets its own chart, scaled independently against its own max.
  const chart=(key,cls)=>{
    const max=Math.max(...rings.map(r=>r[key]||0),1);
    return rings.map(r=>{
      const v=r[key]||0; const w=v?Math.max((v/max)*100,2):0;
      return `<div class="radius-row">
        <div class="rl"><span>${r.l}</span><b>${fmt(v)}</b></div>
        <div class="bar"><i class="${cls}" style="width:${w}%"></i></div>
      </div>`;
    }).join('');
  };
  return `
    <div class="radii-chart">
      <div class="radii-title"><i style="background:#3E769E"></i>אוכלוסייה</div>
      <div class="radii">${chart('pop','pop')}</div>
    </div>
    <div class="radii-chart">
      <div class="radii-title"><i style="background:#DD9326"></i>מועסקים</div>
      <div class="radii">${chart('emp','emp')}</div>
    </div>`;
}
function openDetail(h){
  state.selected=h;
  markers.forEach(m=>m.setStyle(m.hub===h?{weight:3,fillOpacity:1,color:'#1B1915'}:{weight:1.4,fillOpacity:.82,color:'#fff'}));
  const c=CLS_MAP[h.type]||CLS_MAP["Not Hub"];
  const ri=rankInfo(h);
  const modes=hubModes(h);
  const lines=splitLines(h.lines);
  detailEl.innerHTML=`
    <div class="dt-head">
      <button class="dt-close" onclick="closeDetail()" aria-label="סגור">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
      <div class="rk">
        <span class="dt-rank" style="background:${c.color};color:${textOn(c.color)}">${esc(ri.pill)}</span>
        <span class="dt-cls"><span class="dot" style="background:${c.color}"></span>${esc(c.label)}</span>
      </div>
      <h3>${esc(h.name)}</h3>
      <div class="loc">${esc(ri.sub)}</div>
    </div>
    <div class="dt-body">
      <div class="kpi-grid">
        <div class="kpi"><div class="v">${fmt(h.demand)}</div><div class="l">ביקוש יומי (נוסעים)</div></div>
        <div class="kpi"><div class="v">${h.numModes}</div><div class="l">מס׳ אמצעים</div></div>
        <div class="kpi"><div class="v">${fmt(h.pop)}</div><div class="l">אוכלוסייה · רדיוס 1.5 ק״מ</div></div>
        <div class="kpi"><div class="v">${fmt(h.emp)}</div><div class="l">תעסוקה · רדיוס 1.5 ק״מ</div></div>
      </div>

      ${demandByModeHTML(h)}
      <div class="dt-sec">
        <div class="h">אמצעים מתוכננים</div>
        <div class="mode-chips">${modes.map(m=>`<span class="mode-chip">${esc(modeLabel(m))}</span>`).join('')}</div>
      </div>

      <div class="dt-sec">
        <div class="h">אוכלוסייה ומועסקים בסביבת המתח״ם - 2050</div>
        ${radiusCharts(h)}
      </div>

      <div class="dt-sec">
        <div class="h">קווים (${lines.length})</div>
        <div class="lines-list">${lines.map(l=>`<div class="line-item">${esc(l)}</div>`).join('')||'<div class="line-item">—</div>'}</div>
      </div>

      <button class="dt-focus" onclick="focusHub()">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
        התמקד במפה
      </button>
    </div>`;
  detailEl.classList.add('open');
}
function closeDetail(){
  detailEl.classList.remove('open');
  if(state.selected){ markers.forEach(m=>m.setStyle({weight:1.4,fillOpacity:.82,color:'#fff'})); state.selected=null; }
}
function focusHub(){ if(state.selected) map.flyTo([state.selected.lat,state.selected.lng],13,{duration:.8}); }
window.closeDetail=closeDetail; window.focusHub=focusHub;

/* ── rail (filters / legend / layers) ── */
const rail=document.getElementById('rail');
function clsCounts(){ const m={}; HUBS.forEach(h=>m[h.type]=(m[h.type]||0)+1); return m; }
function metroCounts(){ const m={}; HUBS.forEach(h=>m[h.metro]=(m[h.metro]||0)+1); return m; }
/* A built-in shared-layer row, plus — for a mode-aware layer that is switched
   on — a per-mode filter whose chips double as a width legend (the black bar in
   each chip is as thick as that mode draws on the map). */
function builtinLayerHTML(l){
  const dc = l.modes ? '#111' : l.color;
  const row = `<div class="layer-row">
          <div class="layer-swatch" style="background:${esc(dc)}1f"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="${esc(dc)}" stroke-width="2"><path d="M4 18 L10 9 L14 14 L20 5"/></svg></div>
          <div class="ll"><div class="nm">${esc(l.name)}</div><div class="ds">שכבה משותפת</div></div>
          <button class="toggle ${l.visible?'on':''}" data-blayer="${esc(l.id)}"></button>
        </div>`;
  if(!l.modes || !l.visible) return row;
  const chips = l.modes.map(m=>`<button class="chip lmode ${l.modeState.has(m)?'on':'off'}" data-blayer="${esc(l.id)}" data-linemode="${escA(m)}"><span class="lw" style="height:${lineWidth(m)}px"></span>${esc(m)}</button>`).join('');
  return row + `<div class="lmode-filter">
          <div class="lmode-h">סינון לפי אמצעי · עובי הקו = האמצעי</div>
          <div class="chips">${chips}</div>
        </div>`;
}
function renderRail(){
  const cc=clsCounts(), mc=metroCounts();
  rail.innerHTML=`
    <div class="sec">
      <div class="sec-h"><span class="t">סיווג מתח״ם</span><span class="ln"></span><span class="h">סינון</span></div>
      <div class="chips" id="clsChips">
        ${CLASSES.map(c=>`<button class="chip cls ${state.classes.has(c.key)?'on':'off'}" data-cls="${c.key}" style="${state.classes.has(c.key)?`color:${c.color}`:''}">
          <span class="dot" style="background:${c.color}"></span>${c.label}<span class="cnt">${cc[c.key]||0}</span></button>`).join('')}
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><span class="t">מטרופולין</span><span class="ln"></span></div>
      <div class="chips" id="metChips">
        ${METROS.map(m=>`<button class="chip ${state.metros.has(m)?'on':'off'}" data-met="${m}">${m}<span class="cnt">${mc[m]||0}</span></button>`).join('')}
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><span class="t">אמצעי תחבורה</span><span class="ln"></span></div>
      <div class="chips" id="modeChips">
        ${MODES.map(m=>`<button class="chip ${state.modes.has(m)?'on':'off'}" data-mode="${escA(m)}">${esc(modeLabel(m))}</button>`).join('')}
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><span class="t">סף ביקוש ודירוג</span><span class="ln"></span></div>
      <div class="slider-row">
        <div class="slider-lab"><span>ביקוש יומי מינימלי</span><b>${fmt(state.demandMin)}</b></div>
        <input type="range" id="demSlider" min="0" max="${Math.ceil(DEMAND_MAX/1000)*1000}" step="1000" value="${state.demandMin}">
      </div>
      <div class="slider-row">
        <div class="slider-lab"><span>הצג מתח״מים עד דירוג</span><b>${state.rankMax}</b></div>
        <input type="range" id="rankSlider" min="1" max="${RANK_MAX}" step="1" value="${state.rankMax}">
      </div>
      <div class="slider-row">
        <div class="slider-lab"><span>סינון מהיר לפי דירוג</span></div>
        <div class="chips" id="topChips">
          <button class="chip ${state.topN===10?'on':'off'}" data-top="10">Top 10</button>
          <button class="chip ${state.topN===20?'on':'off'}" data-top="20">Top 20</button>
        </div>
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><span class="t">מקרא</span><span class="ln"></span></div>
      <div class="legend">
        ${CLASSES.map(c=>`<div class="lg-row"><span class="dot" style="background:${c.color}"></span>${c.label}</div>`).join('')}
        <div class="lg-sub">גודל העיגול = ביקוש יומי</div>
        <div class="lg-sizes">
          <div class="lg-size"><i style="width:11px;height:11px"></i><span>נמוך</span></div>
          <div class="lg-size"><i style="width:24px;height:24px"></i><span>בינוני</span></div>
          <div class="lg-size"><i style="width:40px;height:40px"></i><span>גבוה</span></div>
        </div>
      </div>
    </div>

    <div class="sec">
      <div class="sec-h"><span class="t">שכבות רקע</span><span class="ln"></span></div>
      <div>
        ${builtinLayers.map(builtinLayerHTML).join('')}
        ${userLayers.map(l=>`<div class="layer-row">
          <div class="layer-swatch" style="background:#f1ecf6"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="#7A3FB0" stroke-width="2"><path d="M4 18 L10 9 L14 14 L20 5"/></svg></div>
          <div class="ll"><div class="nm">${esc(l.name)}</div><div class="ds">שכבה שהועלתה</div></div>
          <button class="toggle ${l.visible?'on':''}" data-ulayer="${esc(l.id)}"></button>
          <button class="dt-close" style="position:static;width:24px;height:24px;background:#f3efe6;color:#938b7d" data-rm="${esc(l.id)}" title="הסר">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>`).join('')}
        <button class="upload-btn" id="uploadBtn">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>
          טען שכבת GeoJSON
        </button>
        <div class="upload-hint">קווי רכבת, מטרו, גבולות תכנון ועוד · ‎.geojson</div>
      </div>
    </div>`;
  wireRail();
}

function wireRail(){
  rail.querySelectorAll('[data-cls]').forEach(b=>b.onclick=()=>{ toggleSet(state.classes,b.dataset.cls); renderRail(); applyFilters(); });
  rail.querySelectorAll('[data-met]').forEach(b=>b.onclick=()=>{ toggleSet(state.metros,b.dataset.met); renderRail(); applyFilters(); });
  rail.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{ toggleSet(state.modes,b.dataset.mode); renderRail(); applyFilters(); });
  const ds=rail.querySelector('#demSlider'); ds.oninput=()=>{ state.demandMin=+ds.value; ds.previousElementSibling.querySelector('b').textContent=fmt(state.demandMin); applyFilters(); };
  const rs=rail.querySelector('#rankSlider'); rs.oninput=()=>{
    state.rankMax=+rs.value;
    // moving the slider supersedes a quick top-N selection
    if(state.topN!=null){ state.topN=null; rail.querySelectorAll('[data-top]').forEach(x=>{x.classList.remove('on');x.classList.add('off');}); }
    rs.previousElementSibling.querySelector('b').textContent=state.rankMax; applyFilters();
  };
  rail.querySelectorAll('[data-top]').forEach(b=>b.onclick=()=>{
    const n=+b.dataset.top;
    state.topN = (state.topN===n) ? null : n;
    state.rankMax = RANK_MAX;   // top-N supersedes the manual rank slider
    renderRail(); applyFilters();
  });
  rail.querySelectorAll('.toggle[data-blayer]').forEach(b=>b.onclick=()=>{ const l=builtinLayers.find(x=>x.id===b.dataset.blayer); if(!l)return; l.visible=!l.visible; if(l.visible)l.leaf.addTo(map); else map.removeLayer(l.leaf); renderRail(); });
  rail.querySelectorAll('[data-linemode]').forEach(b=>b.onclick=()=>{ const l=builtinLayers.find(x=>x.id===b.dataset.blayer); if(!l)return; toggleSet(l.modeState,b.dataset.linemode); refreshBuiltinLeaf(l); renderRail(); });
  rail.querySelectorAll('[data-ulayer]').forEach(b=>b.onclick=()=>{ const l=userLayers.find(x=>x.id===b.dataset.ulayer); l.visible=!l.visible; if(l.visible)l.leaf.addTo(map); else map.removeLayer(l.leaf); persistUserLayers(); renderRail(); });
  rail.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>removeUserLayer(b.dataset.rm));
  rail.querySelector('#uploadBtn').onclick=()=>document.getElementById('geojsonInput').click();
}
function toggleSet(set,v){ set.has(v)?set.delete(v):set.add(v); }

/* ── geojson upload ── */
document.getElementById('geojsonInput').addEventListener('change',e=>{
  const f=e.target.files[0]; if(!f)return;
  const rd=new FileReader();
  rd.onload=()=>{ try{ const gj=JSON.parse(rd.result); addUserLayer(f.name.replace(/\.(geo)?json$/i,''),gj,true);
    const lyr=userLayers[userLayers.length-1]; try{ map.fitBounds(lyr.leaf.getBounds().pad(0.1)); }catch(_){}}
    catch(err){ alert('קובץ GeoJSON לא תקין'); } };
  rd.readAsText(f); e.target.value='';
});

/* ── map tools ── */
document.getElementById('btnFit').onclick=()=>map.fitBounds(ALL_BOUNDS);
document.getElementById('btnZin').onclick=()=>map.zoomIn();
document.getElementById('btnZout').onclick=()=>map.zoomOut();
map.on('click',e=>{ if(!e.originalEvent.target.closest('.leaflet-interactive')) closeDetail(); });

/* ── responsive rail drawer ──
   On phones/tablets the rail is an off-canvas drawer (see media query in
   index.html) toggled by the masthead hamburger, so the map always keeps the
   full width instead of being squeezed to an unusable sliver. ── */
const navToggle=document.getElementById('navToggle');
const railBackdrop=document.getElementById('railBackdrop');
function setRailOpen(open){
  rail.parentElement.classList.toggle('open',open); // .rail aside wraps #rail
  railBackdrop.classList.toggle('show',open);
  navToggle.setAttribute('aria-expanded',open?'true':'false');
}
navToggle.onclick=()=>setRailOpen(!rail.parentElement.classList.contains('open'));
railBackdrop.onclick=()=>setRailOpen(false);

/* Keep Leaflet's canvas in sync with viewport / orientation changes, and drop
   the drawer state once we're back at desktop widths. */
let _rszT;
function onViewportChange(){
  if(window.innerWidth>768) setRailOpen(false);
  clearTimeout(_rszT); _rszT=setTimeout(()=>map.invalidateSize(),120);
}
window.addEventListener('resize',onViewportChange);
window.addEventListener('orientationchange',onViewportChange);

/* ── ranking tables modal ──
   One table for "ארצי" (all national hubs). For "מטרופוליני" and "עירוני" the
   four areas aggregate neighbouring metros:
     חיפה = חיפה + צפון · באר שבע = באר שבע + מחוז דרום · תל אביב · ירושלים.
   Each table is ranked 1..N within its own group (by Overall_Rank). ── */
const RANK_AREAS = [
  { name:'תל אביב', metros:['תל אביב'] },
  { name:'חיפה',    metros:['חיפה','צפון'] },
  { name:'ירושלים', metros:['ירושלים'] },
  { name:'באר שבע', metros:['באר שבע','מחוז דרום'] },
];
const fmtScore = s => (s==null||isNaN(s)) ? '—' : s.toFixed(2);
const fmtModes = h => { const m=hubModes(h).map(modeLabel); return m.length ? `${m.join(', ')} (${h.numModes??m.length})` : '—'; };

function rankTableHTML(hubs){
  const rows=[...hubs].sort((a,b)=>(a.rank||9999)-(b.rank||9999));
  if(!rows.length) return `<div class="rk-empty">אין מתח״מים בקבוצה זו</div>`;
  return `<table class="rk">
    <thead><tr>
      <th>דירוג</th><th>שם המתח״ם</th><th>ביקוש כולל</th><th>ציון</th><th>אמצעי מתע״ן (מס׳)</th>
    </tr></thead>
    <tbody>
      ${rows.map((h,i)=>`<tr>
        <td class="rank">${i+1}</td>
        <td class="name">${esc(h.name)}</td>
        <td class="num">${fmt(h.demand)}</td>
        <td class="score">${fmtScore(h.score)}</td>
        <td class="modes">${hubModes(h).length ? `<bdi>${esc(hubModes(h).map(modeLabel).join(', '))}</bdi> <span class="cnt">(${h.numModes??hubModes(h).length})</span>` : '—'}</td>
      </tr>`).join('')}
    </tbody>
  </table>`;
}

let rankView='ארצי';
let rankArea='__all__';   // area slicer for מטרופוליני / עירוני (or "all")
const rankModal=document.getElementById('rankModal');
const rankBody=document.getElementById('rankBody');

/* Currently visible {title, hubs(sorted)} blocks — shared by render + export. */
function rankBlocks(){
  if(rankView==='ארצי')
    return [{title:'ארצי', hubs:HUBS.filter(h=>h.type==='ארצי')}];
  return RANK_AREAS
    .filter(a=>rankArea==='__all__'||rankArea===a.name)
    .map(a=>({title:a.name, hubs:HUBS.filter(h=>h.type===rankView && a.metros.includes(h.metro))}));
}

function renderRankTables(){
  const segs=[
    {key:'ארצי',color:CLS_MAP['ארצי'].color},
    {key:'מטרופוליני',color:CLS_MAP['מטרופוליני'].color},
    {key:'עירוני',color:CLS_MAP['עירוני'].color},
  ];
  const seg=`<div class="rk-seg" id="rkSeg">
    ${segs.map(s=>`<button class="${rankView===s.key?'on':''}" data-rkview="${s.key}">
      <span class="dot" style="background:${s.color}"></span>${s.key}</button>`).join('')}
  </div>`;

  // area slicer (only for the metro / urban views)
  let slicer='';
  if(rankView!=='ארצי'){
    const opts=[{name:'__all__',label:'הכל'},...RANK_AREAS.map(a=>({name:a.name,label:a.name}))];
    slicer=opts.map(o=>{
      const cnt = o.name==='__all__'
        ? HUBS.filter(h=>h.type===rankView).length
        : HUBS.filter(h=>h.type===rankView && RANK_AREAS.find(a=>a.name===o.name).metros.includes(h.metro)).length;
      return `<button class="chip ${rankArea===o.name?'on':''}" data-rkarea="${esc(o.name)}">${esc(o.label)}<span class="cnt">${cnt}</span></button>`;
    }).join('');
  }
  const tools=`<div class="rk-tools">
    <div class="rk-slicer">${slicer}</div>
    <button class="rk-export" id="rkExport">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 11l4 4 4-4M5 21h14"/></svg>
      ייצוא ל-CSV
    </button>
  </div>`;

  const blocks=rankBlocks().map(b=>`<div class="rk-block">
      <div class="rk-block-h"><span class="t">${esc(b.title)}</span><span class="ln"></span><span class="c">${b.hubs.length} מתח״מים</span></div>
      ${rankTableHTML(b.hubs)}
    </div>`).join('');

  rankBody.innerHTML=seg+tools+blocks;
  rankBody.querySelectorAll('[data-rkview]').forEach(b=>b.onclick=()=>{ rankView=b.dataset.rkview; rankArea='__all__'; renderRankTables(); });
  rankBody.querySelectorAll('[data-rkarea]').forEach(b=>b.onclick=()=>{ rankArea=b.dataset.rkarea; renderRankTables(); });
  rankBody.querySelector('#rkExport').onclick=exportRankCSV;
}

/* Export the currently visible tables to a single CSV (UTF-8 BOM for Excel). */
function csvCell(v){ const s=String(v==null?'':v); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; }
/* Modes of the demand split, in filter order; modes outside it (buses…) follow
   alphabetically, buses last. Only modes some of the given hubs carry. */
function splitModes(hubs){
  const seen=new Set(hubs.flatMap(h=>(h.demandByMode||[]).map(p=>p.mode).filter(Boolean)));
  const order=[...MODES]; const ri=order.indexOf('רכבת פרברית');
  order.splice(ri<0?order.length:ri,0,'רכבת');  // merged rail stations before the single rail modes
  const key=m=>{ const i=order.indexOf(m); return [i<0?(m==='אוטובוס'?2:1):0, i<0?m:String(i).padStart(3,'0')]; };
  return [...seen].sort((a,b)=>{ const ka=key(a), kb=key(b); return ka[0]-kb[0] || ka[1].localeCompare(kb[1],'he'); });
}
function exportRankCSV(){
  const blocks=rankBlocks();
  // Demand by mode (from hub_demand_by_mode.xlsx): one column per mode after the total;
  // empty for a hub without the split, 0 for a mode the hub's split does not have.
  const split=splitModes(blocks.flatMap(b=>b.hubs));
  const head=['סיווג','אזור','דירוג','שם המתח״ם','ביקוש כולל',...split.map(m=>`ביקוש – ${modeLabel(m)}`),'ציון','אמצעי מתע״ן (מס׳)'];
  const lines=[head];
  blocks.forEach(b=>{
    [...b.hubs].sort((a,b)=>(a.rank||9999)-(b.rank||9999)).forEach((h,i)=>{
      const byMode=h.demandByMode ? Object.fromEntries(h.demandByMode.map(p=>[p.mode,Math.round(p.demand||0)])) : null;
      const modeCells=split.map(m=>byMode ? (byMode[m]??0) : '');
      lines.push([rankView, b.title, i+1, h.name, Math.round(h.demand||0), ...modeCells, h.score==null?'':h.score, fmtModes(h)]);
    });
  });
  const csv='﻿'+lines.map(r=>r.map(csvCell).join(',')).join('\r\n');
  const area = rankView==='ארצי' ? 'ארצי' : (rankArea==='__all__'?rankView:rankView+'-'+rankArea);
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=`דירוג-${area}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function openRankModal(){ rankArea='__all__'; renderRankTables(); rankModal.classList.add('open'); }
function closeRankModal(){ rankModal.classList.remove('open'); }
document.getElementById('btnRanks').onclick=openRankModal;
document.getElementById('rankClose').onclick=closeRankModal;
rankModal.addEventListener('click',e=>{ if(e.target===rankModal) closeRankModal(); });
document.addEventListener('keydown',e=>{ if(e.key==='Escape' && rankModal.classList.contains('open')) closeRankModal(); });

/* ── PNG export ──
   Renders the map viewport (tiles + vector panes + title card + attribution)
   onto a canvas and downloads it. The rail, detail drawer and tool buttons are
   deliberately left out. No library: tiles are <img>s and Leaflet's vector
   layers are plain SVG, so both can be drawn straight onto a canvas. ── */
const EXPORT_SCALE = 2; // output pixels per CSS pixel (crisp vectors / text)
const BASE_LIGHT_FILTER = { grayscale:1, brightness:1.07, contrast:.92 }; // mirrors .base-light in index.html

const loadImage = src => new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(new Error('image failed: '+src.slice(0,60))); i.src=src; });

/* Apply the CSS `grayscale() brightness() contrast()` chain by hand so the
   export looks the same in every browser (canvas ctx.filter is not universal). */
function applyBaseFilter(ctx,w,h,{grayscale,brightness,contrast}){
  const img=ctx.getImageData(0,0,w,h), d=img.data;
  const icpt=127.5*(1-contrast);
  for(let i=0;i<d.length;i+=4){
    let r=d[i],g=d[i+1],b=d[i+2];
    if(grayscale){ const y=.2126*r+.7152*g+.0722*b; r=g=b=y; }
    r=(r*brightness)*contrast+icpt; g=(g*brightness)*contrast+icpt; b=(b*brightness)*contrast+icpt;
    d[i]=r<0?0:r>255?255:r; d[i+1]=g<0?0:g>255?255:g; d[i+2]=b<0?0:b>255?255:b;
  }
  ctx.putImageData(img,0,0);
}

async function drawTiles(ctx,container,base){
  const layers=[...container.querySelectorAll('.leaflet-tile-pane .leaflet-layer')];
  for(const layer of layers){
    const tiles=[...layer.querySelectorAll('img.leaflet-tile-loaded')].filter(t=>t.complete&&t.naturalWidth>0);
    if(!tiles.length) continue;
    // Draw each tile layer on its own canvas so a per-layer CSS filter can be applied before compositing
    const lc=document.createElement('canvas'); lc.width=ctx.canvas.width; lc.height=ctx.canvas.height;
    const lctx=lc.getContext('2d'); lctx.scale(EXPORT_SCALE,EXPORT_SCALE);
    tiles.forEach(t=>{ const r=t.getBoundingClientRect(); lctx.drawImage(t,r.left-base.left,r.top-base.top,r.width,r.height); });
    if(layer.classList.contains('base-light')) applyBaseFilter(lctx,lc.width,lc.height,BASE_LIGHT_FILTER);
    ctx.globalAlpha=parseFloat(getComputedStyle(layer).opacity)||1;
    ctx.drawImage(lc,0,0,lc.width,lc.height,0,0,lc.width/EXPORT_SCALE,lc.height/EXPORT_SCALE);
    ctx.globalAlpha=1;
  }
}

async function drawVectorPanes(ctx,container,base){
  const svgs=[...container.querySelectorAll('.leaflet-pane > svg')]
    .sort((a,b)=>(parseInt(getComputedStyle(a.parentElement).zIndex)||0)-(parseInt(getComputedStyle(b.parentElement).zIndex)||0));
  for(const svg of svgs){
    if(!svg.querySelector('path')) continue;
    const r=svg.getBoundingClientRect();
    const clone=svg.cloneNode(true);
    clone.removeAttribute('style'); // drop Leaflet's translate3d; we position via the bounding rect
    clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
    clone.setAttribute('width',r.width); clone.setAttribute('height',r.height);
    const src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone));
    const img=await loadImage(src);
    ctx.drawImage(img,r.left-base.left,r.top-base.top,r.width,r.height);
  }
}

function roundRect(ctx,x,y,w,h,rad){
  ctx.beginPath();
  ctx.moveTo(x+rad,y); ctx.arcTo(x+w,y,x+w,y+h,rad); ctx.arcTo(x+w,y+h,x,y+h,rad);
  ctx.arcTo(x,y+h,x,y,rad); ctx.arcTo(x,y,x+w,y,rad); ctx.closePath();
}

/* Title card (top-right, like .map-title) and OSM attribution (bottom-right). */
function drawOverlays(ctx,W,H){
  const title=document.querySelector('.map-title');
  if(title){
    const k=title.querySelector('.k')?.textContent.trim()||'';
    const h2=title.querySelector('h2')?.textContent.trim()||'';
    const count=document.getElementById('mapCount')?.textContent.trim()||'';
    ctx.save(); ctx.direction='rtl'; ctx.textAlign='right'; ctx.textBaseline='alphabetic';
    const padX=16, x=W-18, y=16;
    ctx.font='900 18px "Frank Ruhl Libre",Georgia,serif';
    const w=Math.max(ctx.measureText(h2).width, (ctx.font='700 10px Assistant,sans-serif',ctx.measureText(k).width*1.4), (ctx.font='600 11.5px Assistant,sans-serif',ctx.measureText(count).width))+padX*2;
    const h=11+13+24+17+12;
    ctx.fillStyle='rgba(255,255,255,.92)'; ctx.strokeStyle='#E6E0D4'; ctx.lineWidth=1;
    roundRect(ctx,x-w,y,w,h,12); ctx.fill(); ctx.stroke();
    ctx.fillStyle='#938B7D'; ctx.font='700 10px Assistant,sans-serif'; ctx.letterSpacing='1.4px';
    ctx.fillText(k.toUpperCase(),x-padX,y+11+10); ctx.letterSpacing='0px';
    ctx.fillStyle='#1B1915'; ctx.font='900 18px "Frank Ruhl Libre",Georgia,serif';
    ctx.fillText(h2,x-padX,y+11+13+20);
    ctx.fillStyle='#57514F'; ctx.font='600 11.5px Assistant,sans-serif';
    ctx.fillText(count,x-padX,y+11+13+24+15);
    ctx.restore();
  }
  const attr=document.querySelector('.leaflet-control-attribution');
  if(attr){
    const t=attr.textContent.replace(/\s+/g,' ').trim();
    ctx.save(); ctx.direction='ltr'; ctx.textAlign='right'; ctx.textBaseline='bottom';
    ctx.font='10px Assistant,system-ui,sans-serif';
    const tw=ctx.measureText(t).width+10;
    ctx.fillStyle='rgba(255,255,255,.7)'; ctx.fillRect(W-tw,H-16,tw,16);
    ctx.fillStyle='#333'; ctx.fillText(t,W-5,H-3);
    ctx.restore();
  }
}

async function exportMapPNG(){
  const btn=document.getElementById('btnExportPng');
  const container=map.getContainer();
  const base=container.getBoundingClientRect();
  const W=Math.round(base.width), H=Math.round(base.height);
  if(!W||!H) return;
  btn.disabled=true;
  try{
    const canvas=document.createElement('canvas');
    canvas.width=W*EXPORT_SCALE; canvas.height=H*EXPORT_SCALE;
    const ctx=canvas.getContext('2d'); ctx.scale(EXPORT_SCALE,EXPORT_SCALE);
    ctx.fillStyle=getComputedStyle(container).backgroundColor||'#E8E4DC'; ctx.fillRect(0,0,W,H);
    await drawTiles(ctx,container,base);
    await drawVectorPanes(ctx,container,base);
    drawOverlays(ctx,W,H);
    const blob=await new Promise((res,rej)=>{ try{ canvas.toBlob(b=>b?res(b):rej(new Error('toBlob failed')),'image/png'); }catch(e){ rej(e); } });
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url; a.download=`מפת-מתחמים-${new Date().toISOString().slice(0,10)}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){
    console.error('PNG export failed',e);
    alert('ייצוא המפה נכשל. נסו שוב לאחר שהמפה סיימה להיטען.');
  }finally{ btn.disabled=false; }
}
document.getElementById('btnExportPng').onclick=exportMapPNG;

/* ── init ── */
loadUserLayers();
renderRail();
applyFilters();
loadBuiltinLayers();

/* Safety net: re-measure once layout/fonts have settled so the map fills its
   container on first paint (notably on mobile, where the address bar shifts
   the viewport height after load). */
window.addEventListener('load',()=>{ map.invalidateSize(); map.fitBounds(ALL_BOUNDS); });
