(function(){
"use strict";

/* ---------- constants ---------- */
const CFG=window.APP_CONFIG||{};
const VERSION="2026.12.10-1";
/* People sign in with an id. The auth server wants an email-shaped name, so an id is kept
   as id@ID_DOMAIN; no mail is ever sent there. Accounts made earlier with a real email
   keep working: anything typed with an @ is used as it is. */
const ID_DOMAIN=CFG.idDomain||(function(){try{return new URL(CFG.url).hostname;}catch(e){return "";}})();
const ID_RE=/^[a-z0-9](?:[a-z0-9]|[._-](?=[a-z0-9])){3,19}$/;
const toEmail=v=>{const t=String(v||"").trim();return t.indexOf("@")>=0?t:t.toLowerCase()+"@"+ID_DOMAIN;};
const idOf=email=>{
  const t=String(email||""),tail="@"+ID_DOMAIN;
  return ID_DOMAIN&&t.length>tail.length&&t.slice(-tail.length).toLowerCase()===tail.toLowerCase()?t.slice(0,-tail.length):t;
};
const VIEWS=["today","leave","team","stats","me","m-today","m-records","m-requests","m-settings"];
const WD=["일","월","화","수","목","금","토"];
const KIND={full:"연차",am:"오전 반차",pm:"오후 반차"};
const STATE={working:["근무 중","ok"],done:["퇴근","ink"],notyet:["출근 전","idle"],leave:["휴가","rest"],
  noout:["퇴근 미기록","bad"],noin:["출근 미기록","bad"],none:["기록 없음","bad"],na:["기록 시작 전","idle"],off:["휴무","idle"]};
const ERR={
  not_signed_in:"로그인이 필요해요.",no_profile:"가입을 먼저 마쳐 주세요.",inactive:"사용이 중지된 계정이에요.",
  not_manager:"관리자만 할 수 있어요.",need_consent:"위치 사용을 허용해야 앱을 쓸 수 있어요.",
  consent_not_ready:"관리자가 회사 설정을 마친 뒤에 선택할 수 있어요.",
  already_in:"오늘 출근은 이미 기록됐어요.",already_out:"오늘 퇴근은 이미 기록됐어요.",
  bad_dates:"날짜를 다시 확인해 주세요.",locked:"승인된 뒤에는 직접 고칠 수 없어요. 요청을 보내 주세요.",
  no_change:"바뀐 내용이 없어요.",need_reason:"사유를 입력해 주세요.",not_pending:"이미 처리된 요청이에요.",
  not_found:"대상을 찾을 수 없어요.",need_fields:"회사명과 보관 기간을 모두 입력해 주세요.",
  bad_code_format:"초대 코드는 공백 없이 6~20자로 정해 주세요.",bad_radius:"반경은 30~5000m 사이로 입력해 주세요.",
  need_name:"휴무일 이름을 입력해 주세요.",
  last_manager:"관리자가 한 명뿐이라 바꿀 수 없어요. 먼저 다른 관리자를 지정해 주세요.",
  bad_password:"비밀번호는 8자 이상이어야 해요.",bad_name:"이름은 1~30자로 입력해 주세요.",
  too_many:"초대 코드를 여러 번 틀렸어요. 1시간 뒤에 다시 시도해 주세요.",bad_request:"요청을 처리할 수 없어요."
};

const viewEl=document.getElementById("view"),topEl=document.getElementById("top"),
  tabsEl=document.getElementById("tabs"),sheetRoot=document.getElementById("sheet-root"),
  toastEl=document.getElementById("toast");

/* ---------- time: always Korean time, whatever the phone is set to ---------- */
const DTF=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function kparts(ms){const o={};DTF.formatToParts(new Date(ms)).forEach(p=>{o[p.type]=p.value;});return o;}
const fmtTime=ms=>{const p=kparts(ms);return p.hour+":"+p.minute;};
const fmtStamp=ms=>{const p=kparts(ms);return Number(p.month)+"."+p.day+" "+p.hour+":"+p.minute;};
const kstDay=ms=>{const p=kparts(ms);return p.year+"-"+p.month+"-"+p.day;};
const nowHM=()=>fmtTime(Date.now());
/* A shift may run past midnight, so in the small hours an open record from yesterday is still
   that shift. From five in the morning on it is taken for a clock-out that was forgotten. */
const smallHours=()=>+nowHM().slice(0,2)<5;

/* ---------- small helpers ---------- */
const pad=n=>String(n).padStart(2,"0");
const dayKey=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const parseDay=k=>{const a=k.split("-").map(Number);return new Date(a[0],a[1]-1,a[2]);};
const addDays=(k,n)=>{const d=parseDay(k);d.setDate(d.getDate()+n);return dayKey(d);};
const isWeekend=k=>{const w=parseDay(k).getDay();return w===0||w===6;};
/* Days nobody is expected at work: weekends, public holidays, the company's own days off. */
const isOff=k=>isWeekend(k)||!!S.off[k];
const prevWorkday=k=>{let x=addDays(k,-1);for(let i=0;i<40&&isOff(x);i++)x=addDays(x,-1);return x;};
const nextWorkday=k=>{let x=addDays(k,1);for(let i=0;i<40&&isOff(x);i++)x=addDays(x,1);return x;};
const fmtDay=(k,long)=>{const d=parseDay(k);return long?(d.getMonth()+1)+"월 "+d.getDate()+"일 "+WD[d.getDay()]+"요일":(d.getMonth()+1)+"."+pad(d.getDate())+" "+WD[d.getDay()];};
const fmtDist=m=>m<1000?(Math.round(m/10)*10)+"m":(m/1000).toFixed(1)+"km";
const isObj=v=>v&&typeof v==="object"&&!Array.isArray(v);
function put(el,c){
  if(c==null||c===false) return;
  if(Array.isArray(c)){c.forEach(x=>put(el,x));return;}
  el.append(c);
}
/* Build an element. Strings become text nodes, so what people type never turns into markup. */
function h(tag,attrs){
  const el=document.createElement(tag);
  if(attrs) for(const k in attrs){
    const v=attrs[k];
    if(v==null||v===false) continue;
    if(k==="class") el.className=v;
    else if(k.slice(0,2)==="on"&&typeof v==="function") el.addEventListener(k.slice(2),v);
    else if(k==="value") el.value=v;
    else if(k==="disabled"||k==="hidden") el[k]=true;
    else el.setAttribute(k,v===true?"":String(v));
  }
  for(let i=2;i<arguments.length;i++) put(el,arguments[i]);
  return el;
}
function sv(tag,attrs){
  const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const k in attrs) el.setAttribute(k,String(attrs[k]));
  for(let i=2;i<arguments.length;i++){const c=arguments[i];if(c!=null) el.append(c);}
  return el;
}
function selectEl(id,opts,value){
  const s=h("select",{id:id});
  opts.forEach(o=>s.append(h("option",{value:o[0]},o[1])));
  s.value=value;
  return s;
}
function field(label,control){return h("div",{class:"field"},h("label",{for:control.id},label),control);}
function chip(text,cls){return h("span",{class:"chip "+cls},text);}
function stateChip(st){const s=STATE[st];return s?chip(s[0],s[1]):null;}
function errText(e){
  const m=(e&&e.message)||"";
  if(ERR[m]) return ERR[m];
  for(const k in ERR){if(m.indexOf(k)>=0) return ERR[k];}
  if(/fetch|network|load failed/i.test(m)) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
  return "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
}
function authErrText(e){
  const c=(e&&e.code)||"",m=(e&&e.message)||"";
  if(c==="invalid_credentials"||/invalid login/i.test(m)) return "아이디나 비밀번호가 맞지 않아요.";
  if(c==="user_already_exists"||/already registered/i.test(m)) return "이미 쓰고 있는 아이디예요. 다른 아이디로 정해 주세요.";
  if(c==="email_not_confirmed"||/not confirmed/i.test(m)) return "이메일 확인이 끝나지 않은 계정이에요. 관리자에게 알려 주세요.";
  if(c==="weak_password"||/password should/i.test(m)) return "비밀번호를 더 길게 정해 주세요. 8자 이상이어야 해요.";
  if(c==="same_password") return "지금 쓰는 비밀번호와 다른 것으로 정해 주세요.";
  /* The server only tries to send mail while "Confirm email" is still on, so both of these mean the same thing here. */
  if(c==="email_address_not_authorized"||c==="over_email_send_rate_limit"||/not authorized|email rate limit/i.test(m)) return "가입 설정이 아직 끝나지 않았어요. 관리자에게 '이메일 확인 설정이 켜져 있다'고 알려 주세요.";
  if(c==="email_address_invalid"||c==="validation_failed"||/invalid.*email|email.*invalid/i.test(m)) return "이 아이디는 쓸 수 없어요. 영문과 숫자로 다시 정해 주세요.";
  if(/rate limit|too many/i.test(m)||(e&&e.status===429)) return "요청이 많아요. 잠시 뒤 다시 시도해 주세요.";
  if(c==="signup_disabled"||/signups? not allowed/i.test(m)) return "지금은 새로 가입할 수 없게 설정돼 있어요. 관리자에게 알려 주세요.";
  if(/fetch|network|load failed/i.test(m)) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
  return "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
}

/* ---------- state ---------- */
const S={phase:"boot",session:null,me:null,settings:{},today:null,team:[],names:{},people:{},
  rec:{},hist:{},isMgr:false,loadedFrom:null,offline:false,off:{},offAt:0};
const ui={view:"today",place:"",memo:"",busy:null,geoErr:null,justStamped:null,leaveForm:null,
  mDay:null,mPerson:null,st:{ym:null,a:"",b:"",year:false},exporting:false,authMode:"login",auth:{name:"",id:"",password:"",password2:"",code:""},
  authErr:"",authBusy:false,pendingJoin:null,setup:null,withdrawArmed:false,noteOpen:false,missTime:""};
(function(){const v=(location.hash||"").slice(1);if(VIEWS.indexOf(v)>=0) ui.view=v;})();
const todayKey=()=>S.today||kstDay(Date.now());

let sb=null;
if(CFG.url&&CFG.key&&window.supabase&&window.supabase.createClient){
  sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
}
async function call(fn,args){
  const r=await sb.rpc(fn,args||{});
  if(r.error) throw r.error;
  return r.data;
}

/* ---------- server state -> what the screens read ---------- */
function applyState(st){
  S.today=st.today;S.me=st.me;S.settings=st.settings||{};S.team=st.team||[];
  S.isMgr=st.me.role==="manager";
  S.names=Object.assign({},st.names||{});S.people={};S.rec={};S.hist={};
  S.team.forEach(p=>{S.names[p.id]=p.name;});
  const rec=id=>S.rec[id]||(S.rec[id]={days:{},leaves:{},fixes:{}});
  const seen={};
  const addHist=rows=>(rows||[]).forEach(x=>{
    if(seen[x.id]) return;
    seen[x.id]=1;
    const key=x.ref_kind+":"+x.ref_id+":"+x.subject;
    (S.hist[key]||(S.hist[key]=[])).push({id:x.id,at:Date.parse(x.at),by:x.actor,what:x.action,note:x.note||"",
      mgr:!!x.by_mgr,kind:x.ref_kind,ref:x.ref_id,subject:x.subject});
  });
  const addRows=(days,leaves,fixes)=>{
    (days||[]).forEach(r=>{rec(r.user_id).days[r.day]=r;});
    (leaves||[]).forEach(l=>{rec(l.user_id).leaves[l.id]=l;});
    (fixes||[]).forEach(x=>{rec(x.user_id).fixes[x.id]=x;});
  };
  rec(S.me.id);
  addHist(st.my.history);
  addRows(st.my.days,st.my.leaves,st.my.fixes);
  if(S.isMgr&&st.mgr){
    S.loadedFrom=st.mgr.from;
    st.mgr.people.forEach(p=>{S.people[p.id]=p;S.names[p.id]=p.name;rec(p.id);});
    addHist(st.mgr.history);
    addRows(st.mgr.days,st.mgr.leaves,st.mgr.fixes);
  }
  for(const k in S.hist) S.hist[k].sort((a,b)=>a.at-b.at||a.id-b.id);
}
function entry(r,w){
  if(!r||!r[w+"_at"]) return null;
  return {t:Date.parse(r[w+"_at"]),lat:r[w+"_lat"],lng:r[w+"_lng"],acc:r[w+"_acc"],dist:r[w+"_dist"],
    place:r[w+"_place"]||"",src:r[w+"_src"],loc:r[w+"_loc"],memo:w==="out"?(r.memo||""):""};
}
function dayRec(id,k){
  const r=S.rec[id]&&S.rec[id].days[k];
  if(!r) return null;
  return {in:entry(r,"in"),out:entry(r,"out"),hist:S.hist["day:"+k+":"+id]||[]};
}
function leavesOf(id){
  const m=(S.rec[id]&&S.rec[id].leaves)||{};
  return Object.keys(m).map(k=>{
    const l=m[k];
    return {id:l.id,user:l.user_id,kind:l.kind,from:l.from_day,to:l.to_day,status:l.status,req:l.req||null,
      rejectReason:l.reject_reason||"",createdAt:Date.parse(l.created_at),hist:S.hist["leave:"+l.id+":"+l.user_id]||[]};
  });
}
function fixesOf(id){
  const m=(S.rec[id]&&S.rec[id].fixes)||{};
  return Object.keys(m).map(k=>{
    const x=m[k];
    return {id:x.id,user:x.user_id,day:x.day,which:x.which,time:String(x.at_time).slice(0,5),place:x.place||"",
      reason:x.reason,status:x.status,rejectReason:x.reject_reason||"",createdAt:Date.parse(x.created_at),
      decidedAt:x.decided_at?Date.parse(x.decided_at):null,decidedBy:x.decided_by};
  });
}
function pendingOut(id,k){return fixesOf(id).some(c=>c.day===k&&c.which==="out"&&c.status==="pending");}
/* Yesterday's record, if it is still open and young enough that the server would take a clock-out now as its end. */
function openYesterday(id){
  const y=addDays(todayKey(),-1),ry=dayRec(id,y);
  return ry&&ry.in&&!ry.out&&Date.now()-ry.in.t<20*3600*1000?y:null;
}
function leaveOn(id,k){return leavesOf(id).find(l=>l.status==="approved"&&l.from<=k&&k<=l.to)||null;}
function daysWithData(id){
  const m=(S.rec[id]&&S.rec[id].days)||{};
  return Object.keys(m).filter(k=>m[k].in_at||m[k].out_at).sort();
}
function firstDay(id){
  const d=daysWithData(id)[0];
  const l=leavesOf(id).filter(x=>x.status==="approved").map(x=>x.from).sort()[0];
  if(d&&l) return d<l?d:l;
  return d||l||null;
}
/* What a day amounts to, from its bare facts. The first day and a waiting clock-out request are
   looked up only when the answer turns on them. */
function stateOf(hasIn,hasOut,inAt,fullLeave,k,first,pendOut){
  const today=todayKey();
  if(hasIn&&hasOut) return "done";
  if(hasIn){
    if(k===today) return "working";
    /* still inside a shift that started yesterday */
    if(smallHours()&&k===addDays(today,-1)&&Date.now()-inAt<20*3600*1000&&!pendOut()) return "working";
    return "noout";
  }
  if(hasOut) return "noin";
  if(fullLeave) return "leave";
  if(k>today) return "future";
  if(isOff(k)) return "off";
  if(k===today) return "notyet";
  const f=first();
  return (f&&f<=k)?"none":"na";
}
function dayState(id,k){
  const r=dayRec(id,k),lv=leaveOn(id,k);
  return stateOf(!!(r&&r.in),!!(r&&r.out),r&&r.in?r.in.t:0,!!(lv&&lv.kind==="full"),k,()=>firstDay(id),()=>pendingOut(id,k));
}
function nameOf(id){return S.names[id]||"이름 미확인";}
function nameTag(id){
  const sp=h("span",{class:"p-name"},nameOf(id));
  if(S.me&&id===S.me.id) sp.append(h("span",{class:"mini"},"나"));
  const p=S.people[id];
  if(p&&!p.active) sp.append(h("span",{class:"mini"},"사용 중지"));
  return sp;
}
function mgrIds(all){
  const me=S.me.id;
  return Object.keys(S.people).filter(id=>all||S.people[id].active).sort((a,b)=>{
    if(a===me) return -1;
    if(b===me) return 1;
    return nameOf(a).localeCompare(nameOf(b),"ko");
  });
}
function hasConsent(){
  return !!(S.me&&S.me.consent_at&&S.me.consent_version===S.settings.consent_version);
}
function settingsReady(){return !!(S.settings.company_name&&S.settings.retention);}
function leaveLabel(l){return fmtDay(l.from)+(l.to&&l.to!==l.from?" ~ "+fmtDay(l.to):"")+" "+(KIND[l.kind]||"휴가");}
function fixLabel(c){return fmtDay(c.day)+" "+(c.which==="in"?"출근":"퇴근")+" "+c.time+(c.place?", "+c.place:"");}
function leaveStatus(l){
  if(l.status==="approved"&&l.req) return [l.req.type==="cancel"?"취소 요청 중":"변경 요청 중","wait"];
  return ({pending:["승인 대기","wait"],approved:["승인됨","ok"],rejected:["반려됨","bad"],
    cancelled:["취소됨","idle"],withdrawn:["신청 취소","idle"]})[l.status]||["확인 필요","idle"];
}
function histLine(e){return fmtStamp(e.at)+" "+e.what+" ("+nameOf(e.by)+")"+(e.note?": "+e.note:"");}
function placeText(e){
  if(!e) return "";
  let base;
  if(e.src==="fix") base="정정 입력";
  else if(e.lat==null) base="위치 미확인";
  else if(S.settings.office_set&&e.dist!=null) base=e.dist<=S.settings.office_radius?"본사":"본사에서 "+fmtDist(e.dist);
  else base="위치 기록됨";
  return e.place?base+", "+e.place:base;
}
/* The map button. On a phone it opens the Naver Map app itself, the way Naver documents it for
   a web page: nmap://place on an iPhone, the same request as an intent on Android. A PC has no
   app, and the app link only takes places in and around Korea, so those get the Naver Map
   site. The pin is named for the record, not the person: the map service needs the place,
   not whose it is. */
const UA=navigator.userAgent||"";
const ON_ANDROID=/Android/i.test(UA);
const ON_IOS=/iPhone|iPad|iPod/i.test(UA)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
/* Where the page is running: in another app's built-in browser (KakaoTalk and the like, which
   cannot put anything on the home screen), in a real browser, or already opened from its icon. */
const IN_KAKAO=/KAKAOTALK/i.test(UA);
const IN_APP=IN_KAKAO||/NAVER\(inapp|DaumApps|\bLine\/|FBAN|FBAV|FB_IAB|Instagram|BAND\/|; wv\)/i.test(UA)||(ON_IOS&&!/Safari\//.test(UA));
const IOS_SAFARI=ON_IOS&&!IN_APP&&/Version\//.test(UA)&&!/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|Whale|DuckDuckGo|YaBrowser|GSA\//.test(UA);
const ON_SAMSUNG=/SamsungBrowser/i.test(UA);
const ON_CHROME=ON_ANDROID&&!IN_APP&&/Chrome\//.test(UA)&&!/SamsungBrowser|Whale|EdgA|OPR\/|Firefox|DuckDuckGo|YaBrowser/i.test(UA);
function standalone(){
  try{
    if(navigator.standalone===true) return true;
    return !!window.matchMedia&&["standalone","fullscreen","minimal-ui"].some(m=>window.matchMedia("(display-mode: "+m+")").matches);
  }catch(e){return false;}
}
/* Where the location switch is, for this kind of phone and the way the app was opened. */
function switchHint(){
  if(IN_APP&&!standalone()) return "이 화면에서는 위치를 확인할 수 없어요. "+(IN_KAKAO?"브라우저":ON_IOS?"Safari":"Chrome")+"에서 열어 주세요.";
  if(ON_IOS) return "설정에서 ‘위치 서비스’가 켜져 있고 Safari의 ‘위치’가 허용인지 확인해 주세요.";
  return standalone()?"휴대폰 설정에서 이 앱의 위치를 허용으로 바꿔 주세요.":"브라우저 설정에서 이 사이트의 위치를 허용으로 바꿔 주세요.";
}
const mapWeb=(lat,lng,title)=>"https://map.naver.com/?lng="+lng+"&lat="+lat+"&title="+encodeURIComponent(title);
function mapTarget(lat,lng,title){
  const web=mapWeb(lat,lng,title);
  const reach=lat>=31.43&&lat<=44.35&&lng>=122.37&&lng<=132;
  if(!reach||!(ON_ANDROID||ON_IOS)) return {href:web,web:web,app:false};
  const q="place?lat="+lat+"&lng="+lng+"&name="+encodeURIComponent(title)
    +"&appname="+encodeURIComponent(location.origin+location.pathname);
  if(ON_IOS) return {href:"nmap://"+q,web:web,app:true,watch:true};
  /* Android answers for itself: the app if it is there, otherwise the address given as the fallback. */
  return {href:"intent://"+q+"#Intent;scheme=nmap;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;"
    +"package=com.nhn.android.nmap;S.browser_fallback_url="+encodeURIComponent(web)+";end",web:web,app:true};
}
function mapA(lat,lng,title,text,cls){
  const t=mapTarget(lat,lng,title),a={href:t.href};
  if(cls) a.class=cls;
  if(!t.app){a.target="_blank";a.rel="noopener";}
  if(t.watch) a.onclick=()=>watchApp(t.web);
  return h("a",a,text);
}
/* An iPhone gives a web page no way to ask whether an app is installed. If the page is still in
   front a moment after the tap, the app did not take over: offer the Naver Map site rather
   than leave a dead end. A timer that fires late means the page was put to sleep, which is
   what happens when the app opens. */
const APP_WAIT=2000,OFFER_FOR=9000;
let appWatch=null;
function watchApp(web){
  if(appWatch) appWatch();
  const t0=Date.now();
  let offer=null,t2=null;
  const end=()=>{
    clearTimeout(t1);clearTimeout(t2);
    document.removeEventListener("visibilitychange",vis);window.removeEventListener("pagehide",end);
    if(offer&&toastEl.firstChild===offer) toastClear();
    appWatch=null;
  };
  const vis=()=>{if(document.hidden) end();};
  const t1=setTimeout(()=>{
    if(document.hidden||Date.now()-t0>APP_WAIT+700) return end();
    offer=toast("네이버 지도 앱이 열리지 않았어요.",{href:web,text:"웹으로 보기"},OFFER_FOR);
    t2=setTimeout(end,OFFER_FOR);
  },APP_WAIT);
  document.addEventListener("visibilitychange",vis);window.addEventListener("pagehide",end);
  appWatch=end;
}
function mapLink(e,label){
  if(!e||e.lat==null||e.lng==null) return null;
  return mapA(e.lat,e.lng,label,"지도");
}
function pendingItems(){
  const L=[],R=[],C=[];
  mgrIds(true).forEach(id=>{
    leavesOf(id).forEach(l=>{
      if(l.status==="pending") L.push({id:id,l:l});
      else if(l.status==="approved"&&l.req) R.push({id:id,l:l});
    });
    fixesOf(id).forEach(c=>{if(c.status==="pending") C.push({id:id,c:c});});
  });
  return {L:L,R:R,C:C};
}
/* What a manager decided about my requests since I last looked. */
function myNotices(){
  const me=S.me.id,seen=Date.parse(S.me.seen_at)||0,out=[];
  const leaves={},fixes={};
  leavesOf(me).forEach(l=>{leaves[l.id]=l;});
  fixesOf(me).forEach(c=>{fixes[c.id]=c;});
  for(const key in S.hist) S.hist[key].forEach(e=>{
    if(e.subject!==me||!e.mgr||e.at<=seen) return;
    let head="";
    if(e.kind==="leave"&&leaves[e.ref]) head=leaveLabel(leaves[e.ref]);
    else if(e.kind==="fix"&&fixes[e.ref]) head=fixLabel(fixes[e.ref]);
    else if(e.kind==="day") head=fmtDay(e.ref);
    else return;
    out.push({at:e.at,text:head+": "+e.what+(e.note?" ("+e.note+")":"")});
  });
  return out.sort((a,b)=>b.at-a.at);
}

/* ---------- talking to the server ---------- */
let refreshing=null;
function refresh(){
  if(refreshing) return refreshing;
  refreshing=(async()=>{
    try{
      /* Days off change rarely: asked for at the start, after a manager edits them, and now and then. */
      const needOff=!S.offAt||Date.now()-S.offAt>600000;
      const got=await Promise.all([call("get_state",{}),
        needOff?call("days_off_list").catch(()=>null):null]);
      applyState(got[0]);
      if(got[1]){S.off={};got[1].forEach(d=>{S.off[d.day]=d;});S.offAt=Date.now();}
      S.offline=false;routePhase();
    }catch(e){
      const m=(e&&e.message)||"";
      if(m.indexOf("inactive")>=0) S.phase="inactive";
      else if(m.indexOf("no_profile")>=0) S.phase="join";
      else if(m.indexOf("not_signed_in")>=0||(e&&(e.code==="PGRST301"||e.status===401))){resetState();S.phase="auth";}
      else{S.offline=true;if(S.phase==="boot") S.phase="error";}
    }finally{refreshing=null;}
  })();
  return refreshing;
}
function routePhase(){
  if(!settingsReady()) S.phase=S.isMgr?"setup":"wait";
  else if(!hasConsent()) S.phase="consent";
  else S.phase="app";
  if(S.phase!=="consent") gate.state="idle";
}
function resetState(){
  S.session=null;S.me=null;S.rec={};S.hist={};S.team=[];S.people={};S.names={};S.isMgr=false;S.off={};S.offAt=0;
  ui.view="today";ui.pendingJoin=null;ui.setup=null;ui.geoErr=null;ui.busy=null;ui.cool=false;
  ui.noteOpen=false;ui.missTime="";ui.place="";ui.memo="";ui.mPerson=null;ui.mDay=null;
  ui.st={ym:null,a:"",b:"",year:false};ui.exporting=false;ST.key="";ST.data=null;ST.firstYear=0;
  gate.state="idle";gate.code=null;gate.hint=false;gate.ps=null;gate.run++;pressedAt=0;
  cal.ym=null;cal.data={};cal.failed={};
  try{if(location.hash) history.replaceState(null,"",location.pathname+location.search);}catch(e){}
}
/* Run an action, then show the fresh state. */
async function act(fn,done){
  try{
    await fn();
    cal.data={};ST.at=0;
    await refresh();
    renderAll();
    if(done) toast(done);
  }catch(e){
    if(window.console) console.error(e);
    toast(errText(e));
    await refresh();
    renderAll();
  }
}
async function enter(){
  S.phase="boot";renderAll();
  await refresh();
  if(S.phase==="join"&&ui.pendingJoin){
    const pj=ui.pendingJoin;ui.pendingJoin=null;
    await doJoin(pj.code,pj.name);
    return;
  }
  /* Location was switched off for this site since last time: the app closes again, and the record says so. */
  if(S.phase==="app"&&(await permState())==="denied"){gate.code=1;gate.hint=!GEO_BTN;await refuse();return;}
  renderAll();
}
async function doJoin(code,name){
  ui.authBusy=true;ui.authErr="";renderAll();
  try{
    const r=await call("join_company",{p_code:code,p_name:name});
    ui.authBusy=false;
    if(r&&r.error==="bad_code"){S.phase="join";ui.auth.name=name;ui.authErr="초대 코드가 맞지 않아요. 관리자에게 다시 확인해 주세요.";renderAll();return;}
    ui.auth={name:"",id:"",password:"",password2:"",code:""};
    await refresh();renderAll();
  }catch(e){ui.authBusy=false;S.phase="join";ui.authErr=errText(e);renderAll();}
}
async function doLogin(){
  const a=ui.auth;
  if(!a.id.trim()||!a.password){ui.authErr="아이디와 비밀번호를 입력해 주세요.";renderAll();return;}
  ui.authBusy=true;ui.authErr="";renderAll();
  const r=await sb.auth.signInWithPassword({email:toEmail(a.id),password:a.password});
  ui.authBusy=false;
  if(r.error){ui.authErr=authErrText(r.error);renderAll();return;}
  a.password="";a.password2="";S.session=r.data.session;
  await enter();
}
async function doSignup(){
  const a=ui.auth,name=a.name.trim(),id=a.id.trim().toLowerCase(),code=a.code.trim();
  if(!name){ui.authErr="이름을 입력해 주세요.";renderAll();return;}
  if(!ID_RE.test(id)){ui.authErr="아이디는 영문과 숫자로 4~20자로 정해 주세요.";renderAll();return;}
  if(a.password.length<8){ui.authErr="비밀번호는 8자 이상으로 정해 주세요.";renderAll();return;}
  if(a.password!==a.password2){ui.authErr="비밀번호 두 칸이 서로 달라요. 다시 입력해 주세요.";renderAll();return;}
  if(!code){ui.authErr="회사에서 받은 초대 코드를 입력해 주세요.";renderAll();return;}
  ui.authBusy=true;ui.authErr="";renderAll();
  const r=await sb.auth.signUp({email:id+"@"+ID_DOMAIN,password:a.password});
  ui.authBusy=false;
  if(r.error){ui.authErr=authErrText(r.error);renderAll();return;}
  if(!r.data||!r.data.session){
    ui.authErr="가입을 마치지 못했어요. 이미 있는 아이디라면 로그인해 주세요.";
    renderAll();return;
  }
  a.password="";a.password2="";S.session=r.data.session;ui.pendingJoin={code:code,name:name};
  await enter();
}
/* Sign-outs this page starts choose their own next screen; any other sign-out goes to the login form. */
let ownSignOut=false;
async function doLogout(){
  ownSignOut=true;
  try{await sb.auth.signOut();}catch(e){}
  resetState();S.phase="auth";ui.authMode="login";ui.authErr="";
  closeSheet();renderAll();
}

/* ---------- location ---------- */
function getPosition(){
  return new Promise((res,rej)=>{
    if(!navigator.geolocation){rej({code:0});return;}
    navigator.geolocation.getCurrentPosition(
      p=>res({lat:p.coords.latitude,lng:p.coords.longitude,acc:p.coords.accuracy}),
      e=>rej(e),{enableHighAccuracy:true,timeout:15000,maximumAge:0});
  });
}
function geoErrText(code){
  if(code===1) return "위치 권한이 꺼져 있어요. "+(ON_IOS?"설정에서 ‘위치 서비스’와 Safari의 ‘위치’를":standalone()?"휴대폰 설정에서 이 앱의 위치를":"브라우저 설정에서 위치를")+" 허용한 뒤 다시 시도해 주세요.";
  if(code===3) return "위치 확인이 오래 걸려요. 창가나 실외에서 다시 시도해 주세요.";
  if(code===0) return "이 브라우저는 위치 확인을 지원하지 않아요.";
  return "지금 위치를 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요.";
}
async function doClock(which,noGps){
  if(ui.busy) return;
  let pos=null;
  ui.geoErr=null;
  if(!noGps){
    ui.busy="geo";renderAll();
    try{pos=await getPosition();}
    catch(e){ui.busy=null;ui.geoErr={which:which,code:(e&&e.code)||2};renderAll();return;}
  }
  ui.busy="save";renderAll();
  try{
    await call("clock",{p_which:which,p_lat:pos?pos.lat:null,p_lng:pos?pos.lng:null,p_acc:pos?pos.acc:null,
      p_place:ui.place.trim(),p_memo:which==="out"?ui.memo.trim():""});
    ui.justStamped=which;ui.place="";ui.noteOpen=false;
    if(which==="out") ui.memo="";
    if(which==="in"){
      /* The same button now means "clock out": hold it a moment so a second tap cannot do that by accident. */
      ui.cool=true;
      setTimeout(()=>{
        ui.cool=false;
        const b=document.getElementById("stamp");
        if(b&&!ui.busy&&b.textContent==="출근했어요"){b.disabled=false;b.textContent="퇴근할게요";}
        scheduleRender();
      },4000);
    }
    await refresh();
    ui.busy=null;renderAll();
    toast((which==="in"?"출근":"퇴근")+"을 기록했어요.");
  }catch(e){
    ui.busy=null;
    toast(errText(e));
    await refresh();renderAll();
  }
}

/* ---------- sheets and toast ---------- */
let toastTimer=null;
function toastClear(){clearTimeout(toastTimer);toastEl.replaceChildren();}
function toast(msg,link,ms){
  toastEl.replaceChildren(h("div",{class:link?"t act":"t"},h("span",null,msg),
    link?h("a",{href:link.href,target:"_blank",rel:"noopener",onclick:()=>setTimeout(toastClear,0)},link.text):null));
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>toastEl.replaceChildren(),ms||3800);
  return toastEl.firstChild;
}
function closeSheet(){sheetRoot.replaceChildren();}
function sheetOpen(){return !!sheetRoot.firstChild;}
function openSheet(title,build){
  const panel=h("div",{class:"sheet",role:"dialog","aria-modal":"true","aria-label":title,tabindex:"-1"},
    h("div",{class:"sheet-head"},h("h2",null,title),
      h("button",{class:"btn small",type:"button",onclick:closeSheet},"닫기")),
    build());
  const ov=h("div",{class:"overlay"},panel);
  ov.addEventListener("click",e=>{if(e.target===ov) closeSheet();});
  toastClear();
  sheetRoot.replaceChildren(ov);
  panel.focus();
}
document.addEventListener("keydown",e=>{if(e.key==="Escape") closeSheet();});
function btnRow(cta,onOk,cls){
  return h("div",{class:"btn-row end"},
    h("button",{class:"btn",type:"button",onclick:closeSheet},"취소"),
    h("button",{class:"btn "+(cls||"primary"),type:"button",onclick:onOk},cta));
}
function leaveFields(pfx,init,onDraft){
  const kind=selectEl(pfx+"-kind",[["full","연차"],["am","오전 반차"],["pm","오후 반차"]],init.kind||"full");
  const from=h("input",{type:"date",id:pfx+"-from",value:init.from||""});
  const to=h("input",{type:"date",id:pfx+"-to",value:init.to||init.from||""});
  const fromW=field("시작하는 날",from),toW=field("끝나는 날",to);
  const draft=()=>{if(onDraft) onDraft({kind:kind.value,from:from.value,to:to.value});};
  const sync=()=>{const full=kind.value==="full";toW.hidden=!full;fromW.firstChild.textContent=full?"시작하는 날":"날짜";};
  kind.addEventListener("change",()=>{sync();draft();});
  from.addEventListener("change",()=>{if(!to.value||to.value<from.value) to.value=from.value;draft();});
  to.addEventListener("change",draft);
  sync();
  return {node:h("div",{class:"fields"},field("종류",kind),fromW,toW),
    read:()=>{
      const k=kind.value,f=from.value,t=k==="full"?(to.value||f):f;
      if(!f) return {err:"날짜를 골라 주세요."};
      if(t<f) return {err:"끝나는 날이 시작하는 날보다 빨라요."};
      return {kind:k,from:f,to:t};
    }};
}
function reasonSheet(title,lead,cta,onOk){
  openSheet(title,()=>{
    const ta=h("textarea",{id:"reason",rows:"3",maxlength:"200"});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},lead?h("p",null,lead):null,field("사유",ta),err,
      btnRow(cta,()=>{
        const v=ta.value.trim();
        if(!v){err.textContent="사유를 입력해 주세요.";ta.focus();return;}
        closeSheet();onOk(v);
      },"danger"));
  });
}
function fixSheet(day){
  const today=todayKey(),me=S.me.id;
  openSheet("정정 요청",()=>{
    const k0=day||prevWorkday(today),r0=dayRec(me,k0);
    const w0=(r0&&r0.in&&!r0.out)?"out":((!r0||!r0.in)?"in":"out");
    const d=h("input",{type:"date",id:"fix-day",max:today,min:addDays(today,-62),value:k0});
    const which=selectEl("fix-which",[["in","출근"],["out","퇴근"]],w0);
    const tm=h("input",{type:"time",id:"fix-time",value:w0==="in"?"09:00":"18:00"});
    which.addEventListener("change",()=>{if(tm.value==="18:00"||tm.value==="09:00") tm.value=which.value==="in"?"09:00":"18:00";});
    const pl=h("input",{type:"text",id:"fix-place",maxlength:"40"});
    const why=h("textarea",{id:"fix-why",rows:"2",maxlength:"200"});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      field("날짜",d),field("고칠 기록",which),field("실제 시각",tm),field("장소 (선택)",pl),field("사유",why),err,
      btnRow("요청 보내기",()=>{
        const k=d.value,reason=why.value.trim();
        if(!k){err.textContent="날짜를 골라 주세요.";return;}
        if(k>today){err.textContent="오늘이나 지난 날짜만 고칠 수 있어요.";return;}
        if(!tm.value){err.textContent="시각을 입력해 주세요.";return;}
        if(!reason){err.textContent="사유를 입력해 주세요.";return;}
        const args={p_day:k,p_which:which.value,p_time:tm.value,p_place:pl.value.trim(),p_reason:reason};
        closeSheet();
        act(()=>call("fix_request",args),"정정을 요청했어요.");
      }));
  });
}
function leaveEditSheet(l){
  openSheet("휴가 신청 수정",()=>{
    const lf=leaveFields("le",l),err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},lf.node,err,btnRow("수정 저장",()=>{
      const v=lf.read();
      if(v.err){err.textContent=v.err;return;}
      closeSheet();
      act(()=>call("leave_edit",{p_id:l.id,p_kind:v.kind,p_from:v.from,p_to:v.to}),"신청 내용을 고쳤어요.");
    }));
  });
}
function leaveAskSheet(l,type){
  openSheet(type==="cancel"?"휴가 취소 요청":"휴가 변경 요청",()=>{
    const lf=type==="change"?leaveFields("lr",l):null;
    const memo=h("input",{type:"text",id:"lr-memo",maxlength:"100"});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      h("p",{class:"sub"},leaveLabel(l)),
      lf?lf.node:null,field("메모 (선택)",memo),err,
      btnRow("요청 보내기",()=>{
        const args={p_id:l.id,p_type:type,p_note:memo.value.trim()};
        if(type==="change"){
          const v=lf.read();
          if(v.err){err.textContent=v.err;return;}
          if(v.kind===l.kind&&v.from===l.from&&v.to===l.to){err.textContent="바꿀 내용을 골라 주세요.";return;}
          args.p_kind=v.kind;args.p_from=v.from;args.p_to=v.to;
        }
        closeSheet();
        act(()=>call("leave_ask",args),"요청을 보냈어요.");
      }));
  });
}
function mLeaveEditSheet(emp,l){
  openSheet("휴가 수정",()=>{
    const lf=leaveFields("ml",l);
    const why=h("textarea",{id:"ml-why",rows:"2",maxlength:"200"});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      h("p",{class:"sub"},nameOf(emp)),
      lf.node,field("사유",why),err,
      btnRow("수정 저장",()=>{
        const v=lf.read(),r=why.value.trim();
        if(v.err){err.textContent=v.err;return;}
        if(v.kind===l.kind&&v.from===l.from&&v.to===l.to){err.textContent="바뀐 내용이 없어요.";return;}
        if(!r){err.textContent="사유를 입력해 주세요.";return;}
        closeSheet();
        act(()=>call("mgr_leave_edit",{p_id:l.id,p_kind:v.kind,p_from:v.from,p_to:v.to,p_reason:r}),"휴가를 고쳤어요.");
      }));
  });
}
function resetPwSheet(id){
  openSheet("비밀번호 초기화",()=>{
    const pw=h("input",{type:"text",id:"rp-pw",maxlength:"72",autocomplete:"off",autocapitalize:"off"});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      h("p",{class:"sub"},nameOf(id)),
      field("임시 비밀번호 (8자 이상)",pw),err,
      btnRow("초기화하기",()=>{
        if(pw.value.length<8){err.textContent="8자 이상으로 정해 주세요.";return;}
        const v=pw.value;
        closeSheet();
        act(()=>call("mgr_reset_password",{p_user:id,p_password:v}),"비밀번호를 초기화했어요.");
      }));
  });
}

