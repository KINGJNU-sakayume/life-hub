/**
 * Shared Life Hub card shell for MCP Apps (ui:// resources, text/html;profile=mcp-app).
 *
 * One look for every destination: eyebrow + status pill, a destination body, and a footer whose only
 * buttons are 「수정」 and 「승인」 (거절 and app links are text links). Values are plain text until the
 * owner opens 「수정」; choice chips toggle off when tapped again (= 선택 안 함).
 *
 * No network access, no external assets (CSP: nothing declared). The page talks to the host only through
 * the MCP Apps postMessage bridge: ui/initialize → ui/notifications/initialized, tool-input/tool-result
 * notifications, tools/call for the app-only card_* tools, ui/open-link, size-changed.
 * The approval ticket arrives in the tool result `_meta` and is only sent back to card_* tools.
 */

const CSS = `
:root{color-scheme:light dark;--bg:transparent;--card:#fff;--line:#e3e3e0;--rule:#ededea;--ink:#17181a;--ink2:#2b2d31;--mute:#5f6368;--soft:#f7f7f5;
--pri:#2448d8;--pri-ink:#fff;--chip-on:#17181a;--chip-on-ink:#fff;--wait:#f1f1ef;--wait-ink:#45484d;--edit:#eef1fd;--edit-ink:#2141c4;
--ok:#e7f4ec;--ok-ink:#1b6b45;--done:#1b6b45;--done-ink:#fff;--warn:#fdf1dc;--warn-ink:#7a4700;--err:#fcedec;--err-ink:#8c1d18;--info:#f1f3fa;--info-ink:#26304f;--field:#cfcfcb}
:root[data-theme=dark]{--card:#1c1d20;--line:#2e3035;--rule:#2e3035;--ink:#ececec;--ink2:#d9dadc;--mute:#a3a6ab;--soft:#25272b;--pri:#8fa6ff;--pri-ink:#0e1433;
--chip-on:#ececec;--chip-on-ink:#17181a;--wait:#2a2c31;--wait-ink:#d0d2d6;--edit:#232a47;--edit-ink:#b9c6ff;--ok:#17352a;--ok-ink:#8fd9b4;--done:#8fd9b4;--done-ink:#0f241b;
--warn:#3a2c12;--warn-ink:#f2c879;--err:#3d1f1d;--err-ink:#f2a49b;--info:#22283a;--info-ink:#c7d0ee;--field:#43464c}
*{box-sizing:border-box}
html,body{margin:0;background:transparent}
body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR","Malgun Gothic",system-ui,sans-serif;color:var(--ink)}
.card{max-width:560px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px 12px;display:flex;flex-direction:column;gap:14px}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.eyebrow{font-size:12px;font-weight:600;color:var(--ink2)}.app{color:var(--mute);font-weight:500}
.pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
.pill:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.p-wait{background:var(--wait);color:var(--wait-ink)}.p-edit{background:var(--edit);color:var(--edit-ink)}.p-ok{background:var(--ok);color:var(--ok-ink)}
.p-done{background:var(--done);color:var(--done-ink)}.p-warn{background:var(--warn);color:var(--warn-ink)}.p-off{background:var(--wait);color:var(--mute)}.p-err{background:var(--err);color:var(--err-ink)}
h2{margin:0;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:-.01em;word-break:keep-all;overflow-wrap:anywhere}
.off h2{color:var(--mute);text-decoration:line-through;text-decoration-thickness:1px}
.meta{margin:4px 0 0;font-size:13px;color:var(--mute)}
dl{margin:0;display:grid;grid-template-columns:76px minmax(0,1fr);row-gap:6px;font-size:14px}dt{color:var(--mute)}dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.sub{font-weight:400;color:var(--mute)}
.note{margin:0;padding:10px 12px;background:var(--soft);border-radius:10px;color:var(--ink2);white-space:pre-wrap;overflow-wrap:anywhere}
.callout{margin:0;padding:10px 12px;border-radius:10px;font-size:13px}.c-info{background:var(--info);color:var(--info-ink)}.c-err{background:var(--err);color:var(--err-ink)}
.foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-top:1px solid var(--rule);padding-top:10px}
.fl{margin:0;flex:1 1 200px;font-size:13px;color:var(--mute)}.grow{flex:1}
.line{margin:0;font-size:13px;color:var(--mute)}.line .link{min-height:0;padding:0;font-size:13px}
button{font:inherit}
.btn{min-height:44px;padding:0 18px;border-radius:10px;font-size:14px;font-weight:600;border:1px solid var(--field);background:var(--card);color:var(--ink);cursor:pointer}
.pri{background:var(--pri);border-color:var(--pri);color:var(--pri-ink)}.danger{background:#b3261e;border-color:#b3261e;color:#fff}
.btn:disabled{opacity:.6;cursor:progress}
.link{min-height:44px;padding:0 4px;border:0;background:none;font-size:14px;color:var(--mute);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.fl .link{min-height:0;padding:0;font-size:13px}
:focus-visible{outline:2px solid var(--pri);outline-offset:2px}
.field{display:flex;flex-direction:column;gap:6px}.lbl{font-size:12px;font-weight:600;color:var(--ink2)}.opt{font-weight:500;color:var(--mute)}
#ef{display:flex;flex-direction:column;gap:14px}
.two,.three{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.three{grid-template-columns:2fr 1fr 1fr}
input,textarea{min-height:44px;width:100%;border:1px solid var(--field);border-radius:10px;padding:0 12px;font:inherit;font-size:15px;color:var(--ink);background:var(--card)}
textarea{min-height:76px;padding:10px 12px;resize:vertical}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{min-height:40px;padding:0 14px;border-radius:999px;border:1px solid var(--field);background:var(--card);color:var(--ink2);cursor:pointer}
.chip[aria-pressed=true]{border-color:var(--chip-on);background:var(--chip-on);color:var(--chip-on-ink);font-weight:600}
.pick{display:flex;flex-direction:column;gap:8px}.pick .sel{margin:0;font-size:13px;color:var(--mute)}.pick .sel b{color:var(--ink)}
.plist{display:flex;flex-wrap:wrap;gap:6px;max-height:176px;overflow:auto}
.confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;background:var(--err);border-radius:10px}
.confirm p{margin:0;flex:1 1 180px;font-weight:600;color:var(--err-ink)}
.sr{position:absolute;top:0;left:0;margin:0;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:360px){.two{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

/* Every page: the host bridge, the helpers a body gets (H), choice chips and reading a form. The page defines render() and onToolResult(params). */
const CORE = String.raw`
var root=document.getElementById('root');
var seq=0, waiting={};
function post(m){window.parent.postMessage(m,'*');}
function request(method,params){return new Promise(function(ok,no){var id=++seq;waiting[id]={ok:ok,no:no};post({jsonrpc:'2.0',id:id,method:method,params:params});});}
function notify(method,params){post({jsonrpc:'2.0',method:method,params:params});}
var esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var H={esc:esc,
  date:function(d){if(!/^\d{4}-\d{2}-\d{2}$/.test(d||''))return '';var p=d.split('-'),t=new Date(),today=t.getFullYear()+'-'+('0'+(t.getMonth()+1)).slice(-2)+'-'+('0'+t.getDate()).slice(-2);
    return (Number(p[0])!==t.getFullYear()?p[0]+'년 ':'')+Number(p[1])+'월 '+Number(p[2])+'일'+(d===today?' (오늘)':'');},
  isDate:function(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v||''))return false;var t=new Date(v+'T00:00:00Z');return !isNaN(t)&&t.toISOString().slice(0,10)===v;},
  facts:function(rows){rows=rows.filter(function(r){return r[1];});return rows.length?'<dl>'+rows.map(function(r){return '<dt>'+esc(r[0])+'</dt><dd>'+esc(r[1])+'</dd>';}).join('')+'</dl>':'';},
  note:function(t){return t?'<p class="note">'+esc(t)+'</p>':'';},
  input:function(name,label,value,o){o=o||{};var id='f-'+name;return '<div class="field"><label class="lbl" for="'+id+'">'+esc(label)+(o.optional?' <span class="opt">선택</span>':'')+'</label>'+
    (o.area?'<textarea id="'+id+'" name="'+name+'" maxlength="'+(o.max||1000)+'">'+esc(value)+'</textarea>':
    '<input id="'+id+'" name="'+name+'" type="'+(o.type||'text')+'" value="'+esc(value)+'" maxlength="'+(o.max||200)+'"'+(o.optional?'':' required')+'>')+'</div>';},
  chips:function(name,label,options,value,o){o=o||{};var on=function(v){return o.multi?(value||[]).indexOf(v)>=0:v===value;};
    return '<div class="field"><span class="lbl" id="l-'+name+'">'+esc(label)+(o.required?'':' <span class="opt">선택</span>')+'</span><div class="chips" role="group" aria-labelledby="l-'+name+'" data-chips="'+name+'"'+(o.required?' data-required="1"':'')+(o.multi?' data-multi="'+o.multi+'"':'')+'>'+
    options.map(function(x){return '<button type="button" class="chip" data-value="'+esc(x[0])+'" aria-pressed="'+on(x[0])+'">'+esc(x[1])+'</button>';}).join('')+'</div></div>';}
};
function bt(cls,act,txt,x){return '<button type="button" class="'+cls+'" data-act="'+act+'"'+(x||'')+'>'+txt+'</button>';}
function co(cls,t,r){return '<p class="callout c-'+cls+'" role="'+r+'">'+t+'</p>';}
// Keep the live form (including bound pickers and chip selections) on local validation errors.
function showEditError(form,message,field){
  var alert=root.querySelector('#edit-error');
  if(!alert){
    alert=document.createElement('p');alert.id='edit-error';alert.className='callout c-err';
    alert.setAttribute('role','alert');alert.tabIndex=-1;form.after(alert);
  }
  alert.textContent=message;
  form.querySelectorAll('[aria-describedby="edit-error"]').forEach(function(x){x.removeAttribute('aria-invalid');x.removeAttribute('aria-describedby');});
  var el=field&&form.querySelector('[name="'+field+'"]:not([type=hidden]),[data-chips="'+field+'"]');
  if(!el){alert.focus();return;}
  if(el.matches('input,textarea'))el.setAttribute('aria-invalid','true');
  el.setAttribute('aria-describedby',alert.id);
  (el.dataset.chips?el.querySelector('.chip'):el).focus();
}
// A tap on a choice chip: one of a group, or several up to its limit; tapping again clears it.
function chipTap(e){
  var chip=e.target.closest('.chip');
  if(chip){var g=chip.parentNode,on=chip.getAttribute('aria-pressed')==='true';
    if(g.dataset.multi){if(on||g.querySelectorAll('[aria-pressed=true]').length<Number(g.dataset.multi))chip.setAttribute('aria-pressed',String(!on));return true;}
    if(on&&g.dataset.required)return true;
    g.querySelectorAll('.chip').forEach(function(x){x.setAttribute('aria-pressed','false');});if(!on)chip.setAttribute('aria-pressed','true');return true;}
  return false;}
