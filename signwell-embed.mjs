import {allowedSigningUrl, signWellScript} from './signwell-origins.mjs?v=2.12.5';

let loader;
function load() {
  if (!loader) loader = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = signWellScript;
    script.referrerPolicy = 'no-referrer';
    script.onload = () => typeof window.SignWellEmbed === 'function' ? resolve(window.SignWellEmbed) : reject(Error());
    script.onerror = reject;
    document.head.append(script);
  }).catch(error => { loader = null; throw error; });
  return loader;
}

export async function openSigningEmbed(panel, url, events) {
  if (!allowedSigningUrl(url)) throw Error('The signing session is unavailable.');
  const Embed = await load();
  if (!panel.isConnected) return;
  new Embed({url, containerId:panel.id, allowClose:false, showHeader:true,events}).open();
}