/* ---------- shared view pieces ---------- */
function seal(label,timeText,dateText,tilt,fresh){
  const svg=sv("svg",{viewBox:"0 0 120 120","class":"seal"+(fresh?" thunk":""),role:"img","aria-label":label+" "+timeText});
  svg.style.setProperty("--tilt",tilt+"deg");
  const ln={fill:"none",stroke:"currentColor"};
  svg.append(sv("g",{filter:"url(#ink)"},
    sv("circle",Object.assign({cx:60,cy:60,r:55,"stroke-width":4},ln)),
    sv("circle",Object.assign({cx:60,cy:60,r:48,"stroke-width":1.3},ln)),
    sv("line",Object.assign({x1:14.8,y1:44,x2:105.2,y2:44,"stroke-width":1.3},ln)),
    sv("line",Object.assign({x1:14.8,y1:76,x2:105.2,y2:76,"stroke-width":1.3},ln)),
    sv("text",{x:61.5,y:37,"font-size":17,"text-anchor":"middle","letter-spacing":3},label),
    sv("text",{x:60,y:70,"font-size":28,"text-anchor":"middle"},timeText),
    sv("text",{x:60.5,y:95,"font-size":14,"text-anchor":"middle","letter-spacing":1},dateText)));
  return svg;
}
function slot(label,e,k,tilt,fresh){
  const d=parseDay(k),dateText=pad(d.getMonth()+1)+"."+pad(d.getDate());
  return h("div",{class:"slot"},
    e?seal(label,fmtTime(e.t),dateText,tilt,fresh):h("div",{class:"seal-empty"},label),
    h("p",{class:"slot-meta"},e?placeText(e):"아직 없어요"),
    e&&e.memo?h("p",{class:"slot-memo"},"메모: "+e.memo):null);
}
function timeLine(label,e){
  return h("p",{class:"tl"},h("span",{class:"tl-k"},label),
    e?h("span",{class:"tl-t"},fmtTime(e.t)):h("span",{class:"tl-t none"},"없음"),
    e?h("span",{class:"tl-p"},placeText(e)):null,
    e&&e.lat!=null&&e.acc>=100?h("span",{class:"sub"},"오차 약 "+fmtDist(e.acc)):null,
    e?mapLink(e,label):null);
}
/* Someone still at work has no clock-out yet; that is not a missing record. */
function timeLines(r,k,st){
  const out=[];
  if(r.in||r.out||st==="none") out.push(timeLine("출근",r.in));
  if(r.out||st==="noout"||st==="none") out.push(timeLine("퇴근",r.out));
  return out;
}
function recRow(id,k,opts){
  const r=dayRec(id,k)||{},st=dayState(id,k),lv=leaveOn(id,k);
  const mid=h("div",{class:"rec-times"});
  if(st==="leave") mid.append(h("p",{class:"tl"},KIND.full));
  else put(mid,timeLines(r,k,st));
  if(r.out&&r.out.memo) mid.append(h("p",{class:"rec-memo"},"메모: "+r.out.memo));
  if(lv&&lv.kind!=="full") mid.append(h("p",{class:"rec-memo"},KIND[lv.kind]||"반차"));
  (r.hist||[]).forEach(e=>mid.append(h("p",{class:"rec-hist"},histLine(e))));
  const side=h("div",{class:"rec-side"});
  if(opts&&opts.ms!=null) side.append(h("b",{class:"rec-h"},fmtHours(opts.ms)));
  if(st!=="done") put(side,stateChip(st));
  if(opts&&opts.fixBtn) side.append(h("button",{class:"btn small",type:"button",onclick:()=>fixSheet(k)},"정정"));
  return h("div",{class:"row rec"},h("div",{class:"rec-date"},fmtDay(k)),mid,side);
}
function banners(){
  return [S.offline?h("p",{class:"banner"},"서버에 연결하지 못했어요."):null];
}
function termsList(){
  const s=S.settings;
  return h("ul",{class:"terms"},
    h("li",null,"수집하는 곳: "+(s.company_name||"회사")),
    h("li",null,"수집 항목: 출근·퇴근 버튼을 누를 때의 위치와 시각, 직접 적은 장소와 메모"),
    h("li",null,"목적: 출퇴근 확인과 근태 관리 (관리자가 확인, 동료에게는 근무 여부만 표시)"),
    h("li",null,"보관 기간: "+(s.retention||"미정")),
    h("li",null,"동의하지 않을 수 있으며, 그 경우 이 앱 대신 기존 방식으로 출퇴근합니다."));
}