// What the owner typed, as the body reads it; or null after showing what to fix.
function formPayload(f,B,card){var v={};
  // A half-typed date or number reads as empty: say so instead of dropping it.
  var half=[].filter.call(f.elements,function(x){return x.name&&x.validity&&x.validity.badInput;})[0];
  f.querySelectorAll('input[name],textarea[name]').forEach(function(x){v[x.name]=x.value.trim();});
  f.querySelectorAll('[data-chips]').forEach(function(g){var on=g.querySelectorAll('[aria-pressed=true]');
    v[g.dataset.chips]=g.dataset.multi?[].map.call(on,function(x){return x.dataset.value;}):(on[0]?on[0].dataset.value:'');});
  var p=half?{error:half.type==='date'?'날짜를 확인해 주세요.':'숫자를 확인해 주세요.',field:half.name}:B.read(v,card,H);
  if(typeof p==='string')p={error:p};
  if(typeof p.error==='string'){showEditError(f,p.error,p.field);return null;}
  return p;}
var ready=false, queued=null;
function answer(id,result,error){post(error?{jsonrpc:'2.0',id:id,error:error}:{jsonrpc:'2.0',id:id,result:result});}
`;

/* Last on every page: messages from the host, then the handshake. */
const START = String.raw`
window.addEventListener('message',function(e){
  if(e.source!==window.parent)return;var m=e.data;if(!m||m.jsonrpc!=='2.0')return;
  // A response to one of our requests.
  if(m.method===undefined){if(m.id!=null&&waiting[m.id]){var w=waiting[m.id];delete waiting[m.id];m.error?w.no(m.error):w.ok(m.result);}return;}
  // A request from the host: always answer (hosts check liveness with ping).
  if(m.id!=null){
    if(m.method==='ping'||m.method==='ui/resource-teardown')answer(m.id,{});
    else answer(m.id,null,{code:-32601,message:'Method not found'});
    return;}
  // Notifications.
  if(m.method==='ui/notifications/tool-result'){if(ready)onToolResult(m.params);else queued=m.params;}
  else if(m.method==='ui/notifications/host-context-changed'&&m.params)theme(m.params.theme);
});
function theme(t){if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;}
if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)theme('dark');
function size(){var r=document.documentElement.getBoundingClientRect();notify('ui/notifications/size-changed',{width:Math.ceil(r.width),height:Math.ceil(r.height)});}
render();
// Handshake exactly like the MCP Apps SDK: ui/initialize → ui/notifications/initialized, and only then
// size updates and tool calls. Retry if the first request got lost while the host's sandbox was starting.
var attempts=0;
function connect(){
  attempts++;var done=false;
  request('ui/initialize',{appInfo:{name:'life-hub-card',version:'1.1.0'},appCapabilities:{availableDisplayModes:['inline']},protocolVersion:'2026-01-26'}).then(function(r){
    if(ready)return;ready=done=true;
    theme(r&&r.hostContext&&r.hostContext.theme);
    post({jsonrpc:'2.0',method:'ui/notifications/initialized'});
    size();if(window.ResizeObserver)new ResizeObserver(size).observe(document.body);
    if(queued){var q=queued;queued=null;onToolResult(q);}
  },function(){});
  setTimeout(function(){if(!done&&!ready&&attempts<3)connect();},2000);
}
connect();
`;

/*
 * Runs inside the card iframe. `B` is the destination body: { view(c, h), edit(c, h), read(values, c, h) → payload | error text |
 * { error, field } } (`field`: the input or chip group to mark and focus)
 * and optionally bind(form, c, h) (wire dynamic parts of the edit form, e.g. a picker) and preApprove(c, h) → null |
 * { message, later } (something the app would still ask: offer 「수정」 or approve with a last check in the app).
 * Also optional: noEdit / approveLabel (a body without 「수정」, e.g. the roulette), foot(c, h) → footer HTML or null,
 * askText: the question before rejecting, cardOnly: what to say instead of 「앱에서 검토」 when the card cannot approve (an app without a review screen),
 * mount(root, c, h) after each view render (animations), afterApprove(c, open) once an approval went through,
 * act(name, button, c, x) for the body's own buttons: x.mode('item') edits inside the view, x.save(payload, live) stores an
 * edit (when that fails the item stays open, with what the owner typed), x.error(element, message). The body sees h.mode, h.busy, h.can (the owner may still decide here) and h.thumbs.
 */
const CARD_RUNTIME = String.raw`
var B=window.LH_BODY;
H.appLink=function(t,path){return appLink(t,path);};
var S={card:null,ticket:null,mode:'view',busy:false,error:null,live:''};
var PILL={pending:['검토 대기','p-wait'],edited:['수정함','p-edit'],editing:['수정 중','p-edit'],busy:['처리 중…','p-edit'],approved:['승인됨','p-ok'],review:['확인 필요','p-warn'],
  confirmed:['저장됨','p-done'],rejected:['거절됨','p-off'],error:['다시 확인','p-err'],drawn:['오늘의 미션','p-ok']};
