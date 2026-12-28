import {icon} from './icons.js?v=23'
import {normalize} from './model.js?v=23'

// File snapshots live only in this view. No editor commands or storage binding.
export function mountViewer(initial,{bounds,wireMarkup,readCard,html,nodeColour,motion}){
  const root=document.createElement('main')
  root.id='viewer'
  root.innerHTML=`<header><img alt="" width="30" height="30"><b>Nodeleaf</b><small>읽기 전용</small>
    <button class="load">${icon('file')} 불러오기</button><input type="file" accept=".json,application/json" hidden></header>
    <section><select aria-label="페이지 선택"></select><button class="reset" hidden>내 보드</button><small></small></section>
    <div role="alert" hidden></div>
    <div class="search" hidden><input type="search" placeholder="모든 페이지에서 검색" aria-label="검색어"><button>닫기</button></div>
    <div class="feed"></div>
    <div class="atlas" hidden><div class="scene"></div><button aria-label="전체 보기">${icon('expand')}</button></div>
    <nav aria-label="보기 방식"><button><svg class="ico" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg>검색</button>
    <button>${icon('list')}목록보기</button><button>${icon('nodes')}마인드맵 보기</button></nav>`
  document.body.append(root)
  const find=s=>root.querySelector(s)
  find('header img').src=document.querySelector('.branding img').src
  const file=find('[type=file]'),select=find('select'),feed=find('.feed'),atlas=find('.atlas'),scene=find('.scene')
  const query=find('[type=search]'),search=find('.search'),buttons=[...root.querySelectorAll('nav button')]
  let board,mode=1,view,lastMap,focus,returnMode=1
  const page=()=>board.pages[select.selectedIndex]
  const animate=el=>{
    if(motion.active())el.animate([{opacity:.35,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:270,easing:'cubic-bezier(.2,.8,.25,1)'})
  }
  function load(snapshot){
    board=snapshot
    select.innerHTML=board.pages.map(p=>`<option>${html(p.name)}</option>`).join('')
    find('.reset').hidden=board===initial
    find('[role=alert]').hidden=true
    lastMap=focus=null
    show(1)
  }
  find('.load').onclick=()=>file.click()
  find('.reset').onclick=()=>load(initial)
  file.onchange=async()=>{
    const input=file.files[0]
    if(!input)return
    file.value=''
    try{load(normalize(JSON.parse(await input.text())))}
    catch{
      const notice=find('[role=alert]')
      notice.hidden=false
      notice.textContent='파일을 열 수 없어요. Nodeleaf 프로젝트 JSON을 선택하세요.'
    }
  }
  function results(){
    const q=query.value.trim().toLowerCase()
    const matches=[]
    board.pages.forEach((p,i)=>p.nodes.forEach((n,j)=>{
      const line=[n.title,n.text,n.docText,n.linkName,n.url,n.assetName,...n.tasks.map(t=>t.text)].find(t=>t?.toLowerCase().includes(q))
      if(line===undefined)return
      const offset=Math.max(0,line.toLowerCase().indexOf(q)-28)
      matches.push(`<button data-page="${i}" data-result="${j}"><small>${html(p.name)}</small><b>${html(n.title)}</b>${line===n.title?'':html(line.slice(offset,offset+100))}</button>`)
    }))
    feed.innerHTML=matches.join('')||'검색 결과가 없어요.'
    feed.scrollTop=0
  }
  function card(n,i){
    const pos=mode===2?`left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;font-size:${n.size}px;`:''
    return `<article data-index="${i}" class="${n.type}" style="${pos}--tone:${nodeColour(n)[1]}">${readCard(n)}</article>`
  }
  function show(next,target){
    if(next===0&&mode)returnMode=mode
    mode=next
    search.hidden=!!mode
    feed.hidden=mode===2
    atlas.hidden=!feed.hidden
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',i===mode))
    find('section small').textContent=page().nodes.length+'개 노드'
    if(!mode){
      query.focus()
      results()
    }else{
      query.value=''
      if(mode===1){
        feed.innerHTML=page().nodes.map(card).join('')||'빈 페이지예요.'
        feed.scrollTop=0
        if(target!=null){
          const el=feed.children[target]
          el.scrollIntoView({block:'center'})
          el.classList.add('located')
        }
      }else if(lastMap!==page()){
        lastMap=page()
        scene.innerHTML=`<svg width="1" height="1" overflow="visible">${wireMarkup(page(),true)}</svg>`+page().nodes.map(card).join('')
        fit(false)
      }
    }
    animate(mode===2?atlas:feed)
  }
  buttons.forEach((b,i)=>b.onclick=()=>show(i))
  query.oninput=results
  find('.search button').onclick=()=>show(returnMode)
  query.onkeydown=e=>{if(e.key==='Escape')show(returnMode)}
  select.onchange=()=>{focus=null;show(mode||1)}
  feed.onclick=e=>{
    const result=e.target.closest('[data-result]')
    if(result){
      select.selectedIndex=+result.dataset.page
      show(1,+result.dataset.result)
    }
  }
  function apply(next,smooth=false){
    view=next
    scene.style.transition=smooth&&motion.active()?'transform .36s cubic-bezier(.2,.8,.25,1)':'none'
    scene.style.transform=`translate(${view.x}px,${view.y}px) scale(${view.z})`
  }
  function fit(smooth){
    const b=bounds(page().nodes),w=atlas.clientWidth,h=atlas.clientHeight
    const z=Math.min(1.35,w/b.w,h/b.h)
    apply({x:w/2-(b.x+b.w/2)*z,y:h/2-(b.y+b.h/2)*z,z},smooth)
  }
  find('.atlas button').onclick=()=>fit(true)
  const resize=new ResizeObserver(()=>{if(mode===2)fit(false)})
  resize.observe(atlas)
  const points=new Map()
  let origin
  function gesture(){
    const [a,b=a]=points.values()
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
  }
  // Rebase on every finger count change so lifting one finger continues the pan.
  function rebase(){
    origin=points.size?{...gesture(),view}:null
  }
  atlas.onpointerdown=e=>{
    if(e.target.closest('button'))return
    e.preventDefault()
    atlas.setPointerCapture(e.pointerId)
    const box=atlas.getBoundingClientRect()
    points.set(e.pointerId,{x:e.clientX-box.left,y:e.clientY-box.top})
    focus=points.size===1?e.target.closest('article'):null
    rebase()
  }
  atlas.onpointermove=e=>{
    if(!points.has(e.pointerId))return
    const box=atlas.getBoundingClientRect()
    points.set(e.pointerId,{x:e.clientX-box.left,y:e.clientY-box.top})
    const now=gesture(),v=origin.view
    if(Math.hypot(now.x-origin.x,now.y-origin.y)>6)focus=null
    const z=Math.min(5,Math.max(.005,v.z*now.d/origin.d)),ratio=z/v.z
    apply({x:now.x-(origin.x-v.x)*ratio,y:now.y-(origin.y-v.y)*ratio,z})
  }
  atlas.onpointerup=atlas.onpointercancel=atlas.onlostpointercapture=e=>{
    if(!points.delete(e.pointerId))return
    rebase()
    if(focus&&e.type==='pointerup')show(1,+focus.dataset.index)
    focus=null
  }
  for(const name of ['click','input','change','keydown','paste','drop'])root.addEventListener(name,e=>e.stopPropagation())
  load(initial)
  return ()=>{resize.disconnect();root.remove()}
}