/* ---------- signed-out and first-run screens ---------- */
function bindInput(el,obj,key){el.addEventListener("input",()=>{obj[key]=el.value;});return el;}
function viewAuth(){
  const a=ui.auth,up=ui.authMode==="signup";
  const f=h("form",{class:"fields",novalidate:true});
  if(up) f.append(field("이름",bindInput(h("input",{type:"text",id:"au-name",maxlength:"30",autocomplete:"name",value:a.name}),a,"name")));
  f.append(field(up?"아이디 (영문·숫자 4~20자)":"아이디",bindInput(h("input",{type:"text",id:"au-id",maxlength:up?"20":"80",autocomplete:"username",autocapitalize:"none",autocorrect:"off",spellcheck:"false",value:a.id}),a,"id")));
  f.append(field(up?"비밀번호 (8자 이상)":"비밀번호",bindInput(h("input",{type:"password",id:"au-pw",maxlength:"72",autocomplete:up?"new-password":"current-password",value:a.password}),a,"password")));
  if(up) f.append(field("비밀번호 확인",bindInput(h("input",{type:"password",id:"au-pw2",maxlength:"72",autocomplete:"new-password",value:a.password2}),a,"password2")));
  if(up) f.append(field("초대 코드",bindInput(h("input",{type:"text",id:"au-code",maxlength:"20",autocomplete:"off",autocapitalize:"characters",value:a.code}),a,"code")));
  f.append(h("p",{class:"err",role:"alert"},ui.authErr));
  f.append(h("button",{class:"btn primary wide",type:"submit",disabled:ui.authBusy},ui.authBusy?"확인하는 중":(up?"가입하기":"로그인")));
  f.addEventListener("submit",e=>{e.preventDefault();if(!ui.authBusy)(up?doSignup:doLogin)();});
  return [h("div",{class:"gate"},
    h("div",{class:"gate-head"},h("p",{class:"gate-title"},up?"가입":"출퇴근"),
      installKind()?h("button",{class:"btn small",type:"button",onclick:installTap},"앱 설치"):null),
    f,
    h("button",{class:"btn-quiet center",type:"button",onclick:()=>{ui.authMode=up?"login":"signup";ui.authErr="";renderAll();}},
      up?"로그인하기":"가입하기"),
    h("p",{class:"ver"},"버전 "+VERSION))];
}
function viewJoin(){
  const a=ui.auth;
  const f=h("form",{class:"fields",novalidate:true},
    field("이름",bindInput(h("input",{type:"text",id:"jn-name",maxlength:"30",autocomplete:"name",value:a.name}),a,"name")),
    field("초대 코드",bindInput(h("input",{type:"text",id:"jn-code",maxlength:"20",autocomplete:"off",autocapitalize:"characters",value:a.code}),a,"code")),
    h("p",{class:"err",role:"alert"},ui.authErr),
    h("button",{class:"btn primary wide",type:"submit",disabled:ui.authBusy},ui.authBusy?"확인하는 중":"가입 마치기"));
  f.addEventListener("submit",e=>{
    e.preventDefault();
    if(ui.authBusy) return;
    if(!a.name.trim()||!a.code.trim()){ui.authErr="이름과 초대 코드를 입력해 주세요.";renderAll();return;}
    doJoin(a.code.trim(),a.name.trim());
  });
  return [h("div",{class:"gate"},
    h("div",null,h("p",{class:"gate-title"},"초대 코드 확인")),
    f,h("button",{class:"btn-quiet center",type:"button",onclick:doLogout},"로그아웃"))];
}
function viewSetup(){
  if(!ui.setup) ui.setup={company:S.settings.company_name||"",retention:S.settings.retention||""};
  const d=ui.setup,err=h("p",{class:"err",role:"alert"});
  const f=h("form",{class:"fields",novalidate:true},
    field("회사명",bindInput(h("input",{type:"text",id:"su-company",maxlength:"60",value:d.company}),d,"company")),
    field("위치 기록 보관 기간",bindInput(h("input",{type:"text",id:"su-ret",maxlength:"100",placeholder:"예: 수집일로부터 1년",value:d.retention}),d,"retention")),
    err,h("button",{class:"btn primary wide",type:"submit"},"저장하고 계속"));
  f.addEventListener("submit",e=>{
    e.preventDefault();
    if(!d.company.trim()||!d.retention.trim()){err.textContent="회사명과 보관 기간을 모두 입력해 주세요.";return;}
    act(()=>call("mgr_settings",{p_company:d.company,p_code:S.settings.invite_code,p_retention:d.retention,p_radius:S.settings.office_radius||200}));
  });
  return [h("div",{class:"gate"},
    h("div",null,h("p",{class:"gate-title"},"처음 설정")),
    f,h("button",{class:"btn-quiet center",type:"button",onclick:doLogout},"로그아웃"))];
}
function viewWait(){
  return [h("div",{class:"gate"},
    h("div",null,h("p",{class:"gate-title"},"준비 중이에요"),
      h("p",{class:"gate-sub"},"관리자가 회사 설정을 마치면 쓸 수 있어요.")),
    h("div",{class:"btn-row"},
      h("button",{class:"btn primary",type:"button",onclick:()=>act(()=>Promise.resolve())},"다시 확인"),
      h("button",{class:"btn",type:"button",onclick:doLogout},"로그아웃")))];
}
/* ---------- the door: the phone's own location question is the consent ---------- */
/* A page cannot answer the phone's permission question for the person, so the app does not
   ask a second question of its own. The notice is on screen, the phone asks, and "allow" is
   recorded as agreeing to the notice. Only when the phone is not going to ask (it already
   allows this site, or the notice changed after someone had agreed) is there one button instead. */
const gate={state:"idle",code:null,run:0,hint:false,ps:null};
function permQuery(){
  try{
    if(navigator.permissions&&navigator.permissions.query)
      return Promise.resolve(navigator.permissions.query({name:"geolocation"})).catch(()=>null);
  }catch(e){}
  return Promise.resolve(null);
}
/* Another app's built-in browser answers a flat "no" here whatever the phone really thinks
   (it has no way to know), so there a "no" is not taken as an answer. */
function permOf(st){
  const v=st&&st.state;
  if(v!=="granted"&&v!=="denied"&&v!=="prompt") return "unknown";
  return v==="denied"&&IN_APP&&!standalone()?"unknown":v;
}
function permState(){return permQuery().then(permOf);}
/* Ask the phone. A fix that fails for another reason still means the person allowed it. */
function askPhone(){
  return new Promise(res=>{
    if(!navigator.geolocation){res("unsupported");return;}
    navigator.geolocation.getCurrentPosition(()=>res("granted"),e=>res(e&&e.code===1?"denied":"granted"),
      {enableHighAccuracy:false,timeout:10000,maximumAge:600000});
  });
}
async function agree(){
  gate.state="saving";renderAll();
  try{
    await call("consent",{p_agree:true});
    gate.state="idle";
    await refresh();renderAll();
  }catch(e){gate.state="confirm";renderAll();toast(errText(e));}
}
/* Not allowed: the app is closed for this person, and the record says so (once, not at every visit). */
async function refuse(){
  const me=S.me||{},known=!me.consent_at&&me.consent_version===S.settings.consent_version;
  if(!known){try{await call("consent",{p_agree:false});await refresh();}catch(e){}}
  if(S.phase==="consent"||S.phase==="app"){S.phase="consent";gate.state="blocked";notePerm();}
  renderAll();
}
/* While the app is closed, the phone's answer about location is read again whenever it may
   have changed: when its switch flips, when the person comes back to the app, and after a
   press on the phone's own button.
   - Allowed after a press on that button: that is the person's consent, as with the first question.
   - Allowed some other way (in the phone's settings): on to the notice, with its one button.
   - Back to "not asked yet" from a flat "no": the gate runs again, and the phone asks.
   - Still a flat "no" after a press: one more line says where the switch is. */
let permSt=null,pressedAt=0;
const closed=()=>S.phase==="consent"&&gate.state==="blocked";
function notePerm(){
  permQuery().then(st=>{
    gate.ps=permOf(st);
    try{
      if(permSt) permSt.onchange=null;
      permSt=st;
      if(st) st.onchange=recheck;
    }catch(e){}
  });
}
function recheck(){
  if(!closed()) return;
  permState().then(v=>{
    if(!closed()) return;
    const pressed=GEO_BTN&&Date.now()-pressedAt<120000;
    if(v==="granted"){
      if(pressed){agree();return;}
      gate.state="idle";gate.hint=false;gate.ps=null;renderAll();
    }else if(v==="prompt"){
      if(GEO_BTN||gate.ps!=="denied") return;
      gate.state="idle";gate.hint=false;gate.ps=null;renderAll();
    }else if(v==="denied"&&pressed&&!gate.hint){gate.hint=true;hintUnderButton();}
  });
}
/* On an iPhone a "no" holds for as long as the page stays loaded; loaded again, the phone asks
   afresh. So a retry by hand that is refused on the spot loads the page again, though not
   twice in a row: if the phone still will not ask, the screen says where its switch is. */
function reloadForRetry(){
  try{
    if(Date.now()-(+sessionStorage.getItem("cg-retry")||0)<20000) return false;
    sessionStorage.setItem("cg-retry",String(Date.now()));
    location.reload();
    return true;
  }catch(e){return false;}
}
/* The phone's own location button (Chrome 144 and later). A script cannot make a phone ask
   again after a "no"; a press on this button can, because the phone knows the press is the
   person's. Allowing there is the consent, exactly as with the first question. One button is
   kept for as long as the closed screen is up, so its question is never pulled off the page.
   Used where it is known to carry its question: Chrome itself, and browsers on a computer.
   Another app's built-in browser does not have it, and other phone browsers draw their own
   permission windows (whatever they call themselves in "desktop site" mode), so those keep
   the retry button. */
const GEO_BTN=typeof HTMLGeolocationElement==="function"&&!(IN_APP&&!standalone())&&(!ON_ANDROID||ON_CHROME)
  &&!/SamsungBrowser|Whale|OPR\/|YaBrowser|DuckDuckGo/i.test(UA);
