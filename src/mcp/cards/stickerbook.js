/**
 * 스티커북 card body: many stickers, each with its small picture (a song without one), changed or taken out one by one and
 * approved together. A sticker taken out stays in the list, faded, and keeps waiting in the app. The pictures travel in the
 * tool result `_meta` with the ticket, never in what the model reads. The card never rejects as a whole.
 */
import { cardDocument } from './shell.js';
import { NAME_MAX, NOTE_MAX } from '../../adapters/stickerbook.js';

const CSS = `.its{margin:0;padding:0;list-style:none}.it{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--rule)}.it:last-child{padding-bottom:0}
.it img{flex:none;width:64px;height:64px;border-radius:8px;object-fit:contain;background:#fff}.it>div{flex:1;min-width:0}
.it b{font-size:15px;font-weight:600;overflow-wrap:anywhere}.it b+span{margin-left:6px}.it .none{font-weight:400;color:var(--mute);opacity:.75}.it p{margin:2px 0 0;color:var(--ink2);white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere}
.lk{display:flex;gap:14px;margin:2px 0 -6px -4px}.lk .link{min-height:36px}.out b{color:var(--mute);text-decoration:line-through;text-decoration-thickness:1px}.out img{opacity:.35}
.fl{word-break:keep-all}.it input{font-weight:600;margin-bottom:8px}.it textarea{line-height:1.5}.two-b{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}`;

const BODY = String.raw`
window.LH_BODY=(function(){
var at=-1,draft=null;
var kept=function(c){return c.payload.items.filter(function(i){return !i.removed;}).length;};
function copy(c,k,change){var p=JSON.parse(JSON.stringify(c.payload));change(p.items[k]);return p;}
function say(t){return '<div class="foot"><p class="fl">'+t+'</p></div>';}
function pic(i,h){var t=h.thumbs&&h.thumbs[i.id];return /^[A-Za-z0-9+\/=]+$/.test(t||'')?'<img src="data:image/jpeg;base64,'+t+'" alt="">':'';}
function link(k,act,text,h){return '<button type="button" class="link" data-act="'+act+'" data-k="'+k+'"'+(h.busy?' disabled':'')+'>'+text+'</button>';}
function title(i,h){return '<b'+(i.name?'>'+h.esc(i.name):' class="none">이름 없음')+'</b>'+(i.artist?'<span class="sub">'+h.esc(i.artist)+'</span>':'');}
function form(i,h){var d=draft||i,dis=h.busy?' disabled':'';
  return (i.named?title(i,h):'<input name="name" aria-label="이름" placeholder="이름 없음" maxlength="${NAME_MAX}" value="'+h.esc(d.name)+'">')+
    '<textarea name="note" aria-label="설명" maxlength="${NOTE_MAX}">'+h.esc(d.note)+'</textarea><div class="two-b"><button type="button" class="btn" data-act="cancel"'+dis+'>취소</button><button type="button" class="btn pri" data-act="done"'+dis+'>완료</button></div>';}
return {
  cardOnly:'승인은 카드에서만 해요. 설명을 다시 써 달라고 하면 새 카드가 와요.',
  view:function(c,h){return '<ul class="its">'+c.payload.items.map(function(i,k){
    return '<li class="it'+(i.removed?' out':'')+'">'+pic(i,h)+'<div>'+(h.mode==='item'&&k===at?form(i,h):title(i,h)+(i.removed?'':'<p>'+h.esc(i.note)+'</p>')+
      (h.can&&h.mode!=='item'?'<div class="lk">'+(i.removed?link(k,'back','다시 넣기',h):link(k,'fix','고치기',h)+link(k,'out','빼기',h))+'</div>':''))+'</div></li>';}).join('')+'</ul>';},
  mount:function(root,c,h){var t=root.querySelector('.it textarea');if(!t)return;var fit=function(){t.style.height='auto';t.style.height=t.scrollHeight+2+'px';};t.addEventListener('input',fit);fit();
    if(!h.busy)(root.querySelector('.it input')||t).focus();},
  act:function(a,b,c,x){var k=Number(b.dataset.k);
    if(a==='fix'){at=k;draft=null;x.mode('item');}
    else if(a==='out')x.save(copy(c,k,function(i){i.removed=true;}),'뺐어요.');
    else if(a==='back')x.save(copy(c,k,function(i){delete i.removed;}),'다시 넣었어요.');
    else if(a==='done'){var li=b.closest('.it'),n=li.querySelector('input'),i=c.payload.items[at];
      draft={name:n?n.value.replace(/\s+/g,' ').trim():i.name,note:li.querySelector('textarea').value.trim()};
      if(!draft.note){x.error(li,'설명을 적어 주세요. 넣지 않으려면 빼기를 눌러요.');return;}
      x.save(copy(c,at,function(i){i.name=draft.name;i.note=draft.note;}),'고쳤어요.');}},
  foot:function(c,h){var n=kept(c),out=c.payload.items.length-n;
    if(c.status==='approved')return say((n-(c.left_out||0))+'장을 승인했어요. 다음에 스티커북을 열면 들어가요.'+(out?' 뺀 '+out+'장은 계속 기다려요.':'')+(c.left_out?' 그사이 지웠거나 바뀐 '+c.left_out+'장은 빠졌어요.':''));
    if(c.status==='confirmed')return say('스티커북에 들어갔어요.');
    if(!h.can)return null;if(h.mode==='item')return '';
    return '<div class="foot"><span class="grow"></span><button type="button" class="btn pri" data-act="approve"'+(h.busy||!n?' disabled':'')+(n?'':' style="cursor:default"')+'>'+(h.busy?'처리 중…':n+'장 승인')+'</button></div>';}
};})();
`;

export const STICKERBOOK_CARD_URI = 'ui://life-hub/card-stickerbook.html';
export const STICKERBOOK_CARD_HTML = cardDocument('Life Hub · 스티커북', BODY, CSS);
