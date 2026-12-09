/* 典籍英译语料与翻译平台 - 应用逻辑 */
(function(){
'use strict';

var D = window.CHUANXI_DATA || {
  corpus:[], terms:[], sources:{}, parallel:[], englishPages:[],
  translations:[], otherClassics:[], scenarioTerms:[], multiParallel:[], israelBilingual:[],
  meta:{}
};

var $ = function(s){ return document.querySelector(s); };
var $$ = function(s){ return Array.prototype.slice.call(document.querySelectorAll(s||'')); };
function esc(v){
  return String(v === undefined || v === null ? '' : v)
    .replace(/[&<>"']/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
}
function setText(sel, val){
  var el = $(sel);
  if(el) el.textContent = String(val);
}
function unique(arr){
  var seen = {}, out = [];
  arr.forEach(function(x){ if(!seen[x]){ seen[x] = 1; out.push(x); } });
  return out;
}

/* ---------- Persistent state ---------- */
var LS_KEY = 'chuanxi_mywork';
var selectedTrans = ['chan','tu','israel'];
var currentScenario = 'academic';
var lastRecall = [];
var lastCorpus = [];
var lastHits = [];
var lastQueryZh = '';
var lastMeta = null;
var fragStore = {};

var SCENARIO_LABEL = {
  academic:'学术研究', general:'通识教学', gongfu:'工夫论分析',
  compare:'比较哲学', modern:'现代伦理'
};
var SCENARIO_PREF = {
  academic:['chan','ching','tu','henke','israel','user'],
  general:['israel','chan','henke','tu','ching','user'],
  gongfu:['tu','henke','chan','israel','ching','user'],
  compare:['ching','tu','israel','chan','henke','user'],
  modern:['israel','tu','chan','henke','ching','user']
};

var transById = {};
D.translations.forEach(function(t){ transById[t.id] = t; });
var termByZh = {};
D.terms.forEach(function(t){ termByZh[t.zh] = t; });
var stByZh = {};
D.scenarioTerms.forEach(function(t){ stByZh[t.zh] = t; });

function loadMyWork(){
  try{
    var raw = localStorage.getItem(LS_KEY);
    var arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  }catch(e){ return []; }
}
function saveMyWork(w){
  try{ localStorage.setItem(LS_KEY, JSON.stringify(w.slice(0,200))); }
  catch(e){ alert('浏览器存储失败，本次译文未能保存。可先复制文本。'); }
}

/* ---------- Navigation ---------- */
function navigate(view){
  $$('.nav-item').forEach(function(b){ b.classList.remove('active'); });
  $$('.view').forEach(function(v){ v.classList.remove('active'); });
  var nav = document.querySelector('[data-view="'+view+'"]');
  var pane = $('#view-'+view);
  if(nav) nav.classList.add('active');
  if(pane) pane.classList.add('active');
  // Carry the workbench Chinese into the comparison view so it can align automatically.
  if(view === 'parallel' && $('#parallel-align') && !$('#parallel-align').value && input && input.value.trim()){
    $('#parallel-align').value = input.value.trim();
    renderParallel();
  }
  window.scrollTo({top:0,behavior:'smooth'});
}
$$('.nav-item').forEach(function(btn){
  btn.addEventListener('click', function(){ navigate(btn.dataset.view); });
});
$$('.tab').forEach(function(tab){
  tab.addEventListener('click', function(){
    $$('.tab').forEach(function(t){ t.classList.remove('active'); });
    $$('.tab-pane').forEach(function(p){ p.classList.remove('active'); });
    tab.classList.add('active');
    var pane = $('#tab-'+tab.dataset.tab);
    if(pane) pane.classList.add('active');
  });
});

/* ---------- Stats ---------- */
function updateStats(){
  var termTotal = D.scenarioTerms.length + D.terms.length;
  setText('#stat-sections', D.corpus.length);
  setText('#stat-trans', D.translations.length);
  setText('#stat-terms', D.scenarioTerms.length);
  setText('#stat-bilingual', (D.imaExtracts||[]).length || D.israelBilingual.length);
  setText('#badge-trans', D.translations.length);
  setText('#badge-corpus', D.corpus.length);
  setText('#badge-terms', D.scenarioTerms.length);
  setText('#badge-eng', (D.imaExtracts||[]).length || D.englishPages.length);
  setText('#badge-mywork', loadMyWork().length);
  setText('#tab-bi-count', D.israelBilingual.length);
  setText('#term-count-total', termTotal);
}

/* ---------- Similarity helpers ---------- */
function compact(s){
  return String(s||'').replace(/[，。！？；：「」『』（）、\s,.!?;:"'\[\]《》]/g,'');
}
function bigrams(s){
  s = compact(s);
  var set = {};
  for(var i=0;i<s.length-1;i++) set[s.slice(i,i+2)] = 1;
  if(s.length === 1) set[s] = 1;
  return set;
}
function jaccard(a,b){
  var ka = Object.keys(a), kb = Object.keys(b);
  if(!ka.length || !kb.length) return 0;
  var bset = {}, inter = 0;
  kb.forEach(function(k){ bset[k] = 1; });
  ka.forEach(function(k){ if(bset[k]) inter++; });
  return inter / (ka.length + kb.length - inter);
}
function scoreWith(queryText, queryGrams, targetText, targetGrams){
  var a = compact(queryText), b = compact(targetText);
  if(a && a === b) return 1;
  var base = jaccard(queryGrams, targetGrams);
  // Containment matters: a short question is often fully contained in a long passage.
  if(a.length >= 4 && b.length >= 4){
    var ca = a.replace(/[^\u4e00-\u9fff0-9a-z]/g,'');
    var cb = b.replace(/[^\u4e00-\u9fff0-9a-z]/g,'');
    if(ca && cb){
      if(ca === cb) return 1;
      if(cb.indexOf(ca) >= 0) return Math.max(base, 0.72 + 0.2*Math.min(1, ca.length/cb.length));
      if(ca.indexOf(cb) >= 0) return Math.max(base, 0.68);
    }
  }
  if(a.length > 8 && b.length > 8 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0)){
    return Math.max(base, 0.82);
  }
  return base;
}
var corpusIndex = D.corpus.map(function(c){ return {c:c, g:bigrams(c.text)}; });
var multiIndex = D.multiParallel.map(function(p){ return {p:p, g:bigrams(p.zh)}; });
var legacyIndex = D.parallel.map(function(p){ return {p:p, g:bigrams(p.zh)}; });
var biIndex = D.israelBilingual.map(function(p,i){ return {p:p, i:i, g:bigrams(p.zh)}; });
var imaIndex = (D.imaExtracts||[]).map(function(e){ return {e:e, g:bigrams(e.zh||e.text)}; });

/* ---------- Terminology helpers ---------- */
function allTermNames(){
  return unique(Object.keys(stByZh).concat(Object.keys(termByZh)))
    .sort(function(a,b){ return b.length - a.length; });
}
function detectTerms(zh){
  var names = allTermNames();
  var hits = names.filter(function(name){ return zh.indexOf(name) >= 0; });
  return hits.filter(function(h){
    return !hits.some(function(o){ return o !== h && o.indexOf(h) >= 0; });
  });
}
function shortRendering(en){
  var s = String(en||'').split('/')[0].split('（')[0].split('(')[0]
    .split('，')[0].split(',')[0].trim();
  return s.replace(/[.。;；]+$/,'').trim();
}
function pickRendering(zh, scenario, selected){
  var st = stByZh[zh];
  if(!st || !st.renderings || !st.renderings.length){
    var legacy = termByZh[zh];
    if(legacy) return {en:legacy.recommended, t:'chan', scenario:'推荐基线', risk:'', theory:'', example:'', exampleZh:''};
    return null;
  }
  var prefs = SCENARIO_PREF[scenario] || SCENARIO_PREF.academic;
  var use = selected || selectedTrans;
  var order = unique(
    prefs.filter(function(id){ return use.indexOf(id) >= 0; })
      .concat(use.indexOf('user') >= 0 ? ['user'] : [])
      .concat(use)
      .concat(prefs)
  );
  for(var i=0;i<order.length;i++){
    for(var j=0;j<st.renderings.length;j++){
      var cand = st.renderings[j];
      if(cand.t === order[i]){
        // The "user" row is a contextual instruction in Chinese, not a single English rendering.
        if(cand.t === 'user' && /[\u4e00-\u9fa5]/.test(String(cand.en||''))) continue;
        return cand;
      }
    }
  }
  for(var k=0;k<st.renderings.length;k++){
    var fallback = st.renderings[k];
    if(!(fallback.t === 'user' && /[\u4e00-\u9fa5]/.test(String(fallback.en||'')))) return fallback;
  }
  return st.renderings[0];
}
function escapeRe(s){
  return String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}
function replaceAllCI(text, from, to){
  if(!from) return text;
  var re = new RegExp(escapeRe(from), 'gi');
  return String(text).replace(re, to);
}
function isReplaceablePhrase(s){
  // Only replace full English phrases. Skip romanization and annotations such as
  // "liang-chih", "xinti 心體", or Chinese metalinguistic instructions.
  return !!s && s.length >= 10 && /\s/.test(s) && !/[\u4e00-\u9fa5]/.test(s);
}
function applyScenarioTerms(text, hits){
  hits.forEach(function(name){
    var st = stByZh[name];
    var chosen = pickRendering(name, currentScenario, selectedTrans);
    if(!st || !chosen) return;
    var target = shortRendering(chosen.en);
    if(!target || !isReplaceablePhrase(target)) return;
    var alternatives = (st.renderings||[])
      .filter(function(r){ return r !== chosen; })
      .map(function(r){ return shortRendering(r.en); })
      .filter(function(s){
        return isReplaceablePhrase(s) && s.toLowerCase() !== target.toLowerCase()
          && target.toLowerCase().indexOf(s.toLowerCase()) < 0;
      });
    alternatives.sort(function(a,b){ return b.length - a.length; });
    alternatives.forEach(function(src){ text = replaceAllCI(text, src, target); });
  });
  return text;
}

/* ---------- Translation source selection ---------- */
function renderTransSelect(){
  var box = $('#trans-select');
  if(!box) return;
  box.innerHTML = D.translations.map(function(t){
    var active = selectedTrans.indexOf(t.id) >= 0 ? ' active' : '';
    var color = esc(t.color || '#7a6a3a');
    return '<button class="trans-chip'+active+'" data-trans="'+esc(t.id)+'" '
      + 'style="background:'+(active?color:'var(--paper)')+'" title="'+esc(t.desc||'')+'">'
      + '<span class="dot" style="background:'+color+'"></span>'
      + esc(t.translatorZh || t.translator) + ' ' + esc(t.year) + '</button>';
  }).join('');
  $$('.trans-chip').forEach(function(btn){
    btn.addEventListener('click', function(){
      var id = btn.dataset.trans;
      var idx = selectedTrans.indexOf(id);
      if(idx >= 0) selectedTrans.splice(idx,1);
      else selectedTrans.push(id);
      renderTransSelect();
      renderVersions();
    });
  });
}
function renderScenarios(){
  $$('.scenario-btn').forEach(function(btn){
    btn.classList.toggle('active', btn.dataset.scenario === currentScenario);
    btn.addEventListener('click', function(){
      currentScenario = btn.dataset.scenario;
      renderScenarios();
      if($('#output-area') && $('#output-area').querySelector('.empty-state')) return;
      var hits = detectTerms($('#input-text') ? $('#input-text').value : '');
      var text = getOutputText();
      if(text && hits.length){
        var integrated = applyScenarioTerms(text, hits);
        if(integrated !== text){
          setOutput(integrated, {label:'已按「'+SCENARIO_LABEL[currentScenario]+'」调整术语'});
          renderTermHits(hits, {label:'场景术语已更新'});
        }
      }
    });
  });
}

/* ---------- Chinese-to-English fragment alignment ---------- */
// Split English text into sentences while keeping source offsets.
function splitSentences(text){
  var s = String(text||'');
  var out = [];
  var start = 0;
  for(var i=0;i<s.length;i++){
    var ch = s.charAt(i);
    if(ch==='.'||ch==='!'||ch==='?'){
      var next = s.charAt(i+1);
      var prev = s.charAt(i-1);
      var abbrev = (ch==='.' && /[A-Za-z]/.test(prev||'') && /[A-Za-z]/.test(next||''));
      if(!abbrev && (next==='' || /\s/.test(next))){
        var piece = s.slice(start, i+1);
        if(piece.trim()) out.push({text:piece.trim(), start:start, end:i+1});
        start = i+1;
      }
    }
  }
  var tail = s.slice(start);
  if(tail.trim()) out.push({text:tail.trim(), start:start, end:s.length});
  return out;
}
// Candidate English expressions for the Chinese terms detected in the input.
function alignmentNeedles(zh, versionId){
  var list = [];
  detectTerms(zh).forEach(function(name){
    var st = stByZh[name];
    if(versionId){
      // Prefer the wording this version actually uses, so other translators'
      // vocabulary cannot pull the alignment to an unrelated passage.
      var own = pickRendering(name, currentScenario, [versionId]);
      if(own) list.push({s:shortRendering(own.en), w:3});
      var t = transById[versionId];
      if(st) (st.renderings||[]).forEach(function(x){
        if(x.t === versionId) list.push({s:shortRendering(x.en), w:2});
      });
      if(t && t.keyword) list.push({s:String(t.keyword).split('/')[0].trim(), w:1});
    }else{
      var any = pickRendering(name, currentScenario, selectedTrans);
      if(any) list.push({s:shortRendering(any.en), w:2});
      if(st) (st.renderings||[]).forEach(function(x){ list.push({s:shortRendering(x.en), w:1}); });
    }
    var legacy = termByZh[name];
    if(legacy && !versionId) (legacy.variants||[]).forEach(function(v){
      list.push({s:String(v.en||'').split('/')[0].trim(), w:1});
    });
  });
  var seen = {}, out = [];
  list.forEach(function(x){
    var s = String(x.s||'').trim();
    if(s.length < 6 || !/[A-Za-z]/.test(s)) return;
    var k = s.toLowerCase();
    if(seen[k]){ seen[k].w += x.w; return; }
    seen[k] = {s:s, w:x.w};
    out.push(seen[k]);
  });
  return out;
}
// Verified parallel translations that correspond to the user's Chinese, used as English anchors.
var SHINGLE = 26;
function compactWithMap(text){
  var low = String(text||'').toLowerCase();
  var s = '', map = [];
  for(var i=0;i<low.length;i++){
    var ch = low.charAt(i);
    if((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')){
      s += ch;
      map.push(i);
    }
  }
  return {s:s, map:map};
}
function shingles(s, size){
  var out = [];
  if(s.length <= size) return [s];
  for(var i=0;i+s.length<=s.length;i+=Math.max(1,Math.floor(size/2))) out.push(s.substr(i,size));
  return out;
}
// Find the English window that best matches a known translation of the same Chinese.
// Character shingles are used so OCR noise (missing spaces, hyphenation) does not break the match.
function alignByAnchor(anchors, targetText, versionId){
  var usable = anchors.filter(function(a){
    if(versionId && a.id !== versionId) return false;
    return a.en && a.en.length > 40;
  });
  if(!usable.length) return null;
  var target = compactWithMap(targetText);
  if(target.s.length < SHINGLE) return null;
  var best = null;
  usable.forEach(function(a){
    var ac = compactWithMap(a.en);
    var sh = shingles(ac.s, SHINGLE);
    if(!sh.length) return;
    var hits = [], matched = 0;
    for(var i=0;i<sh.length;i++){
      var at = target.s.indexOf(sh[i]);
      if(at >= 0){ hits.push(at); matched++; }
    }
    if(!matched) return;
    var coverage = matched / sh.length;
    if(coverage < 0.25) return;
    // Keep the densest cluster of hits so a stray repetition cannot win.
    hits.sort(function(x,y){ return x-y; });
    var groups = [], cur = [hits[0]];
    for(var j=1;j<hits.length;j++){
      if(hits[j] - cur[cur.length-1] <= SHINGLE*12) cur.push(hits[j]);
      else { groups.push(cur); cur = [hits[j]]; }
    }
    groups.push(cur);
    groups.forEach(function(g){
      var score = g.length / sh.length;
      if(!best || score > best.score){
        best = {score:score, from:g[0], to:g[g.length-1]+SHINGLE};
      }
    });
  });
  if(!best) return null;
  var fromIdx = Math.max(0, best.from - SHINGLE);
  var toIdx = Math.min(target.s.length, best.to + SHINGLE);
  var start = target.map[fromIdx];
  var end = target.map[Math.min(toIdx-1, target.map.length-1)] + 1;
  var frag = String(targetText).slice(start, end);
  var sentCount = splitSentences(frag).length;
  return {
    text:frag,
    matched:1,
    sentences:sentCount,
    confidence:best.score
  };
}
var anchorCache = {zh:'', list:[]};
function buildAnchorSet(zh){
  var q = bigrams(zh);
  var anchors = [];
  multiIndex.forEach(function(x){
    var s = scoreWith(zh,q,x.p.zh,x.g);
    if(s < 0.16) return;
    Object.keys(x.p.translations||{}).forEach(function(id){
      anchors.push({zh:x.p.zh, id:id, en:x.p.translations[id], score:s});
    });
  });
  legacyIndex.forEach(function(x){
    var s = scoreWith(zh,q,x.p.zh,x.g);
    if(s < 0.16) return;
    if(x.p.henke) anchors.push({zh:x.p.zh, id:'henke', en:x.p.henke, score:s});
    if(x.p.chan) anchors.push({zh:x.p.zh, id:'chan', en:x.p.chan, score:s});
  });
  biIndex.forEach(function(x){
    var s = scoreWith(zh,q,x.p.zh,x.g);
    if(s < 0.16) return;
    anchors.push({zh:x.p.zh, id:'israel', en:x.p.en, score:s});
  });
  return anchors.sort(function(a,b){ return b.score - a.score; }).slice(0,10);
}
function cacheAnchors(zh, list){
  anchorCache.zh = zh;
  anchorCache.list = list;
  return list;
}
function quickNeedleHit(text, needles){
  var low = String(text||'').toLowerCase();
  for(var i=0;i<(needles||[]).length;i++){
    if(needles[i].s.length < 6) continue;
    if(low.indexOf(needles[i].s.toLowerCase()) >= 0) return true;
  }
  return false;
}
function getAnchors(zh){
  if(anchorCache.zh === zh && anchorCache.list.length) return anchorCache.list;
  return cacheAnchors(zh, buildAnchorSet(zh));
}// Locate the English passage that corresponds to the given Chinese input.
// useAnchor=false keeps only terminology-based matching, for texts that are already
// a verified counterpart of the Chinese (where the anchor would be the whole text).
function alignToChinese(zh, en, versionId, useAnchor){
  if(!zh || !en) return null;
  var anchorRes = (useAnchor === false) ? null : alignByAnchor(getAnchors(zh), en, versionId);
  var needles = alignmentNeedles(zh, versionId);
  if(!needles.length) return anchorRes;
  var sents = splitSentences(en);
  var hits = [];
  sents.forEach(function(s, i){
    var low = s.text.toLowerCase();
    var score = 0, matched = [];
    needles.forEach(function(n){
      var nl = n.s.toLowerCase();
      if(nl.length < 6) return;
      if(low.indexOf(nl) >= 0){
        score += n.w * (nl.length > 12 ? 3 : 2);
        matched.push(n.s);
      }
    });
    if(score > 0) hits.push({i:i, s:s, score:score, matched:matched});
  });
  if(!hits.length) return anchorRes;
  var groups = [], cur = [hits[0]];
  for(var i=1;i<hits.length;i++){
    if(hits[i].i - cur[cur.length-1].i <= 2) cur.push(hits[i]);
    else { groups.push(cur); cur = [hits[i]]; }
  }
  groups.push(cur);
  var ranked = groups.map(function(g){
    var total = 0, distinct = {};
    g.forEach(function(x){ total += x.score; x.matched.forEach(function(m){ distinct[m]=1; }); });
    return {g:g, total:total, distinct:Object.keys(distinct).length, rank:total + Object.keys(distinct).length*2};
  }).sort(function(a,b){ return b.rank - a.rank; });
  var best = ranked[0];
  var chosen = [best];
  for(var k=1;k<ranked.length;k++){
    if(ranked[k].rank >= best.rank*0.6 && chosen.length < 2) chosen.push(ranked[k]);
  }
  chosen.sort(function(a,b){ return a.g[0].i - b.g[0].i; });
  var pieces = [], start = null, end = null;
  chosen.forEach(function(grp){
    var f = grp.g[0].s, l = grp.g[grp.g.length-1].s;
    pieces.push(en.slice(f.start, l.end));
    if(start === null){ start = f.start; end = l.end; }
    else { start = Math.min(start, f.start); end = Math.max(end, l.end); }
  });
  var needleRes = {
    text:pieces.join(' … '),
    context:en.slice(Math.max(0, start-260), Math.min(en.length, end+260)),
    matched:best.distinct,
    sentences:chosen.reduce(function(a,g){ return a + g.g.length; }, 0),
    confidence:0.4 + 0.05*best.distinct
  };
  // An anchor match (same Chinese, known translation) is more reliable than keyword guessing.
  if(anchorRes && anchorRes.confidence >= 0.32) return anchorRes;
  return needleRes;
}
function fragmentOnly(){
  var box = $('#opt-fragment');
  return box ? box.checked : true;
}
// Show only the English that corresponds to a Chinese passage, with a one-click reveal of the rest.
function alignPassage(queryZh, en, versionId, noAnchor){
  var full = String(en||'');
  var out = {frag:full, full:full, aligned:false, meta:''};
  if(!full) return out;
  if(!fragmentOnly()) return out;
  var al = alignToChinese(queryZh, full, versionId, !!noAnchor);
  if(al && al.text && al.text.length < full.length && al.text.length >= full.length*0.15){
    out.frag = al.text;
    out.aligned = true;
    out.meta = '命中 '+al.matched+' 个术语 · '+al.sentences+' 句';
  }
  return out;
}
// For records that already carry their own Chinese source: the translation shown is that
// source's counterpart. When the user's Chinese covers only part of it, trim to that part.
function alignPassageForPaired(recZh, en, versionId){
  var full = String(en||'');
  var out = {frag:full, full:full, aligned:false, meta:''};
  if(!full || !fragmentOnly()) return out;
  var q = compact(lastQueryZh || '');
  var p = compact(recZh || '');
  if(!q || !p || q === p) return out;
  // Only trim when the source passage is clearly longer than what the user asked about.
  if(p.length < q.length * 1.4) return out;
  if(p.indexOf(q) < 0 && q.indexOf(p) < 0) return out;
  var al = alignToChinese(lastQueryZh, full, versionId, false);
  if(al && al.text && al.text.length < full.length && al.text.length >= full.length*0.15){
    out.frag = al.text;
    out.aligned = true;
    out.meta = '已裁剪至与你的中文对应的部分 · '+al.sentences+' 句';
  }
  return out;
}
// Extract a window of text around a keyword for keyword-only browsing.
function excerptAround(text, kw, radius){
  var s = String(text||'');
  if(!kw) return s.length > 900 ? s.slice(0,900)+'…' : s;
  var idx = s.toLowerCase().indexOf(String(kw).toLowerCase());
  if(idx < 0) return s.length > 900 ? s.slice(0,900)+'…' : s;
  var start = Math.max(0, idx - radius);
  var end = Math.min(s.length, idx + String(kw).length + radius);
  return (start > 0 ? '…' : '') + s.slice(start,end).trim() + (end < s.length ? '…' : '');
}

/* ---------- Recall ---------- */
function rankId(id){
  var prefs = SCENARIO_PREF[currentScenario] || [];
  var i = prefs.indexOf(id);
  return i < 0 ? 100 : i;
}
function chooseBase(rec, zh){
  var map = rec.translations || {};
  var keys = Object.keys(map);
  var usable = keys.filter(function(k){ return k !== 'user'; });
  var ordered = usable.slice().sort(function(a,b){
    var ar = selectedTrans.indexOf(a), br = selectedTrans.indexOf(b);
    if(ar >= 0 && br < 0) return -1;
    if(ar < 0 && br >= 0) return 1;
    if(ar >= 0 && br >= 0 && ar !== br) return ar - br;
    return rankId(a) - rankId(b);
  });
  if(keys.indexOf('user') >= 0 && selectedTrans.indexOf('user') >= 0) ordered.unshift('user');
  var id = ordered[0] || keys[0];
  var t = transById[id] || {};
  var text = typeof map[id] === 'string' ? map[id] : (map[id] && map[id].en) || '';
  // Keep only the English that matches the user's Chinese.
  if(zh && rec.kind === 'ima'){
    if(!text && rec.full) text = rec.full[id] || '';
    if(!fragmentOnly() && rec.full && rec.full[id]) text = rec.full[id];
  }else if(zh && rec.zh){
    var ap = alignPassageForPaired(rec.zh, text, id);
    if(ap.aligned) text = ap.frag;
  }
  return {id:id, text:text, label:(t.translatorZh || t.translator || id) + ' ' + (t.year || '')};
}
function orderMap(map){
  var out = {};
  Object.keys(map||{}).sort(function(a,b){
    var ar = selectedTrans.indexOf(a), br = selectedTrans.indexOf(b);
    if(ar >= 0 && br < 0) return -1;
    if(ar < 0 && br >= 0) return 1;
    if(ar >= 0 && br >= 0 && ar !== br) return ar - br;
    return rankId(a) - rankId(b);
  }).forEach(function(k){ out[k] = map[k]; });
  return out;
}
function recallCorpus(zh, limit){
  var q = bigrams(zh);
  return corpusIndex.map(function(x){
    return {c:x.c, score:scoreWith(zh,q,x.c.text,x.g)};
  }).filter(function(x){ return x.score > 0.02; })
    .sort(function(a,b){ return b.score - a.score; })
    .slice(0, limit || 3);
}
function recallRecords(zh, limit){
  var q = bigrams(zh);
  var hits = detectTerms(zh);
  var out = [];

  multiIndex.forEach(function(x){
    var s = scoreWith(zh,q,x.p.zh,x.g);
    hits.forEach(function(h){ if(x.p.zh.indexOf(h) >= 0) s += 0.06; });
    if(s > 0.05) out.push({
      kind:'multi', id:x.p.id, zh:x.p.zh, translations:orderMap(x.p.translations),
      analysis:x.p.analysis, source:x.p.source, score:Math.min(1,s)
    });
  });
  legacyIndex.forEach(function(x){
    var translations = {};
    if(x.p.henke) translations.henke = x.p.henke;
    if(x.p.chan) translations.chan = x.p.chan;
    var s = scoreWith(zh,q,x.p.zh,x.g);
    hits.forEach(function(h){ if(x.p.zh.indexOf(h) >= 0) s += 0.06; });
    if(s > 0.05) out.push({
      kind:'legacy', id:x.p.id, zh:x.p.zh, translations:orderMap(translations),
      analysis:x.p.analysis, source:x.p.source, score:Math.min(1,s)
    });
  });
  biIndex.forEach(function(x){
    var s = scoreWith(zh,q,x.p.zh,x.g);
    hits.forEach(function(h){ if(x.p.zh.indexOf(h) >= 0) s += 0.04; });
    if(s > 0.08) out.push({
      kind:'bilingual', id:'B'+(x.i+1), zh:x.p.zh, translations:{israel:x.p.en},
      analysis:'Israel 2026 全译本双语对齐语料，可按原文直接调用或作为整合底本。',
      source:'IMA/典籍翻译/Record of Instructions for Practice (Israel 2026) · 对齐组 '+(x.i+1),
      score:Math.min(1,s)
    });
  });
  // Two passes: a cheap keyword pre-filter first, then sentence alignment on the survivors.
  var candidates = [];
  var needlesCache = {};
  imaIndex.forEach(function(x){
    var e = x.e;
    if(e.kind === 'bilingual') return; // already recalled above with Chinese alignment
    if(selectedTrans.indexOf(e.trans) < 0) return;
    var s = e.zh ? scoreWith(zh,q,e.zh,x.g) : 0;
    var key = e.trans;
    if(!needlesCache[key]) needlesCache[key] = alignmentNeedles(zh, e.trans);
    if(s <= 0.08 && !quickNeedleHit(e.text, needlesCache[key])) return;
    candidates.push({e:e, score:s});
  });
  candidates.sort(function(a,b){ return b.score - a.score; });
  candidates = candidates.slice(0, 40);
  candidates.forEach(function(c){
    var e = c.e;
    // Locate the English passage that matches the user's Chinese.
    var aligned = alignToChinese(zh, e.text, e.trans);
    var fragMap = {};
    var fullMap = {};
    fullMap[e.trans] = e.text;
    if(aligned && aligned.text) fragMap[e.trans] = aligned.text;
    out.push({
      kind:'ima', id:e.id, zh:e.zh || '',
      translations:orderMap(fragMap), full:fullMap,
      hasFrag:!!(aligned && aligned.text),
      sentences:aligned ? aligned.sentences : 0,
      analysis:'IMA 原文直接提取的英译正文，已嵌入平台，可离线检索与调用。',
      source:e.sourceFile + ' · ' + e.loc,
      score:Math.min(1, c.score + (aligned ? 0.10 + 0.06*aligned.matched : 0))
    });
  });

  out.sort(function(a,b){ return b.score - a.score; });
  return out.slice(0, limit || 12);
}

/* ---------- Draft generation ---------- */
var PATTERNS = [
  {re:/知是心之本体[。，]?心自然会知[。.]?见父自然知孝[，,]见兄自然知弟[，,]见孺子入井[，,]自然知恻隐[。.]?此便是良知/g, en:'Knowledge is the {{本体}} of the mind. The mind naturally knows. When it sees a father, it naturally knows filial piety; when it sees an elder brother, it naturally knows respect; when it sees a child about to fall into a well, it naturally knows commiseration. This is {{良知}}.'},
  {re:/见父自然知孝[，,]见兄自然知弟[，,]见孺子入井[，,]自然知恻隐/g, en:'When it sees a father, it naturally knows filial piety; when it sees an elder brother, it naturally knows respect; when it sees a child about to fall into a well, it naturally knows commiseration.'},
  {re:/知之真切笃实处[，,]即是行[；;]行之明觉精察处[，,]即是知/g, en:'When knowledge is genuine and earnest, that is action; when action is clear and discerning, that is knowledge.'},
  {re:/致吾心之良知于事事物物/g, en:'to extend the {{良知}} of our mind to all things and events'},
  {re:/仁者以天地万物为一体/g, en:'The humane person forms one body with heaven, earth, and all things.'},
  {re:/去人欲[，,]存天理/g, en:'eliminate human desires and preserve {{天理}}'},
  {re:/心即理也/g, en:'{{心即理}}'},
  {re:/心即理/g, en:'{{心即理}}'},
  {re:/此便是良知/g, en:'This is {{良知}}.'},
  {re:/知行合一/g, en:'{{知行合一}}'},
  {re:/致良知/g, en:'{{致良知}}'},
  {re:/心之本体/g, en:'the {{本体}} of the mind'},
  {re:/格物/g, en:'{{格物}}'},
  {re:/诚意/g, en:'making the will sincere'},
  {re:/正心/g, en:'rectifying the mind'},
  {re:/天理/g, en:'{{天理}}'},
  {re:/良知/g, en:'{{良知}}'},
  {re:/心外无理/g, en:'There is no principle outside the mind.'},
  {re:/心外无物/g, en:'There are no things outside the mind.'},
  {re:/未发之中/g, en:'the state before the emotions are aroused'},
  {re:/纯乎天理/g, en:'pure {{天理}}'},
  {re:/去人欲/g, en:'eliminate human desires'},
  {re:/存天理/g, en:'preserve {{天理}}'},
  {re:/生知安行/g, en:'those who know by birth and act with ease'},
  {re:/学知利行/g, en:'those who learn and act with advantage'},
  {re:/困知勉行/g, en:'those who learn through difficulty and act with effort'},
  {re:/必有事焉/g, en:'there must be something [to work on]'},
  {re:/无善无恶/g, en:'neither good nor evil'},
  {re:/视听言动/g, en:'seeing, hearing, speaking, and moving'},
  {re:/天地万物/g, en:'heaven, earth, and all things'},
  {re:/事事物物/g, en:'all things and events'},
  {re:/尽心知性/g, en:'exhausting the mind and knowing the nature'},
  {re:/修身以俟/g, en:'cultivating the self and waiting'},
  {re:/何思何虑/g, en:'what thinking and what planning'},
  {re:/戒慎恐惧/g, en:'watchfulness and fear'},
  {re:/勿忘勿助/g, en:'neither forget nor help it grow'},
  {re:/自私自利/g, en:'selfishness and self-interest'},
  {re:/学问思辨/g, en:'learning, inquiry, thinking, and discrimination'},
  {re:/圣人之学/g, en:'the learning of the sages'},
  {re:/圣人/g, en:'the sage'},
  {re:/工夫/g, en:'effort'},
  {re:/本心/g, en:'the original mind'},
  {re:/先生曰/g, en:'The Master said,'},
  {re:/爱问/g, en:'Ai asked,'},
  {re:/澄问/g, en:'Cheng asked,'},
  {re:/侃问/g, en:'Kan asked,'}
];
function patternLength(p){
  var m = p.re.source.replace(/\\/g,'').match(/[\u4e00-\u9fa5]+/g) || [];
  return m.join('').length;
}
function resolvePlaceholders(text){
  return String(text).replace(/\{\{([^}]+)\}\}/g, function(m, name){
    var r = pickRendering(name, currentScenario, selectedTrans);
    if(r) return shortRendering(r.en);
    var legacy = termByZh[name];
    return legacy ? shortRendering(legacy.recommended) : name;
  });
}
function translateDraft(zh, opts){
  var hits = detectTerms(zh);
  var records = opts.useCorpus ? recallRecords(zh, 12) : [];
  var corpus = opts.useCorpus ? recallCorpus(zh, 3) : [];

  if(records.length && records[0].score >= 0.48){
    var base = chooseBase(records[0], zh);
    var text = opts.useTerms ? applyScenarioTerms(base.text, hits) : base.text;
    return {
      text:text, hits:hits, records:records, corpus:corpus,
      meta:{
        label:'命中核见译文 · '+base.label,
        source:records[0].source,
        score:records[0].score,
        basis:'verified',
        note:'若该段落有多个译本，已在下方逐本列出，可点击「采用」或「整合采用」。'
      }
    };
  }

  var ordered = PATTERNS.slice().sort(function(a,b){ return patternLength(b) - patternLength(a); });
  var store = [];
  var working = zh;
  ordered.forEach(function(p){
    var re = new RegExp(p.re.source, 'g');
    working = working.replace(re, function(){
      store.push(resolvePlaceholders(p.en));
      return '\u0001' + (store.length-1) + '\u0002';
    });
  });

  var sentences = working.split(/[。！？]/).map(function(s){ return s.trim(); }).filter(Boolean);
  var out = sentences.map(function(sent){
    var line = sent.replace(/\u0001(\d+)\u0002/g, function(_,i){ return store[+i]; });
    line = line.replace(/[，,、：:；;"'「」『』（）()]/g,' ');
    line = line.replace(/([\u4e00-\u9fa5]+)/g, function(m){ return '['+m+']'; });
    line = line.replace(/\s+/g,' ').replace(/[.。]+$/g,'').trim();
    return line ? line + '.' : '';
  }).filter(Boolean);

  var text = out.join(' ');
  if(opts.useTerms && hits.length){
    hits.forEach(function(name){
      var r = pickRendering(name, currentScenario, selectedTrans);
      if(r){
        var en = shortRendering(r.en);
        text = text.split('['+name+']').join(en);
      }
    });
  }
  var basis = 'pattern';
  if(text.replace(/[\[\]\s.]/g,'').length < 4 && corpus.length){
    text = '[语料召回，供人工比照] ' + corpus[0].c.text.slice(0,120) + (corpus[0].c.text.length>120?'…':'');
    basis = 'corpus-fallback';
  }
  return {
    text:text, hits:hits, records:records, corpus:corpus,
    meta:{
      label:basis === 'corpus-fallback' ? '仅召回中文语料，需人工翻译' : '规则草稿 · '+SCENARIO_LABEL[currentScenario],
      note:'方括号部分表示需结合语料进一步润色；可直接在右侧编辑。',
      basis:basis
    }
  };
}

/* ---------- Output workspace ---------- */
function emptyHTML(){
  return '<div class="empty-state"><div class="empty-seal">譯</div><p>译文将在此显示</p><span>输入原文并点击「召回译文并生成参考」</span></div>';
}
function clearOutput(){
  var out = $('#output-area');
  if(!out) return;
  out.classList.remove('editable');
  out.removeAttribute('contenteditable');
  out.innerHTML = emptyHTML();
}
function setOutput(text, meta){
  var out = $('#output-area');
  if(!out) return;
  out.classList.add('editable');
  out.setAttribute('contenteditable','true');
  out.textContent = String(text||'');
  if(meta && meta.label){
    out.dataset.basis = meta.label;
    out.dataset.source = meta.source || '';
  }
}
function getOutputText(){
  var out = $('#output-area');
  if(!out) return '';
  if(out.querySelector && out.querySelector('.empty-state')) return '';
  return String(out.innerText || out.textContent || '').trim();
}
function renderTermHits(hits, meta){
  var box = $('#term-hits');
  if(!box) return;
  var chips = [];
  if(meta && meta.label){
    chips.push('<span class="term-hit-chip" style="background:var(--jade-soft);color:var(--jade)" title="'+esc(meta.source||'')+'">'
      + '✓ ' + esc(meta.label) + '</span>');
  }
  (hits||[]).forEach(function(h){
    var r = pickRendering(h, currentScenario, selectedTrans);
    var label = r ? shortRendering(r.en) : (termByZh[h] ? termByZh[h].recommended : h);
    var t = r ? (transById[r.t] || {}) : {};
    chips.push('<span class="term-hit-chip" title="'+esc((t.translatorZh||'')+' · '+(r&&r.risk||''))+'">'
      + '<b>'+esc(h)+'</b> → '+esc(label)+'</span>');
  });
  if(!chips.length){
    chips.push('<span style="font-size:11px;color:var(--ink-3)">未检测到语境术语库中的核心概念</span>');
  }
  box.innerHTML = chips.join('');
}

/* ---------- Recall rendering ---------- */
function renderRecall(records, hits, corpus, meta){
  var box = $('#recall-list');
  if(!box) return;
  lastRecall = records || [];
  lastCorpus = corpus || [];
  lastHits = hits || [];
  lastMeta = meta || null;
  var cards = [];

  if(lastRecall.length){
    var first = chooseBase(lastRecall[0], lastQueryZh);
    if(first.text){
      cards.push('<div class="tcard" style="--tcolor:var(--seal)">'
        + '<div class="tcard-head"><span class="tcard-trans">整合建议</span>'
        + '<span class="tcard-fit">'+esc(SCENARIO_LABEL[currentScenario])+'</span>'
        + '<button class="tcard-use" data-integrate="0">按场景整合采用</button></div>'
        + '<div class="tcard-en">'+esc(applyScenarioTerms(first.text, hits||[]))+'</div>'
        + '<div class="tcard-note">以首选译本中与你中文对应的片段为底本，按当前场景统一术语。仍可在右侧逐字修改。</div></div>');
    }

    lastRecall.forEach(function(r, idx){
      var kindLabel = r.kind === 'multi' ? '多译本核见对照'
        : r.kind === 'bilingual' ? 'Israel 2026 双语对齐'
        : r.kind === 'ima' ? 'IMA 提取正文' : '研究文献核见例证';
      var idList = Object.keys(r.translations);
      if(r.kind === 'ima' && r.full){
        idList = Object.keys(r.full);
        if(fragmentOnly()){
          idList = idList.filter(function(id){ return r.translations[id]; });
        }
      }
      if(!idList.length) return;
      var transHtml = idList.map(function(id){
        var t = transById[id] || {};
        var en = typeof r.translations[id] === 'string' ? r.translations[id] : (r.translations[id] && r.translations[id].en) || '';
        var color = esc(t.color || '#7a6a3a');
        var ap = (r.kind === 'ima')
          ? (function(){
              var full = (r.full && r.full[id]) || en;
              var frag = (r.translations[id]) || '';
              if(!fragmentOnly()) return {frag:full, full:full, aligned:false, meta:''};
              return {frag:frag, full:full, aligned:!!frag && frag !== full, meta:'已按你的中文定位对应英文'};
            })()
          : alignPassageForPaired(r.zh, en, id);
        if(r.kind === 'ima' && fragmentOnly() && !ap.aligned) return '';
        var key = idx + '|' + id;
        fragStore[key] = ap;
        var showFrag = ap.aligned;
        var body = showFrag ? ap.frag : ap.full;
        var tag = showFrag
          ? '<span class="tcard-fit" title="仅显示与你的中文对应的英文">对应片段</span>'
          : '';
        var toggle = showFrag
          ? '<button class="tcard-use" data-expand="'+esc(key)+'">查看全文</button>'
          : '';
        return '<div class="tcard" style="--tcolor:'+color+';margin-top:10px">'
          + '<div class="tcard-head"><span class="tcard-trans">'+esc(t.translatorZh||t.translator||id)+'</span>'
          + '<span class="tcard-year">'+esc(t.year||'')+'</span>'
          + tag
          + (showFrag ? '<button class="tcard-use" data-expand="'+esc(key)+'">查看全文</button>' : '')
          + '<button class="tcard-use" data-adopt="'+idx+'" data-trans="'+esc(id)+'">采用</button></div>'
          + '<div class="tcard-en" data-frag="'+esc(key)+'">'+esc(body||'')+'</div>'
          + (showFrag ? '<div class="tcard-note" data-fragmeta="'+esc(key)+'">'+esc(ap.meta||'')+'</div>' : '')
          + '</div>';
      }).join('');
      if(!transHtml) return;
      cards.push('<div class="recall-card" style="border-left-color:var(--blue)">'
        + '<div class="rc-head"><span class="rc-type">'+esc(kindLabel)+' · '+esc(r.id||'')+'</span>'
        + '<span class="rc-score">匹配 '+(r.score*100).toFixed(0)+'%</span></div>'
        + (r.zh ? '<div class="rc-zh">'+esc(r.zh)+'</div>' : '')
        + transHtml
        + (r.analysis ? '<div class="tcard-note">'+esc(r.analysis)+'</div>' : '')
        + '<div class="rc-src">来源：'+esc(r.source)+'</div></div>');
    });
  }

  (hits||[]).forEach(function(h){
    var st = stByZh[h];
    var r = pickRendering(h, currentScenario, selectedTrans);
    if(!st || !r) return;
    cards.push('<div class="recall-card" style="border-left-color:var(--amber)">'
      + '<div class="rc-head"><span class="rc-type" style="color:var(--amber)">语境术语 · '+esc(h)+'</span>'
      + '<span class="rc-score">'+esc(SCENARIO_LABEL[currentScenario])+'</span></div>'
      + '<div class="rc-en">'+esc(r.en)+'</div>'
      + '<div class="rc-zh" style="font-size:12px;color:var(--ink-2)">'+esc(r.theory||'')+(r.scenario?' · 适用：'+esc(r.scenario):'')+'</div>'
      + (r.risk?'<div class="tcard-note">风险：'+esc(r.risk)+'</div>':'')
      + '<div class="rc-src">来源：'+esc(st.source||'')+'</div></div>');
  });

  (corpus||[]).forEach(function(x){
    var idx = D.corpus.indexOf(x.c);
    cards.push('<div class="recall-card"><div class="rc-head">'
      + '<span class="rc-type">中文语料 · '+esc(x.c.volume)+' '+esc(x.c.chapter)+'</span>'
      + '<span class="rc-score">相似度 '+(x.score*100).toFixed(0)+'%</span></div>'
      + '<div class="rc-zh">'+esc(x.c.text.slice(0,180))+(x.c.text.length>180?'…':'')+'</div>'
      + '<div class="rc-src">《传习录》语料 #'+(idx+1)+'</div></div>');
  });

  if(meta && meta.note){
    cards.unshift('<div class="recall-card" style="border-left-color:var(--jade)"><div class="rc-zh" style="font-size:12px">'
      + esc(meta.note) + '</div></div>');
  }
  box.innerHTML = cards.join('') || '<div style="color:var(--ink-3);padding:24px;text-align:center">未召回到可核见的译文，请用下方术语与中文语料人工比照。</div>';
  $('#recall-section').style.display = cards.length ? 'block' : 'none';
}

function findDataButton(el, attr){
  while(el && el.nodeType === 1){
    if(el.getAttribute && el.getAttribute(attr) !== null) return el;
    el = el.parentElement || el.parentNode;
  }
  return null;
}
function adoptTranslation(idx, transId){
  var rec = lastRecall[idx];
  if(!rec) return;
  var value = rec.translations[transId];
  var en = typeof value === 'string' ? value : (value && value.en) || '';
  var ap = fragStore[idx + '|' + transId];
  if(ap && ap.aligned && ap.frag) en = ap.frag;
  var t = transById[transId] || {};
  setOutput(en, {label:'采用 '+(t.translatorZh||transId)+' 译文', source:rec.source});
  renderTermHits(detectTerms(rec.zh), {label:'已采用 '+(t.translatorZh||transId)});
  window.scrollTo({top:0,behavior:'smooth'});
}
function integrateRecall(idx){
  var rec = lastRecall[idx];
  if(!rec) return;
  var base = chooseBase(rec, lastQueryZh);
  var hits = detectTerms(rec.zh);
  var text = applyScenarioTerms(base.text, hits);
  setOutput(text, {label:'整合自 '+base.label+' · '+SCENARIO_LABEL[currentScenario], source:rec.source});
  renderTermHits(hits, {label:'术语已按场景整合'});
  window.scrollTo({top:0,behavior:'smooth'});
}
var recallBox = $('#recall-list');
if(recallBox){
  recallBox.addEventListener('click', function(e){
    var expand = findDataButton(e.target, 'data-expand');
    if(expand){
      var key = expand.getAttribute('data-expand');
      var ap = fragStore[key];
      var body = document.querySelector('[data-frag="'+key+'"]');
      if(ap && body){
        var full = body.innerText === ap.full;
        body.textContent = full ? ap.frag : ap.full;
        expand.textContent = full ? '查看全文' : '只看对应片段';
      }
      return;
    }
    var adopt = findDataButton(e.target, 'data-adopt');
    if(adopt){
      adoptTranslation(+adopt.getAttribute('data-adopt'), adopt.getAttribute('data-trans'));
      return;
    }
    var integ = findDataButton(e.target, 'data-integrate');
    if(integ) integrateRecall(+integ.getAttribute('data-integrate'));
  });
}

/* ---------- Workbench controls ---------- */
var SAMPLES = [
  '知是心之本体。心自然会知。见父自然知孝，见兄自然知弟，见孺子入井，自然知恻隐。此便是良知。',
  '心即理也。天下又有心外之事、心外之理乎？',
  '故区区专说致良知。随时就事上致其良知，便是格物；著实去致良知，便是诚意。',
  '知之真切笃实处，即是行；行之明觉精察处，即是知；知行工夫本不可离。'
];
var sampleIdx = 0;
function updateCount(){
  var el = $('#input-text');
  if(el) setText('#char-count', el.value.length + ' 字');
}
var input = $('#input-text');
if(input) input.addEventListener('input', updateCount);
if($('#btn-sample')) $('#btn-sample').addEventListener('click', function(){
  input.value = SAMPLES[sampleIdx % SAMPLES.length];
  sampleIdx++;
  updateCount();
});
if($('#btn-clear')) $('#btn-clear').addEventListener('click', function(){
  input.value = '';
  clearOutput();
  $('#term-hits').innerHTML = '';
  $('#recall-section').style.display = 'none';
  lastRecall = [];
  updateCount();
});
if($('#btn-translate')) $('#btn-translate').addEventListener('click', function(){
  var zh = input.value.trim();
  if(!zh){ alert('请先输入《传习录》中文原文'); return; }
  var btn = $('#btn-translate');
  btn.disabled = true;
  btn.textContent = '正在检索语料…';
  setTimeout(function(){
    lastQueryZh = zh;
    var r = translateDraft(zh, {
      useTerms: $('#opt-term').checked,
      useCorpus: $('#opt-corpus').checked
    });
    setOutput(r.text, r.meta);
    renderTermHits(r.hits, r.meta);
    renderRecall(r.records, r.hits, r.corpus, r.meta);
    btn.disabled = false;
    btn.innerHTML = '<span class="btn-ico">译</span> 召回译文并生成参考';
  }, 250);
});
if($('#opt-fragment')) $('#opt-fragment').addEventListener('change', function(){
  if(lastRecall.length){
    renderRecall(lastRecall, lastHits, lastCorpus, lastMeta);
  }
});
if($('#btn-copy')) $('#btn-copy').addEventListener('click', function(){
  var txt = getOutputText();
  if(!txt){ alert('暂无译文'); return; }
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(txt).then(function(){
      var b = $('#btn-copy'); b.textContent = '已复制';
      setTimeout(function(){ b.textContent = '复制'; }, 1500);
    }).catch(function(){ alert('复制失败，请手动选择文本'); });
  }else{
    alert('当前浏览器不支持自动复制，请手动选择文本');
  }
});
if($('#btn-save')) $('#btn-save').addEventListener('click', function(){
  var zh = input.value.trim();
  var en = getOutputText();
  if(!zh || !en){ alert('请先生成或输入译文'); return; }
  var w = loadMyWork();
  w.unshift({
    id:Date.now(), zh:zh, en:en,
    scenario:currentScenario,
    trans:selectedTrans.slice(),
    source:$('#output-area').dataset.source || '',
    time:new Date().toLocaleString('zh-CN')
  });
  saveMyWork(w);
  renderMyWork();
  updateStats();
  var b = $('#btn-save'); b.textContent = '已保存';
  setTimeout(function(){ b.textContent = '保存到我的译文'; }, 1500);
});

/* ---------- Versions ---------- */
function renderVersions(){
  var grid = $('#version-grid');
  if(grid){
    grid.innerHTML = D.translations.map(function(t){
      var active = selectedTrans.indexOf(t.id) >= 0;
      return '<div class="version-card" style="--vcolor:'+esc(t.color||'#7a6a3a')+'">'
        + '<div class="vc-head"><span class="vc-name">'+esc(t.translatorZh||t.translator)+'</span>'
        + '<span class="vc-year">'+esc(t.year)+'</span></div>'
        + '<div class="vc-title">'+esc(t.title)+'</div>'
        + '<div class="vc-nature">'+esc(t.nature||'')+'</div>'
        + '<div class="vc-desc">'+esc(t.desc||'')+'</div>'
        + '<div class="vc-row"><b>译法关键词：</b>'+esc(t.keyword||'')+'</div>'
        + '<div class="vc-row"><b>优势：</b><span class="vc-good">'+esc(t.strength||'')+'</span></div>'
        + '<div class="vc-row"><b>局限：</b><span class="vc-bad">'+esc(t.weakness||'')+'</span></div>'
        + '<div class="vc-usage">'+(t.bestFor||[]).map(function(x){ return '<span>'+esc(x)+'</span>'; }).join('')+'</div>'
        + '<div class="vc-usage"><button class="mini-btn" data-version-toggle="'+esc(t.id)+'">'
        + (active?'已选用 · 点击取消':'选用此译本')+'</button></div>'
        + '</div>';
    }).join('');
    $$('[data-version-toggle]').forEach(function(b){
      b.addEventListener('click', function(){
        var id = b.getAttribute('data-version-toggle');
        var idx = selectedTrans.indexOf(id);
        if(idx >= 0) selectedTrans.splice(idx,1);
        else selectedTrans.push(id);
        renderTransSelect();
        renderVersions();
      });
    });
  }
  var oc = $('#other-classics');
  if(oc){
    oc.innerHTML = D.otherClassics.map(function(x){
      return '<div class="oc-card"><div class="oc-classic">'+esc(x.classic)+'</div>'
        + '<div class="oc-title">'+esc(x.title)+'</div>'
        + '<div class="oc-trans">'+esc(x.translator)+'</div>'
        + '<div class="oc-note">'+esc(x.note||'')+' · '+esc(x.source||'')+'</div></div>';
    }).join('');
  }
}

/* ---------- Corpus browser ---------- */
function sendToWorkspace(text){
  if(input) input.value = text;
  updateCount();
  navigate('translate');
}
function updateChapterOptions(){
  var vol = $('#corpus-volume') ? $('#corpus-volume').value : '';
  var sel = $('#corpus-chapter');
  if(!sel) return;
  var chapters = {};
  D.corpus.forEach(function(c){ if(!vol || c.volume === vol) chapters[c.chapter] = 1; });
  var current = sel.value;
  sel.innerHTML = '<option value="">全部篇章</option>' + Object.keys(chapters).sort().map(function(ch){
    return '<option value="'+esc(ch)+'">'+esc(ch)+'</option>';
  }).join('');
  if(chapters[current]) sel.value = current;
}
function highlight(text, kw){
  var s = esc(text);
  if(!kw) return s;
  var re = new RegExp('('+escapeRe(kw)+')','gi');
  return s.replace(re,'<mark>$1</mark>');
}
function renderCorpus(){
  var listBox = $('#corpus-list');
  if(!listBox) return;
  var kw = $('#corpus-search').value.trim();
  var vol = $('#corpus-volume').value;
  var chap = $('#corpus-chapter').value;
  var list = corpusIndex.filter(function(x){
    if(vol && x.c.volume !== vol) return false;
    if(chap && x.c.chapter !== chap) return false;
    if(kw && x.c.text.indexOf(kw) < 0) return false;
    return true;
  });
  setText('#corpus-count', '共 '+list.length+' 条');
  listBox.innerHTML = list.map(function(x){
    var c = x.c;
    var i = D.corpus.indexOf(c);
    var volClass = c.volume === '卷上' ? 'vol-上' : c.volume === '卷中' ? 'vol-中' : 'vol-下';
    return '<div class="corpus-card"><div class="cc-head">'
      + '<span class="vol-chip '+volClass+'">'+esc(c.volume)+'</span>'
      + '<span class="chap-chip">'+esc(c.chapter)+'</span>'
      + '<span class="cc-idx">#'+(i+1)+' · '+c.length+'字</span></div>'
      + '<div class="cc-text">'+highlight(c.text,kw)+'</div>'
      + '<div class="cc-foot"><button class="cc-use" data-corpus-idx="'+i+'">送入翻译台 →</button></div></div>';
  }).join('') || '<div style="color:var(--ink-3);padding:30px;text-align:center">未找到匹配语料</div>';
  $$('.cc-use').forEach(function(b){
    b.addEventListener('click', function(){
      sendToWorkspace(D.corpus[+b.getAttribute('data-corpus-idx')].text);
    });
  });
}
if($('#corpus-search')) $('#corpus-search').addEventListener('input', renderCorpus);
if($('#corpus-volume')) $('#corpus-volume').addEventListener('change', function(){ updateChapterOptions(); renderCorpus(); });
if($('#corpus-chapter')) $('#corpus-chapter').addEventListener('change', renderCorpus);

function renderBilingual(){
  var box = $('#bi-list');
  if(!box) return;
  var kw = $('#bi-search').value.trim();
  var lk = kw.toLowerCase();
  var list = biIndex.filter(function(x){
    return !kw || x.p.zh.toLowerCase().indexOf(lk) >= 0 || x.p.en.toLowerCase().indexOf(lk) >= 0;
  });
  setText('#bi-count', '共 '+list.length+' 组' + (list.length>80?' · 显示前80组':''));
  box.innerHTML = list.slice(0,80).map(function(x){
    return '<div class="bi-card"><div class="bi-zh">'+highlight(x.p.zh,kw)+'</div>'
      + '<div class="bi-en">'+highlight(x.p.en,kw)+'</div>'
      + '<div class="bi-meta">Israel 2026 · 对齐组 '+(x.i+1)+'</div>'
      + '<div class="cc-foot"><button class="cc-use" data-bi-idx="'+x.i+'">送入翻译台 →</button></div></div>';
  }).join('') || '<div style="color:var(--ink-3);padding:30px;text-align:center">未找到匹配双语语料</div>';
  $$('[data-bi-idx]').forEach(function(b){
    b.addEventListener('click', function(){
      sendToWorkspace(D.israelBilingual[+b.getAttribute('data-bi-idx')].zh);
    });
  });
}
if($('#bi-search')) $('#bi-search').addEventListener('input', renderBilingual);

/* ---------- Terminology browser ---------- */
function scenarioTermHTML(t){
  var renders = (t.renderings||[]).map(function(r){
    var tr = transById[r.t] || {};
    return '<div class="st-render" style="--rtcolor:'+esc(tr.color||'#7a6a3a')+'">'
      + '<div class="st-render-trans">'+esc(tr.translatorZh||r.t||'译本')+'</div>'
      + '<div><div class="st-render-en">'+esc(r.en)+'</div>'
      + '<div class="st-render-meta"><b>理论取向：</b>'+esc(r.theory||'')+'<br><b>适用场景：</b>'+esc(r.scenario||'')+'</div>'
      + (r.risk?'<div class="st-render-meta st-render-risk"><b>风险：</b>'+esc(r.risk)+'</div>':'')
      + (r.example?'<div class="st-render-ex">'+esc(r.example)+'</div>':'')
      + (r.exampleZh?'<div class="st-render-meta">原文：'+esc(r.exampleZh)+'</div>':'')
      + '</div></div>';
  }).join('');
  var principles = (t.principles && t.principles.length)
    ? '<div class="st-principles"><ol>'+t.principles.map(function(p){ return '<li>'+esc(p)+'</li>'; }).join('')+'</ol></div>'
    : '';
  return '<div class="st-card"><div class="st-head">'
    + '<span class="st-zh">'+esc(t.zh)+'</span><span class="st-pinyin">'+esc(t.pinyin||'')+'</span>'
    + '<span class="st-field">'+esc(t.category||'')+'</span></div>'
    + '<div class="st-body"><div class="st-section-t">语义场与说明</div>'
    + '<div class="st-note">'+esc(t.semanticField||'')+'<br>'+esc(t.note||'')+'</div>'
    + '<div class="st-section-t">各译本译法与适用场景</div>'+renders+principles
    + '<div class="rc-src" style="margin-top:12px">来源：'+esc(t.source||'')+'</div></div></div>';
}
function legacyTermHTML(t){
  var rows = (t.variants||[]).map(function(v){
    return '<tr><td class="v-translator">'+esc(v.translator)+'</td>'
      + '<td class="v-en">'+esc(v.en)+'</td><td class="v-src">'+esc(v.source)+'</td>'
      + '<td class="v-eval">'+esc(v.eval||'')+'</td></tr>';
  }).join('');
  return '<div class="term-card"><div class="tc-head"><span class="tc-zh">'+esc(t.zh)+'</span>'
    + '<span class="tc-pinyin">'+esc(t.pinyin)+'</span><span class="tc-cat">'+esc(t.category)+'</span>'
    + (t.freq?'<span class="tc-freq">'+esc(t.freq)+'</span>':'')+'</div>'
    + '<div class="tc-body"><div class="tc-rec"><div class="lbl">推荐译法 RECOMMENDED</div>'
    + '<div class="val">'+esc(t.recommended)+'</div></div>'
    + '<div class="tc-note">'+esc(t.note)+'</div>'
    + '<table class="variant-table"><thead><tr><th>译者</th><th>英译</th><th>来源</th><th>评析</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';
}
function renderTerms(){
  var box = $('#term-list');
  if(!box) return;
  var kw = $('#term-search').value.trim();
  var lk = kw.toLowerCase();
  function match(s){ return !kw || String(s||'').toLowerCase().indexOf(lk) >= 0; }
  var stList = D.scenarioTerms.filter(function(t){
    return match(t.zh) || match(t.pinyin) || match(t.note) || match(t.semanticField)
      || (t.renderings||[]).some(function(r){ return match(r.en)||match(r.theory)||match(r.scenario); });
  });
  var legacy = D.terms.filter(function(t){
    return match(t.zh) || match(t.pinyin) || match(t.recommended) || match(t.note)
      || (t.variants||[]).some(function(v){ return match(v.en)||match(v.translator); });
  });
  setText('#term-count', '语境术语 '+stList.length+' 条 · 术语档案 '+legacy.length+' 条');
  var html = '';
  if(stList.length){
    html += '<div class="section-title" style="margin-top:4px"><span class="bar"></span><h3>语境化译法差异</h3></div>'
      + stList.map(scenarioTermHTML).join('');
  }
  if(legacy.length){
    html += '<div class="section-title" style="margin-top:24px"><span class="bar"></span><h3>术语档案与历次英译</h3></div>'
      + legacy.map(legacyTermHTML).join('');
  }
  box.innerHTML = html || '<div style="color:var(--ink-3);padding:30px;text-align:center">未找到匹配术语</div>';
}
if($('#term-search')) $('#term-search').addEventListener('input', renderTerms);

/* ---------- Parallel browser ---------- */
var mpStore = {};
function renderParallel(){
  var box = $('#parallel-list');
  if(!box) return;
  mpStore = {};
  var alignZh = $('#parallel-align') ? $('#parallel-align').value.trim() : '';
  var examples = D.multiParallel.concat(D.parallel.map(function(p){
    var m = {};
    if(p.henke) m.henke = p.henke;
    if(p.chan) m.chan = p.chan;
    return {id:p.id, zh:p.zh, section:(p.dimension||''), translations:m,
      analysis:p.analysis, source:p.source, terms:p.terms};
  }));
  if(alignZh){
    var q = bigrams(alignZh);
    examples = examples.map(function(p){ return {p:p, s:scoreWith(alignZh, q, p.zh, bigrams(p.zh))}; })
      .sort(function(a,b){ return b.s - a.s; })
      .filter(function(x){ return x.s > 0.04; })
      .map(function(x){ return x.p; });
  }
  var html = examples.filter(function(p){ return p.translations; }).map(function(p){
    var trans = Object.keys(p.translations).map(function(id){
      var t = transById[id] || {};
      var full = p.translations[id];
      var ap = alignZh ? alignPassage(alignZh, full, id, true) : {frag:full, full:full, aligned:false};
      var body = ap.aligned ? ap.frag : full;
      var key = p.id + '|' + id;
      mpStore[key] = ap;
      var toggle = ap.aligned ? '<button class="mini-btn" data-mp-expand="'+esc(key)+'">查看全文</button>' : '';
      return '<div class="mp-trans" style="--mtcolor:'+esc(t.color||'#7a6a3a')+'">'
        + '<div class="mp-tname">'+esc(t.translatorZh||t.translator||id)+' '+esc(t.year||'')
        + (ap.aligned?' <span class="tcard-fit">对应片段</span>':'')+'</div>'
        + '<div class="mp-en" data-mp="'+esc(key)+'">'+esc(body||'')+'</div>'
        + toggle + '</div></div>';
    }).join('');
    return '<div class="mp-card"><div class="mp-head"><span class="mp-sec">'+esc(p.id)+' · '+esc(p.section)+'</span>'
      + '<span class="mp-src">'+esc(p.source)+'</span></div>'
      + '<div class="mp-body"><div class="mp-zh">'+esc(p.zh)+'</div>'+trans
      + (p.analysis?'<div class="mp-analysis"><b>评析：</b>'+esc(p.analysis)+'</div>':'')
      + ((p.terms&&p.terms.length)?'<div class="pc-terms">'+p.terms.map(function(t){ return '<span class="pc-term">'+esc(t)+'</span>'; }).join('')+'</div>':'')
      + '</div></div>';
  }).join('');
  box.innerHTML = html || '<div style="color:var(--ink-3);padding:30px;text-align:center">未找到与你的中文对应的对照例证</div>';
  setText('#parallel-count', alignZh ? '已按你的中文对齐显示对应英文片段' : '共 '+(D.multiParallel.length + D.parallel.length)+' 组对照');
  $$('[data-mp-expand]').forEach(function(b){
    b.addEventListener('click', function(){
      var key = b.getAttribute('data-mp-expand');
      var ap = mpStore[key];
      var body = document.querySelector('[data-mp="'+key+'"]');
      if(!ap || !body) return;
      var expanded = body.textContent === ap.full;
      body.textContent = expanded ? ap.frag : ap.full;
      b.textContent = expanded ? '查看全文' : '只看对应片段';
    });
  });
}
if($('#parallel-align')) $('#parallel-align').addEventListener('input', renderParallel);

/* ---------- My work ---------- */
function renderMyWork(){
  var box = $('#mywork-list');
  if(!box) return;
  var w = loadMyWork();
  setText('#badge-mywork', w.length);
  box.innerHTML = w.map(function(x,i){
    var scenario = SCENARIO_LABEL[x.scenario] || x.scenario || '—';
    var trans = (x.trans||[]).map(function(id){ return (transById[id]||{}).translatorZh || id; }).join('、');
    return '<div class="mw-card"><div class="mw-head">'
      + '<span class="tag tag-green">'+esc(scenario)+'</span>'
      + '<span class="mw-time">'+esc(x.time||'')+'</span>'
      + '<button class="mw-del" data-mw-del="'+i+'">删除</button></div>'
      + '<div class="mw-zh">'+esc(x.zh)+'</div>'
      + '<div class="mw-en">'+esc(x.en)+'</div>'
      + '<div class="bi-meta">选用译本：'+esc(trans||'—')+'</div>'
      + '<div class="cc-foot"><button class="cc-use" data-mw-open="'+i+'">载入工作区 →</button></div></div>';
  }).join('') || '<div style="color:var(--ink-3);padding:30px;text-align:center">尚未保存译文。在工作区生成或编辑后点击「保存到我的译文」。</div>';
}
var mwBox = $('#mywork-list');
if(mwBox){
  mwBox.addEventListener('click', function(e){
    var del = findDataButton(e.target,'data-mw-del');
    if(del){
      var w = loadMyWork();
      w.splice(+del.getAttribute('data-mw-del'),1);
      saveMyWork(w); renderMyWork(); updateStats(); return;
    }
    var open = findDataButton(e.target,'data-mw-open');
    if(open){
      var item = loadMyWork()[+open.getAttribute('data-mw-open')];
      if(!item) return;
      input.value = item.zh;
      setOutput(item.en, {label:'载入我的译文', source:item.source||''});
      renderTermHits(detectTerms(item.zh), {label:'已载入 saved work'});
      updateCount(); navigate('translate');
    }
  });
}
if($('#btn-export-json')) $('#btn-export-json').addEventListener('click', function(){
  var w = loadMyWork();
  if(!w.length){ alert('暂无可导出的译文'); return; }
  var blob = new Blob([JSON.stringify(w,null,2)], {type:'application/json;charset=utf-8'});
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = '我的译文.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

/* ---------- Directly extracted IMA translation corpus ---------- */
function renderEnglish(){
  var box = $('#eng-list');
  if(!box) return;
  var kw = $('#eng-search').value.trim();
  var lk = kw.toLowerCase();
  var tf = $('#eng-trans') ? $('#eng-trans').value : '';
  var list = (D.imaExtracts && D.imaExtracts.length) ? D.imaExtracts : D.englishPages.map(function(p){
    return {id:'chan-p'+p.page, trans:'chan', kind:'ocr-page', loc:'PDF p.'+p.page,
      sourceFile:'Chan 1963 · OCR', text:p.text};
  });
  list = list.filter(function(x){
    if(tf && x.trans !== tf) return false;
    if(!kw) return true;
    return String(x.text||'').toLowerCase().indexOf(lk) >= 0
      || String(x.zh||'').indexOf(kw) >= 0
      || String(x.loc||'').toLowerCase().indexOf(lk) >= 0;
  });
  setText('#eng-count', '共 '+list.length+' 条' + (list.length>120?' · 显示前120条':''));
  var shown = list.slice(0,120);
  var kindLabel = {bilingual:'双语对齐', 'ocr-page':'OCR 页', paragraph:'正文段落', page:'OCR 页'};
  var fullStore = {};
  box.innerHTML = shown.map(function(x, i){
    var t = transById[x.trans] || {};
    var zh = x.zh ? '<div class="ima-zh">'+highlight(x.zh, kw)+'</div>' : '';
    var body = kw ? highlight(excerptAround(x.text||'', kw, 420), kw) : highlight(x.text||'', '');
    fullStore[i] = x.text || '';
    return '<div class="eng-card"><div class="eng-head">'
      + '<span class="eng-pg">'+esc(x.loc||'')+'</span>'
      + '<span class="ima-trans">'+esc(t.translatorZh||t.translator||x.trans||'')+'</span>'
      + '<span class="ima-kind">'+esc(kindLabel[x.kind]||x.kind||'提取正文')+'</span>'
      + (kw ? '<button class="mini-btn" data-ima-full="'+i+'">展开全文</button>' : '')
      + '<button class="mini-btn" data-ima-idx="'+i+'">送入工作区</button></div>'
      + zh + '<div class="eng-body" data-ima-body="'+i+'">'+body+'</div>'
      + '<div class="ima-src">'+esc(x.sourceFile||'')+'</div></div>';
  }).join('') || '<div style="color:var(--ink-3);padding:30px;text-align:center">未找到匹配正文。可尝试 conscience、innate knowledge、original substance 等关键词。</div>';
  $$('[data-ima-idx]').forEach(function(b){
    b.addEventListener('click', function(){
      var item = shown[+b.getAttribute('data-ima-idx')];
      if(item && item.text) sendToWorkspace(item.text);
    });
  });
  $$('[data-ima-full]').forEach(function(b){
    b.addEventListener('click', function(){
      var i = b.getAttribute('data-ima-full');
      var bodyEl = document.querySelector('[data-ima-body="'+i+'"]');
      if(!bodyEl) return;
      var full = fullStore[i] || '';
      var expanded = bodyEl.getAttribute('data-full') === '1';
      if(expanded){
        bodyEl.textContent = excerptAround(full, kw, 420);
        bodyEl.setAttribute('data-full','0');
        b.textContent = '展开全文';
      }else{
        bodyEl.textContent = full;
        bodyEl.setAttribute('data-full','1');
        b.textContent = '收起';
      }
    });
  });
}
if($('#eng-search')) $('#eng-search').addEventListener('input', renderEnglish);
if($('#eng-trans')) $('#eng-trans').addEventListener('change', renderEnglish);

/* ---------- Sources ---------- */
function renderSources(){
  var box = $('#source-list');
  if(!box) return;
  var html = Object.keys(D.sources).map(function(id){
    var s = D.sources[id];
    return '<div class="source-card"><div class="sc-id">'+esc(id)+'</div>'
      + '<div class="sc-title">'+esc(s.title||'')+'</div>'
      + '<div class="sc-meta">类型：'+esc(s.type||'')+(s.citation?'<br>出处：'+esc(s.citation):'')+(s.note?'<br>说明：'+esc(s.note):'')+'</div>'
      + (s.file?'<div class="sc-file">'+esc(s.file)+'</div>':'')+'</div>';
  }).join('');
  html += '<div class="section-title" style="margin-top:26px"><span class="bar"></span><h3>译本登记（IMA知识库）</h3></div>';
  html += D.translations.map(function(t){
    return '<div class="source-card"><div class="sc-title">'+esc(t.translatorZh||t.translator)+' · '+esc(t.title)+'</div>'
      + '<div class="sc-meta">'+esc(t.year||'')+' · '+esc(t.nature||'')+'<br>来源：'+esc(t.source||'')+'</div></div>';
  }).join('');
  html += '<div class="section-title" style="margin-top:26px"><span class="bar"></span><h3>其他典籍译本（参考语料）</h3></div>';
  html += D.otherClassics.map(function(x){
    return '<div class="source-card"><div class="sc-title">'+esc(x.classic)+' · '+esc(x.title)+'</div>'
      + '<div class="sc-meta">'+esc(x.translator)+'<br>来源：'+esc(x.source||'')+'<br>'+esc(x.note||'')+'</div></div>';
  }).join('');
  if(D.imaSources && D.imaSources.files && D.imaSources.files.length){
    html += '<div class="section-title" style="margin-top:26px"><span class="bar"></span><h3>IMA 原文清单（52 份 · 正文直接提取）</h3></div>';
    html += D.imaSources.files.map(function(f){
      var full = f.extractStatus === 'full-text';
      return '<div class="source-card"><div class="sc-title">'+esc(f.title)+'</div>'
        + '<div class="sc-meta">'+esc(f.folder||'')+' · '+esc(f.type||'')+'<br>'
        + '提取状态：'+esc(full?'正文已嵌入平台':'文献依据 / 核见例证')
        + (f.trans?' · 译本：'+esc(f.trans):'')
        + '<br>IMA 文件 ID：'+esc(f.mediaId||'')+'</div></div>';
    }).join('');
  }
  box.innerHTML = html;
}

/* ---------- Init ---------- */
updateStats();
renderTransSelect();
renderScenarios();
renderVersions();
updateChapterOptions();
renderCorpus();
renderBilingual();
renderTerms();
renderParallel();
renderMyWork();
renderEnglish();
renderSources();
clearOutput();
updateCount();

})();