function pill(){var c=S.card;if(S.error)return PILL.error;if(S.busy)return PILL.busy;if(S.mode==='edit'||S.mode==='item')return PILL.editing;
  if(c.status==='pending')return c.revision>0?PILL.edited:PILL.pending;if(c.status==='approved')return c.needs_app_review?PILL.review:PILL.approved;return PILL[c.status]||PILL.pending;}
function fl(t){return '<div class="foot"><p class="fl">'+t+'</p></div>';}
function appLink(text,path){return S.card.app_url?bt('link','open',esc(text||S.card.app+' 열기'),path?' data-path="'+esc(path)+'"':''):'';}
var GROW='<span class="grow"></span>';
function footer(){var c=S.card,a=esc(c.app),dis=S.busy?' disabled':'';
  if(S.mode==='edit')return '<div class="foot">'+bt('link','cancel','취소')+GROW+bt('btn pri','save','변경 반영',dis)+'</div>';
  if(S.mode==='pre')return '<div class="foot">'+bt('link','cancel','취소')+bt('link','later',esc(S.pre.later))+GROW+bt('btn pri','edit','수정')+'</div>';
  if(S.mode==='confirm')return '<div class="confirm" role="alertdialog" aria-label="거절 확인"><p>'+(B.askText||'거절할까요? '+a+'에 저장되지 않아요.')+'</p>'+bt('link','cancel','취소')+bt('btn danger','reject','거절하기')+'</div>';
  if(B.foot){var own=B.foot(c,H);if(own!=null)return own;}
  if(c.status==='approved')return fl((c.needs_app_review?'승인했어요. '+a+'를 열면 한 번 더 확인해요. ':'승인했어요. 다음에 '+a+'를 열면 저장을 시도해요. ')+appLink());
  if(c.status==='confirmed')return fl(a+'에 저장했어요.');
  if(c.status==='rejected')return fl(a+'에 저장되지 않아요.');
  if(S.error==='expired'||!S.ticket||c.approve==='scope'){if(B.cardOnly)return fl(esc(B.cardOnly));return fl('지금은 '+appLink(a+'에서 검토')+'할 수 있어요.');}
  if(S.error==='conflict')return '<div class="foot">'+GROW+bt('btn','refresh','새로 고침')+'</div>';
  var opt=function(v){return typeof v==='function'?v(c):v;},edit=opt(B.noEdit)?'':bt('btn','edit','수정',dis);
  var right=c.approve==='ok'?edit+bt('btn pri','approve',S.busy?'처리 중…':(opt(B.approveLabel)||'승인'),dis):edit;
  return (c.approve==='ok'?'':'<p class="line">승인은 앱에서 해요. '+appLink()+'</p>')+'<div class="foot">'+bt('link','ask','거절',dis)+GROW+right+'</div>';}
