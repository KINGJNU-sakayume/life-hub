/**
 * Batch card: many proposals of one conversation (`propose_batch`) reviewed in one list. Every entry is an ordinary candidate with
 * its own ticket, revision and card_* calls, so approving here is exactly what each single card does, one after another:
 * an entry that fails stays open with its reason while the others are done, and only it is tried again.
 *
 * 「빼기」 only marks an entry in this card. Approving rejects the marked ones (the button says so), and with everything
 * taken out the only button left is 「전체 거절」. The list and its buttons come from list.js, the forms from the apps' own cards.
 */
import { cardDocument } from './shell.js';
import { LIST_CSS, LIST_SCRIPT } from './list.js';
import { LETTERBOOKXD_CARD_BODY } from './letterbookxd.js';
import { ANIMAN_CARD_BODY } from './animan.js';

const CSS = LIST_CSS + `.it form{display:flex;flex-direction:column;gap:14px;margin-top:4px}.r{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.st{flex:none;font-size:12px;font-weight:600;color:var(--mute)}.st.ok{color:var(--ok-ink)}.st.bad,.it p.bad{color:var(--err-ink)}.it p.m{font-size:13px;color:var(--mute)}.it p.callout{margin-top:10px;color:var(--err-ink)}.it p.w{font-size:13px;color:var(--warn-ink)}`;

const BODIES = LIST_SCRIPT + LETTERBOOKXD_CARD_BODY + 'window.LH_BODIES={letterbookxd:window.LH_BODY};\n' + ANIMAN_CARD_BODY + 'window.LH_BODIES.animan=window.LH_BODY;\n';