let geoEl=null;
function geoButton(){
  if(geoEl) return geoEl;
  const g=geoEl=document.createElement("geolocation");
  g.id="gate-geo";g.className="geo-btn";g.setAttribute("lang","ko");
  const mine=()=>g===geoEl&&closed();
  const soon=ms=>setTimeout(()=>{if(mine()) recheck();},ms);
  g.addEventListener("click",()=>{pressedAt=Date.now();soon(3000);});
  g.addEventListener("location",()=>{
    if(!mine()) return;
    const e=g.error;
    /* a position, or a fix that failed for some other reason: either way the person allowed it */
    if(g.position||(e&&e.code!==1)) agree(); else soon(400);
  });
  /* the phone's question has closed: a moment later the phone says what was chosen */
  g.addEventListener("promptaction",()=>soon(400));
  g.addEventListener("promptdismiss",()=>soon(400));
  return g;
}
const closedSig=()=>"closed|"+gate.code+"|"+gate.hint;
const geoHint=()=>h("p",{class:"note",id:"gate-hint"},"버튼을 눌러도 안 되면 "+switchHint());
/* Added under the buttons as it is, so that the button stays exactly where it was. */
function hintUnderButton(){
  const row=geoEl&&geoEl.parentNode,box=row&&row.parentNode;
  if(!box||document.getElementById("gate-hint")) return;
  box.append(geoHint());
  viewEl.setAttribute("data-sig",closedSig());
}
async function runGate(byTap){
  if(S.phase!=="consent") return;
  const my=++gate.run,me=S.me||{};
  const changed=!!me.consent_at&&me.consent_version!==S.settings.consent_version;
  if(!byTap){
    const ps=changed?"granted":await permState();
    if(my!==gate.run||S.phase!=="consent") return;
    if(ps==="granted"){gate.state="confirm";renderAll();return;}
    /* The phone already says no, and for a page that asks it will not put its question again.
       Straight to the closed screen, where there is a way to be asked. Nothing goes on record. */
    if(ps==="denied"){gate.code=1;gate.hint=!GEO_BTN;gate.state="blocked";notePerm();renderAll();return;}
  }
  gate.state="asking";renderAll();
  const t0=Date.now(),r=await askPhone();
  if(my!==gate.run||S.phase!=="consent") return;
  if(r==="granted"){await agree();return;}
  gate.code=r==="unsupported"?0:1;
  /* Answered in an instant, or no way to ask at all: the phone decided by itself and nobody
     was asked. That is a switch to find, not a person's "no", so nothing goes on record and
     the screen says where the switch is. (An iPhone reports "not asked yet" even when the
     site is set to deny, so this cannot be known before asking.) */
  const byItself=r==="unsupported"||Date.now()-t0<1000;
  gate.hint=byItself&&r==="denied"&&!GEO_BTN;
  if(byItself){
    if(byTap&&r==="denied"&&!GEO_BTN){
      /* Loading the page again helps only where the phone might ask afresh; where it says a flat "no", it will not. */
      const ps=await permState();
      if(my!==gate.run||S.phase!=="consent") return;
      if(ps!=="denied"&&reloadForRetry()) return;
    }
    gate.state="blocked";notePerm();renderAll();return;
  }
  await refuse();
}
function startGate(){
  if(S.phase!=="consent"||gate.state!=="idle") return;
  gate.state="checking";
  runGate(false);
}
/* Withdrawing later: signed out, and clocking in and out goes back to the original way. */
async function declineAndLeave(){
  try{await call("consent",{p_agree:false});}catch(e){}
  ownSignOut=true;
  try{await sb.auth.signOut();}catch(e){}
  resetState();S.phase="declined";ui.authMode="login";ui.authErr="";
  closeSheet();renderAll();
}
function viewConsent(){
  if(gate.state==="blocked") return viewBlocked();
  const me=S.me||{},changed=!!me.consent_at&&me.consent_version!==S.settings.consent_version;
  const kids=[h("div",null,h("p",{class:"gate-title"},changed?"안내가 바뀌었어요":"위치 사용 안내"))];
  if(gate.state==="asking") kids.push(h("p",{class:"ask",role:"status"},"휴대폰의 위치 창에서 ‘허용’을 누르면 동의로 기록돼요."));
  kids.push(h("div",{class:"box"},termsList()));
  if(gate.state==="confirm"){
    kids.push(h("div",{class:"fields"},
      h("button",{class:"btn primary wide",type:"button",onclick:agree},changed?"확인하고 계속하기":"동의하고 시작하기"),
      h("button",{class:"btn wide",type:"button",onclick:declineAndLeave},"동의하지 않음")));
  }
  if(gate.state==="asking") kids.push(h("button",{class:"btn-quiet center",type:"button",onclick:()=>runGate(true)},"위치 창 다시 띄우기"));
  return [h("div",{class:"gate"},kids)];
}
function viewBlocked(){
  const cant=gate.code===0;
  const kids=[h("div",null,h("p",{class:"gate-title"},"앱을 닫았어요"),
    h("p",{class:"gate-sub"},cant?"이 브라우저에서는 쓸 수 없어요. Safari나 Chrome에서 열어 주세요.":"위치 사용에 동의해야 쓸 수 있어요."))];
  /* Refused by another app's built-in browser: the way out to a real one. */
  const out=gate.hint&&IN_APP&&!standalone()&&(IN_KAKAO||ON_ANDROID)?h("a",{class:"btn",id:"gate-out",href:outsideHref()},(IN_KAKAO?"브라우저":"Chrome")+"에서 열기"):null;
  const bye=h("button",{class:"btn",type:"button",onclick:doLogout},"로그아웃");
  if(GEO_BTN&&!cant){
    /* Agreeing happens right here, so what is agreed to is on the screen again. */
    kids.push(h("div",{class:"box"},termsList()),
      h("p",{class:"ask"},"아래 버튼을 누르고 ‘허용’을 고르면 동의로 기록돼요."),
      h("div",{class:"btn-row"},geoButton(),bye));
    if(gate.hint) kids.push(geoHint());
  } else {
    if(gate.hint) kids.push(h("p",{class:"note"},switchHint()));
    kids.push(h("div",{class:"btn-row"},
      h("button",{class:"btn primary",type:"button",onclick:()=>runGate(true)},"다시 시도"),out,bye));
  }
  return [h("div",{class:"gate"},kids)];
}
function viewDeclined(){
  return [h("div",{class:"gate"},
    h("div",null,h("p",{class:"gate-title"},"앱을 닫았어요"),
      h("p",{class:"gate-sub"},"위치 사용에 동의해야 쓸 수 있어요.")),
    h("div",{class:"btn-row"},h("button",{class:"btn",type:"button",onclick:()=>{S.phase="auth";renderAll();}},"로그인")))];
}
function viewMessage(title,sub,retry){
  return [h("div",{class:"gate"},
    h("div",null,h("p",{class:"gate-title"},title),h("p",{class:"gate-sub"},sub)),
    h("div",{class:"btn-row"},
      retry?h("button",{class:"btn primary",type:"button",onclick:()=>enter()},"다시 시도"):null,
      S.session?h("button",{class:"btn",type:"button",onclick:doLogout},"로그아웃"):null))];
}

/* ---------- view: employee, today ---------- */
function openShift(){
  /* a shift that started yesterday and is still going: the clock-out button belongs to it */
  const me=S.me.id,y=openYesterday(me);
  return (y&&!dayRec(me,todayKey())&&smallHours()&&!pendingOut(me,y))?y:null;
}
function geoAlert(which){
  if(!ui.geoErr||ui.geoErr.which!==which) return null;
  return h("div",{class:"alert"},h("p",null,geoErrText(ui.geoErr.code)),
    h("div",{class:"btn-row"},
      h("button",{class:"btn small primary",type:"button",onclick:()=>doClock(which)},"다시 시도"),
      /* Only a failed fix may be recorded without a place. A switched-off permission may not. */
      ui.geoErr.code===2||ui.geoErr.code===3?h("button",{class:"btn small",type:"button",onclick:()=>doClock(which,true)},"위치 없이 기록"):null));
}
function actionArea(r,carry){
  const box=h("section",{class:"action","aria-label":"출퇴근 기록"});
  if(r&&r.out&&!carry){
    box.append(h("p",{class:"done"},r.in?"오늘 기록을 마쳤어요.":"출근 기록이 없어요. 정정을 요청해 주세요."));
    return box;
  }
  const working=!!(carry||(r&&r.in));
  const which=working?"out":"in";
  /* Place and memo are optional, so they stay folded away until someone wants them. */
  const open=ui.noteOpen||!!ui.place||!!(working&&ui.memo);
  if(open){
    const place=h("input",{type:"text",id:"place",maxlength:"40",placeholder:"예: 수원 ○○상사",value:ui.place});
    place.addEventListener("input",()=>{ui.place=place.value;});
    const fields=h("div",{class:"fields"},field("장소 (선택)",place));
    if(working){
      const memo=h("input",{type:"text",id:"memo",maxlength:"80",value:ui.memo});
      memo.addEventListener("input",()=>{ui.memo=memo.value;});
      fields.append(field("메모 (선택)",memo));
    }
    box.append(fields);
  }
  put(box,geoAlert(which));
  const label=ui.busy==="geo"?"위치 확인 중":ui.busy==="save"?"기록하는 중":ui.cool&&working?"출근했어요":(working?"퇴근할게요":"출근할게요");
  box.append(h("button",{class:"stampbtn"+(ui.busy?" small-text":""),type:"button",id:"stamp",disabled:!!ui.busy||!!(ui.cool&&working),onclick:()=>doClock(which)},label));
  if(!ui.busy){
    const more=[];
    if(!open) more.push(h("button",{class:"btn-quiet",type:"button",onclick:()=>{
      ui.noteOpen=true;renderAll();
      const el=document.getElementById("place");if(el) el.focus();
    }},working?"장소·메모 추가":"장소 추가"));
    /* Not while yesterday's record is open: the server would take this clock-out as yesterday's. */
    if(!working&&!openYesterday(S.me.id)) more.push(h("button",{class:"btn-quiet",type:"button",onclick:()=>doClock("out")},"출근 없이 퇴근만 기록"));
    if(more.length) box.append(h("div",{class:"quiet-row"},more));
  }
  return box;
}
/* A day with a clock-in and no clock-out, and no request already waiting for it. */
function missedOut(){
  const me=S.me.id,today=todayKey();
  const waiting={};
  fixesOf(me).forEach(c=>{if(c.status==="pending"&&c.which==="out") waiting[c.day]=1;});
  for(let k=addDays(today,-1),n=0;n<14;k=addDays(k,-1),n++){
    if(dayState(me,k)==="noout"&&!waiting[k]) return k;
  }
  return null;
}
/* The time is all that is asked for; it goes to a manager as an ordinary correction request. */
function missedCard(k){
  const me=S.me.id,r=dayRec(me,k),inAt=fmtTime(r.in.t);
  /* Someone who worked through the night and is leaving only now can say so, while the server still counts it as that shift. */
  const closeNow=openYesterday(me)===k&&!dayRec(me,todayKey());
  const tm=h("input",{type:"time",id:"miss-time",value:ui.missTime||""});
  tm.addEventListener("input",()=>{ui.missTime=tm.value;});
  const err=h("p",{class:"err",role:"alert"});
  return h("section",{class:"fixnow","aria-label":"퇴근 누락"},
    h("h2",null,fmtDay(k)+" 퇴근 기록이 없어요"),
    h("p",{class:"sub"},"출근 "+inAt),
    h("div",{class:"fixnow-row"},field("퇴근한 시각",tm),
      h("button",{class:"btn primary",type:"button",onclick:()=>{
        const v=tm.value;
        if(!v){err.textContent="퇴근한 시각을 입력해 주세요.";tm.focus();return;}
        if(v<=inAt){err.textContent="출근 시각보다 늦은 시각을 입력해 주세요.";tm.focus();return;}
        ui.missTime="";
        act(()=>call("fix_request",{p_day:k,p_which:"out",p_time:v,p_place:"",p_reason:"퇴근 누락"}),"퇴근 시각을 보냈어요.");
      }},"보내기")),
    err,
    closeNow?geoAlert("out"):null,
    closeNow&&!ui.busy?h("button",{class:"btn-quiet",type:"button",onclick:()=>doClock("out")},"지금 퇴근으로 기록"):null);
}
function myRecentDays(id,n){
  const first=firstDay(id),out=[];
  if(!first) return out;
  const has=new Set(daysWithData(id));
  for(let k=addDays(todayKey(),-1);k>=first&&out.length<n;k=addDays(k,-1)){
    if(!isOff(k)||has.has(k)) out.push(k);
  }
  return out;
}
function recentSection(){
  const me=S.me.id,sec=h("section",{class:"sec"});
  sec.append(h("div",{class:"sec-head"},h("h2",null,"지난 기록"),
    h("button",{class:"btn small",type:"button",onclick:()=>fixSheet(null)},"정정 요청")));
  const days=myRecentDays(me,10);
  if(!days.length) sec.append(h("p",{class:"empty"},"지난 기록이 없어요."));
  else sec.append(h("div",{class:"rows"},days.map(k=>recRow(me,k,{fixBtn:true}))));
  const fixes=fixesOf(me).sort((a,b)=>b.createdAt-a.createdAt).slice(0,5);
  if(fixes.length){
    sec.append(h("h3",null,"보낸 정정 요청"));
    sec.append(h("div",{class:"rows"},fixes.map(c=>{
      const st=c.status==="approved"?["반영됨","ok"]:c.status==="rejected"?["반려됨","bad"]:["확인 대기","wait"];
      return h("div",{class:"row"},h("div",{class:"row-head"},h("p",null,fixLabel(c)),chip(st[0],st[1])),
        h("p",{class:"sub"},"사유: "+c.reason),
        c.rejectReason?h("p",{class:"sub"},"반려 사유: "+c.rejectReason):null);
    })));
  }
  return sec;
}
function viewToday(){
  const me=S.me.id,k=todayKey(),carry=openShift(),r=dayRec(me,carry||k),lv=leaveOn(me,k);
  const out=banners();
  out.push(installStrip());
  const notices=myNotices();
  if(notices.length){
    out.push(h("section",{class:"notice"},h("h2",null,"새 알림"),
      h("ul",null,notices.slice(0,5).map(n=>h("li",null,n.text))),
      h("button",{class:"btn small",type:"button",onclick:()=>act(()=>call("mark_seen"))},"확인했어요")));
  }
  const miss=missedOut();
  if(miss) out.push(missedCard(miss));
  out.push(h("section",{class:"daycard","aria-label":"오늘의 출근부"},
    h("div",{class:"daycard-head"},
      h("div",null,h("p",{class:"who"},nameOf(me)),h("p",{class:"date"},fmtDay(k,true)+(S.off[k]?", "+S.off[k].name:""))),
      h("p",{class:"clock",id:"clock"},nowHM())),
    h("div",{class:"slots"},
      slot("출근",r&&r.in,carry||k,-7,ui.justStamped==="in"),
      slot("퇴근",r&&r.out,carry||k,5,ui.justStamped==="out")),
    carry?h("p",{class:"daycard-foot"},"어제 퇴근이 비어 있어요. 지금 누르면 어제 기록에 남아요."):null,
    lv?h("p",{class:"daycard-foot"},"오늘은 "+KIND[lv.kind]+"예요."):null));
  out.push(actionArea(r,carry),recentSection());
  return out;
}

/* ---------- the leave calendar ---------- */
/* One month at a time. Everyone sees approved leave: whose, which days, whole or half day.
   A manager also sees requests still waiting; an employee sees only their own. */
const cal={ym:null,data:{},failed:{},loading:null};
function monthInfo(ym){
  const y=+ym.slice(0,4),m=+ym.slice(5,7),n=new Date(y,m,0).getDate();
  return {from:ym+"-01",to:ym+"-"+pad(n),days:n,first:new Date(y,m-1,1).getDay()};
}
function loadCal(ym){
  if(cal.loading===ym) return;
  cal.loading=ym;
  const b=monthInfo(ym);
  call("leave_calendar",{p_from:b.from,p_to:b.to}).then(
    rows=>{cal.data[ym]=rows||[];delete cal.failed[ym];},
    ()=>{cal.failed[ym]=true;}
  ).then(()=>{cal.loading=null;if(S.phase==="app") renderAll();});
}
function calSection(){
  const today=todayKey(),me=S.me.id;
  if(!cal.ym) cal.ym=today.slice(0,7);
  const ym=cal.ym,b=monthInfo(ym),rows=cal.data[ym];
  if(!rows&&!cal.failed[ym]) loadCal(ym);
  const byDay={};
  (rows||[]).forEach(l=>{
    for(let d=l.from_day<b.from?b.from:l.from_day;d<=l.to_day&&d<=b.to;d=addDays(d,1)) (byDay[d]=byDay[d]||[]).push(l);
  });
  const body=h("tbody");
  let tr=h("tr");
  for(let i=0;i<b.first;i++) tr.append(h("td"));
  for(let n=1;n<=b.days;n++){
    const d=ym+"-"+pad(n);
    const list=(byDay[d]||[]).slice().sort((x,y)=>(y.user_id===me)-(x.user_id===me));
    const off=S.off[d],room=off?1:2;
    const kids=[h("span",{class:"cal-num"+(off?" off":"")},String(n))];
    if(off) kids.push(h("span",{class:"cal-hol"},off.name.replace(/\(.*\)$/,"")));
    list.slice(0,room).forEach(l=>kids.push(h("span",{class:"cal-name"+(l.user_id===me?" mine":"")+(l.status==="pending"?" wait":"")},l.name+(l.kind==="full"?"":"½"))));
    if(list.length>room) kids.push(h("span",{class:"cal-more"},"+"+(list.length-room)));
    const td=h("td",{class:d===today?"cal-today":null});
    if(list.length) td.append(h("button",{class:"cal-day",type:"button","aria-label":fmtDay(d,true)+(off?", "+off.name:"")+", 휴가 "+list.length+"명",onclick:()=>calDaySheet(d,list)},kids));
    else td.append(h("div",{class:"cal-day"},kids));
    tr.append(td);
    if((b.first+n)%7===0){body.append(tr);tr=h("tr");}
  }
  if(tr.childNodes.length){while(tr.childNodes.length<7) tr.append(h("td"));body.append(tr);}
  const move=n=>{cal.ym=shiftMonth(ym,n);renderAll();};
  return h("section",{class:"sec"},
    h("div",{class:"sec-head"},h("h2",null,"휴가 달력"),
      h("div",{class:"cal-nav"},
        h("button",{class:"btn small",type:"button","aria-label":"이전 달",onclick:()=>move(-1)},"‹"),
        h("span",{class:"cal-ym"},+ym.slice(0,4)+"년 "+(+ym.slice(5,7))+"월"),
        h("button",{class:"btn small",type:"button","aria-label":"다음 달",onclick:()=>move(1)},"›"))),
    h("table",{class:"cal"},
      h("thead",null,h("tr",null,WD.map(w=>h("th",{scope:"col"},w)))),body),
    cal.failed[ym]?h("button",{class:"btn-quiet center",type:"button",onclick:()=>{delete cal.failed[ym];renderAll();}},"달력 다시 불러오기"):null);
}
function calDaySheet(d,list){
  openSheet(fmtDay(d,true),()=>h("div",{class:"sheet-body"},S.off[d]?h("p",{class:"sub"},S.off[d].name):null,h("div",{class:"rows"},list.map(l=>h("div",{class:"row"},
    h("div",{class:"row-head"},h("p",{class:"strong"},l.name),l.status==="pending"?chip("승인 대기","wait"):null),
    h("p",{class:"sub"},KIND[l.kind]+(l.to_day!==l.from_day?", "+fmtDay(l.from_day)+" ~ "+fmtDay(l.to_day):"")))))));
}

