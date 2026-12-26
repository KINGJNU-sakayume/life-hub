/**
 * Shared by the cards that review many things at once (스티커북, and the batch card): the look of the list, the buttons
 * of one entry (수정, 빼기, 다시 넣기) and the footer that approves what is left or rejects everything. Runs in the card
 * iframe as window.LH_LIST. `h` is the shell's helper object; the buttons show only while the owner may decide (h.can).
 */
export const LIST_CSS = `.its{margin:0;padding:0;list-style:none}.it{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--rule)}.it:last-child{padding-bottom:0}
.it>div{flex:1;min-width:0}.it b{font-size:15px;font-weight:600;overflow-wrap:anywhere}.it p{margin:2px 0 0;color:var(--ink2);white-space:pre-wrap;overflow-wrap:anywhere}
.lk{display:flex;gap:14px;margin:2px 0 -6px -4px}.lk .link{min-height:36px}.out b{color:var(--mute);text-decoration:1px line-through}
.fl,.it p{word-break:keep-all}.tb{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}`;

export const LIST_SCRIPT = String.raw`
window.LH_LIST={
  link:function(h,k,act,text,name){return '<button type="button" class="link" data-act="'+act+'" data-k="'+k+'" aria-label="'+h.esc(name+' '+text)+'"'+(h.busy?' disabled':'')+'>'+text+'</button>';},
  tools:function(h,k,out,name){if(!h.can||h.mode!=='view')return '';
    return '<div class="lk">'+(out?this.link(h,k,'back','다시 넣기',name):this.link(h,k,'fix','수정',name)+this.link(h,k,'out','빼기',name))+'</div>';},
  // yes: the label of the approve button, or '' when nothing is left to approve: then the one way on is to reject.
  foot:function(h,yes){var dis=h.busy?' disabled':'',no=function(cls){return '<button type="button" class="'+cls+'" data-act="ask"'+dis+'>전체 거절</button>';};
    return yes?'<div class="foot">'+no('link')+'<span class="grow"></span><button type="button" class="btn pri" data-act="approve"'+dis+'>'+(h.busy?'처리 중…':yes)+'</button></div>':
      '<div class="foot"><p class="fl">모두 뺐어요.</p>'+no('btn')+'</div>';}
};
`;