function callout(){var c=S.card;
  if(S.error)return co('err',S.error==='expired'?'이 카드는 만료됐어요.':S.error==='conflict'?'다른 곳에서 먼저 바뀌었어요. 새로 고친 뒤 다시 확인해 주세요.':esc(S.error),'alert');
  if(S.mode==='pre')return co('info',esc(S.pre.message),'status');
  if(c.status==='pending'&&c.approve==='scope')return co('info','여기서 승인하려면 Life Hub를 다시 연결하고 「카드에서 승인도 허용」을 켜 주세요.','note');
  return '';}
function render(){
  if(!S.card){root.innerHTML='<div class="card" aria-busy="true"><p class="meta">카드를 불러오는 중…</p></div>';return;}
  var c=S.card,p=pill();H.mode=S.mode;H.busy=S.busy;H.can=!!S.ticket&&c.approve==='ok'&&c.status==='pending'&&S.error!=='expired'&&S.error!=='conflict';
  root.innerHTML='<section class="card'+(c.status==='rejected'?' off':'')+'" aria-label="'+esc(c.label)+' 후보"><div class="head"><span class="eyebrow">'+esc(c.label)+' <span class="app">· '+esc(c.app)+'</span></span><span class="pill '+p[1]+'">'+p[0]+'</span></div>'+
    (S.mode==='edit'?'<form id="ef" novalidate>'+B.edit(c,H)+'</form>':B.view(c,H))+callout()+footer()+'</section><p class="sr" role="status" aria-live="polite">'+esc(S.live)+'</p>';
  if(S.mode==='edit'&&B.bind)B.bind(root.querySelector('#ef'),c,H);
  else if(B.mount)B.mount(root,c,H);
}
function take(result){
  if(!result)return;
  var sc=result.structuredContent||{}, m=(result._meta||{})['life-hub/card'];
  if(m&&typeof m.ticket==='string')S.ticket=m.ticket;
  if(m&&m.thumbs)H.thumbs=m.thumbs;
  if(result.isError){S.error=sc.error==='expired'||sc.error==='conflict'?sc.error:((result.content&&result.content[0]&&result.content[0].text)||'처리하지 못했어요.');return;}
  if(sc.card){S.card=sc.card;S.error=null;}
}
function go(m){S.mode=m;S.error=null;render();}
function act(name,args,live){
  if(S.busy)return;S.busy=true;S.error=null;render();
  args.candidate_id=S.card.candidate_id;args.ticket=S.ticket;
  request('tools/call',{name:name,arguments:args}).then(function(r){S.busy=false;take(r);if(!S.error||S.mode!=='item')S.mode='view';
    if(S.error==='conflict'&&(name==='card_approve'||name==='card_reject')){settle(name,live);return;}
    finish(name,live);},
    function(e){S.busy=false;S.error=(e&&e.message)||'연결을 확인해 주세요.';render();});
}
function finish(name,live){S.live=S.error?'':live;render();
  if(name==='card_approve'&&!S.error&&B.afterApprove)B.afterApprove(S.card,function(path){if(S.card.app_url)request('ui/open-link',{url:S.card.app_url+(path||'')}).catch(function(){});});}