/* ---------- view: employee, leave ---------- */
function leaveItem(l){
  const today=todayKey(),st=leaveStatus(l);
  const row=h("div",{class:"row"},h("div",{class:"row-head"},h("p",{class:"strong"},leaveLabel(l)),chip(st[0],st[1])));
  if(l.status==="rejected"&&l.rejectReason) row.append(h("p",{class:"sub"},"반려 사유: "+l.rejectReason));
  if(l.req) row.append(h("p",{class:"sub"},(l.req.type==="cancel"?"취소를 요청했어요.":"변경을 요청했어요: "+leaveLabel(l.req))+(l.req.note?" 메모: "+l.req.note:"")));
  const btns=[];
  if(l.status==="pending"){
    btns.push(h("button",{class:"btn small",type:"button",onclick:()=>leaveEditSheet(l)},"수정"),
      h("button",{class:"btn small",type:"button",onclick:()=>act(()=>call("leave_withdraw",{p_id:l.id}),"신청을 취소했어요.")},"신청 취소"));
  } else if(l.status==="approved"&&l.req){
    btns.push(h("button",{class:"btn small",type:"button",onclick:()=>act(()=>call("leave_ask_withdraw",{p_id:l.id}),"요청을 거뒀어요.")},"요청 거두기"));
  } else if(l.status==="approved"&&l.to>=today){
    btns.push(h("button",{class:"btn small",type:"button",onclick:()=>leaveAskSheet(l,"change")},"변경 요청"),
      h("button",{class:"btn small",type:"button",onclick:()=>leaveAskSheet(l,"cancel")},"취소 요청"));
  }
  if(btns.length) row.append(h("div",{class:"btn-row"},btns));
  const hist=l.hist.slice(-3);
  if(hist.length) row.append(h("ul",{class:"hist"},hist.map(e=>h("li",null,histLine(e)))));
  return row;
}
function viewLeave(){
  const me=S.me.id,out=banners();
  out.push(calSection());
  if(!ui.leaveForm){const d=nextWorkday(todayKey());ui.leaveForm={kind:"full",from:d,to:d};}
  const lf=leaveFields("lv",ui.leaveForm,v=>{ui.leaveForm=v;});
  out.push(h("section",{class:"sec"},h("h2",null,"휴가 신청"),lf.node,
    h("div",{class:"btn-row"},h("button",{class:"btn primary",type:"button",onclick:()=>{
      const v=lf.read();
      if(v.err){toast(v.err);return;}
      act(()=>call("leave_request",{p_kind:v.kind,p_from:v.from,p_to:v.to}),"휴가를 신청했어요.");
    }},"휴가 신청하기"))));
  const list=leavesOf(me).filter(l=>l.status!=="withdrawn").sort((a,b)=>a.from<b.from?1:-1);
  out.push(h("section",{class:"sec"},h("h2",null,"내 휴가"),
    list.length?h("div",{class:"rows"},list.map(leaveItem))
      :h("p",{class:"empty"},"신청한 휴가가 없어요.")));
  return out;
}

/* ---------- view: employee, colleagues ---------- */
function viewTeam(){
  const me=S.me.id;
  const items=S.team.slice().sort((a,b)=>a.id===me?-1:b.id===me?1:(a.working===b.working?a.name.localeCompare(b.name,"ko"):a.working?-1:1));
  const n=items.filter(x=>x.working).length;
  const out=banners();
  out.push(h("section",{class:"sec"},h("h2",null,"지금 근무 중 "+n+"명, 부재 "+(items.length-n)+"명"),
    h("div",{class:"rows"},items.map(x=>h("div",{class:"row"},
      h("div",{class:"row-head"},nameTag(x.id),x.working?chip("근무 중","ok"):chip("부재","idle")))))));
  return out;
}

/* ---------- view: employee, me ---------- */
/* A settings line: what it is, what it is now, and one button that opens the form. */
function setRow(label,value,btn,onTap,sub){
  return h("div",{class:"set"},
    h("div",{class:"set-main"},h("p",{class:"set-k"},label),value?h("p",{class:"set-v"},value):null,sub?h("p",{class:"sub"},sub):null),
    btn?h("button",{class:"btn small",type:"button","aria-label":label+" "+btn,onclick:onTap},btn):null);
}
function nameSheet(){
  openSheet("이름 변경",()=>{
    const inp=h("input",{type:"text",id:"me-name",maxlength:"30",value:S.me.name});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},field("이름",inp),err,btnRow("저장",()=>{
      const v=inp.value.trim();
      if(!v){err.textContent="이름을 입력해 주세요.";inp.focus();return;}
      closeSheet();
      act(()=>call("set_name",{p_name:v}),"이름을 바꿨어요.");
    }));
  });
}
function passwordSheet(){
  openSheet("비밀번호 변경",()=>{
    const cur=h("input",{type:"password",id:"pw-cur",maxlength:"72",autocomplete:"current-password"});
    const nw=h("input",{type:"password",id:"pw-new",maxlength:"72",autocomplete:"new-password"});
    const nw2=h("input",{type:"password",id:"pw-new2",maxlength:"72",autocomplete:"new-password"});
    const err=h("p",{class:"err",role:"alert"});
    const ok=h("button",{class:"btn primary",type:"submit"},"비밀번호 바꾸기");
    const form=h("form",{class:"sheet-body",novalidate:true},
      field("현재 비밀번호",cur),field("새 비밀번호 (8자 이상)",nw),field("새 비밀번호 확인",nw2),err,
      h("div",{class:"btn-row end"},h("button",{class:"btn",type:"button",onclick:closeSheet},"취소"),ok));
    form.addEventListener("submit",async e=>{
      e.preventDefault();
      if(ok.disabled) return;
      ok.disabled=true;ok.textContent="바꾸는 중";err.textContent="";
      const m=await changePassword(cur.value,nw.value,nw2.value);
      if(m){err.textContent=m;ok.disabled=false;ok.textContent="비밀번호 바꾸기";return;}
      closeSheet();toast("비밀번호를 바꿨어요.");
    });
    return form;
  });
}
function viewMe(){
  const out=banners(),email=(S.session&&S.session.user&&S.session.user.email)||"";
  out.push(h("section",{class:"sec"},h("h2",null,"내 정보"),
    h("div",{class:"sets"},
      setRow("아이디",idOf(email)),
      setRow("역할",S.isMgr?"관리자":"직원"),
      setRow("이름",S.me.name,"변경",nameSheet),
      setRow("비밀번호","","변경",passwordSheet))));
  out.push(h("section",{class:"sec"},h("h2",null,"위치 정보 제공 동의"),
    h("div",{class:"row-head"},h("p",null,S.me.consent_at?fmtDay(kstDay(Date.parse(S.me.consent_at)))+" 동의":"동의"),chip("동의함","ok")),
    h("details",null,h("summary",null,"안내 보기"),h("div",{class:"box"},termsList())),
    h("div",{class:"btn-row"},h("button",{class:"btn small danger",type:"button",onclick:()=>{
      if(!ui.withdrawArmed){
        ui.withdrawArmed=true;renderAll();
        setTimeout(()=>{if(ui.withdrawArmed){ui.withdrawArmed=false;scheduleRender();}},4000);
        return;
      }
      ui.withdrawArmed=false;declineAndLeave();
    }},ui.withdrawArmed?"한 번 더 누르면 철회돼요":"동의 철회"))));
  out.push(h("section",{class:"sec"},
    h("div",{class:"btn-row"},
      installKind()?h("button",{class:"btn",type:"button",onclick:installTap},"앱 설치"):null,
      h("button",{class:"btn",type:"button",onclick:doLogout},"로그아웃")),
    h("p",{class:"ver"},"버전 "+VERSION)));
  return out;
}
/* The current password is checked by signing in with it; only then is the new one set.
   Answers with what went wrong, or with nothing when the password is changed. */
async function changePassword(cur,next,next2){
  const email=S.session&&S.session.user&&S.session.user.email;
  if(!cur) return "현재 비밀번호를 입력해 주세요.";
  if(next.length<8) return "새 비밀번호는 8자 이상으로 정해 주세요.";
  if(next!==next2) return "새 비밀번호 두 칸이 서로 달라요. 다시 입력해 주세요.";
  if(next===cur) return "지금 쓰는 비밀번호와 다른 것으로 정해 주세요.";
  const a=await sb.auth.signInWithPassword({email:email,password:cur});
  if(a.error){
    const wrong=a.error.code==="invalid_credentials"||/invalid login/i.test(a.error.message||"");
    return wrong?"현재 비밀번호가 맞지 않아요.":authErrText(a.error);
  }
  S.session=a.data.session;
  const r=await sb.auth.updateUser({password:next});
  return r.error?authErrText(r.error):"";
}

/* ---------- view: manager, daily status ---------- */
function stat(n,label){return h("div",{class:"stat"},h("b",null,String(n)),h("span",null,label));}
function viewMToday(){
  const today=todayKey(),k=ui.mDay||today,all=mgrIds(false);
  const agreedNow=id=>{const p=S.people[id];return !!(p&&p.consent_at&&p.consent_version===S.settings.consent_version);};
  const hasRec=id=>{const r=dayRec(id,k);return !!(r&&(r.in||r.out));};
  const ids=all.filter(id=>agreedNow(id)||hasRec(id)||leaveOn(id,k));
  const outside=all.filter(id=>ids.indexOf(id)<0);
  const rows=ids.map(id=>({id:id,st:dayState(id,k)}));
  const cnt=s=>rows.filter(x=>s.indexOf(x.st)>=0).length;
  const out=banners();
  out.push(installStrip());
  out.push(h("div",{class:"stepper"},
    h("button",{class:"btn small",type:"button",onclick:()=>{ui.mDay=prevWorkday(k);renderAll();}},"이전 근무일"),
    h("p",{class:"stepper-label"},fmtDay(k,true)+(k===today?" 오늘":""),S.off[k]?h("small",null,S.off[k].name):null),
    h("button",{class:"btn small",type:"button",disabled:k>=today,onclick:()=>{const n=nextWorkday(k);ui.mDay=n>=today?null:n;renderAll();}},"다음 근무일")));
  out.push(k===today
    ?h("div",{class:"stats"},stat(cnt(["working"]),"근무 중"),stat(cnt(["done","noin"]),"퇴근"),stat(cnt(["leave"]),"휴가"),
        isOff(k)?stat(cnt(["off"]),"휴무"):stat(cnt(["notyet"]),"출근 전"))
    :h("div",{class:"stats"},stat(cnt(["done","working","noout","noin"]),"출근"),stat(cnt(["leave"]),"휴가"),stat(cnt(["noout","noin","none"]),"확인 필요")));
  if(k===today){
    const y=prevWorkday(today);
    const miss=ids.filter(id=>["noout","noin","none"].indexOf(dayState(id,y))>=0);
    if(miss.length) out.push(h("div",{class:"alert"},
      h("p",null,fmtDay(y)+"에 확인이 필요한 기록이 "+miss.length+"건 있어요: "+miss.map(nameOf).join(", ")),
      h("div",{class:"btn-row"},h("button",{class:"btn small",type:"button",onclick:()=>{ui.mDay=y;renderAll();viewEl.scrollTop=0;}},"그날 기록 보기"))));
  }
  const order={noout:0,noin:0,none:0,working:1,done:2,notyet:3,leave:4,off:5,na:6,future:6};
  rows.sort((a,b)=>order[a.st]-order[b.st]);
  out.push(h("section",{class:"sec"},h("div",{class:"rows"},rows.map(x=>{
    const r=dayRec(x.id,k)||{},lv=leaveOn(x.id,k);
    const open=()=>{ui.mPerson=x.id;ui.st={ym:k.slice(0,7)===today.slice(0,7)?null:k.slice(0,7),a:"",b:"",year:false};go("m-records");};
    /* The whole card opens that person's records. The name is the real button, for keyboards and screen readers. */
    const row=h("div",{class:"row tap",onclick:e=>{if(!e.target.closest("a,button")) open();}},
      h("div",{class:"row-head"},h("button",{class:"p-open",type:"button",onclick:open},nameTag(x.id)),
        h("span",{class:"row-end"},stateChip(x.st),h("span",{class:"chev","aria-hidden":"true"},"›"))));
    if(["leave","na","notyet","future","off"].indexOf(x.st)<0) put(row,timeLines(r,k,x.st));
    if(r.out&&r.out.memo) row.append(h("p",{class:"rec-memo"},"메모: "+r.out.memo));
    if(lv) row.append(h("p",{class:"sub"},"승인된 "+KIND[lv.kind]));
    return row;
  }))));
  if(outside.length) out.push(h("section",{class:"sec"},h("h2",null,"앱을 쓰지 않는 직원 "+outside.length+"명"),
    h("div",{class:"rows"},outside.map(id=>h("div",{class:"row"},h("div",{class:"row-head"},nameTag(id),chip("앱 미사용","idle")))))));
  return out;
}

/* ---------- numbers: hours and days over any period ---------- */
/* Hours worked. A day of six hours or more between clock-in and clock-out has lunch in it, so
   an hour comes off; a morning-only or afternoon-only day is counted as it stands. */
const LUNCH_FROM=6*3600000,LUNCH=3600000,WEEK_CAP=52*3600000;
const netMs=span=>span>=LUNCH_FROM?span-LUNCH:span;
const LUNCH_NOTE="근무시간은 6시간 이상 근무한 날에서 점심 1시간을 뺀 시간이에요.";
const fmtHours=ms=>{const m=Math.round(ms/60000);return Math.floor(m/60)+":"+pad(m%60);};

/* The period on screen is picked on a calendar, the same one the leave tab shows. It starts as
   the month that holds today. A tap on a day picks that day; a tap on another day makes the two
   a span, the way a booking calendar takes a stay; the two lists above it jump to any month or
   to a whole year. `ym` is the month the calendar shows (none: the one that holds today), `a`
   and `b` are the picked days, `year` is the whole year of that month. */
const monthEnd=ym=>{const a=ym.split("-").map(Number);return ym+"-"+pad(new Date(a[0],a[1],0).getDate());};
const stYm=()=>ui.st.ym||todayKey().slice(0,7);
function stRange(){
  const today=todayKey(),st=ui.st,ym=stYm();
  const yr=k=>k.slice(0,4)===today.slice(0,4)?"":k.slice(0,4)+"년 ";
  if(st.year){const y=ym.slice(0,4);return {kind:"year",from:y+"-01-01",to:y+"-12-31",label:y+"년",file:y};}
  if(st.a&&st.b){
    /* A week runs Monday to Sunday and has a limit of its own. Days inside one such week are
       held to that limit; from its Monday to its Sunday, or to today in the week still running,
       they are that week. */
    const mon=k=>addDays(k,-((parseDay(k).getDay()+6)%7));
    const wk=mon(st.a)===mon(st.b),week=wk&&st.a===mon(st.a)&&(st.b===addDays(st.a,6)||st.b===today);
    const oneYear=st.a.slice(0,4)===st.b.slice(0,4);
    return {kind:week?"week":"range",wk:wk,from:st.a,to:st.b,file:st.a+"_"+st.b,
      label:oneYear?yr(st.a)+fmtDay(st.a)+" ~ "+fmtDay(st.b):st.a.slice(0,4)+"년 "+fmtDay(st.a)+" ~ "+st.b.slice(0,4)+"년 "+fmtDay(st.b)};
  }
  if(st.a) return {kind:"day",from:st.a,to:st.a,label:yr(st.a)+fmtDay(st.a,true),file:st.a};
  return {kind:"month",from:ym+"-01",to:monthEnd(ym),label:+ym.slice(0,4)+"년 "+(+ym.slice(5,7))+"월",file:ym};
}
/* The weeks the calendar shows for a month, Sunday first: they begin and end in the months beside it. */
function stGrid(ym){
  const b=monthInfo(ym);
  return {from:addDays(b.from,-b.first),to:addDays(b.to,6-parseDay(b.to).getDay())};
}
/* What is fetched: those weeks, widened to hold the picked days. A pick inside them is then
   worked out on the phone, with nothing to wait for. */
function stSpan(r){
  if(r.kind==="year") return {from:r.from,to:r.to};
  const g=stGrid(stYm());
  return {from:r.from<g.from?r.from:g.from,to:r.to>g.to?r.to:g.to};
}
/* Every change of period goes through here: what is not named is let go. */
function stSet(o){
  const st=ui.st;
  st.a="";st.b="";st.year=false;
  Object.assign(st,o);
  /* The month that holds today hangs on no fixed month: it moves along with the date. */
  if(st.ym===todayKey().slice(0,7)) st.ym=null;
  renderAll();
}

/* The facts for the period: fetched when a numbers screen first needs them, kept a few minutes,
   fetched again after anything is changed. What is on screen stays there while it is refreshed. */
