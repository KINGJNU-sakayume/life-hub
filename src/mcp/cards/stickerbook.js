/**
 * 스티커북 card body: many stickers, each with its small picture (a song without one), changed or taken out one by one and
 * approved together. A sticker taken out stays in the list, faded, and keeps waiting in the app. The pictures travel in the
 * tool result `_meta` with the ticket, never in what the model reads. Rejecting the whole card also leaves every sticker waiting.
 */
import { cardDocument } from './shell.js';
import { LIST_CSS, LIST_SCRIPT } from './list.js';
import { NAME_MAX, NOTE_MAX } from '../../adapters/stickerbook.js';

const CSS = LIST_CSS + `.it img{flex:none;width:64px;height:64px;border-radius:8px;object-fit:contain;background:#fff}
.it b+span{margin-left:6px}.it .none{font-weight:400;color:var(--mute);opacity:.75}.out img{opacity:.35}
.it input{font-weight:600;margin-bottom:8px}.it textarea{line-height:1.5}`;

const BODY = LIST_SCRIPT + String.raw`
window.LH_BODY=(function(){
var at,draft=null;
var kept=function(c){return c.payload.items.filter(function(i){return !i.removed;}).length;};
function copy(c,k,f){var p=JSON.parse(JSON.stringify(c.payload));f(p.items[k]);return p;}
function say(t){return '<div class="foot"><p class="fl">'+t+'</p></div>';}
function pic(i,h){var t=h.thumbs&&h.thumbs[i.id];return /^[A-Za-z0-9+\/=]+$/.test(t||'')?'<img src="data:image/jpeg;base64,'+t+'" alt="">':'';}
function title(i,h){return '<b'+(i.name?'>'+h.esc(i.name):' class="none">이름 없음')+'</b>'+(i.artist?'<span class="sub">'+h.esc(i.artist)+'</span>':'');}
function form(i,h){var d=draft||i,dis=h.busy?' disabled':'';
  return (i.named?title(i,h):'<input name="name" aria-label="이름" placeholder="이름 없음" maxlength="${NAME_MAX}" value="'+h.esc(d.name)+'">')+
    '<textarea name="note" aria-label="설명" maxlength="${NOTE_MAX}">'+h.esc(d.note)+'</textarea><div class="tb"><button type="button" class="btn" data-act="cancel"'+dis+'>취소</button><button type="button" class="btn pri" data-act="done"'+dis+'>완료</button></div>';}
return {
  askText:'모두 거절할까요? 스티커는 계속 설명을 기다려요.',
  cardOnly:'승인은 카드에서만 해요. 설명을 다시 써 달라고 하면 새 카드가 와요.',
  view:function(c,h){return '<ul class="its">'+c.payload.items.map(function(i,k){
    return '<li class="it'+(i.removed?' out':'')+'">'+pic(i,h)+'<div>'+(h.mode==='item'&&k===at?form(i,h):title(i,h)+(i.removed?'':'<p>'+h.esc(i.note)+'</p>')+
      LH_LIST.tools(h,k,i.removed,i.name||'이름 없음'))+'</div></li>';}).join('')+'</ul>';},
  mount:function(root,c,h){var t=root.querySelector('.it textarea');if(!t)return;var fit=function(){t.style.height='auto';t.style.height=t.scrollHeight+2+'px';};t.addEventListener('input',fit);fit();
    if(!h.busy)(root.querySelector('.it input')||t).focus();},
  act:function(a,b,c,x){var k=Number(b.dataset.k);
    if(a==='fix'){at=k;draft=null;x.mode('item');}
    else if(a==='out')x.save(copy(c,k,function(i){i.removed=true;}),'뺐어요.');
    else if(a==='back')x.save(copy(c,k,function(i){delete i.removed;}),'다시 넣었어요.');
    else if(a==='done'){var li=b.closest('.it'),n=li.querySelector('input'),i=c.payload.items[at];
      draft={name:n?n.value.replace(/\s+/g,' ').trim():i.name,note:li.querySelector('textarea').value.trim()};
      if(!draft.note){x.error(li,'설명을 적어 주세요. 넣지 않으려면 빼기를 눌러요.');return;}
      x.save(copy(c,at,function(i){i.name=draft.name;i.note=draft.note;}),'수정했어요.');}},
  foot:function(c,h){var n=kept(c),out=c.payload.items.length-n;
    if(c.status==='approved')return say((n-(c.left_out||0))+'장을 승인했어요. 다음에 스티커북을 열면 들어가요.'+(out?' 뺀 '+out+'장은 계속 기다려요.':'')+(c.left_out?' 그사이 지웠거나 바뀐 '+c.left_out+'장은 빠졌어요.':''));
    if(c.status==='confirmed')return say('스티커북에 들어갔어요.');if(c.status==='rejected')return say('거절했어요. 스티커는 계속 설명을 기다려요.');
    if(!h.can)return null;if(h.mode==='item')return '';
    return LH_LIST.foot(h,n?n+'장 승인':'');}
};})();
`;

export const STICKERBOOK_CARD_URI = 'ui://life-hub/card-stickerbook.html';
export const STICKERBOOK_CARD_HTML = cardDocument('Life Hub · 스티커북', BODY, CSS);