// A 409 on approve/reject often only means the same decision already went through (a repeated request, a second open copy
// of this card). Load the current state: if it is what the owner asked for, show it as done; otherwise say what changed.
function settle(name,live){var want=name==='card_approve'?'approved':'rejected';S.busy=true;S.error=null;render();
  request('tools/call',{name:'card_refresh',arguments:{candidate_id:S.card.candidate_id,ticket:S.ticket}}).then(function(r){S.busy=false;take(r);
    if(!S.error){if(S.card.status===want||S.card.status==='confirmed'){finish(name,live);return;}S.error='다른 곳에서 먼저 바뀌었어요. 최신 내용으로 바꿨으니 다시 확인해 주세요.';}
    S.live='';render();},
    function(){S.busy=false;S.error='conflict';S.live='';render();});}
root.addEventListener('click',function(e){
  if(chipTap(e))return;
  var b=e.target.closest('[data-act]');if(!b)return;var a=b.dataset.act;
  if(a==='edit'){S.mode='edit';render();var f=root.querySelector('input,textarea');if(f)f.focus();}
  else if(a==='cancel')go('view');
  else if(a==='ask'){S.mode='confirm';render();}
  else if(a==='reject')act('card_reject',{},'거절했어요.');
  else if(a==='approve'){var pre=B.preApprove&&B.preApprove(S.card,H);if(pre){S.mode='pre';S.pre=pre;render();return;}act('card_approve',{revision:S.card.revision},'승인했어요.');}
  else if(a==='later')act('card_approve',{revision:S.card.revision,app_review:true},'승인했어요. 앱에서 한 번 더 확인해요.');
  else if(a==='refresh')act('card_refresh',{},'최신 내용을 불러왔어요.');
  else if(a==='open'&&S.card.app_url)request('ui/open-link',{url:S.card.app_url+(b.dataset.path||'')}).catch(function(){});
  else if(a==='save'){var payload=formPayload(root.querySelector('#ef'),B,S.card);if(payload){S.mode='view';act('card_edit',{revision:S.card.revision,payload:payload},'수정했어요.');}}
  else if(B.act)B.act(a,b,S.card,{mode:go,save:function(p,l){act('card_edit',{revision:S.card.revision,payload:p},l);},error:showEditError});
});
function onToolResult(params){take(params);render();
  // A card re-drawn from conversation history shows the proposal-time state; load the current one quietly.
  if(S.ticket&&S.card&&!S.synced){var original=S.card;S.synced=true;request('tools/call',{name:'card_refresh',arguments:{candidate_id:S.card.candidate_id,ticket:S.ticket}}).then(function(r){
    if(S.card!==original||S.mode!=='view'||S.busy)return;
    if(r&&!r.isError){take(r);render();}else if(r&&r.structuredContent&&r.structuredContent.error==='expired'){S.error='expired';render();}},function(){});}}