const ST={key:"",data:null,loading:false,failed:false,at:0,firstYear:0};
function indexStats(d){
  const D={people:{},days:{},leaves:{}};
  (d.people||[]).forEach(p=>{D.people[p.id]=p;D.days[p.id]={};D.leaves[p.id]=[];});
  (d.days||[]).forEach(r=>{if(D.days[r.u]) D.days[r.u][r.d]={i:r.i?Date.parse(r.i):null,o:r.o?Date.parse(r.o):null,nl:!!r.nl,raw:r};});
  (d.leaves||[]).forEach(l=>{if(D.leaves[l.u]) D.leaves[l.u].push(l);});
  return D;
}
function statsData(from,to){
  const key=from+"|"+to+"|"+S.me.id+"|"+(S.isMgr?"m":"s");
  if(ST.key===key&&(ST.loading||Date.now()-ST.at<300000)) return ST;
  if(ST.key!==key) ST.data=null;
  ST.key=key;ST.failed=false;ST.loading=true;ST.at=Date.now();
  call("stats_days",{p_from:from,p_to:to}).then(
    d=>{
      /* the year list starts where anyone's records start */
      (d.people||[]).forEach(p=>{const y=p.first?+String(p.first).slice(0,4):0;if(y&&(!ST.firstYear||y<ST.firstYear)) ST.firstYear=y;});
      if(ST.key===key) ST.data=indexStats(d);
    },
    ()=>{if(ST.key===key&&!ST.data) ST.failed=true;}
  ).then(()=>{if(ST.key===key){ST.loading=false;if(S.phase==="app") scheduleRender();}});
  return ST;
}
function stIds(D){
  const me=S.me.id;
  return Object.keys(D.people).sort((a,b)=>a===me?-1:b===me?1:D.people[a].name.localeCompare(D.people[b].name,"ko"));
}
/* One person's one day. */
function stDay(D,id,k){
  const r=D.days[id][k]||null,lv=D.leaves[id].find(l=>l.f<=k&&k<=l.t)||null;
  const st=stateOf(!!(r&&r.i),!!(r&&r.o),r&&r.i?r.i:0,!!(lv&&lv.k==="full"),k,()=>D.people[id].first,()=>false);
  const span=r&&r.i&&r.o?Math.max(0,r.o-r.i):0;
  return {k:k,st:st,i:r?r.i:null,o:r?r.o:null,span:span,ms:netMs(span),lv:lv,nl:!!(r&&r.nl),raw:r?r.raw:null};
}
/* One person's period: the days that count, newest first, and the totals. A day counts when it
   is a working day or has a record, from the person's first day up to today. */
function stPerson(D,id,from,to){
  const today=todayKey(),days=[],n={noout:0,noin:0,none:0};
  let worked=0,full=0,ms=0,leave=0,check=0,noLoc=0;
  for(let k=from;k<=to&&k<=today;k=addDays(k,1)){
    if(isOff(k)&&!D.days[id][k]) continue;
    const d=stDay(D,id,k);
    if(d.st==="na"||(k===today&&d.st==="notyet")) continue;
    days.push(d);
    if(d.st==="done"||d.st==="working"||d.st==="noout"||d.st==="noin") worked++;
    if(d.st==="done"){full++;ms+=d.ms;}
    if(d.lv) leave+=d.lv.k==="full"?1:0.5;
    if(n[d.st]!=null){n[d.st]++;check++;}
    if(d.nl) noLoc++;
  }
  days.reverse();
  return {days:days,worked:worked,full:full,ms:ms,leave:leave,check:check,n:n,noLoc:noLoc};
}

/* The period picker, shared by every numbers screen. */
function stPicker(r){
  const st=ui.st,today=todayKey(),ym=stYm(),y=+ym.slice(0,4),m=+ym.slice(5,7),ty=+today.slice(0,4),tm=+today.slice(5,7);
  /* the two lists: any year that has records, any month of it, or the year as a whole */
  const years=[];
  for(let i=Math.min(ST.firstYear||ty,y);i<=ty;i++) years.push(i);
  const late=(yy,mm)=>yy===ty&&mm>tm;
  const ySel=h("select",{id:"st-year","aria-label":"연도"},years.map(v=>h("option",{value:String(v)},v+"년")));
  ySel.value=String(y);
  ySel.addEventListener("change",()=>{const ny=+ySel.value;stSet({ym:ny+"-"+pad(late(ny,m)?tm:m),year:st.year});});
  const mSel=h("select",{id:"st-month","aria-label":"월"},[h("option",{value:"0"},"전체")].concat(
    Array.from({length:12},(_,i)=>h("option",{value:String(i+1),disabled:late(y,i+1)},(i+1)+"월"))));
  mSel.value=st.year?"0":String(m);
  mSel.addEventListener("change",()=>{const v=+mSel.value;stSet(v?{ym:y+"-"+pad(v)}:{ym:ym,year:true});});
  const step=n=>stSet(st.year?{ym:(y+n)+"-"+pad(late(y+n,m)?tm:m),year:true}:{ym:shiftMonth(ym,n)});
  const head=h("div",{class:"pick-head"},
    h("div",{class:"pick-lists"},ySel,mSel),
    h("div",{class:"cal-nav"},
      h("button",{class:"btn small",type:"button","aria-label":st.year?"이전 해":"이전 달",onclick:()=>step(-1)},"‹"),
      h("button",{class:"btn small",type:"button","aria-label":st.year?"다음 해":"다음 달",disabled:st.year?y>=ty:ym>=today.slice(0,7),onclick:()=>step(1)},"›")));
  let body;
  if(st.year){
    /* a whole year: its twelve months, each a way into that month */
    body=h("div",{class:"pick-months"},Array.from({length:12},(_,i)=>
      h("button",{class:"btn",type:"button",disabled:late(y,i+1),onclick:()=>stSet({ym:y+"-"+pad(i+1)})},(i+1)+"월")));
  } else {
    /* One day picked: a tap on it lets go, a tap on another day makes the span. Otherwise a tap starts over. */
    const tap=k=>{
      if(st.a&&!st.b) stSet(k===st.a?{}:{a:k<st.a?k:st.a,b:k<st.a?st.a:k});
      else stSet({a:k});
    };
    const g=stGrid(ym),tb=h("tbody");
    let tr=null;
    for(let k=g.from;k<=g.to;k=addDays(k,1)){
      if(!tr||parseDay(k).getDay()===0){tr=h("tr");tb.append(tr);}
      const off=S.off[k],on=k===st.a||k===st.b,mid=!!(st.a&&st.b&&k>st.a&&k<st.b);
      const kids=[h("span",{class:"cal-num"+(off?" off":"")},String(+k.slice(8)))];
      if(off) kids.push(h("span",{class:"cal-hol"},off.name.replace(/\(.*\)$/,"")));
      tr.append(h("td",{class:((k===today?"cal-today":"")+(on?" on":"")+(mid?" mid":"")).trim()||null},
        h("button",{class:"pick-day"+(k.slice(0,7)===ym?"":" out"),type:"button","data-day":k,disabled:k>today,
          "aria-pressed":String(on||mid),"aria-label":fmtDay(k,true)+(off?", "+off.name:""),onclick:()=>tap(k)},kids)));
    }
    body=h("table",{class:"cal pick"},h("thead",null,h("tr",null,WD.map(w=>h("th",{scope:"col"},w)))),tb);
  }
  /* what is picked, with a way to let it go; and any two dates, typed */
  const picked=r.kind==="day"||r.kind==="week"||r.kind==="range";
  const days=picked?Math.round((parseDay(r.to)-parseDay(r.from))/86400000)+1:0;
  const foot=h("div",{class:"pick-foot"},
    picked?h("span",{class:"pick-chip"},
      h("span",{id:"st-picked"},r.label+(days>1?" · "+days+"일":S.off[r.from]?" · "+S.off[r.from].name:"")),
      h("button",{type:"button","aria-label":"선택 해제",onclick:()=>stSet({})},"✕")):h("span"),
    h("button",{class:"btn-quiet",type:"button",onclick:stRangeSheet},"기간 직접 입력"));
  return h("div",{class:"picker"},head,body,foot);
}
/* Any two dates, typed: for a span longer than the calendar shows at once. */
function stRangeSheet(){
  const today=todayKey(),r=stRange();
  openSheet("기간 직접 입력",()=>{
    const f=h("input",{type:"date",id:"st-from","aria-label":"시작일",max:today,value:r.from>today?today:r.from});
    const t=h("input",{type:"date",id:"st-to","aria-label":"종료일",max:today,value:r.to>today?today:r.to});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      h("div",{class:"st-range"},f,h("span",{"aria-hidden":"true"},"~"),t),
      err,
      h("div",{class:"btn-row"},h("button",{class:"btn primary",type:"button",onclick:()=>{
        if(!f.value||!t.value||t.value<f.value){err.textContent="시작일과 종료일을 확인해 주세요.";return;}
        if(parseDay(t.value)-parseDay(f.value)>366*86400000){err.textContent="기간은 1년까지 볼 수 있어요.";return;}
        closeSheet();
        stSet({ym:t.value.slice(0,7),a:f.value,b:t.value===f.value?"":t.value});
      }},"조회")));
  });
}
function stWait(sd){
  if(sd.failed) return h("div",{class:"alert"},h("p",null,"통계를 불러오지 못했어요."),
    h("div",{class:"btn-row"},h("button",{class:"btn small",type:"button",onclick:()=>{ST.at=0;renderAll();}},"다시 시도")));
  return h("p",{class:"empty"},"불러오는 중이에요.");
}
/* A day in one line: the two times, and the hours they come to. */
function stDayRow(d){
  const mid=h("div",{class:"rec-times"});
  if(d.st==="leave") mid.append(h("p",{class:"tl"},KIND.full));
  else if(d.i||d.o) mid.append(h("p",{class:"tl"},h("span",{class:"tl-t"},(d.i?fmtTime(d.i):"없음")+" – "+
    (d.o?(kstDay(d.o)!==d.k?"다음 날 ":"")+fmtTime(d.o):d.st==="working"?"근무 중":"없음"))));
  if(d.lv&&d.lv.k!=="full") mid.append(h("p",{class:"rec-memo"},KIND[d.lv.k]||"반차"));
  const side=h("div",{class:"rec-side"});
  if(d.st==="done") side.append(h("b",{class:"rec-h"},fmtHours(d.ms)));
  else if(d.st!=="leave"&&d.st!=="working") put(side,stateChip(d.st));
  return h("div",{class:"row rec"},h("div",{class:"rec-date"},fmtDay(d.k)),mid,side);
}
const stNum=(v,bad)=>h("td",{class:"num"+(bad?" bad":"")},String(v));
const stCol=(t,num)=>h("th",{scope:"col",class:num?"num":null},t);
/* Everyone over the period, a line each. A name opens that person. */
function stEveryone(D,r){
  const mode=r.kind;
  const who=id=>h("th",{scope:"row"},h("button",{class:"sum-name",type:"button",onclick:()=>{ui.mPerson=id;renderAll();viewEl.scrollTop=0;}},
    D.people[id].name+(D.people[id].active?"":" (사용 중지)")));
  let head,rows,over=false;
  if(mode==="day"){
    head=[stCol("이름"),stCol("출근",1),stCol("퇴근",1),stCol("근무시간",1)];
    /* Whoever has a record that day, and everyone active whose records had begun by then. */
    const began=id=>r.from===todayKey()||(D.people[id].first&&D.people[id].first<=r.from);
    rows=stIds(D).map(id=>({id:id,d:stDay(D,id,r.from)})).filter(x=>x.d.i||x.d.o||(D.people[x.id].active&&began(x.id)))
      .map(x=>h("tr",null,who(x.id),stNum(x.d.i?fmtTime(x.d.i):"–"),stNum(x.d.o?fmtTime(x.d.o):"–"),
        x.d.st==="done"?stNum(fmtHours(x.d.ms)):stNum(STATE[x.d.st]?STATE[x.d.st][0]:"–",x.d.st==="noout"||x.d.st==="noin"||x.d.st==="none")));
  } else {
    head=[stCol("이름"),stCol("출근일",1),stCol("근무시간",1),stCol("휴가",1),stCol("확인 필요",1)];
    rows=stIds(D).map(id=>({id:id,p:stPerson(D,id,r.from,r.to)})).filter(x=>D.people[x.id].active||x.p.days.length).map(x=>{
      const long=!!r.wk&&x.p.ms>WEEK_CAP;
      if(long) over=true;
      return h("tr",null,who(x.id),stNum(x.p.worked),stNum(fmtHours(x.p.ms),long),stNum(x.p.leave),stNum(x.p.check,x.p.check>0));
    });
  }
  return h("section",{class:"sec"},
    h("div",{class:"sec-head"},h("h2",null,{day:"일별 요약",week:"주별 요약",month:"월별 요약",year:"연별 요약",range:"기간 요약"}[mode]),
      h("button",{class:"btn small",type:"button",disabled:!rows.length||ui.exporting,onclick:()=>exportStats(r)},ui.exporting?"만드는 중":"엑셀 내려받기")),
    rows.length?h("table",{class:"sum"},h("thead",null,h("tr",null,head)),h("tbody",null,rows)):h("p",{class:"empty"},"이 기간에는 기록이 없어요."),
    over?h("p",{class:"need"},"빨간 근무시간은 주 52시간을 넘은 경우예요."):null,
    h("p",{class:"cap"},LUNCH_NOTE));
}
/* One person over the period: the totals, then the days (or, for a year, the months).
   `detail` is the manager's view: days still loaded in full show their places and history. */
function stOne(D,id,r,title,detail){
  const mode=r.kind,today=todayKey(),sec=h("section",{class:"sec"},h("h2",null,title));
  const line=d=>detail&&S.loadedFrom&&d.k>=S.loadedFrom&&(d.i||d.o||d.st==="none")?recRow(id,d.k,{ms:d.st==="done"?d.ms:null}):stDayRow(d);
  if(mode==="day"){
    sec.append(h("div",{class:"rows"},line(stDay(D,id,r.from))));
    return sec;
  }
  const p=stPerson(D,id,r.from,r.to);
  sec.append(h("div",{class:"stats"},stat(p.worked,"출근한 날"),stat(fmtHours(p.ms),"근무시간"),
    stat(p.full?fmtHours(p.ms/p.full):"–","하루 평균"),stat(p.leave,"휴가")));
  if(p.check) sec.append(h("p",{class:"need"},"확인 필요 ",h("b",null,String(p.check)),"일"));
  if(r.wk&&p.ms>WEEK_CAP) sec.append(h("p",{class:"need"},"주 52시간을 넘었어요."));
  if(!p.days.length){sec.append(h("p",{class:"empty"},"이 기간에는 기록이 없어요."));return sec;}
  if(mode==="year"){
    const y=r.from.slice(0,4),rows=[];
    for(let m=1;m<=12;m++){
      const ym=y+"-"+pad(m);
      if(ym+"-01">today) break;
      const q=stPerson(D,id,ym+"-01",monthEnd(ym));
      if(!q.days.length) continue;
      /* A month opens as that month. */
      rows.push(h("tr",null,h("th",{scope:"row"},h("button",{class:"sum-name",type:"button",onclick:()=>{
          viewEl.scrollTop=0;stSet({ym:ym});
        }},m+"월")),stNum(q.worked),stNum(fmtHours(q.ms)),stNum(q.leave),stNum(q.check,q.check>0)));
    }
    sec.append(h("table",{class:"sum"},h("thead",null,h("tr",null,stCol("월"),stCol("출근일",1),stCol("근무시간",1),stCol("휴가",1),stCol("확인 필요",1))),
      h("tbody",null,rows)));
  } else sec.append(h("div",{class:"rows"},p.days.map(line)));
  return sec;
}

