const prefix='nodeleaf-shell-'
const cacheName=prefix+'25'
const scope=self.registration.scope
const shell=new URL('./',scope).href
const assets=[
  './manifest.webmanifest','./assets/app-192.png','./assets/app-512.png',
  './app.js?v=25','./backups.js?v=25','./viewer.js?v=25',
  './motion.js?v=23',
  './light.js?v=21',
  './style.css?v=25',
  './layout.js?v=12',
  './model.js?v=23',
  './storage.js?v=8',
  './icons.js?v=23',
  './links.js?v=14',
  './assets/logo.svg?v=4',
  './assets/morning-ridges.jpg',
].map(path=>new URL(path,scope).href)
const recoverableStatus=new Set([500,502,503,504])

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(cacheName)
    await cache.addAll([shell,...assets].map(url=>new Request(url,{cache:'reload',redirect:'error'})))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys()){
      if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

async function networkOrCache(request,cachedUrl,timeout) {
  try {
    const networkRequest=new Request(request,{signal:AbortSignal.timeout(timeout)})
    const response=await fetch(networkRequest)
    if(!recoverableStatus.has(response.status))return response
    return await (await caches.open(cacheName)).match(cachedUrl)||response
  }catch(error){
    const cached=await (await caches.open(cacheName)).match(cachedUrl)
    if(cached)return cached
    throw error
  }
}

self.addEventListener('fetch',event=>{
  const request=event.request
  if(request.method!=='GET')return
  const url=new URL(request.url)
  const path=url.origin+url.pathname
  if(request.mode==='navigate'&&(path===shell||path===new URL('index.html',scope).href)){
    event.respondWith(networkOrCache(request,shell,4200))
  }else if(assets.includes(request.url)){
    event.respondWith(networkOrCache(request,request.url,4200))
  }
})
