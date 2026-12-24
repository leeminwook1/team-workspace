// 올린 HTML 안에 넣는 스크립트 — 지금 몇 번째 장인지 허브 화면에 알리고, 허브가 말한 장까지 넘긴다.
// 격리된 창이라 허브와는 postMessage로 숫자만 주고받는다. 이 문자열은 브라우저에서 그대로 돌아가므로 다른 코드를 불러 쓰지 않는다.
//  찾는 순서: reveal.js → 슬라이드처럼 생긴 형제 묶음(하나만 보이거나 스크롤) → "1 / 12" 쪽 표시
//  보냄 { hubDeck: "on"|"none"|"at"|"done"|"test", i, s, n, sure, user, ok }   받음 { hubDeck: "go", d } | { hubDeck: "to", i, s } | { hubDeck: "test" }
//  i = 몇 번째 장, s = 그 장 안에서 펼쳐진 단계(원래와 달라진 요소 수 — 화면 크기와 상관없이 같다)
export const FRAME = String.raw`(function(){
if(window.parent===window)return;
var P=window.parent,D=document,list=null,cnt=null,reveal=false,ready=false,tok=0,driving=false,touched=0,noStep=false,way={},last="",seen="",good={i:0,s:0},old=new Map();
// 자료가 키보드를 쓰는지 — 안 쓰면 키보드로 넘겨 보느라 시간을 버리지 않는다
var keyed=false,add=EventTarget.prototype.addEventListener;EventTarget.prototype.addEventListener=function(t){if(/^key/.test(t))keyed=true;return add.apply(this,arguments)};
function keys(){return keyed||!!(D.onkeydown||window.onkeydown||D.onkeyup||window.onkeyup||(D.body&&D.body.onkeydown))}
function wait(ms){return new Promise(function(r){setTimeout(r,ms)})}
function send(t,x){var c=ready?at():{i:0,s:0},m={hubDeck:t,i:c.i,s:c.s,n:total()};for(var k in x||{})m[k]=x[k];P.postMessage(m,"*")}
function norm(v){return(v||"").replace(/\s+/g," ").trim()}
new MutationObserver(function(rs){rs.forEach(function(r){var o=old.get(r.target);if(!o){if(old.size>6000)return;old.set(r.target,o={})}if(!(r.attributeName in o))o[r.attributeName]=norm(r.oldValue)})}).observe(D,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:["class","style","hidden"]});
function changed(box){var n=0;old.forEach(function(o,e){if(e!==box&&box.contains(e))for(var k in o)if(norm(e.getAttribute(k))!==o[k]){n++;break}});return Math.min(999,n)}

function vis(e){var s=getComputedStyle(e);if(s.display==="none"||s.visibility==="hidden"||+s.opacity<0.5)return 0;var r=e.getBoundingClientRect(),w=Math.min(r.right,innerWidth)-Math.max(r.left,0),h=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);return w>0&&h>0?w*h/(innerWidth*innerHeight):0}
function deck(a){if(a.length<2||a.length>300)return false;var v=a.map(vis);return v.some(function(x){return x>=0.15})&&v.some(function(x){return x<0.05})}
function outer(a){return a.filter(function(e){return!a.some(function(o){return o!==e&&o.contains(e)})})}
function find(){
  var R=window.Reveal;if(R&&R.getTotalSlides&&R.next&&(!R.isReady||R.isReady())&&R.getTotalSlides()>1){reveal=true;return true}
  var q=[".slide",".swiper-slide","[data-slide]",".page","section","article"],i,a;
  for(i=0;i<q.length;i++){a=outer([].slice.call(D.querySelectorAll(q[i])));if(deck(a)){list=a;return true}}
  var best=null,all=D.body?D.body.getElementsByTagName("*"):[];
  function group(p){var g={};[].forEach.call(p.children,function(c){if(/^(SCRIPT|STYLE|LINK|TEMPLATE|BR|BUTTON|A|LI)$/.test(c.tagName))return;var k=c.tagName+"."+(c.classList[0]||"");(g[k]=g[k]||[]).push(c)});
    for(var k in g){var a=g[k],bare=/\.$/.test(k);if(a.length<(bare?3:2)||(best&&best.length>=a.length))continue;var v=a.map(vis);if(v.filter(function(x){return x>=0.15}).length===1&&v.filter(function(x){return x<0.02}).length===a.length-1)best=a}}
  if(D.body)group(D.body);for(i=0;i<all.length&&i<4000;i++)if(all[i].children.length>1)group(all[i]);
  if(best){list=best;return true}
  return count(true);
}
function count(first){var all=D.body?D.body.getElementsByTagName("*"):[],m;for(var i=all.length-1;i>=0;i--){var e=all[i];if(e.childElementCount>4||e.textContent.length>24||/^(SCRIPT|STYLE)$/.test(e.tagName))continue;m=num(e);if(m&&m[1]>1&&m[1]<=300&&(!first||m[0]===1)&&e.getClientRects().length){cnt=e;return true}}return false}
function num(e){var m=/^\s*(\d{1,3})\s*(?:\/|／|of)\s*(\d{1,3})\s*$/i.exec(e.textContent);return m&&[+m[1],+m[2]]}
function total(){if(reveal)return window.Reveal.getTotalSlides();if(list)return list.length;var m=cnt&&num(cnt);return m?m[1]:0}

// 스크롤로 넘기는 자료면 움직이는 상자, 아니면 null
function scroller(){
  if(!list)return null;var s=list.filter(function(e){return getComputedStyle(e).display!=="none"});if(s.length<2)return null;
  var a=s[0].getBoundingClientRect(),b=s[1].getBoundingClientRect(),y=Math.abs(a.top-b.top)>20,x=Math.abs(a.left-b.left)>20;if(!x&&!y)return null;
  for(var p=list[0].parentElement;p&&p!==D.body&&p!==D.documentElement;p=p.parentElement){var c=getComputedStyle(p),o=y?c.overflowY:c.overflowX,more=y?p.scrollHeight-p.clientHeight:p.scrollWidth-p.clientWidth;if(more>40){if(/auto|scroll/.test(o))return{box:p,y:y};if(/hidden|clip/.test(o))return null}}
  var r=D.scrollingElement||D.documentElement,h=y?"overflowY":"overflowX";if(/hidden|clip/.test(getComputedStyle(D.documentElement)[h])||(/hidden|clip/.test(getComputedStyle(D.body)[h])))return D.body.scrollHeight>D.body.clientHeight+40&&/auto|scroll/.test(getComputedStyle(D.body)[h])?{box:D.body,y:y}:null;
  return(y?r.scrollHeight-innerHeight:r.scrollWidth-innerWidth)>40?{box:r,y:y,root:true}:null;
}
function at(){
  try{
    if(reveal){var R=window.Reveal,cur=R.getCurrentSlide();return good={i:R.getSlidePastCount(),s:cur?cur.querySelectorAll(".fragment.visible").length:0}}
    if(cnt){if(!cnt.isConnected)count(false);var m=num(cnt);return good=m?{i:Math.max(0,Math.min(m[1],m[0])-1),s:0}:good}
    if(!list)return good;
    var sc=scroller(),i,k=-1;
    if(sc){var br=sc.root?{top:0,left:0}:sc.box.getBoundingClientRect(),size=sc.root?(sc.y?innerHeight:innerWidth):(sc.y?sc.box.clientHeight:sc.box.clientWidth),line=(sc.y?br.top:br.left)+size*0.45,pos=sc.y?sc.box.scrollTop:sc.box.scrollLeft,end=(sc.y?sc.box.scrollHeight:sc.box.scrollWidth)-size;
      if(pos>=end-3)k=list.length-1;else for(i=0;i<list.length;i++){var r=list[i].getBoundingClientRect();if((sc.y?r.top:r.left)<=line)k=i}
      return good={i:Math.max(0,k),s:0}}
    var v=list.map(vis),max=Math.max.apply(null,v);if(max<0.08)return good;
    var top=v.filter(function(x){return x>max-0.05});k=v.indexOf(max);
    if(top.length>1){var es=D.elementsFromPoint(innerWidth/2,innerHeight/2);for(i=0;i<es.length;i++){var f=list.findIndex(function(e){return e.contains(es[i])});if(f>=0&&v[f]>max-0.05){k=f;break}}}
    return good={i:k,s:changed(list[k])};
  }catch(e){return good}
}
function key(c){return c.i+","+c.s}

// 넘기는 방법 — 되는 것을 찾으면 기억한다
function press(k,code){var el=D.activeElement;if(!el||/^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(el.tagName))el=D.body;["keydown","keyup"].forEach(function(t){var e=new KeyboardEvent(t,{key:k,code:k===" "?"Space":k,bubbles:true,cancelable:true});["keyCode","which"].forEach(function(p){Object.defineProperty(e,p,{get:function(){return code}})});el.dispatchEvent(e)})}
function button(d){var name=d>0?/(^|[^a-z])(next|다음)/i:/(^|[^a-z])(prev|이전)/i,text=d>0?/^(›|»|→|▶|❯|>|다음|next)\s*(›|→|>)?$/i:/^(‹|←|<)?\s*(‹|«|←|◀|❮|<|이전|prev(ious)?)$/i,a=D.querySelectorAll("button,a,[role=button],[onclick],[class*=next i],[class*=prev i],[id*=next i],[id*=prev i]");
  for(var i=0;i<a.length;i++){var e=a[i],h=e.getAttribute("href");if((h&&!/^(#|javascript:)/i.test(h))||!e.getClientRects().length)continue;if(name.test([e.id,e.getAttribute("class"),e.getAttribute("aria-label"),e.title].join(" "))||text.test(norm(e.textContent)))return e}return null}
var WAYS=[
  function(d){press(d>0?"ArrowRight":"ArrowLeft",d>0?39:37);return true},
  function(d){var b=button(d);if(b)b.click();return!!b},
  function(d){press(d>0?"ArrowDown":"ArrowUp",d>0?40:38);return true},
  function(d){press(d>0?"PageDown":"PageUp",d>0?34:33);return true},
  function(d){if(d<0)return false;press(" ",32);return true},
  function(d){var x=innerWidth*(d>0?0.9:0.1),y=innerHeight/2,e=D.elementFromPoint(x,y);if(!e||e.closest("a,button,input,select,textarea,video,audio"))return false;e.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,clientX:x,clientY:y,view:window}));return true}];
async function until(ok,ms){for(var t=Date.now();Date.now()-t<ms;){await wait(30);if(ok())return true}return false}
async function step(d,only){
  var a=key(at()),moved=function(){return key(at())!==a};
  if(reveal){d>0?window.Reveal.next():window.Reveal.prev();return until(moved,900)}
  var w=way[d]===undefined?way[-d]:way[d],order=w===undefined?WAYS.map(function(_,i){return i}).concat(0):[w,w].concat( // 전환 중에는 누른 것을 무시하는 자료가 많아 한 번 더 해 본다
    WAYS.map(function(_,i){return i}).filter(function(i){return i!==w}));
  if(!keys())order=order.filter(function(i){return i===1||i===5});
  if(only)order=order.slice(0,1);
  for(var i=0;i<order.length;i++){if(WAYS[order[i]](d)&&await until(moved,order[i]===w?750:650)){way[d]=order[i];return true}}
  return false;
}
// 어떤 방법으로도 안 넘어가면 보이는 장만 맞바꾼다
function force(i){if(!list)return;var c=list[at().i],t=list[i];if(!c||c===t)return;["class","style","hidden"].forEach(function(k){var x=c.getAttribute(k),y=t.getAttribute(k);y===null?c.removeAttribute(k):c.setAttribute(k,y);x===null?t.removeAttribute(k):t.setAttribute(k,x)})}
function roll(i,far){list[i].scrollIntoView({block:"start",inline:"start",behavior:far?"instant":"smooth"})}
async function goTo(i,s){
  var t=++tok,end=Date.now()+12000,cross=0,c,b;driving=true;i=Math.max(0,Math.min(total()-1,i));
  while(t===tok&&Date.now()<end){
    c=at();
    if(scroller()){if(c.i!==i){roll(i,Math.abs(c.i-i)>1);await until(function(){return t!==tok||at().i===i},1500)}break}
    if(c.i!==i){
      var d=c.i<i?1:-1;
      if(!await step(d)){if(t===tok){force(i);await until(function(){return at().i===i},1200)}break}
      b=at();if((b.i-i)*(c.i-i)<0&&++cross>2){force(i);await until(function(){return at().i===i},1200);break}
      continue;
    }
    if(noStep||c.s===s)break;
    var same=0;while(t===tok&&same<5&&Date.now()<end){await wait(100);b=at();same=key(b)===key(c)?same+1:0;c=b} // 저절로 나타나는 효과가 끝날 때까지
    if(t!==tok||c.i!==i||c.s===s)continue;
    var ok=await step(c.s<s?1:-1,true);if(t!==tok)break;b=at();
    if(b.i!==i){noStep=true;continue} // 단계가 아니라 장이 넘어갔다 — 이 자료는 장만 맞춘다
    if(!ok||Math.abs(b.s-s)>=Math.abs(c.s-s))break;
  }
  if(t===tok){driving=false;last=seen=key(at());send("done")}
}
async function go(d){
  tok++;driving=false;touched=Date.now();var c=at(),n=total();
  if(scroller()){var k=c.i+d;if(k>=0&&k<n)roll(k);return}
  await step(d,d>0?c.i>=n-1:c.i<=0);touched=Date.now();
}
var line=[],going=false; // 빨리 여러 번 눌러도 차례로
async function goes(d){if(line.length<20)line.push(d);if(going)return;going=true;while(line.length)await go(line.shift());going=false}
async function test(){var c=at(),d=c.i>=total()-1?-1:1,ok=!!list||reveal||await step(d);if(ok&&!list&&!reveal)await step(-d);last=seen=key(at());send("test",{ok:ok})}
addEventListener("message",function(e){var m=e.data;if(e.source!==P||!m||!ready)return;if(m.hubDeck==="go")goes(m.d>0?1:-1);else if(m.hubDeck==="to"){line=[];goTo(m.i|0,m.s|0)}else if(m.hubDeck==="test")test()});
["keydown","pointerdown","wheel","touchmove"].forEach(function(n){add.call(window,n,function(e){if(!e.isTrusted||(n==="keydown"&&/^(Shift|Control|Alt|Meta)$/.test(e.key)))return;touched=Date.now();if(driving){tok++;driving=false}},{capture:true,passive:true})});
function tick(){if(driving)return;var k=key(at());if(k!==last&&k===seen){last=k;send("at",{user:Date.now()-touched<2500})}seen=k}
var began=false;
async function begin(){if(began)return;began=true;for(var t=Date.now();Date.now()-t<7000;await wait(300)){try{if(find()){ready=true;last=seen=key(at());send("on",{sure:!cnt});setInterval(tick,150);return}}catch(e){}}send("none")}
addEventListener("load",function(){setTimeout(begin,150)});addEventListener("DOMContentLoaded",function(){setTimeout(begin,3000)});
})()`;