const BATCH_RUNTIME = String.raw`
var L=null, refs={}, mode='view', at=-1, prog='', live='', synced=false;
H.appLink=function(){return '';};
var body=function(it){return window.LH_BODIES[it.card.destination];};
// The owner may still decide this entry here.
var open=function(it){return !!it.card&&it.card.status==='pending'&&it.card.approve==='ok'&&!!it.ticket&&!it.dead;};
var opens=function(){return L.filter(open);};
function counts(){var o=opens(),out=o.filter(function(i){return i.out;}).length;return {yes:o.length-out,no:out,bad:o.filter(function(i){return i.err;}).length};}
function status(it){var c=it.card;
  if(it.busy)return ['처리 중…',''];if(it.err)return ['실패','bad'];
  if(c.status==='approved')return [c.needs_app_review?'승인됨 · 앱에서 확인':'승인됨','ok'];
  if(c.status==='confirmed')return ['저장됨','ok'];if(c.status==='rejected')return ['거절됨',''];
  return [it.out?'뺐어요':'',''];}
function row(it,k){
  if(!it.card)return '<li class="it out"><div><div class="r"><b>'+esc(it.title||'이름 없음')+'</b><span class="st bad">제안 못 함</span></div><p class="m">'+esc(it.why)+'</p></div></li>';
  var c=it.card,s,st=status(it),x='';H.can=open(it);H.mode=mode;H.busy=it.busy;
  c.refs=refs[c.destination];s=body(it).row(c,H);
  if(mode==='item'&&k===at)x='<form id="ef" novalidate>'+body(it).edit(c,H)+'<div class="tb">'+bt('btn','cancel','취소')+bt('btn pri','save','변경 반영')+'</div></form>';
  else x='<p class="m">'+esc(s.meta)+'</p>'+(c.status==='pending'&&!it.out&&c.refs&&s.warn?'<p class="w">'+esc(s.warn)+' · 승인하면 앱에서 확인해요</p>':'')+
    (it.err?'<p class="bad">'+esc(it.err)+'</p>':'')+LH_LIST.tools(H,k,it.out,s.title);
  return '<li class="it'+(it.out||c.status==='rejected'?' out':'')+'" data-li="'+k+'"><div><div class="r"><b>'+esc(s.title)+'</b><span class="st '+st[1]+'">'+st[0]+'</span></div>'+x+'</div></li>';}
function apps(){var out=[];L.forEach(function(i){if(i.card&&!out.some(function(a){return a.app===i.card.app;}))out.push(i.card);});return out;}
function foot(){var n=counts(),all=n.yes+n.no;
  if(mode==='item')return '';
  if(mode==='confirm')return '<div class="confirm" role="alertdialog" aria-label="전체 거절 확인"><p>'+all+'건을 모두 거절할까요? 앱에 저장되지 않아요.</p>'+bt('link','cancel','취소')+bt('btn danger','reject','모두 거절하기')+'</div>';
  if(mode==='work'){H.busy=true;return LH_LIST.foot(H,'승인');}
  H.busy=false;
  if(all)return LH_LIST.foot(H,!n.yes?'':(n.bad?'남은 '+n.yes+'건 다시 승인':n.yes+'건 승인')+(n.no?' · '+n.no+'건 거절':''));
  var links=apps().filter(function(c){return c.app_url;}).map(function(c){return bt('link','open',esc(c.app)+' 열기',' data-k="'+esc(c.destination)+'"');}).join(' ');
  var has=function(s){return L.filter(function(i){return i.card&&i.card.status===s;}).length;},say=[];
  if(has('approved'))say.push(has('approved')+'건 승인');if(has('rejected'))say.push(has('rejected')+'건 거절');if(has('confirmed'))say.push(has('confirmed')+'건 저장됨');
  var wait=L.some(function(i){return i.card&&i.card.status==='pending';});
  return '<div class="foot"><p class="fl">'+(wait?'남은 제안은 지금 앱에서 검토할 수 있어요. ':say.join(', ')+(has('approved')?'. 승인한 기록은 다음에 앱을 열면 저장을 시도해요. ':'. '))+links+'</p></div>';}
function pill(){var n=counts();
  if(mode==='work')return ['처리 중 '+prog,'p-edit'];if(mode==='item')return ['수정 중','p-edit'];if(n.bad)return [n.bad+'건 실패','p-err'];
  if(L.some(function(i){return i.card&&i.card.status==='pending';}))return ['검토 대기','p-wait'];
  return L.some(function(i){return i.card&&(i.card.status==='approved'||i.card.status==='confirmed');})?['승인됨','p-ok']:['거절됨','p-off'];}
function render(){
  if(!L){root.innerHTML='<div class="card" aria-busy="true"><p class="meta">카드를 불러오는 중…</p></div>';return;}
  var p=pill(),scope=L.some(function(i){return i.card&&i.card.status==='pending'&&i.card.approve==='scope';});
  var sum=apps().map(function(c){return c.app+' '+L.filter(function(i){return i.card&&i.card.app===c.app;}).length+'건';}).join(' · ');
  root.innerHTML='<section class="card" aria-label="한꺼번에 검토"><div class="head"><span class="eyebrow">한꺼번에 검토 <span class="app">· '+esc(sum)+'</span></span><span class="pill '+p[1]+'">'+p[0]+'</span></div>'+
    '<ul class="its">'+L.map(row).join('')+'</ul>'+(scope?co('info','여기서 승인하려면 Life Hub를 다시 연결하고 「카드에서 승인도 허용」을 켜 주세요.','note'):'')+foot()+
    '</section><p class="sr" role="status" aria-live="polite">'+esc(live)+'</p>';
  if(mode==='item'&&body(L[at]).bind)body(L[at]).bind(root.querySelector('#ef'),L[at].card,H);}
function focusRow(k){var b=root.querySelector('[data-li="'+k+'"] button');if(b)b.focus();}
function call(name,it,args){args.candidate_id=it.card.candidate_id;args.ticket=it.ticket;return request('tools/call',{name:name,arguments:args});}
// Puts a card_* result into its entry. Returns 'conflict', another reason, or '' when it went through.
function settleItem(it,r){var sc=(r&&r.structuredContent)||{};
  if(r&&!r.isError&&sc.card){it.card=sc.card;delete it.card.refs;return '';}
  if(sc.error==='expired'){it.dead=true;return '이 카드는 만료됐어요. 앱에서 검토해 주세요.';}
  return sc.error==='conflict'?'conflict':'처리하지 못했어요. 다시 시도해 주세요.';}
var OFFLINE='연결을 확인하고 다시 시도해 주세요.', CHANGED='다른 곳에서 먼저 바뀌었어요. 최신 내용을 확인해 주세요.';
// A 409: load what is there now. When it already is what the owner asked for, it is done; otherwise they look again.
function reload(it,want){return call('card_refresh',it,{}).then(function(r){var bad=settleItem(it,r);
  return bad?(bad==='conflict'?CHANGED:bad):it.card.status===want||(want==='approved'&&it.card.status==='confirmed')||(it.card.status!=='pending')?'':CHANGED;},function(){return OFFLINE;});}
function decide(it){var want=it.out?'rejected':'approved';
  return (it.out?call('card_reject',it,{}):call('card_approve',it,{revision:it.card.revision})).then(function(r){var bad=settleItem(it,r);return bad==='conflict'?reload(it,want):bad;},function(){return OFFLINE;});}
// One after another: each entry is its own request and its own result.
function run(){var list=opens(),i=0,failed=0;if(!list.length||mode==='work')return;mode='work';live='';
  (function next(){
    if(i===list.length){mode='view';live=failed?failed+'건을 처리하지 못했어요.':'모두 처리했어요.';render();return;}
    var it=list[i++];prog=i+'/'+list.length;it.err='';it.busy=true;render();
    decide(it).then(function(bad){it.busy=false;it.err=bad;if(bad)failed++;next();});})();}
function save(){var it=L[at],k=at,f=root.querySelector('#ef'),payload=formPayload(f,body(it),it.card);if(!payload)return;
  var lock=function(on){f.querySelectorAll('.tb button').forEach(function(b){b.disabled=on;});};lock(true);
  // The form stays as typed until the edit is stored.
  var close=function(err,said){it.err=err;mode='view';at=-1;live=said;render();focusRow(k);};
  call('card_edit',it,{revision:it.card.revision,payload:payload}).then(function(r){var bad=settleItem(it,r);
    if(!bad)close('','수정했어요.');
    else if(bad==='conflict')reload(it,'').then(function(e){close(e,e);});
    else if(it.dead)close(bad,bad);
    else{lock(false);showEditError(f,'저장하지 못했어요. 적은 내용의 형식을 확인해 주세요.');}},function(){lock(false);showEditError(f,OFFLINE);});}
root.addEventListener('click',function(e){
  if(chipTap(e))return;
  var b=e.target.closest('[data-act]');if(!b||!L)return;var a=b.dataset.act,k=Number(b.dataset.k);
  if(a==='open'){var c=apps().filter(function(x){return x.destination===b.dataset.k;})[0];if(c&&c.app_url)request('ui/open-link',{url:c.app_url}).catch(function(){});return;}
  if(mode==='work')return;
  if(a==='save')save();
  else if(a==='cancel'){k=at;mode='view';at=-1;render();if(k>=0)focusRow(k);}
  else if(a==='fix'){at=k;mode='item';render();var f=root.querySelector('#ef input,#ef textarea');if(f)f.focus();}
  else if(a==='out'||a==='back'){L[k].out=a==='out';L[k].err='';live=a==='out'?'뺐어요.':'다시 넣었어요.';render();focusRow(k);}
  else if(a==='ask'){mode='confirm';render();}
  else if(a==='reject'){opens().forEach(function(i){i.out=true;});run();}
  else if(a==='approve')run();
});
function onToolResult(params){var sc=(params&&params.structuredContent)||{},m=((params&&params._meta)||{})['life-hub/card']||{},t=m.tickets||{};
  if(!sc.batch||L)return;
  L=sc.batch.items.map(function(i){return i.card?{card:i.card,ticket:t[i.candidate_id]||null}:{title:i.title,why:i.reason||'형식을 확인해 주세요.'};});
  render();
  var ask=L.filter(function(i){return i.ticket;}).map(function(i){return {candidate_id:i.card.candidate_id,ticket:i.ticket};});
  if(!ask.length||synced)return;synced=true;
  // The list may be redrawn from history: load the current states, and the apps' own titles.
  request('tools/call',{name:'card_batch_refresh',arguments:{items:ask}}).then(function(r){var s=r&&!r.isError&&r.structuredContent;if(!s)return;
    refs=s.refs||{};
    if(mode!=='work')s.items.forEach(function(n){var it=L.filter(function(i){return i.card&&i.card.candidate_id===n.candidate_id;})[0];if(!it||it===L[at])return;
      if(n.card){if(n.card.revision>=it.card.revision&&it.card.status==='pending')it.card=n.card;}else if(n.error==='expired')it.dead=true;});
    if(mode!=='item')render();},function(){});}
`;

export const BATCH_CARD_URI = 'ui://life-hub/card-batch.html';
export const BATCH_CARD_HTML = cardDocument('Life Hub · 한꺼번에 검토', BODIES, CSS, BATCH_RUNTIME);
