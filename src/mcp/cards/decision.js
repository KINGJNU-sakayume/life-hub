/**
 * Decision card body: a new forecast (명제, big probability, deadline, criteria) or a probability change for an open
 * forecast. Runs in the card iframe as window.LH_BODY. Open forecasts come from the app (card.refs.forecasts: id,
 * statement cut to 80, domain), never their probabilities. The app saves an approved revision without asking only
 * when the words mean exactly one open forecast (forecastMatches in src/mcp/tools.js, matchForecast in the app).
 */
import { cardDocument } from './shell.js';
import { DECISION_DOMAINS, DECISION_DOMAIN_LABELS, DECISION_LEGACY_MAP } from '../../adapters/decision.js';

const CSS = `.big{font-size:40px;font-weight:700;line-height:1.1;margin:4px 0 0;font-variant-numeric:tabular-nums}
.big small{font-size:18px;font-weight:600;color:var(--mute);margin-left:2px}
.bar{height:8px;border-radius:999px;background:var(--line,#e5e5ea);overflow:hidden}.bar i{display:block;height:100%;background:#0a84ff}`;

const BODY = String.raw`
window.LH_BODY=(function(){
var D=${JSON.stringify(DECISION_DOMAINS.map((d) => [d, DECISION_DOMAIN_LABELS[d]]))},OLD=${JSON.stringify(DECISION_LEGACY_MAP)};
// An older proposal may carry a removed domain: shown, and saved by an edit, as the app reads it.
var dom=function(v){return OLD[v]||v;};
var dn=function(v){v=dom(v);for(var i=0;i<D.length;i++)if(D[i][0]===v)return D[i][1];return v||'';};
var open=function(c){return (c.refs&&c.refs.forecasts)||[];};
var norm=function(s){return String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');};
function match(c,t){var w=norm(t);if(!w)return [];var l=open(c).map(function(f){return {f:f,n:norm(f.label)};}).filter(function(x){return x.n;});
  var ex=l.filter(function(x){return x.n===w;});if(ex.length)return ex.map(function(x){return x.f;});
  return l.filter(function(x){return (w.length>=4&&x.n.indexOf(w)>=0)||(x.n.length>=20&&w.indexOf(x.n)===0);}).map(function(x){return x.f;});}
var pct=function(v){return String(Math.round(v*10)/10);};
function big(p){return '<p class="big">'+pct(p)+'<small>%</small></p><div class="bar" aria-hidden="true"><i style="width:'+Math.max(0,Math.min(100,p))+'%"></i></div>';}
function num(v){if(v===''||v==null)return NaN;var n=Number(String(v).replace('%',''));return Math.round(n*10)===n*10&&n>=0&&n<=100?n:NaN;}
var rev=function(c){return c.type==='forecast_revision';};
return {
  view:function(c,h){var p=c.payload;
    if(rev(c)){var hit=match(c,p.forecast),f=hit.length===1?hit[0]:null;
      return '<div><h2>'+h.esc(f?f.label:p.forecast)+'</h2><p class="meta">새 확률</p>'+big(p.probability)+'</div>'+
        h.facts([['예측',f?'':(hit.length?'여러 예측과 맞아요 · 앱에서 확인':'진행 중인 예측에서 못 찾았어요 · 앱에서 확인')],['사유',p.reason],['날짜',h.date(p.date)]])+h.note(p.note);}
    return '<div><h2>'+h.esc(p.statement)+'</h2><p class="meta">'+h.esc(dn(p.domain))+' · '+h.esc(h.date(p.resolve_by))+'까지</p>'+big(p.probability)+'</div>'+
      h.facts([['판정 기준',p.resolution_criteria],['출처',p.resolution_source],['근거',p.rationale],['반대 근거',p.counter_arguments],['태그',(p.tags||[]).join(', ')]])+h.note(p.note)+
      '<p class="line">저장하면 명제·기한·기준은 잠겨서 고칠 수 없어요.</p>';},
  edit:function(c,h){var p=c.payload;
    if(rev(c)){var o=open(c).map(function(f){return '<option value="'+h.esc(f.label)+'">';}).join('');
      return h.input('forecast','예측',p.forecast,{max:300}).replace('<input ','<input list="fcl" ')+'<datalist id="fcl">'+o+'</datalist>'+
        '<div class="two">'+h.input('probability','새 확률 (%)',pct(p.probability),{max:5})+h.input('date','날짜',p.date,{type:'date',max:10})+'</div>'+
        h.input('reason','사유',p.reason,{area:true,max:500})+h.input('note','메모',p.note,{optional:true,area:true,max:300});}
    return h.input('statement','명제',p.statement,{area:true,max:300})+
      '<div class="two">'+h.input('probability','확률 (%)',pct(p.probability),{max:5})+h.input('resolve_by','판정 기한',p.resolve_by,{type:'date',max:10})+'</div>'+
      h.chips('domain','분야',D,dom(p.domain),{required:true})+h.input('resolution_criteria','판정 기준',p.resolution_criteria,{area:true,max:500})+
      h.input('resolution_source','판정 출처',p.resolution_source,{optional:true,max:300})+h.input('rationale','근거',p.rationale,{optional:true,area:true,max:1000})+
      h.input('counter_arguments','반대 근거',p.counter_arguments,{optional:true,area:true,max:1000})+h.input('note','메모',p.note,{optional:true,area:true,max:300});},
  read:function(v,c){var n=num(v.probability);if(isNaN(n))return '확률은 0~100 사이, 소수 한 자리까지예요.';
    var dt=/^\d{4}-\d{2}-\d{2}$/;
    if(rev(c)){if(!v.forecast)return '어떤 예측인지 적어 주세요.';if(!v.reason)return '사유를 적어 주세요.';if(!dt.test(v.date||''))return '날짜를 확인해 주세요.';
      var r={forecast:v.forecast,probability:n,reason:v.reason,date:v.date};if(v.note)r.note=v.note;return r;}
    if(!v.statement)return '명제를 적어 주세요.';if(!dt.test(v.resolve_by||''))return '판정 기한을 확인해 주세요.';if(!v.resolution_criteria)return '판정 기준을 적어 주세요.';if(!v.domain)return '분야를 골라 주세요.';
    var out={statement:v.statement,resolve_by:v.resolve_by,resolution_criteria:v.resolution_criteria,probability:n,domain:v.domain};
    ['resolution_source','rationale','counter_arguments','note'].forEach(function(k){if(v[k])out[k]=v[k];});if(c.payload.tags)out.tags=c.payload.tags;return out;},
  preApprove:function(c){return !rev(c)||match(c,c.payload.forecast).length===1?null:{message:'예측이 하나로 정해지면 바로 기록돼요. 지금 승인하면 Decision에서 예측을 골라요.',later:'앱에서 고를게요'};}
};})();
`;

export const DECISION_CARD_URI = 'ui://life-hub/card-decision.html';
export const DECISION_CARD_HTML = cardDocument('Life Hub · Decision', BODY, CSS);
