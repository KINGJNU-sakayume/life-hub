/**
 * The recap card (docs/P9_RECAP.md): a count per app and a timeline by day of what read_recap found. Read only: no ticket, no
 * approve or reject. 「7일 / 30일」 and 「새로고침」 call read_recap again from the card; a host that does not allow that keeps
 * the first result.
 */
import { cardDocument } from './shell.js';

const CSS = `.apps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:12px 14px}
.apps b{display:block;font-size:18px;line-height:1.3;font-variant-numeric:tabular-nums}.apps span,.apps small{display:block;font-size:12px;color:var(--mute);overflow-wrap:anywhere}.apps .zero b{color:var(--mute);font-weight:500}
.bar{display:flex;align-items:center;gap:6px}.day{border-top:1px solid var(--rule);padding-top:12px}.day h3{margin:0 0 6px;font-size:13px;font-weight:600;color:var(--ink2)}
.day ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}.day li{display:grid;grid-template-columns:76px minmax(0,1fr);gap:0 10px}.day li>span{font-size:12px;line-height:21px;color:var(--mute);overflow-wrap:anywhere}
.day p{margin:0;overflow-wrap:anywhere}.day p b{font-weight:600}.day p small{display:block;font-size:12px;color:var(--mute)}.c-warn{background:var(--warn);color:var(--warn-ink)}`;