`;

/** Leading indentation and comment-only lines are dropped (the scripts have no multi-line string literals). */
const compact = (code) => code.replace(/\n\s*\/\/[^\n]*/g, '').replace(/\n\s+/g, '\n')
  // A line ending (or the next one starting) with a continuation character cannot rely on ASI: join them.
  .replace(/([{;,(+:?&|=])\n/g, '$1').replace(/\n([})\]+,.?:])/g, '$1');

/**
 * A complete card document: shared shell + one destination body script (+ optional body styles). `runtime` is the script that
 * drives the body: one candidate (the default), or another page's own (batch.js, recap.js).
 */
export function cardDocument(title, bodyScript, bodyCss = '', runtime = CARD_RUNTIME) {
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${title}</title><style>${(CSS + bodyCss).replace(/\n/g, '')}</style></head><body><div id="root"></div>` +
    `<script>${compact(bodyScript)}</script><script>(function(){${compact(CORE + runtime + START)}})();</script></body></html>`;
}

/** Resource `_meta.ui`: no external domains at all; the host draws no extra border (the card has its own). */
export const CARD_RESOURCE_META = Object.freeze({ ui: Object.freeze({ csp: Object.freeze({ connectDomains: [], resourceDomains: [] }), prefersBorder: false }) });
export const CARD_MIME = 'text/html;profile=mcp-app';