/* ---------- the month as an Excel file: a small .xlsx writer, plain cells in a stored zip ---------- */
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(b){let c=0xFFFFFFFF;for(let i=0;i<b.length;i++) c=CRC[(c^b[i])&0xFF]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function zipStore(files,type){
  const enc=new TextEncoder(),parts=[],central=[];
  let off=0,csize=0;
  files.forEach(f=>{
    const name=enc.encode(f.name),data=enc.encode(f.text),crc=crc32(data),n=data.length;
    const lh=new DataView(new ArrayBuffer(30));
    lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint16(12,0x21,true);
    lh.setUint32(14,crc,true);lh.setUint32(18,n,true);lh.setUint32(22,n,true);lh.setUint16(26,name.length,true);
    parts.push(new Uint8Array(lh.buffer),name,data);
    const ch=new DataView(new ArrayBuffer(46));
    ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint16(14,0x21,true);
    ch.setUint32(16,crc,true);ch.setUint32(20,n,true);ch.setUint32(24,n,true);ch.setUint16(28,name.length,true);ch.setUint32(42,off,true);
    central.push(new Uint8Array(ch.buffer),name);
    off+=30+name.length+n;csize+=46+name.length;
  });
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);
  end.setUint32(12,csize,true);end.setUint32(16,off,true);
  return new Blob(parts.concat(central,[new Uint8Array(end.buffer)]),{type:type});
}
/* sheets: [{name, widths:[..], rows:[[..]]}]; the first row of each sheet is its header */
function xlsxBlob(sheets){
  const esc=v=>String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const col=i=>{let n=i+1,t="";while(n>0){t=String.fromCharCode(65+(n-1)%26)+t;n=Math.floor((n-1)/26);}return t;};
  const X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',M="http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    R="http://schemas.openxmlformats.org/officeDocument/2006/relationships",P="http://schemas.openxmlformats.org/package/2006/relationships",
    T="application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const sheetXml=sh=>X+'<worksheet xmlns="'+M+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    +'<cols>'+sh.widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join("")+'</cols><sheetData>'
    +sh.rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>{
        const ref=col(c)+(r+1),st=r===0?' s="1"':"";
        if(v===""||v==null) return "";
        return typeof v==="number"&&isFinite(v)?'<c r="'+ref+'"'+st+'><v>'+v+'</v></c>'
          :'<c r="'+ref+'"'+st+' t="inlineStr"><is><t xml:space="preserve">'+esc(v)+'</t></is></c>';
      }).join("")+'</row>').join("")
    +'</sheetData></worksheet>';
  const files=[
    {name:"[Content_Types].xml",text:X+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+T+'sheet.main+xml"/>'
      +sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+T+'worksheet+xml"/>').join("")
      +'<Override PartName="/xl/styles.xml" ContentType="'+T+'styles+xml"/></Types>'},
    {name:"_rels/.rels",text:X+'<Relationships xmlns="'+P+'"><Relationship Id="rId1" Type="'+R+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name:"xl/workbook.xml",text:X+'<workbook xmlns="'+M+'" xmlns:r="'+R+'"><bookViews><workbookView/></bookViews><sheets>'
      +sheets.map((sh,i)=>'<sheet name="'+esc(sh.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets></workbook>'},
    {name:"xl/_rels/workbook.xml.rels",text:X+'<Relationships xmlns="'+P+'">'
      +sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+R+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join("")
      +'<Relationship Id="rId'+(sheets.length+1)+'" Type="'+R+'/styles" Target="styles.xml"/></Relationships>'},
    {name:"xl/styles.xml",text:X+'<styleSheet xmlns="'+M+'"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts>'
      +'<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      +'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      +'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      +'<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
      +'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'}
  ].concat(sheets.map((sh,i)=>({name:"xl/worksheets/sheet"+(i+1)+".xml",text:sheetXml(sh)})));
  return zipStore(files,T+"sheet");
}
/* The period on screen as a file. It holds times, hours, distance from the office and the place
   people typed. It leaves out coordinates: a file that leaves the app should not carry more
   than the books need. */
async function exportStats(r){
  if(ui.exporting) return;
  ui.exporting=true;renderAll();
  let D=null;
  try{D=indexStats(await call("stats_days",{p_from:r.from,p_to:r.to,p_detail:true}));}
  catch(e){ui.exporting=false;renderAll();toast(errText(e));return;}
  ui.exporting=false;renderAll();
  const hrs=ms=>Math.round(ms/36000)/100;
  const word={done:"정상",working:"근무 중",noout:"퇴근 미기록",noin:"출근 미기록",none:"기록 없음",leave:"휴가",off:"휴무"};
  const clock=(t,k)=>!t?"":(kstDay(t)!==k?"다음 날 ":"")+fmtTime(t);
  const where=(raw,w)=>placeText({src:raw[w+"s"],lat:raw[w+"g"]?1:null,dist:raw[w+"d"],place:raw[w+"p"]||""});
  const sum=[["이름","아이디","출근일","근무시간(시간)","휴가(일)","퇴근 미기록","출근 미기록","기록 없음","위치 미확인"]];
  const daily=[["이름","날짜","요일","상태","출근","출근 위치","퇴근","퇴근 위치","근무시간(시간)","메모","점심 공제(시간)"]];
  const leaves=[["이름","종류","시작","끝"]];
  stIds(D).forEach(id=>{
    const p=stPerson(D,id,r.from,r.to),name=D.people[id].name;
    if(!D.people[id].active&&!p.days.length) return;
    sum.push([name,S.people[id]?idOf(S.people[id].email):"",p.worked,hrs(p.ms),p.leave,p.n.noout,p.n.noin,p.n.none,p.noLoc]);
    p.days.slice().reverse().forEach(d=>{
      const raw=d.raw||{},done=d.st==="done";
      daily.push([name,d.k,WD[parseDay(d.k).getDay()],(word[d.st]||"")+(d.lv&&d.lv.k!=="full"?" ("+KIND[d.lv.k]+")":""),
        clock(d.i,d.k),d.i?where(raw,"i"):"",clock(d.o,d.k),d.o?where(raw,"o"):"",done?hrs(d.ms):"",d.o?(raw.m||""):"",
        done?(d.span>=LUNCH_FROM?1:0):""]);
    });
    D.leaves[id].forEach(l=>leaves.push([name,KIND[l.k],l.f,l.t]));
  });
  const blob=xlsxBlob([{name:"요약",widths:[14,16,9,15,10,12,12,11,12],rows:sum},
    {name:"일별 기록",widths:[14,12,6,18,12,30,12,30,15,36,16],rows:daily},
    {name:"휴가",widths:[14,12,12,12],rows:leaves}]);
  const fileName="출퇴근_"+r.file+".xlsx";
  /* On a phone the share sheet is where a file goes (save, mail, messenger); elsewhere it downloads. */
  try{
    const file=new File([blob],fileName,{type:blob.type});
    if(window.matchMedia&&matchMedia("(pointer:coarse)").matches&&navigator.canShare&&navigator.canShare({files:[file]})){
      navigator.share({files:[file],title:fileName}).catch(e=>{if(!e||e.name!=="AbortError") saveBlob(blob,fileName);});
      return;
    }
  }catch(e){}
  saveBlob(blob,fileName);
}
function saveBlob(blob,name){
  const a=document.createElement("a"),u=URL.createObjectURL(blob);
  a.href=u;a.download=name;a.style.display="none";
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(u),60000);
}
function shiftMonth(ym,n){const a=ym.split("-").map(Number),d=new Date(a[0],a[1]-1+n,1);return d.getFullYear()+"-"+pad(d.getMonth()+1);}
/* ---------- view: manager, numbers for everyone, then one person ---------- */
function viewMRecords(){
  const out=banners(),r=stRange(),sp=stSpan(r),sd=statsData(sp.from,sp.to),D=sd.data;
  const pid=ui.mPerson&&(!D||D.people[ui.mPerson])?ui.mPerson:null;
  if(pid) out.push(h("button",{class:"btn-quiet back",type:"button",onclick:()=>{ui.mPerson=null;renderAll();viewEl.scrollTop=0;}},"‹ 전체 보기"));
  out.push(stPicker(r));
  if(!D){out.push(stWait(sd));return out;}
  if(!pid){out.push(stEveryone(D,r));return out;}
  out.push(stOne(D,pid,r,D.people[pid].name+(D.people[pid].active?"":" (사용 중지)"),true),h("p",{class:"cap"},LUNCH_NOTE));
  if(!S.people[pid]) return out;
  const lvs=leavesOf(pid).filter(l=>l.status!=="withdrawn").sort((x,y)=>x.from<y.from?1:-1);
  out.push(h("section",{class:"sec"},h("h2",null,"휴가 내역"),
    lvs.length?h("div",{class:"rows"},lvs.map(l=>{
      const st=leaveStatus(l);
      const row=h("div",{class:"row"},h("div",{class:"row-head"},h("p",{class:"strong"},leaveLabel(l)),chip(st[0],st[1])));
      if(l.status==="pending"||l.status==="approved") row.append(h("div",{class:"btn-row"},
        h("button",{class:"btn small",type:"button",onclick:()=>mLeaveEditSheet(pid,l)},"수정")));
      const hist=l.hist.slice(-4);
      if(hist.length) row.append(h("ul",{class:"hist"},hist.map(e=>h("li",null,histLine(e)))));
      return row;
    })):h("p",{class:"empty"},"휴가 내역이 없어요.")));
  return out;
}

/* ---------- view: my own numbers ---------- */
function viewStats(){
  const out=banners(),r=stRange(),sp=stSpan(r),sd=statsData(sp.from,sp.to),D=sd.data;
  out.push(stPicker(r));
  if(!D||!D.people[S.me.id]){out.push(stWait(sd));return out;}
  out.push(stOne(D,S.me.id,r,"내 통계",false),h("p",{class:"cap"},LUNCH_NOTE));
  return out;
}

/* ---------- view: manager, requests ---------- */
function viewMRequests(){
  const p=pendingItems(),out=banners();
  if(!(p.L.length+p.R.length+p.C.length)) out.push(h("p",{class:"empty"},"처리할 요청이 없어요."));
  if(p.L.length) out.push(h("section",{class:"sec"},h("h2",null,"휴가 신청 "+p.L.length+"건"),h("div",{class:"rows"},p.L.map(x=>{
    const id=x.id,l=x.l;
    return h("div",{class:"row"},h("div",{class:"row-head"},nameTag(id),chip("승인 대기","wait")),
      h("p",null,leaveLabel(l)),h("p",{class:"sub"},"신청한 때: "+fmtStamp(l.createdAt)),
      h("div",{class:"btn-row"},
        h("button",{class:"btn small primary",type:"button",onclick:()=>act(()=>call("mgr_leave_decide",{p_id:l.id,p_approve:true}),"휴가를 승인했어요.")},"승인"),
        h("button",{class:"btn small",type:"button",onclick:()=>mLeaveEditSheet(id,l)},"수정"),
        h("button",{class:"btn small danger",type:"button",onclick:()=>reasonSheet("휴가 반려",nameOf(id)+", "+leaveLabel(l),"반려하기",
          r=>act(()=>call("mgr_leave_decide",{p_id:l.id,p_approve:false,p_reason:r}),"휴가를 반려했어요."))},"반려")));
  }))));
  if(p.R.length) out.push(h("section",{class:"sec"},h("h2",null,"휴가 변경·취소 요청 "+p.R.length+"건"),h("div",{class:"rows"},p.R.map(x=>{
    const id=x.id,l=x.l,q=l.req,cancel=q.type==="cancel";
    return h("div",{class:"row"},h("div",{class:"row-head"},nameTag(id),chip(cancel?"취소 요청":"변경 요청","wait")),
      h("p",null,"승인된 휴가: "+leaveLabel(l)),
      h("p",null,cancel?"요청: 휴가 취소":"요청: "+leaveLabel(q)+"로 변경"),
      q.note?h("p",{class:"sub"},"메모: "+q.note):null,
      h("div",{class:"btn-row"},
        h("button",{class:"btn small primary",type:"button",onclick:()=>act(()=>call("mgr_ask_decide",{p_id:l.id,p_approve:true}),cancel?"휴가를 취소했어요.":"휴가 날짜를 바꿨어요.")},"승인"),
        h("button",{class:"btn small danger",type:"button",onclick:()=>reasonSheet(cancel?"취소 요청 반려":"변경 요청 반려",nameOf(id)+", "+leaveLabel(l),"반려하기",
          r=>act(()=>call("mgr_ask_decide",{p_id:l.id,p_approve:false,p_reason:r}),"요청을 반려했어요."))},"반려")));
  }))));
  if(p.C.length) out.push(h("section",{class:"sec"},h("h2",null,"기록 정정 요청 "+p.C.length+"건"),h("div",{class:"rows"},p.C.map(x=>{
    const id=x.id,c=x.c;
    return h("div",{class:"row"},h("div",{class:"row-head"},nameTag(id),chip("확인 대기","wait")),
      h("p",null,fixLabel(c)),h("p",{class:"sub"},"사유: "+c.reason),
      h("div",{class:"btn-row"},
        h("button",{class:"btn small primary",type:"button",onclick:()=>act(()=>call("mgr_fix_decide",{p_id:c.id,p_approve:true}),"정정을 승인했어요.")},"승인"),
        h("button",{class:"btn small danger",type:"button",onclick:()=>reasonSheet("정정 요청 반려",nameOf(id)+", "+fixLabel(c),"반려하기",
          r=>act(()=>call("mgr_fix_decide",{p_id:c.id,p_approve:false,p_reason:r}),"정정 요청을 반려했어요."))},"반려")));
  }))));
  const log=[],leaves={},fixes={};
  mgrIds(true).forEach(id=>{leavesOf(id).forEach(l=>{leaves[l.id]=l;});fixesOf(id).forEach(c=>{fixes[c.id]=c;});});
  for(const key in S.hist) S.hist[key].forEach(e=>{
    if(!e.mgr) return;
    let head="";
    if(e.kind==="leave"&&leaves[e.ref]) head=leaveLabel(leaves[e.ref]);
    else if(e.kind==="fix"&&fixes[e.ref]) head=fixLabel(fixes[e.ref]);
    else if(e.kind==="day") head=fmtDay(e.ref);
    else return;
    log.push({at:e.at,text:fmtStamp(e.at)+" "+nameOf(e.subject)+", "+head+": "+e.what+(e.note?" ("+e.note+")":"")+", 처리 "+nameOf(e.by)});
  });
  log.sort((a,b)=>b.at-a.at);
  out.push(calSection());
  if(log.length) out.push(h("section",{class:"sec"},h("h2",null,"처리 이력"),
    h("ul",{class:"hist"},log.slice(0,12).map(x=>h("li",null,x.text)))));
  return out;
}

