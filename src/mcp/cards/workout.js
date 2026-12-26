/**
 * Workout plan card body: the routine as it will be after approval, each changed exercise with the numbers the app
 * would show today (`before`, attached by the Hub, never by the model), and every exercise that leaves the routine.
 * Each change can be taken out and put back: an exercise the routine has goes back to its present numbers (leaving it out
 * of the plan would remove it from the routine), a new one is left out. `card.proposed` is the plan as proposed, sent once
 * the owner has edited it.
 * A running goal (`run_plan`) shows its sections against the last run.
 * The workout app has no review screen, so the card never offers "check in the app".
 */
import { cardDocument } from './shell.js';
import { PLAN_EXERCISES, PLAN_SETS, PLAN_NOTE, REST_MIN, REST_MAX, WEIGHT_MIN, WEIGHT_MAX } from '../../adapters/workout.js';

const CSS = `.ex{margin:0;padding:0;list-style:none}.ex li{padding:10px 0;border-top:1px solid var(--rule)}.ex li:last-child{padding-bottom:0}
.r{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.r b{font-weight:600;font-size:15px}.r .n{font-size:15px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.same .r b,.same .r .n{font-weight:400;color:var(--mute)}.gone .r b{color:var(--mute);text-decoration:line-through;text-decoration-thickness:1px}
.was{margin:2px 0 0;font-size:13px;color:var(--mute);text-align:right;font-variant-numeric:tabular-nums}.say{margin:4px 0 0;font-size:13px;color:var(--ink2)}
fieldset{margin:0;padding:0;border:0;display:flex;flex-direction:column;gap:8px}legend{padding:0;margin-bottom:6px;font-size:15px;font-weight:600}
.lk{display:flex;justify-content:flex-end;margin:0 -4px -8px 0}.lk .link{min-height:40px;font-size:13px}
.nums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}`;

