// URLs remain the source of truth. Derive preview metadata without fetching documents.
export function describeLink(url){
  const u=new URL(url),host=u.hostname
  const info={service:host,preview:'',tone:'web',detail:host}
  const hash=new URLSearchParams(u.hash.slice(1))
  const param=k=>hash.get(k)??u.searchParams.get(k)
  const m=host==='docs.google.com'&&u.pathname.match(/^\/(document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/)
  let preview
  if(m&&m[2]!=='e'){
    const type=m[1]
    info.service={document:'Google Docs',spreadsheets:'Google Sheets',presentation:'Google Slides'}[type]
    info.tone=type
    preview=new URL('https://docs.google.com'+m[0].replace(/\/?$/,'/')+'preview')
    if(type==='spreadsheets'){
      info.gid=/^\d+$/.test(param('gid'))?param('gid'):''
      info.range=param('range')||''
      for(const key of ['gid','range'])if(info[key])preview.searchParams.set(key,info[key])
      info.detail=[info.gid&&'탭 '+info.gid,info.range].filter(Boolean).join(' · ')||'기본 탭'
    }else if(type==='document'&&param('tab')){
      preview.searchParams.set('tab',param('tab'))
    }else if(type==='presentation'&&param('slide')){
      preview.searchParams.set('slide',param('slide'))
    }
  }else{
    info.service=({'drive.google.com':'Google Drive','calendar.google.com':'Google Calendar','meet.google.com':'Google Meet','forms.google.com':'Google Forms','forms.gle':'Google Forms'})[host]||host
    if(host==='docs.google.com'&&u.pathname.startsWith('/forms/'))info.service='Google Forms'
    if(host==='drive.google.com'){
      const file=u.pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/)
      const id=file?.[1]||(u.pathname==='/open'&&u.searchParams.get('id'))
      if(id&&/^[\w-]+$/.test(id))preview=new URL('https://drive.google.com/file/d/'+id+'/preview')
      info.tone='drive-badge'
    }
    info.detail=host+ (u.pathname==='/'?'':u.pathname)
  }
  if(preview){
    for(const key of ['resourcekey','authuser'])if(u.searchParams.has(key))preview.searchParams.set(key,u.searchParams.get(key))
    info.preview=preview.href
  }
  return info
}
export function withRange(url,value){
  if(describeLink(url).range===value)return url
  const u=new URL(url),hash=new URLSearchParams(u.hash.slice(1))
  u.searchParams.delete('range')
  if(value)hash.set('range',value)
  else hash.delete('range')
  u.hash=hash.toString().replace(/%3A/gi,':')
  return u.href
}
// Accept one URL per line, including Markdown and spreadsheet title + URL columns.
export function parseLinks(text){
  const rows=[],invalid=[],seen=new Set()
  let duplicates=0
  text.split(/\r\n?|\n/).forEach((line,i)=>{
    line=line.trim()
    if(!line)return
    const md=line.match(/^\[([^\]]*)\]\((https?:\/\/\S+)\)$/i)
    const parts=line.split('\t').map(s=>s.trim())
    let raw=md?.[2]||parts[0],name=md?.[1]||parts[1]||''
    if(parts.length===2&&/^https?:\/\//i.test(parts[1])&&!/^https?:\/\//i.test(parts[0]))[raw,name]=[parts[1],parts[0]]
    try{
      if(parts.length>2||!/^https?:\/\/\S+$/i.test(raw)||/^https?:\/\//i.test(name)&&name!==raw)throw Error()
      const u=new URL(raw)
      if(u.username||u.password)throw Error()
      if(seen.has(u.href)){duplicates++;return}
      seen.add(u.href)
      rows.push({url:u.href,name:name===raw?'':name,...describeLink(u.href)})
    }catch{invalid.push(i+1)}
  })
  return {rows,invalid,duplicates}
}