/* Put text on the clipboard: the browser's own way first, the old way if that is refused. */
function copyText(text){
  const byHand=()=>{
    const t=h("textarea",{readonly:true,"aria-hidden":"true",tabindex:"-1",style:"position:fixed;top:0;left:0;width:1px;height:1px;opacity:0"});
    t.value=text;
    document.body.appendChild(t);
    let ok=false;
    try{t.focus();t.select();t.setSelectionRange(0,text.length);ok=document.execCommand("copy");}catch(e){}
    t.remove();
    return ok;
  };
  if(navigator.clipboard&&navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(()=>true,byHand);
  return Promise.resolve(byHand());
}

/* ---------- view: manager, settings ---------- */
function companySheet(){
  const s=S.settings;
  openSheet("회사 설정",()=>{
    const company=h("input",{type:"text",id:"ms-company",maxlength:"60",value:s.company_name||""});
    const ret=h("input",{type:"text",id:"ms-ret",maxlength:"100",placeholder:"예: 수집일로부터 1년",value:s.retention||""});
    const code=h("input",{type:"text",id:"ms-code",maxlength:"20",autocapitalize:"characters",autocomplete:"off",value:s.invite_code||""});
    const radius=h("input",{type:"number",id:"ms-radius",min:"30",max:"5000",inputmode:"numeric",value:String(s.office_radius||200)});
    /* Said only while the retention period is actually being changed. */
    const note=h("p",{class:"note",hidden:true},"저장하면 모든 직원이 안내를 다시 확인해요.");
    ret.addEventListener("input",()=>{note.hidden=!(s.retention&&ret.value.trim()!==s.retention);});
    const err=h("p",{class:"err",role:"alert"});
    return h("div",{class:"sheet-body"},
      field("회사명",company),field("위치 기록 보관 기간",ret),note,
      field("초대 코드 (6~20자)",code),field("본사로 보는 반경 (m)",radius),err,
      btnRow("설정 저장",async()=>{
        const r=parseInt(radius.value,10);
        if(!company.value.trim()||!ret.value.trim()){err.textContent=ERR.need_fields;return;}
        if(!(r>=30&&r<=5000)){err.textContent=ERR.bad_radius;return;}
        try{await call("mgr_settings",{p_company:company.value,p_code:code.value,p_retention:ret.value,p_radius:r});}
        catch(e){err.textContent=errText(e);return;}
        closeSheet();
        await refresh();renderAll();toast("설정을 저장했어요.");
      }));
  });
}
function officeSheet(){
  const s=S.settings,office=s.office_lat!=null;
  openSheet("본사 위치",()=>{
    const err=h("p",{class:"err",role:"alert"});
    const text="지금 있는 곳을 본사로 등록";
    const reg=h("button",{class:"btn primary",type:"button"},text);
    reg.addEventListener("click",async()=>{
      reg.disabled=true;reg.textContent="위치 확인 중";err.textContent="";
      let pos=null;
      try{pos=await getPosition();}catch(e){reg.disabled=false;reg.textContent=text;err.textContent=geoErrText((e&&e.code)||2);return;}
      closeSheet();
      act(()=>call("mgr_office",{p_lat:pos.lat,p_lng:pos.lng}),"본사로 등록했어요. 오차 약 "+fmtDist(pos.acc));
    });
    return h("div",{class:"sheet-body"},
      office?null:h("p",{class:"sub"},"등록하면 기록에 본사와의 거리가 표시돼요."),
      h("div",{class:"btn-col"},reg,
        office?mapA(s.office_lat,s.office_lng,"본사","지도에서 보기","btn"):null,
        office?h("button",{class:"btn danger",type:"button",onclick:()=>{closeSheet();act(()=>call("mgr_office",{p_lat:null,p_lng:null}),"본사 위치를 지웠어요.");}},"본사 위치 지우기"):null),
      err);
  });
}
/* Public holidays come with the app; the company's own days off are added here. Any day can be taken out. */
function daysOffSheet(){
  openSheet("휴무일",()=>{
    const body=h("div",{class:"sheet-body"});
    /* What is being typed survives the list being redrawn. */
    const draft={day:"",name:""};
    let armed=null;
    const draw=()=>{
      /* From the start of last month on: recent days still count in the month's numbers. */
      const today=todayKey(),from=shiftMonth(today.slice(0,7),-1)+"-01";
      const keys=Object.keys(S.off).filter(k=>k>=from).sort();
      const day=bindInput(h("input",{type:"date",id:"off-day",min:addDays(today,-400),max:addDays(today,800),value:draft.day}),draft,"day");
      const name=bindInput(h("input",{type:"text",id:"off-name",maxlength:"20",placeholder:"예: 창립기념일",value:draft.name}),draft,"name");
      const err=h("p",{class:"err",role:"alert"});
      const add=h("button",{class:"btn primary",type:"button"},"추가");
      const change=async(fn,args)=>{
        try{await call(fn,args);}catch(e){err.textContent=errText(e);return false;}
        S.offAt=0;await refresh();renderAll();
        return true;
      };
      add.addEventListener("click",async()=>{
        if(!day.value){err.textContent="날짜를 골라 주세요.";return;}
        if(!name.value.trim()){err.textContent=ERR.need_name;name.focus();return;}
        add.disabled=true;
        if(await change("mgr_day_off_add",{p_day:day.value,p_name:name.value.trim()})){draft.day="";draft.name="";draw();}
        else add.disabled=false;
      });
      const list=[];
      let year="";
      armed=null;
      keys.forEach(k=>{
        if(k.slice(0,4)!==year){year=k.slice(0,4);list.push(h("h3",null,year+"년"));}
        const d=S.off[k];
        const del=h("button",{class:"btn-quiet del",type:"button","aria-label":fmtDay(k)+" "+d.name+" 지우기"},"지우기");
        const rest=b=>{b.textContent="지우기";b.classList.remove("armed");};
        /* Taking a day out takes two taps on the same line. */
        del.addEventListener("click",async()=>{
          if(armed!==del){
            if(armed) rest(armed);
            armed=del;del.textContent="한 번 더";del.classList.add("armed");
            setTimeout(()=>{if(armed===del){armed=null;rest(del);}},4000);
            return;
          }
          armed=null;del.disabled=true;
          if(await change("mgr_day_off_remove",{p_day:k})) draw();
          else{del.disabled=false;rest(del);}
        });
        list.push(h("div",{class:"set"},
          h("div",{class:"set-main"},h("p",{class:"set-v"},fmtDay(k)+" "+d.name,d.kind==="public"?h("span",{class:"mini"},"공휴일"):null)),del));
      });
      body.replaceChildren(
        h("div",{class:"off-add"},field("날짜",day),field("이름",name),add),err,
        keys.length?h("div",{class:"sets"},list):h("p",{class:"empty"},"등록된 휴무일이 없어요."));
    };
    draw();
    return body;
  });
}
function memberSheet(id){
  const p=S.people[id],me=S.me.id;
  const run=(fn,done)=>()=>{closeSheet();act(fn,done);};
  openSheet(nameOf(id),()=>h("div",{class:"sheet-body"},
    h("p",{class:"sub"},"아이디 "+idOf(p.email)),
    h("div",{class:"btn-col"},
      h("button",{class:"btn",type:"button",onclick:run(()=>call("mgr_member",{p_user:id,p_role:p.role==="manager"?"staff":"manager",p_active:p.active}),p.role==="manager"?"직원으로 바꿨어요.":"관리자로 지정했어요.")},p.role==="manager"?"직원으로 변경":"관리자로 지정"),
      id!==me?h("button",{class:"btn",type:"button",onclick:run(()=>call("mgr_member",{p_user:id,p_role:p.role,p_active:!p.active}),p.active?"사용을 중지했어요.":"다시 쓸 수 있게 했어요.")},p.active?"사용 중지":"다시 사용"):null,
      h("button",{class:"btn",type:"button",onclick:()=>resetPwSheet(id)},"비밀번호 초기화"))));
}
function viewMSettings(){
  const s=S.settings,out=banners(),today=todayKey();
  /* The link opens the sign-up form with the code already filled in. What is copied is the
     link and nothing else: a link with words around it does not open when pasted. */
  const link=location.origin+location.pathname+"#join-"+encodeURIComponent(s.invite_code);
  out.push(h("section",{class:"sec"},h("h2",null,"직원 초대"),
    h("div",{class:"sec-head"},h("p",{class:"code"},s.invite_code),
      h("button",{class:"btn small",type:"button",onclick:()=>{
        copyText(link).then(ok=>toast(ok?"초대 링크를 복사했어요.":"복사하지 못했어요."));
      }},"초대 링크 복사"))));

  const next=Object.keys(S.off).sort().find(k=>k>=today&&!isWeekend(k));
  out.push(h("section",{class:"sec"},h("h2",null,"회사"),
    h("div",{class:"sets"},
      setRow("회사 설정",s.company_name,"변경",companySheet,"위치 기록 보관 "+s.retention+", 본사 반경 "+s.office_radius+"m"),
      setRow("본사 위치",s.office_lat!=null?"등록됨":"등록 안 됨","변경",officeSheet),
      setRow("휴무일",next?"다음 "+fmtDay(next)+" "+S.off[next].name:"등록된 날 없음","관리",daysOffSheet))));

  const ids=mgrIds(true);
  out.push(h("section",{class:"sec"},h("h2",null,"직원 "+ids.length+"명"),h("div",{class:"rows"},ids.map(id=>{
    const p=S.people[id];
    const agreed=p.consent_at&&p.consent_version===s.consent_version;
    const answered=p.consent_version===s.consent_version;
    return h("div",{class:"row"},
      h("div",{class:"row-head"},nameTag(id),
        h("span",{class:"row-end"},p.role==="manager"?chip("관리자","ink"):chip("직원","idle"),
          h("button",{class:"btn small",type:"button","aria-label":nameOf(id)+" 관리",onclick:()=>memberSheet(id)},"관리"))),
      h("p",{class:"sub"},"아이디 "+idOf(p.email)+", 위치 "+(agreed?"동의":answered?"미동의 (앱 미사용)":"미응답")));
  }))));
  return out;
}

/* ---------- render ---------- */
function isMgrView(){return ui.view.slice(0,2)==="m-";}
function go(v){
  if(v==="leave"||v==="m-requests") cal.data={};
  if(v==="stats"||v==="m-records") ST.at=0;
  ui.view=v;
  try{if(location.hash!=="#"+v) location.hash=v;}catch(e){}
  renderAll();
  viewEl.scrollTop=0;
  if(S.phase==="app"&&!ui.busy) refresh().then(scheduleRender);
}
/* An invite link ends in "#join-" and the code. Links travel inside sentences, and a pasted
   message can leave words glued on after the code, so the code ends at the first space or
   line break. A code itself never has one. */
function codeFromHash(hash){
  const m=/^#join-(.+)$/.exec(hash||"");
  if(!m) return null;
  let t=m[1];
  try{t=decodeURIComponent(t);}catch(e){}
  return t.trim().split(/\s/)[0].slice(0,20);
}
/* Take the code out of the address and into the sign-up form. True when the address held one. */
function takeInvite(){
  const c=codeFromHash(location.hash);
  if(c===null) return false;
  try{history.replaceState(null,"",location.pathname+location.search);}catch(e){}
  if(!S.session){ui.authMode="signup";ui.auth.code=c;ui.authErr="";}
  return true;
}
window.addEventListener("hashchange",()=>{
  /* an invite link opened while the page is already there changes only the tail of the address */
  if(takeInvite()){if(S.phase==="auth") renderAll();return;}
  const v=(location.hash||"").slice(1);
  if(VIEWS.indexOf(v)>=0&&v!==ui.view){ui.view=v;renderAll();viewEl.scrollTop=0;}
});
function renderTop(){
  const app=S.phase==="app";
  const kids=[h("div",{class:"brand"},h("h1",null,"출퇴근"),
    app&&S.settings.company_name?h("span",{class:"tag"},S.settings.company_name):null)];
  if(app&&S.isMgr){
    const m=isMgrView();
    /* One switch, not two buttons: a tap anywhere on it goes to the other side. */
    kids.push(h("button",{class:"seg",type:"button",role:"switch","aria-checked":String(m),"aria-label":"관리자 화면",
      onclick:()=>go(m?"today":"m-today")},
      h("span",{class:m?null:"on"},"직원"),h("span",{class:m?"on":null},"관리자")));
  }
  topEl.hidden=!app;
  topEl.replaceChildren.apply(topEl,kids);
}
function renderTabs(){
  let tabs;
  if(isMgrView()){
    const p=pendingItems(),n=p.L.length+p.R.length+p.C.length;
    tabs=[["m-today","현황"],["m-records","통계"],["m-requests",n?"요청 "+n:"요청"],["m-settings","설정"]];
  } else {
    const n=myNotices().length;
    tabs=[["today",n?"오늘 "+n:"오늘"],["leave","휴가"],["team","동료"],["stats","통계"],["me","내 정보"]];
  }
  tabsEl.replaceChildren.apply(tabsEl,tabs.map(t=>
    h("button",{type:"button","aria-current":ui.view===t[0]?"page":null,onclick:()=>{
      /* The tab itself always opens the list of everyone, not the person looked at last. */
      if(t[0]==="m-records") ui.mPerson=null;
      go(t[0]);
    }},t[1])));
}
function renderAll(){
  const app=S.phase==="app";
  if(app&&isMgrView()&&!S.isMgr) ui.view="today";
  renderTop();
  tabsEl.hidden=!app;
  if(app) renderTabs();
  /* The closed screen holds the phone's own location button, and that has to stay on the page
     while its question is open. So the same closed screen is not built or drawn a second time
     (building it again would lift the one button out of the page). */
  const sig=S.phase==="consent"&&gate.state==="blocked"?closedSig():"";
  if(sig&&viewEl.getAttribute("data-sig")===sig) return;
  viewEl.setAttribute("data-sig",sig);
  if(!sig) geoEl=null;
  let nodes;
  switch(S.phase){
    case "noconfig":nodes=viewMessage("설치가 덜 끝났어요","앱 설정 파일(config.js)에 서버 주소가 비어 있어요.",false);break;
    case "boot":nodes=[h("p",{class:"empty"},"불러오는 중이에요.")];break;
    case "error":nodes=viewMessage("연결하지 못했어요","인터넷 연결을 확인하고 다시 시도해 주세요.",true);break;
    case "auth":nodes=viewAuth();break;
    case "join":nodes=viewJoin();break;
    case "inactive":nodes=viewMessage("사용이 중지된 계정이에요","관리자에게 문의해 주세요.",false);break;
    case "setup":nodes=viewSetup();break;
    case "wait":nodes=viewWait();break;
    case "consent":nodes=viewConsent();break;
    case "declined":nodes=viewDeclined();break;
    default:
      switch(ui.view){
        case "leave":nodes=viewLeave();break;
        case "team":nodes=viewTeam();break;
        case "stats":nodes=viewStats();break;
        case "me":nodes=viewMe();break;
        case "m-today":nodes=viewMToday();break;
        case "m-records":nodes=viewMRecords();break;
        case "m-requests":nodes=viewMRequests();break;
        case "m-settings":nodes=viewMSettings();break;
        default:nodes=viewToday();
      }
  }
  viewEl.replaceChildren.apply(viewEl,nodes.filter(Boolean));
  ui.justStamped=null;
  startGate();
}
/* Passive updates (the clock, background refresh) wait while someone is typing. */
let rafOn=false,deferred=false;
function typing(){
  const a=document.activeElement;
  return !!(a&&viewEl.contains(a)&&(a.tagName==="TEXTAREA"||a.tagName==="INPUT"));
}
function scheduleRender(){
  if(rafOn) return;
  rafOn=true;
  requestAnimationFrame(()=>{
    rafOn=false;
    if(typing()||ui.busy){deferred=true;return;}
    renderAll();
  });
}
viewEl.addEventListener("focusout",()=>{if(deferred){deferred=false;setTimeout(scheduleRender,400);}});

/* ---------- install: from a link to an icon on the phone ---------- */
/* Android browsers hand the page a ready-made install question, and what it installs is a real
   entry among the phone's apps. An iPhone has nothing like it: the person adds the page to the
   home screen from Safari's share menu, so the app shows those three steps instead. Inside
   another app's browser neither works, and the one useful button opens a real browser.
   Nothing here is shown once the app is running from its icon. */
let installEvt=null;
const mem={
  get:k=>{try{return localStorage.getItem(k);}catch(e){return null;}},
  set:(k,v)=>{try{localStorage.setItem(k,v);}catch(e){}}
};
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;scheduleRender();});
window.addEventListener("appinstalled",()=>{
  installEvt=null;mem.set("cg-installed","1");scheduleRender();
  toast(ON_ANDROID||ON_IOS?"설치했어요. 홈 화면이나 앱 목록의 ‘출퇴근’으로 열어 주세요.":"설치했어요.",null,8000);
});
function installKind(){
  if(standalone()) return null;
  if(installEvt) return "ask";
  if(ON_ANDROID) return IN_APP?"outside":"menu";
  if(ON_IOS) return IOS_SAFARI?"safari":IN_KAKAO?"outside":"copy";
  return null;
}
function installTap(){
  const k=installKind();
  if(!k) return;
  if(k!=="ask"){installSheet(k);return;}
  /* The browser's question can be put once. After a "no", the next tap shows where the menu item is. */
  const e=installEvt;installEvt=null;
  try{const p=e.prompt();if(p&&p.catch) p.catch(()=>{});}catch(_){if(ON_ANDROID) installSheet("menu");}
  scheduleRender();
}
/* On a phone that still uses the app in a browser tab: one line, until installed or dismissed. */
function installStrip(){
  const k=installKind();
  if(!k||!(ON_ANDROID||ON_IOS)||mem.get("cg-install-hide")) return null;
  if(k!=="ask"&&mem.get("cg-installed")) return null;
  return h("div",{class:"getapp"},
    h("p",null,"앱 아이콘으로 바로 열기"),
    h("button",{class:"btn small",type:"button",onclick:installTap},"앱 설치"),
    h("button",{class:"btn-quiet del",type:"button","aria-label":"앱 설치 안내 닫기",onclick:()=>{mem.set("cg-install-hide","1");renderAll();}},"닫기"));
}
/* The share mark on an iPhone: a tray with an arrow leaving it. */
function shareMark(){
  return sv("svg",{class:"ic",viewBox:"0 0 24 24",width:"18",height:"18",fill:"none",stroke:"currentColor","stroke-width":"1.8","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},
    sv("path",{d:"M12 15V3.5M8.2 7.2 12 3.5l3.8 3.7M8 10.5H6.2v10h11.6v-10H16"}));
}
/* This page's address. From the sign-up form it keeps the invite code the person arrived with. */
function selfUrl(){
  const base=location.origin+location.pathname;
  const c=S.phase==="auth"&&ui.authMode==="signup"?ui.auth.code.trim():"";
  return c?base+"#join-"+encodeURIComponent(c):base;
}
/* Out of another app's browser. KakaoTalk has its own way to hand a page to the phone's
   browser; elsewhere on Android the page asks for Chrome by name. */
function chromeHref(){
  return "intent://"+location.host+location.pathname+"#Intent;scheme="+location.protocol.replace(":","")+";package=com.android.chrome;end";
}
function outsideHref(){
  return IN_KAKAO?"kakaotalk://web/openExternal?url="+encodeURIComponent(selfUrl()):chromeHref();
}
function copyRow(){
  const url=selfUrl();
  const inp=h("input",{type:"text",id:"ins-url",readonly:true,value:url,"aria-label":"앱 주소"});
  const done=()=>toast("주소를 복사했어요.");
  const byHand=()=>{
    let ok=false;
    try{inp.focus();inp.select();ok=document.execCommand("copy");}catch(e){}
    if(ok) done(); else toast("주소를 길게 눌러 복사해 주세요.");
  };
  return h("div",{class:"copyrow"},inp,
    h("button",{class:"btn",type:"button",onclick:()=>{
      if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done,byHand);
      else byHand();
    }},"주소 복사"));
}
function installSheet(kind){
  openSheet("앱 설치",()=>{
    const b=h("div",{class:"sheet-body"}),k=t=>h("b",null,t);
    if(kind==="safari"){
      b.append(h("ol",{class:"steps"},
          h("li",null,"공유 버튼(",shareMark(),")을 눌러요.",h("p",{class:"sub"},"안 보이면 ⋯ 를 먼저 눌러요.")),
          h("li",null,k("홈 화면에 추가"),"를 눌러요."),
          h("li",null,k("추가"),"를 눌러요.")),
        h("p",{class:"sub"},"홈 화면에 생긴 ‘출퇴근’을 열고 한 번만 다시 로그인하면 돼요."));
    }else if(kind==="menu"){
      /* Samsung Internet words its menu differently, and only Chrome is known to hand over
         its own install question, so other browsers also get a way across to Chrome. */
      b.append(h("ol",{class:"steps"},ON_SAMSUNG?[
          h("li",null,"아래쪽 메뉴(",k("≡"),")를 눌러요."),
          h("li",null,k("현재 페이지 추가"),"를 누르고 ",k("홈 화면"),"을 골라요."),
          h("li",null,k("추가"),"를 눌러요.")]:[
          h("li",null,"브라우저 메뉴(",k("⋮"),")를 눌러요."),
          h("li",null,k("홈 화면에 추가")," 또는 ",k("앱 설치"),"를 눌러요."),
          h("li",null,k("설치")," 또는 ",k("추가"),"를 눌러요.")]),
        h("p",{class:"sub"},"이미 설치했다면 홈 화면이나 앱 목록의 ‘출퇴근’으로 열면 돼요."));
      if(!ON_CHROME) b.append(h("a",{class:"btn-quiet center",id:"ins-chrome",href:chromeHref()},"Chrome에서 열어 설치하기"));
    }else if(kind==="outside"){
      b.append(h("p",null,"이 화면에서는 설치할 수 없어요."),
        h("a",{class:"btn primary wide",id:"ins-out",href:outsideHref()},(IN_KAKAO?"브라우저":"Chrome")+"에서 열기"),
        h("p",{class:"sub"},"안 열리면 주소를 복사해 "+(ON_IOS?"Safari":"Chrome")+"에 붙여 넣어 주세요."),
        copyRow());
    }else{
      b.append(h("p",null,"iPhone에서는 Safari로 열어야 설치할 수 있어요."),copyRow());
    }
    return b;
  });
}

/* ---------- staying current ---------- */
/* An app opened from its icon can sit in the background for days, still running the script it
   started with. Each time it comes back to the front it reads the page on the server once; if
   that page names a newer script, the app reloads itself. Never while something is being
   typed, saved or asked, and never twice in a quarter of an hour for the same version. */
const RUNNING=(()=>{try{const t=document.querySelector('script[src^="app.js"]');return t?t.getAttribute("src"):"";}catch(e){return "";}})();
let upAt=0;
function restful(){
  if(sheetOpen()||typing()||ui.busy||ui.authBusy||document.visibilityState!=="visible") return false;
  if(S.phase==="app"){
    /* The leave form exists from the first look at its tab; it counts only once someone has changed it. */
    const lf=ui.leaveForm,d=lf&&nextWorkday(todayKey());
    return !ui.place&&!ui.memo&&!ui.missTime&&!ui.geoErr&&!(lf&&(lf.kind!=="full"||lf.from!==d||lf.to!==d));
  }
  if(S.phase==="auth"){const a=ui.auth;return !(a.name||a.id||a.password||a.password2||a.code);}
  /* A closed screen has nothing half-done on it, unless the phone's own button was pressed a moment ago. */
  if(S.phase==="consent") return gate.state==="blocked"&&Date.now()-pressedAt>120000;
  return S.phase!=="join"&&S.phase!=="setup";
}
async function checkUpdate(){
  if(!RUNNING||Date.now()-upAt<60000) return;
  upAt=Date.now();
  try{
    const r=await fetch("./",{cache:"no-cache"});
    if(!r.ok) return;
    const m=/<script src="(app\.js[^"]*)"/.exec(await r.text());
    if(!m||m[1]===RUNNING) return;
    if(!restful()){upAt=0;return;}
    const last=(sessionStorage.getItem("cg-up")||"").split("|");
    if(last[0]===m[1]&&Date.now()-(+last[1]||0)<900000) return;
    sessionStorage.setItem("cg-up",m[1]+"|"+Date.now());
    location.reload();
  }catch(e){}
}

/* ---------- clock and background refresh ---------- */
function quiet(){return S.phase==="app"&&!ui.busy&&!sheetOpen()&&!typing()&&document.visibilityState==="visible";}
setInterval(()=>{const c=document.getElementById("clock");if(c) c.textContent=nowHM();},10000);
setInterval(()=>{if(quiet()) refresh().then(scheduleRender);},60000);
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible"){checkUpdate();recheck();}
  if(quiet()) refresh().then(scheduleRender);
});

/* ---------- start ---------- */
async function boot(){
  if(!sb){S.phase="noconfig";renderAll();return;}
  renderAll();
  checkUpdate();
  try{const r=await sb.auth.getSession();S.session=r.data.session;}catch(e){S.session=null;}
  sb.auth.onAuthStateChange((ev,sess)=>{
    if(ev==="SIGNED_OUT"){
      if(ownSignOut){ownSignOut=false;return;}
      setTimeout(()=>{if(S.phase!=="auth"){resetState();S.phase="auth";closeSheet();renderAll();}},0);
    } else if(sess) S.session=sess;
  });
  takeInvite();
  if(S.session) await enter();
  else{S.phase="auth";renderAll();}
}
boot();
})();
