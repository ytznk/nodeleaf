const db = new Promise((resolve,reject)=>{
  const req=indexedDB.open('nodeleaf',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('data')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
export async function get(key) {
  const store=(await db).transaction('data').objectStore('data')
  return new Promise((resolve,reject)=>{
    const req=store.get(key)
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
export function put(key,value) {return putAll([[key,value]])}
export async function putAll(entries) {
  const tx=(await db).transaction('data','readwrite')
  const store=tx.objectStore('data')
  for(const [key,value] of entries)store.put(value,key)
  return new Promise((resolve,reject)=>{
    tx.oncomplete=resolve
    tx.onabort=tx.onerror=()=>reject(tx.error)
  })
}
export const versionOf=remote=>remote?(remote.project.revision||`${remote.project.id}:${remote.project.updated}`):null
export class DriveConflictError extends Error {
  constructor(){super('Drive에서 최신 변경을 다시 확인하는 중입니다.')}
}
const fileName='Nodeleaf.project.json'
const driveOrigin='https://www.googleapis.com/drive/v3'
const uploadOrigin='https://www.googleapis.com/upload/drive/v3'
const folderName='Nodeleaf'
const sessionKey='nodeleaf-google-session'
let googleSession
function rememberSession(session) {
  googleSession=session
  try {
    if(session)sessionStorage.setItem(sessionKey,JSON.stringify(session))
    else sessionStorage.removeItem(sessionKey)
  }catch{/* Use the current page's token when tab storage is restricted. */}
}
function activeSession(clientId) {
  if(!googleSession){
    try {googleSession=JSON.parse(sessionStorage.getItem(sessionKey)??'null')}
    catch {return null}
  }
  if(!googleSession)return null
  if(typeof googleSession.value!=='string'||!googleSession.value||!Number.isFinite(googleSession.expiresAt)||Date.now()>=googleSession.expiresAt){
    rememberSession(null)
    return null
  }
  return !clientId||googleSession.clientId===clientId?googleSession:null
}
function escapeQuery(value) {return value.replace(/\\/g,'\\\\').replace(/'/g,"\\'")}
async function google() {
  if(window.google?.accounts?.oauth2)return window.google
  await new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='https://accounts.google.com/gsi/client'
    script.onload=resolve
    script.onerror=()=>{script.remove();reject(new Error('Google 로그인 서비스를 불러오지 못했습니다.'))}
    document.head.append(script)
  })
  return window.google
}
export async function authorize(clientId,{reconnect=false}={}) {
  if(!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('웹 애플리케이션 OAuth 클라이언트 ID를 입력해 주세요.')
  const g=await google()
  return new Promise((resolve,reject)=>{
    const flow=g.accounts.oauth2.initTokenClient({
      client_id:clientId,scope:'https://www.googleapis.com/auth/drive.file',
      callback:result=>{
        if(result.error){reject(new Error(result.error_description||result.error));return}
        const seconds=Number(result.expires_in)
        if(!result.access_token||!Number.isFinite(seconds)||seconds<=0){
          reject(new Error('Google 로그인에서 유효한 인증을 받지 못했습니다.'))
          return
        }
        rememberSession({value:result.access_token,clientId,expiresAt:Date.now()+seconds*1000-Math.min(30000,seconds*100)})
        resolve()
      },
      error_callback:()=>reject(new Error('Google 로그인 창을 완료하지 못했습니다.')),
    })
    flow.requestAccessToken({prompt:reconnect?'':'select_account'})
  })
}
export function forgetToken() {rememberSession(null)}
async function driveRequest(url, options={}) {
  const session=activeSession()
  if(!session)throw new Error('Google Drive에 다시 로그인해 주세요.')
  const res=await fetch(url,{signal:AbortSignal.timeout(45000),...options,headers:{Authorization:`Bearer ${session.value}`,...options.headers}})
  if(!res.ok){
    if(res.status===401){
      if(googleSession===session)forgetToken()
      throw new Error('Google Drive에 다시 로그인해 주세요.')
    }
    if(res.status===412)throw new DriveConflictError()
    throw new Error(`Google Drive 요청 실패 (${res.status})`)
  }
  return res
}
async function find(query) {
  const p=new URLSearchParams({q:`trashed=false and ${query}`,fields:'files(id,name,webViewLink),nextPageToken',pageSize:'100'})
  const matches=[]
  do {
    const result=await (await driveRequest(`${driveOrigin}/files?${p}`)).json()
    matches.push(...result.files)
    if(!result.nextPageToken)break
    p.set('pageToken',result.nextPageToken)
  } while(true)
  if(matches.length>1)throw new Error('같은 이름의 프로젝트가 여러 개 있습니다. Drive에서 이름을 확인해 주세요.')
  return matches[0]
}
export async function openGoogle(clientId) {
  await authorize(clientId)
  const query=`name='${escapeQuery(folderName)}' and mimeType='application/vnd.google-apps.folder' and 'root' in parents`
  let folder=await find(query)
  if(!folder) folder=await (await driveRequest(`${driveOrigin}/files?fields=id,name,webViewLink`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:folderName,mimeType:'application/vnd.google-apps.folder',parents:['root']})})).json()
  return {type:'google',clientId,folderId:folder.id,folderURL:folder.webViewLink||`https://drive.google.com/drive/folders/${folder.id}`}
}
export async function openFolder() {
  if(!window.showDirectoryPicker)throw new Error('폴더 연결은 Chrome 또는 Edge에서 지원됩니다.')
  const selected=await window.showDirectoryPicker({id:'nodeleaf-drive',mode:'readwrite'})
  const handle=selected.name===folderName?selected:await selected.getDirectoryHandle(folderName,{create:true})
  return {type:'folder',handle}
}
export async function restoreFolder(connection) {
  return (await connection.handle.requestPermission({mode:'readwrite'}))==='granted'
}
export function backendReady(connection) {
  if(!connection)return false
  return connection.type==='google'?Boolean(activeSession(connection.clientId)):true
}
export async function readRemote(connection) {
  if(connection.type==='folder'){
    try {
      const handle=await connection.handle.getFileHandle(fileName)
      const file=await handle.getFile()
      return file.size?{project:JSON.parse(await file.text())}:null
    }catch(error){if(error.name==='NotFoundError')return null;throw error}
  }
  const file=await find(`name='${fileName}' and '${escapeQuery(connection.folderId)}' in parents`)
  if(!file)return null
  const res=await driveRequest(`${driveOrigin}/files/${file.id}?alt=media`)
  return {id:file.id,etag:res.headers.get('etag'),project:await res.json()}
}
export async function writeRemote(connection,project,current) {
  if(connection.type==='folder'){
    if(versionOf(await readRemote(connection))!==versionOf(current))throw new DriveConflictError()
    const handle=await connection.handle.getFileHandle(fileName,{create:!current})
    const writable=await handle.createWritable({mode:'exclusive'})
    try {
      const latest=await handle.getFile()
      const remote=latest.size?{project:JSON.parse(await latest.text())}:null
      if(versionOf(remote)!==versionOf(current))throw new DriveConflictError()
      await writable.write(JSON.stringify(project))
      await writable.close()
    }catch(error){await writable.abort().catch(()=>{});throw error}
    return
  }
  const json=JSON.stringify(project)
  const payload=new Blob([json],{type:'application/json'})
  const existing=!!current?.id
  const endpoint=existing?`${uploadOrigin}/files/${current.id}`:`${uploadOrigin}/files`
  const conditional=current?.etag?{'If-Match':current.etag}:{}
  const metadata=existing?{}:{name:fileName,mimeType:'application/json',parents:[connection.folderId]}
  if(payload.size>4*1024*1024){
    const init=await driveRequest(`${endpoint}?uploadType=resumable`,{
      method:existing?'PATCH':'POST',
      headers:{
        'Content-Type':'application/json',
        'X-Upload-Content-Type':'application/json',
        'X-Upload-Content-Length':String(payload.size),
        ...conditional,
      },
      body:JSON.stringify(metadata),
    })
    const location=init.headers.get('location')
    if(!location||new URL(location).origin!==new URL(uploadOrigin).origin)throw new Error('Google Drive 업로드 세션을 열지 못했습니다.')
    await driveRequest(location,{method:'PUT',headers:{'Content-Type':'application/json'},body:payload})
    return
  }
  if(existing){
    await driveRequest(`${endpoint}?uploadType=media`,{method:'PATCH',headers:{'Content-Type':'application/json',...conditional},body:payload})
    return
  }
  const boundary=`nodeleaf-${crypto.getRandomValues(new Uint32Array(3)).join('-')}`
  const body=`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n--${boundary}--`
  await driveRequest(`${endpoint}?uploadType=multipart`,{method:'POST',headers:{'Content-Type':`multipart/related; boundary=${boundary}`},body})
}
