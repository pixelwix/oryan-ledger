import {startDocumentsWarm,DOCUMENTS_WARM_MINUTES} from './documents-lifecycle.mjs?v=2.12.9';
import {bookingMenuItems,closeOpenMenus,closeRowMenu,installMenuAutoClose,positionBookingMenu,positionRowMenu,rowMenuKeyboard} from './row-menu.mjs?v=2.12.9';
import {createHttpLedgerApi} from './http-adapter.mjs?v=2.12.9';
import {readStates} from './read-states.mjs?v=2.12.9';
import {createLedgerApi,money,balance} from './adapter.mjs?v=2.12.9';
import {parseRoute} from './routes.mjs?v=2.12.9';
import {CHANGELOG,VERSION} from './changelog.mjs?v=2.12.9';
import {savedTheme,applyTheme,effectiveTheme,syncTheme} from './theme.mjs?v=2.12.9';
import {settingsAccess, syncSettingsChrome} from './settings-access.mjs?v=2.12.9';
import {mountFlows} from './flows.mjs?v=2.12.9';
const presentation=await fetch('./presentation.json?v=2.12.9').then(r=>r.json());
// A hosted Worker address and Google client ID come ONLY from the app's own app-config.json (public values written at deploy time).
// The URL can only select a loopback Worker for local development; it can never point the app (and its token) at another server.
const appConfig=await fetch('./app-config.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
const params=new URLSearchParams(location.search);
const trustedOrigin=Boolean(appConfig?.workerOrigin&&appConfig?.googleClientId);
const workerOrigin=trustedOrigin?appConfig.workerOrigin:params.get('worker');
const clientId=trustedOrigin?appConfig.googleClientId:(workerOrigin?params.get('client'):'');
let auth=null,signin=null,me=null,retryWaiter=null,documentsWarm=null;
let settingsOverview=null,settingsScreen=null,resumeSettings=false;
function clearSettingsAccess(){
 resumeSettings||=settingsAccess(me,settingsOverview).owner;
 settingsScreen?.abort();settingsScreen=null;
 settingsOverview=null;me=null;
 document.querySelector('#settings-screen')?.replaceChildren();
 document.getElementById('accountControlFooter')?.remove();
 syncSettingsChrome(document.body,{owner:false});
}
if(clientId){
 const [{createAuth},{mountSignIn}]=await Promise.all([import('./auth.mjs?v=2.12.9'),import('./signin-ui.mjs?v=2.12.9')]);
 auth=createAuth({clientId,origin:workerOrigin,onState:(state,info)=>{if(state!=='signed-in'||me?.actor&&me.actor!==info.email)clearSettingsAccess();
  signin?.render(state,info);documentsWarm?.sync();
  if(state==='signed-in'&&resumeSettings){resumeSettings=false;queueMicrotask(()=>gate().then(render));}}});
 signin=mountSignIn({auth,toast,onRetry:()=>{if(retryWaiter){const resolve=retryWaiter;retryWaiter=null;resolve();}else auth.start().catch(()=>{});}});
}
export const ledgerApi=workerOrigin?createHttpLedgerApi(presentation,{origin:workerOrigin,auth,trustedOrigin,today:appConfig?.today}):createLedgerApi(presentation);
const states=readStates(presentation,()=>render());
if(workerOrigin){window.addEventListener('offline',()=>states.show('offline'));window.addEventListener('online',()=>{states.clear('offline');render();});}
const initial=new URLSearchParams(location.search).get('theme')||savedTheme();applyTheme(initial);
let navigationGuard;
let activeRoute,mountedHash,returnFocus,returnHash,focusId,renderSequence=0,routeToast;
installMenuAutoClose();
export function toast(text){let el=document.querySelector('.app-toast:not(.wording-undo)');if(!el){el=document.createElement('div');el.className='app-toast';el.setAttribute('role','status');document.body.append(el);}el.textContent=text;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.remove(),4000);}
export function go(hash,message,noticeFocus){
 if(message)routeToast={hash,message,focus:noticeFocus};
 if(location.hash===hash)render();else location.hash=hash;
}
export function closeSheet(){focusId=returnFocus;go(returnHash||'#/booking/'+(activeRoute?.id||'sophia'));}
// Keep the real header mounted while a loading or retry shell replaces page content.
function readShell(){
 const previous=document.body,body=document.createElement('body'),main=document.createElement('main');
 main.className='main-content';
 body.className=previous.className;
 body.append(...previous.querySelectorAll(':scope > .app-header, :scope > .mobile-top-bar'),
  main,...previous.querySelectorAll(':scope > .mobile-bottom-bar'));
 previous.replaceWith(body);
 signin?.syncInert();
}
function keepHeader(body){
 const kept=document.body.querySelector('.app-header'),fresh=body.querySelector('.app-header');
 if(!kept||!fresh)return;
 for(const link of kept.querySelectorAll('.nav-link')){
  const next=fresh.querySelector('.nav-link[href="'+link.getAttribute('href')+'"]');
  if(!next)continue;
  link.classList.toggle('active',next.classList.contains('active'));
  if(next.hasAttribute('aria-current'))link.setAttribute('aria-current',next.getAttribute('aria-current'));
  else link.removeAttribute('aria-current');
 }
 fresh.replaceWith(kept);
}
export async function render(){
 if(activeRoute?.screen==='booking'&&location.hash!==mountedHash)closeOpenMenus();
 const identity=auth?.signedIn?me:null;
 const access=settingsAccess(identity,settingsOverview);
 if(navigationGuard?.()){
  if(location.hash===mountedHash)return;
  if(!window.confirm('Leave Contract wording and discard unsaved edits?')){
   history.replaceState(history.state,'',mountedHash);
   return;
  }
 }
 settingsScreen?.abort();settingsScreen=null;
 const ticket=++renderSequence,hash=location.hash;
 const refreshing=hash===mountedHash;
 const current=()=>ticket===renderSequence&&hash===location.hash;
 const canMount=()=>{
  if(!current())return false;
  if(!auth||identity&&identity===me&&auth.signedIn)return true;
  // A read can finish after the adapter waits for a renewed session.
  void gate().then(()=>{if(current())return render();});
  return false;
 };
 document.documentElement.removeAttribute('data-ready');
 const notice=routeToast?.hash===hash?routeToast:null;
 routeToast=undefined;
 const showLoading=()=>{
  if(!current())return;
  if(!document.body.querySelector('#read-loading'))readShell();
  activeRoute=undefined;mountedHash=undefined;
  states.show('loading');
 };
 let loading;
 if(workerOrigin&&!refreshing){
  if(mountedHash===undefined)showLoading();
  else loading=setTimeout(showLoading,120);
 }
 try{
  const route=parseRoute(hash);
  if(route.screen==='settings'&&!access.owner){location.replace('#/overview');return;}
  ledgerApi.beginRead?.();
  if(workerOrigin){
   if(route.screen==='overview')await Promise.all([ledgerApi.summary(),ledgerApi.attention()]);
   if(route.screen==='calendar')await ledgerApi.calendar();
   if(route.screen==='insights')await ledgerApi.insights();
   if(route.screen==='payments')await ledgerApi.payments();
   if(['bookings','new-booking'].includes(route.screen))await ledgerApi.list();
   if(['booking','record-payment','edit-booking'].includes(route.screen))await ledgerApi.detail(route.id);
  }
  const module=await import('./screens/'+route.screen+'.mjs?v=2.12.9');
  const presentation=await ledgerApi.presentation(route.screen==='settings'?'overview':route.screen);
  if(!canMount())return;

  // Hydrate templates off-page and swap only when the new content is ready.
  const body=document.createElement('body'),afterMount=[];
  const onMount=callback=>afterMount.push(callback);
  body.innerHTML=module.default(presentation);
  const syncChrome=()=>syncSettingsChrome(body,{...access,active:route.screen==='settings',production:settingsOverview?.environment==='production',liveSigning:settingsOverview?.liveSigning===true});
  syncChrome();
  if(route.screen==='settings'){
   settingsScreen=new AbortController();
   const {signal}=settingsScreen;
   await module.mount({api:ledgerApi,auth,route,access,actor:identity.actor,signal,toast,body,guardNavigation:guard=>{
    navigationGuard=guard;
    signal.addEventListener('abort',()=>{navigationGuard=undefined;},{once:true});
   },refresh:patch=>{
    settingsOverview={...settingsOverview,...patch};
    syncChrome();
   }});
  }else await mountFlows({api:ledgerApi,route,go,toast,closeSheet,body,onMount});
  if(!canMount())return;

  const style=document.getElementById('routeStyles')||document.head.appendChild(Object.assign(document.createElement('style'),{id:'routeStyles'}));
  style.textContent=module.styles;
  keepHeader(body);
  if(access.owner)syncChrome();
  const pendingToast=refreshing&&document.body.querySelector('.app-toast:not(.wording-undo)');
  if(pendingToast)body.append(pendingToast);
  document.body.replaceWith(body);
  if(body.dataset.pageTitle)document.title=body.dataset.pageTitle;
  if(route.screen==='insights'&&activeRoute?.screen!=='insights')window.scrollTo(0,0);
  activeRoute=route;mountedHash=hash;syncTheme();
  signin?.syncInert();
  for(const activate of afterMount)activate();
  if(focusId){document.querySelector(focusId)?.focus({preventScroll:true});focusId=null;}
  delete document.documentElement.dataset.readError;
  if(workerOrigin&&navigator.onLine===false)states.show('offline');
  if(auth&&me)signin.footer({email:me.actor,isOwner:me.isOwner,isSuperAdmin:me.isSuperAdmin,version:VERSION,notes:CHANGELOG});
  if(notice){
   if(notice.focus)document.querySelector(notice.focus)?.focus({preventScroll:true});
   toast(notice.message);
  }
  document.documentElement.dataset.ready=route.screen;
 }catch(error){
  if(!current())return;
  console.error('Unable to render ledger screen.',error);
  if(!workerOrigin){toast(error.message);return;}
  settingsScreen?.abort();settingsScreen=null;
  activeRoute=undefined;mountedHash=undefined;
  readShell();
  document.title='O’Ryan Event Center';
  if(error?.auth){gate().then(()=>render());return;}
  states.show('error');document.documentElement.dataset.readError='true';
 }finally{
  clearTimeout(loading);
  if(ticket===renderSequence)ledgerApi.endRead?.();
 }
}
document.addEventListener('click',e=>{
 // Preserve the locked href used by the polish breadcrumb hit-area selector.
 if(e.target.closest('.main-content > div > a[href="bookings.html"]')){e.preventDefault();go('#/bookings');return;}
 const theme=e.target.closest('.theme-toggle-btn');
 const a=e.target.closest('a[href^="#/"]');if(a){
  const next=parseRoute(a.hash);
  if(['edit-booking','record-payment'].includes(next.screen)&&!['edit-booking','record-payment'].includes(activeRoute?.screen)){
   const opener=a.closest('.more-dropdown-container')?.querySelector('[data-toggle-menu]') || a;
   returnHash=location.hash||'#/overview';returnFocus=opener.id?'#'+opener.id:'a[href="'+a.getAttribute('href')+'"]';
  }
  if(a.classList.contains('modal-close-btn')||a.closest('.modal-backdrop')&&a.textContent.trim()==='Cancel'){e.preventDefault();closeSheet();return;}
 }
 const trigger=e.target.closest('[data-toggle-menu]');
 if(trigger){
  const menu=document.getElementById(trigger.dataset.toggleMenu);
  if(!menu)return;
  for(const other of document.querySelectorAll('.dropdown-menu[open],.more-dropdown-menu[open]')){
   if(other===menu)continue;
   closeRowMenu(other);
   document.querySelector('[data-toggle-menu="'+other.id+'"]')?.setAttribute('aria-expanded','false');
  }
  const open=menu.toggleAttribute('open');
  trigger.setAttribute('aria-expanded',String(open));
  if(menu.classList.contains('dropdown-menu')){
   if(open)positionRowMenu(menu,trigger);
   else closeRowMenu(menu);
  }else if(open){
   positionBookingMenu(menu);
   if(e.detail===0)bookingMenuItems(menu)[0]?.focus();
  }
  return;
 }
 const bookingMenu=e.target.closest('.more-dropdown-menu[open]');
 if(bookingMenu&&e.target.closest('[role=menuitem]')){
  const opener=bookingMenu.previousElementSibling;
  closeRowMenu(bookingMenu);
  opener.setAttribute('aria-expanded','false');
 }
 if(!e.target.closest('.dropdown-menu,.more-dropdown-menu')){
  const menu=document.querySelector('.more-dropdown-menu[open]');
  closeOpenMenus();
  menu?.previousElementSibling.focus({preventScroll:true});
 }
 if(theme){applyTheme(effectiveTheme()==='dark'?'light':'dark',true);return;}
 const opener=e.target.closest('[data-open-modal]');if(opener){const modal=document.getElementById(opener.dataset.openModal);if(modal){modal.hidden=false;modal.style.display='flex';modal.querySelector('button,input,a')?.focus();}}
 const closer=e.target.closest('[data-close-modal]');if(closer){const modal=closer.closest('.modal-backdrop');if(modal){modal.hidden=true;modal.style.display='none';}}
 if(e.target.classList.contains('modal-backdrop'))closeSheet();
});
document.addEventListener('keydown',e=>{
 rowMenuKeyboard(e);
 if(e.key==='Escape'){
  if(['edit-booking','record-payment'].includes(activeRoute?.screen)){e.preventDefault();closeSheet();}
  closeOpenMenus();
 }
 if(e.key==='Tab'){
  const dialog=document.querySelector('.modal-backdrop:not([hidden]) .modal-dialog');if(!dialog)return;
  const focusable=[...dialog.querySelectorAll('a[href],button,input,select,textarea')].filter(el=>!el.disabled&&el.getClientRects().length);const first=focusable[0],last=focusable.at(-1);
  if(!dialog.contains(document.activeElement)){e.preventDefault();first?.focus();}else if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
 }
});
async function refreshMe(){
 const token=auth.token;
 const identity=await ledgerApi.me();
 let overview=null;
 if(settingsAccess(identity).owner){
  try{overview=await ledgerApi.settings('/settings/overview');}
  catch(error){if(error.auth)throw error;}
 }
 if(token!==auth.token)throw Error('The session changed.');
 me=identity;settingsOverview=overview;
}
// Sign-in gate: nothing is requested or shown until a valid token exists and the Worker confirms the account is allowed.
// A 401/403 puts the sign-in screen above the app; the gate then waits for the user and checks again.
let gatePromise;
function gate(){
 if(!gatePromise)gatePromise=verifySession().finally(()=>{gatePromise=null;});
 return gatePromise;
}
async function verifySession(){
 for(;;){
  try{await auth.ensureToken();await refreshMe();auth.retrying();return;}
  catch(error){if(error?.auth&&!['jwks_unavailable','unknown_key'].includes(error.code))continue;if(!error?.auth)auth.trouble('network');await new Promise(resolve=>{retryWaiter=resolve;});auth.retrying();}
 }
}
async function bootAuth(){await auth.start();await gate();}
if(auth)await bootAuth();
ledgerApi.documentsEnabled=appConfig?.documentsEnabled!==false;
documentsWarm=startDocumentsWarm(ledgerApi,{enabled:appConfig?.documentsEnabled!==false,minutes:appConfig?.documentsWarmMinutes??DOCUMENTS_WARM_MINUTES,allowed:()=>!auth||auth.state==='signed-in'});
window.addEventListener('hashchange',render);
if(auth)window.addEventListener('storage',()=>{
 if(auth.signedIn&&!me)gate().then(()=>render());
});
await render();

// Refresh only on a changed business day; preserve entered sheet values.
let displayedBusinessDay=ledgerApi.today;
function refreshBusinessDay(){if(document.hidden)return;const day=ledgerApi.today;if(day!==displayedBusinessDay){displayedBusinessDay=day;if(!document.querySelector('[role="dialog"]'))render();}}
window.addEventListener('focus',refreshBusinessDay);
document.addEventListener('visibilitychange',refreshBusinessDay);
