/**
 * 책장 card body: one reading record (읽는 중 + 쪽 / 완독 + 별점·인생책·완독일), or one book entry (a work, its editions,
 * series and author info for the catalogue; docs/P3_LETTERBOOKXD_BOOK_ENTRY.md section 4). Runs in the card iframe as
 * window.LH_BODY. Books come from the app's catalogue: card.refs.works (work id, title, author) and
 * card.refs.editions (edition id, publisher, "workId/volume"). The app records without asking only when the
 * title (and author) means exactly one work, and its publisher and volume are clear (see bookMatch in tools.js).
 * A book entry warns when 책장 may already have the work (sameWorks in tools.js); only then does approval ask the app
 * to check again, and the server forces that check too (needsAppReview).
 */
import { cardDocument } from './shell.js';

/** Also used by the batch card (batch.js), which shows `row` in its list and this body's own form while editing. */
export const LETTERBOOKXD_CARD_BODY = String.raw`
window.LH_BODY=(function(){
var ST=[['reading','읽는 중'],['completed','완독']],STT={reading:'읽는 중',completed:'완독'};
var RT=[['1','★1'],['2','★2'],['3','★3'],['4','★4'],['5','★5']];
var norm=function(s){return String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');};
var refs=function(c,k){return (c.refs&&c.refs[k])||[];};
function works(c,p){var t=norm(p.title),a=norm(p.author);return t?refs(c,'works').filter(function(w){var g=norm(w.group);return norm(w.label)===t&&(!a||(g&&(g.indexOf(a)>=0||a.indexOf(g)>=0)));}):[];}
function pick(list,want){if(list.length===1)return list;return want==null||want===''?[]:list.filter(function(x){return x===want;});}
// What is still unclear: '' when the app can record it as is.
function gap(c,p){var w=works(c,p);if(w.length!==1)return w.length?'같은 제목의 책이 여러 권이에요':'카탈로그에 없어요';
  var ed=refs(c,'editions').filter(function(e){return String(e.group).indexOf(w[0].id+'/')===0;});
  var pubs=ed.map(function(e){return e.label;}).filter(function(x,i,a){return a.indexOf(x)===i;});
  var pub=pick(pubs.map(norm),p.publisher?norm(p.publisher):null);if(pub.length!==1)return pubs.length?'판본(출판사)을 골라야 해요':'판본이 없어요';
  var vols=ed.filter(function(e){return norm(e.label)===pub[0];}).map(function(e){return Number(String(e.group).split('/')[1]);});
  return pick(vols,p.volume==null?null:p.volume).length===1?'':'몇 권인지 골라야 해요';}
function line(p){return [p.author,p.publisher,p.volume?p.volume+'권':''].filter(Boolean).join(' · ');}
var int=function(v,hi){var n=Number(v);return n>=1&&n<=hi&&Math.floor(n)===n?n:null;};
var R={
  row:function(c,h){var p=c.payload;return {title:p.title+(p.volume?' '+p.volume+'권':''),meta:[p.author,p.publisher,STT[p.state]+(p.current_page?' '+p.current_page+'쪽':''),p.rating?'★'.repeat(p.rating):'',h.date(p.date)].filter(Boolean).join(' · '),warn:gap(c,p)};},
  view:function(c,h){var p=c.payload,g=gap(c,p),m=line(p);
    return '<div><h2>'+h.esc(p.title)+'</h2>'+(m?'<p class="meta">'+h.esc(m)+'</p>':'')+'</div>'+
      h.facts([['상태',STT[p.state]+(p.current_page?' · '+p.current_page+'쪽':'')],['별점',p.rating?'★'.repeat(p.rating):''],['인생책',p.liked?'예':''],
        [p.state==='completed'?'완독일':'날짜',h.date(p.date)],['책',g?g+' · 앱에서 확인':'']])+h.note(p.note);},
  edit:function(c,h){var p=c.payload,o=refs(c,'works').map(function(w){return '<option value="'+h.esc(w.label)+'">'+h.esc(w.group||'')+'</option>';}).join('');
    return h.input('title','제목',p.title).replace('<input ','<input list="wk" ')+'<datalist id="wk">'+o+'</datalist>'+
      '<div class="two">'+h.input('author','지은이',p.author,{optional:true,max:100})+h.input('publisher','출판사',p.publisher,{optional:true,max:100})+'</div>'+
      '<div class="two">'+h.input('volume','권',p.volume==null?'':String(p.volume),{optional:true,type:'number',max:3})+h.input('date','날짜',p.date,{optional:true,type:'date',max:10})+'</div>'+
      h.chips('state','상태',ST,p.state,{required:true})+h.input('current_page','읽은 쪽 (읽는 중)',p.current_page==null?'':String(p.current_page),{optional:true,type:'number',max:5})+
      h.chips('rating','별점 (완독)',RT,p.rating==null?'':String(p.rating))+h.chips('liked','인생책 (완독)',[['yes','인생책']],p.liked?'yes':'')+
      h.input('note','메모',p.note,{optional:true,area:true,max:500});},
  read:function(v){if(!v.title)return '제목을 적어 주세요.';var out={title:v.title,state:v.state};
    ['author','publisher','note','date'].forEach(function(k){if(v[k])out[k]=v[k];});
    if(v.volume){if(!int(v.volume,200))return '권은 1~200이에요.';out.volume=int(v.volume,200);}
    if(v.state==='reading'){if(v.rating||v.liked)return '별점과 인생책은 완독한 책에만 적어요.';
      if(v.current_page){if(!int(v.current_page,20000))return '읽은 쪽을 확인해 주세요.';out.current_page=int(v.current_page,20000);}}
    else{if(v.current_page)return '완독한 책에는 읽은 쪽을 적지 않아요.';if(v.rating)out.rating=Number(v.rating);if(v.liked)out.liked=true;}
    return out;},
  preApprove:function(c){var g=gap(c,c.payload);return g?{message:g+'. 책이 하나로 정해지면 바로 기록돼요. 지금 승인하면 책장에서 골라요.',later:'책장에서 고를게요'}:null;}
};
// book_entry. An edition without a volume counts as volume 1 when compared with the shared editions.
function dup(c,p){var w=works(c,p.work);if(!w.length)return '';var ids=w.map(function(x){return x.id+'/';});
  var n=p.editions.filter(function(e){var v=e.volume||'1';return /^[1-9][0-9]{0,2}$/.test(v)&&refs(c,'editions').some(function(r){var g=String(r.group);
    return ids.indexOf(g.replace(/[0-9]+$/,''))>=0&&g.split('/')[1]===v&&norm(r.label)===norm(e.publisher);});}).length;
  return '같은 책이 책장에 있어요'+(n?' · 같은 판본 '+n+'개':'');}
function ed(e){return e.publisher+(e.volume?' '+e.volume+(/^[0-9]+$/.test(e.volume)?'권':''):'');}
var K={
  row:function(c){var p=c.payload;return {title:p.work.title,meta:[p.work.author,p.editions.map(ed).join(', ')].join(' · '),warn:dup(c,p)};},
  view:function(c,h){var p=c.payload,w=p.work,s=p.series,a=p.author_info,j=function(l){return l.filter(Boolean).join(' · ');};
    return '<div><h2>'+h.esc(w.title)+'</h2><p class="meta">'+h.esc(j([w.author,w.published_year,w.genre]))+'</p></div>'+
      h.facts([['판본',p.editions.map(ed).join(', ')],['시리즈',s?j([s.title,s.order?s.order+'번째':'']):''],['저자',a?j([a.name,a.birth_death,a.country]):''],['책장',dup(c,p)]])+
      h.note(w.description)+h.note(a&&a.bio)+h.note(p.note)+(c.status==='pending'?'<p class="meta">승인하면 책장이 국립중앙도서관에서 ISBN·쪽수·표지를 채워 등록해요. 책이 하나로 정해지지 않으면 책장에서 고르게 돼요.</p>':'');},
  edit:function(c,h){var p=c.payload,w=p.work,s=p.series||{},a=p.author_info||{},o={optional:true},n=p.editions.length,E=n<30?p.editions.concat([{}]):p.editions,t=function(x){return x==null?'':String(x);};
    return h.input('t','제목',w.title)+'<div class="two">'+h.input('au','지은이',w.author,{max:100})+h.input('ge','장르',w.genre,{optional:true,max:40})+'</div>'+
      h.input('yr','첫 출간 연도',t(w.published_year),{optional:true,type:'number',max:4})+h.input('de','소개',w.description,{optional:true,area:true,max:400})+
      E.map(function(e,i){return '<div class="two">'+h.input('p'+i,i<n?'출판사 (비우면 삭제)':'출판사 추가',e.publisher,{optional:true,max:100})+h.input('v'+i,'권',e.volume,{optional:true,max:20})+'</div>';}).join('')+
      '<div class="two">'+h.input('st','시리즈',s.title,o)+h.input('so','시리즈 순서',t(s.order),{optional:true,type:'number',max:3})+'</div>'+
      '<div class="two">'+h.input('bd','저자 생몰',a.birth_death,{optional:true,max:40})+h.input('co','저자 국가',a.country,{optional:true,max:40})+'</div>'+
      h.input('bi','저자 소개',a.bio,{optional:true,area:true,max:400})+h.input('note','메모',p.note,{optional:true,area:true,max:500});},
  read:function(v,c){var o=c.payload.series||{},w,out,s,a,i;if(!v.t||!v.au)return '제목과 지은이를 적어 주세요.';
    w={title:v.t,author:v.au};if(v.ge)w.genre=v.ge;if(v.de)w.description=v.de;
    if(v.yr){if(!int(v.yr,2100))return '첫 출간 연도를 확인해 주세요.';w.published_year=int(v.yr,2100);}
    out={work:w,editions:[]};
    for(i=0;('p'+i) in v;i++){if(v['p'+i]){var e={publisher:v['p'+i]};if(v['v'+i])e.volume=v['v'+i];out.editions.push(e);}else if(v['v'+i])return '권에는 출판사도 적어 주세요.';}
    if(!out.editions.length)return '출판사를 하나 이상 적어 주세요.';
    if(v.st){s={title:v.st};if(o.description)s.description=o.description;if(o.genre)s.genre=o.genre;
      if(v.so){if(!int(v.so,200))return '시리즈 순서는 1~200이에요.';s.order=int(v.so,200);}out.series=s;}else if(v.so)return '시리즈 순서에는 시리즈 이름도 적어 주세요.';
    a={name:v.au};if(v.bd)a.birth_death=v.bd;if(v.co)a.country=v.co;if(v.bi)a.bio=v.bi;if(a.birth_death||a.country||a.bio)out.author_info=a;
    if(v.note)out.note=v.note;return out;},
  preApprove:function(c){return dup(c,c.payload)?{message:'이미 책장에 같은 책이 있을 수 있어요. 승인하면 책장에서 합칠지 확인해요.',later:'책장에서 확인할게요'}:null;}
};
var by=function(c){return c.type==='book_entry'?K:R;};
return {row:function(c,h){return by(c).row(c,h);},view:function(c,h){return by(c).view(c,h);},edit:function(c,h){return by(c).edit(c,h);},read:function(v,c){return by(c).read(v,c);},preApprove:function(c,h){return by(c).preApprove(c,h);}};
})();
`;

export const LETTERBOOKXD_CARD_URI = 'ui://life-hub/card-letterbookxd.html';
export const LETTERBOOKXD_CARD_HTML = cardDocument('Life Hub · 책장', LETTERBOOKXD_CARD_BODY);
