// Separate transactions and separate storage from the live project. Only
// metadata is loaded for the list, not 30 days of embedded attachments.
import {uid} from './model.js?v=23'

export const labels={daily:'일일 백업',manual:'직접 백업',import:'가져오기 전',restore:'복원 전',local:'충돌 · 이 기기',remote:'충돌 · Drive'}
export function dayKey(time=Date.now()){
  const d=new Date(time)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
let opening
function database(){
  return opening??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('nodeleaf-backups',1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('index',{keyPath:'id'})
      req.result.createObjectStore('snapshots')
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>{opening=null;reject(req.error)}
  })
}
function complete(tx){
  return new Promise((resolve,reject)=>{
    tx.oncomplete=resolve
    tx.onabort=()=>reject(tx.error||new Error('백업 저장 실패'))
  })
}
async function read(store,key){
  const source=(await database()).transaction(store).objectStore(store)
  const req=key===undefined?source.getAll():source.get(key)
  return new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
export const listBackups=async()=> (await read('index')).sort((a,b)=>b.time-a.time)
export const getBackup=id=>read('snapshots',id)

// Both sides of a conflict commit or abort together. A second tab on the
// same day keeps the first snapshot, including its original timestamp.
export async function capture(items){
  const time=Date.now(),day=dayKey(time)
  const rows=items.map(([kind,p,key])=>{
    const id=key??(kind==='daily'?day+':'+p.id:uid())
    return {id,kind,time,day,token:uid(),pages:p.pages.length,nodes:p.pages.reduce((s,page)=>s+page.nodes.length,0),title:p.pages[0].name}
  })
  const tx=(await database()).transaction(['index','snapshots'],'readwrite')
  const index=tx.objectStore('index')
  rows.forEach((row,i)=>{
    const req=index.get(row.id)
    req.onsuccess=()=>{
      if(req.result){rows[i]=req.result;return}
      index.add(row)
      tx.objectStore('snapshots').add(items[i][1],row.id)
    }
  })
  await complete(tx)
  return rows
}
function filename(row){
  return 'Nodeleaf-'+row.day+'-'+row.kind+'-'+row.token+'.json'
}
export async function mirrorBackup(row,handle){
  if(!handle||row.mirrored)return
  const p=await getBackup(row.id)
  if(!p)throw new Error('백업을 찾을 수 없어요.')
  const dir=await handle.getDirectoryHandle('Backups',{create:true})
  const file=await dir.getFileHandle(filename(row),{create:true})
  const json=JSON.stringify(p)
  const existing=await file.getFile()
  if(!existing.size){
    const out=await file.createWritable({mode:'exclusive'})
    try{await out.write(json);await out.close()}catch(e){await out.abort().catch(()=>{});throw e}
  }
  const saved=await file.getFile()
  if(await saved.text()!==json)throw new Error('폴더 백업 검증 실패')
  const tx=(await database()).transaction('index','readwrite')
  tx.objectStore('index').put({...row,mirrored:true,modified:saved.lastModified})
  await complete(tx)
}

// Never sweep a directory by extension. Only remove our own, unchanged
// copies, leaving renamed, edited and unrelated files alone.
export async function pruneBackups(handle){
  const cutoff=new Date()
  cutoff.setHours(0,0,0,0)
  cutoff.setDate(cutoff.getDate()-29)
  const expired=(await listBackups()).filter(row=>row.time<+cutoff)
  for(const row of expired){
    if(handle&&row.mirrored){
      try{
        const dir=await handle.getDirectoryHandle('Backups')
        const file=await (await dir.getFileHandle(filename(row))).getFile()
        if(file.lastModified===row.modified&&await file.text()===JSON.stringify(await getBackup(row.id))){
          await dir.removeEntry(filename(row))
        }
      }catch(e){if(e.name!=='NotFoundError')throw e}
    }
    const tx=(await database()).transaction(['index','snapshots'],'readwrite')
    tx.objectStore('index').delete(row.id)
    tx.objectStore('snapshots').delete(row.id)
    await complete(tx)
  }
}