const BODY = String.raw`
window.LH_BODY=(function(){
var cardio=function(e){return e.load==='cardio';},free=function(e){return e.load==='bodyweight'||e.load==='time'||cardio(e);};
var same=function(a,b){return ['weight','reps','incline','speed'].every(function(k){return (a[k]==null?null:a[k])===(b[k]==null?null:b[k]);});};
function groups(sets){var out=[];sets.forEach(function(s){var l=out[out.length-1];if(l&&same(l.s,s))l.n++;else out.push({s:s,n:1});});return out;}
function one(e,g){var s=g.s;
  if(cardio(e))return [Math.round(s.reps/60*10)/10+'분',s.incline!=null?'경사 '+s.incline+'%':'',s.speed!=null?s.speed+' km/h':''].filter(Boolean).join(', ');
  return (free(e)?'':s.weight==null?'무게 비움, ':s.weight+' kg ')+s.reps+(e.load==='time'?'초 ':'회 ')+g.n+'세트';}
var nums=function(e){return groups(e.sets).map(function(g){return one(e,g);}).join(', ');};
var byId=function(l,id){return (l||[]).filter(function(x){return x.exercise_id===id;})[0];};
var copy=function(v){return JSON.parse(JSON.stringify(v));},idx=function(l,id){return l.indexOf(byId(l,id));};
var orig=function(c){return c.proposed||c.payload;};
var kept=function(e,b){return !!b&&nums(e)===nums(b)&&e.rest===b.rest&&!e.rule&&!e.note;};
// Nothing would change: the same exercises in the same order, with their present numbers.
var idle=function(p){return p.exercises.length===p.before.length&&p.exercises.every(function(e,i){var b=p.before[i];return b.exercise_id===e.exercise_id&&kept(e,b);});};
// The app ignores a rule that is not easier than every set left (easier and ruleWorks in src/adapters/workout.js).
function easier(l,a,b){return (l==='weight'||l==='assist')&&a.weight!=null&&b.weight!=null&&a.weight!==b.weight?(l==='assist'?a.weight>b.weight:a.weight<b.weight):a.reps<b.reps;}
var works=function(e){return !e.rule||(e.rule.set<e.sets.length&&e.sets.slice(e.rule.set).every(function(s){return easier(e.load,e.rule,s);}));};
// Puts x where it stands in the list l, after the nearest earlier exercise that is still there.
function put(list,l,x){var at=0,i=idx(l,x.exercise_id);
  while(i-->0){var k=idx(list,l[i].exercise_id);if(k>=0){at=k+1;break;}}
  list.splice(at,0,copy(x));}
function swap(c,id,back){var p=copy(c.payload),o=byId(orig(c).exercises,id),b=byId(p.before,id),to=back?o:b,e=byId(p.exercises,id);
  if(e&&to)p.exercises[p.exercises.indexOf(e)]=copy(to);
  else if(e)p.exercises.splice(p.exercises.indexOf(e),1);
  else put(p.exercises,back?orig(c).exercises:p.before,to);
  return p;}
function link(h,act,id,text,name){return h.can&&h.mode==='view'?'<div class="lk"><button type="button" class="link" data-act="'+act+'" data-id="'+h.esc(id)+'" aria-label="'+h.esc(name+' '+text)+'"'+(h.busy?' disabled':'')+'>'+text+'</button></div>':'';}
function lost(h,e,text,button){return '<li class="gone"><div class="r"><b>'+h.esc(e.name)+'</b><span class="n">'+text+'</span></div>'+button+'</li>';}
function row(h,e,b,o){var id=e.exercise_id,now=nums(e),was=b?nums(b):'',rest=b&&!cardio(e)&&b.rest!==e.rest,diff=!b||now!==was||rest;
  return '<li'+(diff?'':' class="same"')+'><div class="r"><b>'+h.esc(e.name)+'</b><span class="n">'+h.esc(now)+'</span></div>'+
    (!b?'<p class="was">새로 넣기</p>':now!==was?'<p class="was">지금 '+h.esc(was)+'</p>':'')+
    (rest?'<p class="was">쉬는 시간 '+b.rest+'초에서 '+e.rest+'초로</p>':'')+
    (e.rule?'<p class="say">'+e.rule.set+'세트에서 '+e.rule.below+(e.load==='time'?'초':'회')+' 미만이면 남은 세트는 '+h.esc((free(e)?'':e.rule.weight+' kg ')+e.rule.reps+(e.load==='time'?'초':'회'))+'</p>':'')+
    (e.note?'<p class="say">'+h.esc(e.note)+'</p>':'')+
    (!b?link(h,'out',id,'빼기',e.name):!kept(e,b)?link(h,'out',id,'변경 빼기',e.name):!o||!kept(o,b)?link(h,'back',id,'변경 다시 넣기',e.name):'')+'</li>';}
var isRun=function(p){return Array.isArray(p.sections);};
var pace=function(s){return (s.speed!=null?s.speed.toFixed(1)+' km/h, ':'')+(s.incline!=null?'경사 '+s.incline+'%, ':'')+Math.round(s.seconds/60)+'분';};
function runView(p,h){var sum=function(f){return p.sections.reduce(function(a,s){return a+f(s);},0);};
  return '<div><h2>러닝</h2><p class="meta">'+sum(function(s){return s.seconds;})/60+'분, '+sum(function(s){return s.speed*s.seconds/3600;}).toFixed(1)+' km</p></div><ul class="ex">'+
    p.sections.map(function(s,i){var b=(p.before||[])[i],was=b?pace(b):'',same=was===pace(s);
      return '<li'+(same?' class="same"':'')+'><div class="r"><b>'+h.esc(s.name)+'</b><span class="n">'+h.esc(pace(s))+'</span></div>'+(was&&!same?'<p class="was">지난번 '+h.esc(was)+'</p>':'')+'</li>';}).join('')+
    (p.note?'<li><p class="say">'+h.esc(p.note)+'</p></li>':'')+'</ul>';}
function runEdit(p,h){return p.sections.map(function(s,i){var f=function(name,label,v){return h.input(i+'-'+name,label,v,{max:6}).replace('type="text"','type="text" inputmode="decimal"');};
  return '<fieldset><legend>'+h.esc(s.name)+'</legend><div class="nums">'+f('min','시간 (분)',s.seconds/60)+f('speed','속도 (km/h)',s.speed)+(s.incline!=null?f('incline','경사 (%)',s.incline):'')+'</div></fieldset>';}).join('');}
function runRead(v,p){var out=JSON.parse(JSON.stringify(p)),bad='';
  out.sections.forEach(function(s,i){var min=n(v[i+'-min']);s.seconds=min*60;s.speed=n(v[i+'-speed']);if(s.incline!=null)s.incline=n(v[i+'-incline']);
    if(!(min>=1&&min<=99&&min%1===0&&s.speed>=0.1&&s.speed<=40&&(s.incline==null||(s.incline>=0&&s.incline<=40))))bad=bad||s.name;});
  return bad?bad+'의 숫자를 확인해 주세요. 시간은 1분부터 99분까지예요.':out;}
function n(v){if(v===''||v==null)return NaN;var x=Number(v);return isFinite(x)?x:NaN;}
return {
  cardOnly:'승인은 카드에서만 해요. 계획을 다시 보내 달라고 하면 새 카드가 와요.',
  view:function(c,h){if(isRun(c.payload))return runView(c.payload,h);var p=c.payload,o=orig(c).exercises,
    gone=p.before.filter(function(b){return !byId(p.exercises,b.exercise_id);}),left=o.filter(function(e){return !byId(p.exercises,e.exercise_id)&&!byId(p.before,e.exercise_id);});
    return '<div><h2>'+h.esc(p.routine_name)+'</h2></div><ul class="ex">'+p.exercises.map(function(e){return row(h,e,byId(p.before,e.exercise_id),byId(o,e.exercise_id));}).join('')+
      gone.map(function(b){return lost(h,b,'루틴에서 빼기',link(h,'out',b.exercise_id,'변경 빼기',b.name));}).join('')+
      left.map(function(e){return lost(h,e,'넣지 않기',link(h,'back',e.exercise_id,'다시 넣기',e.name));}).join('')+'</ul>';},
  act:function(a,b,c,x){if(a!=='out'&&a!=='back')return;var p=swap(c,b.dataset.id,a==='back'),li=b.closest('li');
    if(!p.exercises.length)x.error(li,'넣을 운동이 하나는 있어야 해요. 모두 빼려면 거절해 주세요.');
    else if(p.exercises.length>${PLAN_EXERCISES})x.error(li,'루틴에는 운동을 ${PLAN_EXERCISES}개까지 넣을 수 있어요.');
    else x.save(p,a==='out'?'뺐어요.':'다시 넣었어요.');},
  edit:function(c,h){if(isRun(c.payload))return runEdit(c.payload,h);return c.payload.exercises.map(function(e,i){return '<fieldset><legend>'+h.esc(e.name)+'</legend>'+groups(e.sets).map(function(g,j){var k=i+'-'+j+'-',s=g.s,f=function(name,label,v,o){return h.input(k+name,label,v,{max:6,optional:o}).replace('type="text"','type="text" inputmode="decimal"');};
      return '<div class="nums">'+(cardio(e)?f('min','시간 (분)',Math.round(s.reps/60*10)/10)+(s.incline!=null?f('incline','경사 (%)',s.incline):'')+(s.speed!=null?f('speed','속도 (km/h)',s.speed):''):
        (free(e)?'':f('weight','무게 (kg)',s.weight==null?'':s.weight,true))+f('reps',e.load==='time'?'초':'횟수',s.reps)+f('sets','세트',g.n))+'</div>';}).join('')+
      (cardio(e)?'':h.input(i+'-rest','쉬는 시간 (초)',e.rest,{max:3}).replace('type="text"','type="text" inputmode="numeric"'))+
      (e.rule?h.chips(i+'-rule',e.rule.set+'세트에서 '+e.rule.below+' 미만이면',[['on','남은 세트 줄이기']],'on'):'')+
      h.input(i+'-note','한마디',e.note,{optional:true,max:${PLAN_NOTE}})+'</fieldset>';}).join('');},
  read:function(v,c){if(isRun(c.payload))return runRead(v,c.payload);var out=copy(c.payload),bad=null;
    out.exercises.forEach(function(e,i){var sets=[],err=function(t,f){bad=bad||{error:e.name+': '+t,field:i+'-'+f};},whole=function(x,lo,hi){return x>=lo&&x<=hi&&x%1===0;};
      groups(e.sets).forEach(function(g,j){var k=i+'-'+j+'-',s=copy(g.s),count=1;
        if(cardio(e)){s.reps=Math.round(n(v[k+'min'])*60);if(!whole(s.reps,1,7200))err('시간을 확인해 주세요.',j+'-min');
          if(s.incline!=null){s.incline=n(v[k+'incline']);if(!(s.incline>=0&&s.incline<=40))err('경사를 확인해 주세요.',j+'-incline');}
          if(s.speed!=null){s.speed=n(v[k+'speed']);if(!(s.speed>=0.1&&s.speed<=40))err('속도를 확인해 주세요.',j+'-speed');}}
        else{if(!free(e)){s.weight=v[k+'weight']?n(v[k+'weight']):null;if(s.weight!==null&&!(s.weight>=${WEIGHT_MIN}&&s.weight<=${WEIGHT_MAX}))err('무게를 확인해 주세요. 비워 두면 첫 세트에서 정해요.',j+'-weight');}
          s.reps=n(v[k+'reps']);if(!whole(s.reps,1,7200))err((e.load==='time'?'초를':'횟수를')+' 확인해 주세요.',j+'-reps');
          count=n(v[k+'sets']);if(!whole(count,1,${PLAN_SETS})||sets.length+count>${PLAN_SETS}){err('세트는 모두 합쳐 1세트부터 ${PLAN_SETS}세트까지예요.',j+'-sets');return;}}
        while(count-->0)sets.push(s);});
      e.sets=sets;
      if(!cardio(e)){var rest=n(v[i+'-rest']);if(rest!==e.rest&&!whole(rest,${REST_MIN},${REST_MAX}))err('쉬는 시간은 ${REST_MIN}초부터 ${REST_MAX}초까지예요.','rest');e.rest=rest;}
      if(e.rule&&!v[i+'-rule'])delete e.rule;
      if(!bad&&!works(e))err('이 숫자로는 줄이는 규칙이 쓰이지 않아요. 남은 세트보다 쉬워야 해요. 숫자를 고치거나 규칙을 꺼 주세요.','rule');
      if(v[i+'-note'])e.note=v[i+'-note'];else delete e.note;});
    return bad||out;},
  foot:function(c,h){var run=isRun(c.payload),say=(run?{approved:'승인했어요. 다음에 workout 앱을 열면 러닝 목표가 들어가요.',confirmed:'러닝 목표를 넣었어요.',rejected:'러닝 목표는 그대로예요.'}:
      {approved:'승인했어요. 다음에 workout 앱을 열면 루틴이 바뀌어요.',confirmed:'루틴을 바꿨어요.',rejected:'루틴은 그대로예요.'})[c.status];
    if(say)return '<div class="foot"><p class="fl">'+say+'</p></div>';
    // Everything taken out: there is nothing to approve, so the way on is to reject.
    return !run&&h.can&&idle(c.payload)?'<div class="foot"><p class="fl">남은 변경이 없어요.</p><button type="button" class="btn" data-act="ask"'+(h.busy?' disabled':'')+'>거절</button></div>':null;}
};})();
`;

export const WORKOUT_CARD_URI = 'ui://life-hub/card-workout.html';
export const WORKOUT_CARD_HTML = cardDocument('Life Hub · workout', BODY, CSS);
