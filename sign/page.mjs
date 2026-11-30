import {openSigningEmbed} from '../signwell-embed.mjs?v=2.12.8';

let link = location.hash.slice(1);
if (link) history.replaceState(null, '', location.pathname + location.search);
window.addEventListener('hashchange', () => {
  // The fresh document captures the token and discards the previous session and SDK.
  if (location.hash) location.reload();
});
let session, origin, deadline = 0, destination, timer;
const screen = document.getElementById('screen');
const brand = document.getElementById('brand');
function element(tag,text,cls) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
function render(title,message,panel = false) {
  clearInterval(timer);
  const heading = element('h1',title);
  heading.id = 'title';
  if (panel) heading.className = 'sign-visually-hidden';
  brand.hidden = panel;
  screen.className = panel ? 'sign-panel' : 'card';
  screen.replaceChildren(heading);
  if (message) screen.append(element('p',message));
}
const unavailable = () => render('Signing service unavailable','Try the link in your email again in a few minutes.');
const closed = () => render('This signing link is unavailable','Contact O’Ryan Event Center if you still need to sign.');
function button(label,primary = false) {
  const item = element('button',label,'btn '+(primary ? 'btn-primary':'btn-quiet'));
  item.type = 'button';
  return item;
}
async function call(action, token, body = {}) {
  const response = await fetch(origin+'/public/signing/'+action,{
    method:'POST', credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)
  });
  if (response.status === 404) return {state:'closed'};
  if (!response.ok) throw Error('Signing service unavailable.');
  return response.json();
}
function locked(until) {
  render('Too many attempts','Wait 15 minutes after your last incorrect attempt, then request a new code.');
  timer = setInterval(() => {
    if (Date.now() >= until) verification('Request a new code to continue.');
  },1000);
}
async function sendCode(trigger) {
  trigger.disabled = true;
  try {
    const result = await call('code',link);
    if (result.state === 'closed') return closed();
    if (result.state === 'locked') return locked(result.until);
    deadline = Date.now() + result.retryAfter*1000;
    verification(result.state === 'unavailable' ? 'The code email could not be confirmed. Try again when resend is available.'
      : result.state === 'sent' ? 'We sent a code to '+destination+'.' : 'Wait before requesting another code.');
  } catch {
    unavailable();
  }
}
function verification(message) {
  render('Enter your signing code','Enter the six-digit code sent to '+destination+'.');
  const feedback = element('p',message,'muted');
  feedback.setAttribute('role','status');
  const form = element('form');
  const code = element('input',null,'form-input');
  code.id = 'verification-code';
  code.inputMode = 'numeric';
  code.autocomplete = 'one-time-code';
  code.pattern = '[0-9]{6}';
  code.maxLength = 6;
  code.required = true;
  const label = element('label','Six-digit code','form-label');
  label.htmlFor = code.id;
  const verify = button('Verify and open',true);
  verify.type = 'submit';
  const resend = button('Resend code');
  const controls = element('div',null,'sign-controls');
  controls.append(verify,resend);
  form.append(label,code,controls);
  screen.append(form,feedback);
  const tick = () => {
    const seconds = Math.max(0,Math.ceil((deadline-Date.now())/1000));
    resend.disabled = seconds > 0;
    resend.textContent = seconds ? 'Resend in '+seconds+'s' : 'Resend code';
  };
  tick();
  timer = setInterval(tick,1000);
  resend.onclick = () => sendCode(resend);
  form.onsubmit = async event => {
    event.preventDefault();
    verify.disabled = true;
    try {
      const result = await call('verify',link,{code:code.value});
      if (result.state === 'closed') return closed();
      if (result.state === 'locked') return locked(result.until);
      if (result.state === 'verified') {
        session = result.session;
        link = undefined;
        return await agreement();
      }
      feedback.textContent = result.state === 'expired' ? 'This code expired. Request a new code.'
        : 'That code is incorrect. Attempts remaining: '+result.attemptsRemaining+'.';
      code.select();
      verify.disabled = false;
    } catch {
      unavailable();
    }
  };
  code.focus();
}

const submitted = 'Your signature has been submitted. You can close this page. O’Ryan Event Center will email the signed agreement after countersigning.';
const agreementComplete = 'Your signature has been submitted and O’Ryan Event Center has countersigned. You can close this page. The signed agreement will arrive by email.';

function showOutcome(state, finished = false) {
  const messages = {
    signed:[finished?'Thank you for signing':'You’ve already signed',submitted],
    completed:[finished?'Thank you for signing':'Your agreement is complete',agreementComplete],
    declined:['You declined to sign','O’Ryan Event Center has been notified.'],
    'owner-declined':['The center declined to countersign','Check your email for more information.'],
    cancelled:['This signing request was cancelled','Check your email for more information.'],
    replaced:['This signing request was replaced','Check your email for the new link.'],
    expired:['This request expired','Contact O’Ryan Event Center if you still need to sign.']
  };
  if (messages[state]) render(...messages[state]);
  else closed();
}
async function confirmOutcome(signed) {
  render('Checking your agreement',signed ? submitted : 'Waiting for the signing service to confirm your response.');
  for (let attempt = 0; attempt <= 20; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve,15000));
    try {
      const {state} = await call('status',session);
      if (state === 'closed' && signed) return render('Signature submitted',submitted);
      if (state !== 'pending') return showOutcome(state,true);
    } catch {
      // A temporary network error or rate limit can clear during the wait.
    }
  }
  render('Your agreement is still being checked',signed ? submitted : 'The signing service has not confirmed the result yet.');
  const check = button('Check again');
  check.onclick = () => confirmOutcome(signed);
  screen.append(check);
}
async function agreement() {
  const payload = await call('agreement',session);
  if (payload.state) return showOutcome(payload.state);
  render('Review and sign',payload.mode === 'test' ? 'TEST MODE: not legally binding' : '',true);
  const panel = element('div');
  panel.id = 'renter-signing-pane';
  screen.append(panel);
  let finished = false;
  const finish = signed => {
    if (!finished) {
      finished = true;
      void confirmOutcome(signed);
    }
  };
  const embedError = () => {
    if (!finished) unavailable();
  };
  try {
    await openSigningEmbed(panel,payload.url,{completed:()=>finish(true),declined:()=>finish(false),error:embedError});
  } catch {
    embedError();
  }
}

async function start() {
  if (!/^[a-f0-9]{64}$/.test(link)) return closed();
  const config = await fetch('/app-config.json',{cache:'no-store',referrerPolicy:'no-referrer'});
  if (!config.ok) throw Error();
  ({workerOrigin:origin} = await config.json());
  if (!origin) throw Error();
  const result = await call('open',link);
  if (result.state === 'closed') return closed();
  destination = result.destination;
  if (result.lockedUntil) return locked(result.lockedUntil);
  if (result.retryAfter) {
    deadline = Date.now() + result.retryAfter*1000;
    return verification();
  }
  render('Verify your email','We’ll send a six-digit code to '+destination+' so you can open your agreement.');
  const send = button('Send code',true);
  send.onclick = () => sendCode(send);
  screen.append(send);
}
start().catch(unavailable);
