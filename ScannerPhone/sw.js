const CACHE='scanner-shell-v1';
const SHELL=['./','./index.html','./manifest.webmanifest','./logo-180.png'];
const SDK=['https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js','https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js','https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>Promise.allSettled([...SHELL,...SDK].map(url=>cache.add(new Request(url,{cache:'reload'}))))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('scanner-shell-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET')return;
  if(SDK.includes(url.href)){event.respondWith(caches.open(CACHE).then(async cache=>{const cached=await cache.match(request);if(cached)return cached;const response=await fetch(request);if(response.ok)await cache.put(request,response.clone());return response}));return}
  const shell=url.origin===self.location.origin&&SHELL.some(path=>new URL(path,self.registration.scope).pathname===url.pathname);
  if(!shell&&!SDK.includes(url.href))return;
  const key=request.mode==='navigate'?new URL('./index.html',self.registration.scope).href:request;
  const fresh=caches.open(CACHE).then(async cache=>{const response=await fetch(request);if(response.ok)await cache.put(key,response.clone());return response});
  event.waitUntil(fresh.then(()=>{},()=>{}));
  event.respondWith(caches.match(key).then(cached=>cached||fresh));
});