const RECAP_RUNTIME = String.raw`
var R=null, busy=false, all=false, fixed=false, error='', live='', FIRST=30;
var WORD={volume_completed:'완독',progress_checked:'',workout:'',run:'',cardio:'',forecast_created:'새 예측',forecast_revised:'확률 수정',forecast_resolved:'판정',meal:'식사',wish:'먹어보기',memory:'추억',visit:'방문',
  activity_record:'활동',achievement_definition:'새 업적',station_visit:'역 방문',station_draw:'역 뽑기',album_listening:'앨범 감상',mission_confirmed:'미션 확정'};
function seoul(iso){var t=new Date(Date.parse(iso)+324e5);return isNaN(t)?'':(t.getUTCMonth()+1)+'월 '+t.getUTCDate()+'일 '+('0'+t.getUTCHours()).slice(-2)+':'+('0'+t.getUTCMinutes()).slice(-2);}
function dayName(d){var t=new Date(d+'T00:00:00Z');return (t.getUTCMonth()+1)+'월 '+t.getUTCDate()+'일 '+'일월화수목금토'.charAt(t.getUTCDay())+'요일'+(d===R.period.to?' · 오늘':'');}
function appName(id){var a=R.apps.filter(function(x){return x.id===id;})[0];return a?a.app:id;}
function apps(){var on=R.apps.filter(function(a){return a.count;});
  return on.length?'<ul class="apps">'+on.map(function(a){return '<li><span>'+esc(a.app)+'</span><b>'+a.count+'건</b>'+(a.source==='sync'&&a.sent_at?'<small>'+esc(seoul(a.sent_at).replace(/(\d+)월 (\d+)일/,'$1.$2.'))+' 전송</small>':'')+'</li>';}).join('')+'</ul>':'<p class="meta">이 기간에 찾은 기록이 없어요.</p>';}
function days(){var left=all?Infinity:FIRST;
  return R.days.map(function(d){if(left<=0)return '';var some=d.items.slice(0,left);left-=some.length;
    return '<section class="day"><h3>'+esc(dayName(d.date))+'</h3><ul>'+some.map(function(i){var sub=[WORD[i.kind]||'',i.detail||''].filter(Boolean).join(' · ');
      return '<li><span>'+esc(appName(i.app))+'</span><p><b>'+esc(i.title)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</p></li>';}).join('')+'</ul></section>';}).join('');}
function limits(){var say=[],none=R.apps.filter(function(a){return a.source==='sync'&&!a.sent_at;}).map(function(a){return a.app;}),inbox=R.apps.filter(function(a){return a.source==='inbox';}).map(function(a){return a.app;});
  if(R.truncated)say.push('최근 200건까지만 보여요. 건수는 전체예요.');
  if(R.unavailable.length)say.push(R.unavailable.map(function(a){return a.app;}).join(', ')+' 기록은 읽기 권한이 없어 빠졌어요.');
  if(none.length)say.push(none.join(', ')+'에서는 아직 받은 기록이 없어요.');
  say.push(inbox.join(', ')+'은 Life Hub를 거쳐 저장한 기록만 보여요.');
  return say.map(function(t){return '<p class="line">'+esc(t)+'</p>';}).join('');}
function render(){
  if(!R){root.innerHTML=error?'<div class="card">'+co('err',esc(error),'alert')+'</div>':'<div class="card" aria-busy="true"><p class="meta">최근 기록을 불러오는 중…</p></div>';return;}
  var n=R.days.reduce(function(s,d){return s+d.items.length;},0),dis=busy?' disabled':'';
  root.innerHTML='<section class="card" aria-label="최근 기록"'+(busy?' aria-busy="true"':'')+'><div class="head"><span class="eyebrow">최근 기록 <span class="app">· '+esc(H.date(R.period.from)+' – '+H.date(R.period.to).replace(' (오늘)',''))+'</span></span>'+(fixed?'':'<div class="bar" role="group" aria-label="기간">'+
      [7,30].map(function(d){return bt('chip','days',d+'일',' data-k="'+d+'" aria-pressed="'+(R.period.days===d)+'"'+dis);}).join('')+'</div>')+'</div>'+
    (error?co('err',esc(error),'alert'):'')+apps()+days()+(!all&&n>FIRST?bt('link','more','나머지 '+(n-FIRST)+'건 보기'):'')+limits()+
    '<div class="foot"><p class="fl">'+esc(seoul(R.generated_at))+' 기준</p>'+(fixed?'':bt('link','again',busy?'불러오는 중…':'새로고침',dis))+'</div></section><p class="sr" role="status" aria-live="polite">'+esc(live)+'</p>';}
function load(days,act){if(busy)return;busy=true;error=live='';render();
  request('tools/call',{name:'read_recap',arguments:{days:days}}).then(function(r){busy=false;var s=r&&!r.isError&&r.structuredContent;
    if(s&&s.recap){R=s.recap;all=false;live=days+'일 기록을 불러왔어요.';}else error='불러오지 못했어요. 조금 뒤에 다시 시도해 주세요.';render();back(act,days);},
    function(e){busy=false;
      // This host does not let a card read: keep what the conversation brought.
      if(e&&e.code===-32601){fixed=true;error='여기서는 다시 불러올 수 없어요. 대화에서 다시 물어봐 주세요.';}else error='연결을 확인하고 다시 시도해 주세요.';
      render();back(act,days);});}
function back(act,days){var b=root.querySelector('[data-act="'+act+'"]'+(act==='days'?'[data-k="'+days+'"]':''));if(b)b.focus();}
root.addEventListener('click',function(e){var b=e.target.closest('[data-act]');if(!b||!R)return;var a=b.dataset.act;
  if(a==='days'){if(Number(b.dataset.k)!==R.period.days)load(Number(b.dataset.k),a);}
  else if(a==='again')load(R.period.days,a);
  else if(a==='more'){all=true;render();var h=root.querySelectorAll('.day');if(h.length){h[h.length-1].tabIndex=-1;h[h.length-1].focus({preventScroll:true});}}
});
function onToolResult(p){var s=(p&&p.structuredContent)||{};if(s.recap)R=s.recap;else if(!R)error='최근 기록을 불러오지 못했어요.';render();}
`;

export const RECAP_CARD_URI = 'ui://life-hub/card-recap.html';
export const RECAP_CARD_HTML = cardDocument('Life Hub · 최근 기록', '', CSS, RECAP_RUNTIME);
