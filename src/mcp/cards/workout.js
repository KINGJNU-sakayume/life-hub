/**
 * Workout plan card body: the routine as it will be after approval, each changed exercise with the numbers the app
 * would show today (`before`, attached by the Hub, never by the model), and every exercise that leaves the routine.
 * A running goal (`run_plan`) shows its sections against the last run.
 * The workout app has no review screen, so the card never offers "check in the app".
 */
import { cardDocument } from './shell.js';

const CSS = `.ex{margin:0;padding:0;list-style:none}.ex li{padding:10px 0;border-top:1px solid var(--rule)}.ex li:last-child{padding-bottom:0}
.r{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.r b{font-weight:600;font-size:15px}.r .n{font-size:15px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.same .r b,.same .r .n{font-weight:400;color:var(--mute)}.gone .r b{color:var(--mute);text-decoration:line-through;text-decoration-thickness:1px}
.was{margin:2px 0 0;font-size:13px;color:var(--mute);text-align:right;font-variant-numeric:tabular-nums}.say{margin:4px 0 0;font-size:13px;color:var(--ink2)}
fieldset{margin:0;padding:0;border:0;display:flex;flex-direction:column;gap:8px}legend{padding:0;margin-bottom:6px;font-size:15px;font-weight:600}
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
function row(h,e,b){var now=nums(e),was=b?nums(b):'',rest=b&&!cardio(e)&&b.rest!==e.rest,diff=!b||now!==was||rest;
  return '<li'+(diff?'':' class="same"')+'><div class="r"><b>'+h.esc(e.name)+'</b><span class="n">'+h.esc(now)+'</span></div>'+
    (!b?'<p class="was">새로 넣기</p>':now!==was?'<p class="was">지금 '+h.esc(was)+'</p>':'')+
    (rest?'<p class="was">쉬는 시간 '+b.rest+'초에서 '+e.rest+'초로</p>':'')+
    (e.rule?'<p class="say">'+e.rule.set+'세트에서 '+e.rule.below+(e.load==='time'?'초':'회')+' 미만이면 남은 세트는 '+h.esc((free(e)?'':e.rule.weight+' kg ')+e.rule.reps+(e.load==='time'?'초':'회'))+'</p>':'')+
    (e.note?'<p class="say">'+h.esc(e.note)+'</p>':'')+'</li>';}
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
  view:function(c,h){if(isRun(c.payload))return runView(c.payload,h);var p=c.payload,gone=p.before.filter(function(b){return !byId(p.exercises,b.exercise_id);});
    return '<div><h2>'+h.esc(p.routine_name)+'</h2></div><ul class="ex">'+p.exercises.map(function(e){return row(h,e,byId(p.before,e.exercise_id));}).join('')+
      gone.map(function(b){return '<li class="gone"><div class="r"><b>'+h.esc(b.name)+'</b><span class="n">빼기</span></div></li>';}).join('')+'</ul>';},
  edit:function(c,h){if(isRun(c.payload))return runEdit(c.payload,h);return c.payload.exercises.map(function(e,i){return '<fieldset><legend>'+h.esc(e.name)+'</legend>'+groups(e.sets).map(function(g,j){var k=i+'-'+j+'-',s=g.s,f=function(name,label,v){return h.input(k+name,label,v,{max:6}).replace('type="text"','type="text" inputmode="decimal"');};
      return '<div class="nums">'+(cardio(e)?f('min','시간 (분)',Math.round(s.reps/60*10)/10)+(s.incline!=null?f('incline','경사 (%)',s.incline):'')+(s.speed!=null?f('speed','속도 (km/h)',s.speed):''):
        (free(e)?'':f('weight','무게 (kg)',s.weight==null?'':s.weight))+f('reps',e.load==='time'?'초':'횟수',s.reps)+f('sets','세트',g.n))+'</div>';}).join('')+'</fieldset>';}).join('');},
  read:function(v,c){if(isRun(c.payload))return runRead(v,c.payload);var out=JSON.parse(JSON.stringify(c.payload)),bad='';
    out.exercises.forEach(function(e,i){var sets=[];groups(e.sets).forEach(function(g,j){var k=i+'-'+j+'-',s=JSON.parse(JSON.stringify(g.s)),count=1;
      if(cardio(e)){s.reps=Math.round(n(v[k+'min'])*60);if(s.incline!=null)s.incline=n(v[k+'incline']);if(s.speed!=null)s.speed=n(v[k+'speed']);if(!(s.incline==null||s.incline>=0)||!(s.speed==null||s.speed>0))bad=bad||e.name;}
      else{if(!free(e)){s.weight=v[k+'weight']===''?null:n(v[k+'weight']);if(s.weight!==null&&!(s.weight>0&&s.weight<=1000))bad=bad||e.name;}s.reps=n(v[k+'reps']);count=n(v[k+'sets']);}
      if(!(s.reps>=1&&s.reps<=7200&&s.reps%1===0&&count>=1&&count<=10&&count%1===0)){bad=bad||e.name;return;}
      while(count-->0)sets.push(s);});
      e.sets=sets;});
    return bad?bad+'의 숫자를 확인해 주세요.':out;},
  foot:function(c,h){if(isRun(c.payload)){var say={approved:'승인했어요. 다음에 workout 앱을 열면 러닝 목표가 들어가요.',confirmed:'러닝 목표를 넣었어요.',rejected:'러닝 목표는 그대로예요.'}[c.status];return say?'<div class="foot"><p class="fl">'+say+'</p></div>':null;}
    if(c.status==='approved')return '<div class="foot"><p class="fl">승인했어요. 다음에 workout 앱을 열면 루틴이 바뀌어요.</p></div>';
    if(c.status==='confirmed')return '<div class="foot"><p class="fl">루틴을 바꿨어요.</p></div>';if(c.status==='rejected')return '<div class="foot"><p class="fl">루틴은 그대로예요.</p></div>';return null;}
};})();
`;

export const WORKOUT_CARD_URI = 'ui://life-hub/card-workout.html';
export const WORKOUT_CARD_HTML = cardDocument('Life Hub · workout', BODY, CSS);
