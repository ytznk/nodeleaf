import {mountViewer} from './viewer.js?v=25'
import {capture,dayKey,getBackup,labels,listBackups,mirrorBackup,pruneBackups} from './backups.js?v=25'
import {createMotion} from './motion.js?v=23'
import {describeLink,parseLinks,withRange} from './links.js?v=14'
import {layoutSelection} from './layout.js?v=12'
import {textAlignment,textAlignments,blankPage,colours,vividColours,dataURL,fonts,initialProject,kinds,makeNode,normalize,uid} from './model.js?v=23'
import {authorize,backendReady,DriveConflictError,forgetToken,get,openFolder,openGoogle,put,putAll,readRemote,restoreFolder,versionOf,writeRemote} from './storage.js?v=8'
import {icon} from './icons.js?v=23'

const $=s=>document.querySelector(s)
const $$=s=>[...document.querySelectorAll(s)]
const html=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
const attr=html
const clamp=(x,min,max)=>Math.min(max,Math.max(min,x))
const button=(name,label,action,extra='')=>`<button class="icon-button ${extra}" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`
const nodeColour=node=>(node.vivid?vividColours:colours)[node.colour]
const colourStyle=(index,vivid=false)=>(vivid?vividColours:colours)[index].slice(1).map((value,i)=>`--${['color','accent','tint','edge','ink'][i]}:${value}`).join(';')
const copy=value=>structuredClone(value)
const isField=e=>e instanceof Element && !!e.closest('input,select,textarea,[contenteditable]')
const canvas=$('#canvas'), world=$('#world'), dialog=$('#dialog'), popover=$('#popover')
const selectionBox=$('#selection-box'), focusToggle=$('#focus-view')
let project, pageId, selected=new Set(), selectedEdges=new Set(), mode='select', snap=true, inspectorOpen=false
let connection, lastRemote, pendingSave, uploadingRevision, needsChoice=false, syncRunning=false, syncProblem='', conflict=null
let localError='', localSaving=false, localWrite=Promise.resolve(), localTicket=0
let undoStack=[], redoStack=[], edit, pointer, pendingAttachment, pendingSource, space=false
let zoom=1, pan={x:0,y:0}, layoutInitialized=false, toastTimeout, suppressCanvasClick=false
let wheelZoom
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
const views=new Map(), closedTabsByProject=new Map()
let homeOpen=true, focusView=false
const phone=matchMedia('(max-width: 680px), (pointer: coarse) and (max-width: 1400px), (hover: none) and (any-pointer: coarse)')
$('#app').hidden=phone.matches
const editorPanels=$$('#menus, .toolbar, .layout, #status')

const activePage=()=>project.pages.find(p=>p.id===pageId)??project.pages[0]
const getNode=id=>activePage().nodes.find(n=>n.id===id)
const picked=()=>selected.size===1?getNode(selected.values().next().value):null
const pickedEdges=()=>activePage().edges.filter(e=>selectedEdges.has(e.id))
const taskKind=node=>node.type==='check'||node.type==='todo'
const attachKind=node=>['image','doc','link'].includes(node.type)
const mark=()=>[...selected]
const state=()=>({project:copy(project),pageId,selected:mark(),edgeIds:[...selectedEdges]})

function toast(message) {
  clearTimeout(toastTimeout)
  $('.toast')?.remove()
  const el=document.createElement('div')
  el.className='toast'
  el.role='status'
  el.textContent=message
  document.body.append(el)
  toastTimeout=setTimeout(()=>el.remove(),3600)
  return el
}
function bindingState() {
  return connection?{connection,lastRemote,pendingSave,uploadingRevision,needsChoice}:null
}
function updateLocal() {
  const ticket=++localTicket
  localSaving=true
  localWrite=putAll([['project',project],['binding',bindingState()]]).then(()=>{
    if(ticket!==localTicket)return
    localError=''
    lastSaved=Date.now()
    localSaving=false
    renderSave()
  },error=>{
    if(ticket!==localTicket)return
    localError=error?.message||'브라우저 저장 공간을 확인해 주세요.'
    localSaving=false
    renderSave()
  })
  return localWrite
}
function persist() {
  if(phone.matches)return
  project.updated=Date.now()
  project.revision=uid()
  pendingSave=project.revision
  updateLocal()
  clearTimeout(persist.timer)
  persist.timer=setTimeout(sync,850)
  renderSave()
}
function pushHistory(previous) {
  undoStack.push(previous)
  if(undoStack.length>60)undoStack.shift()
  redoStack=[]
}
function commit(change) {
  finishEdit()
  const previous=state()
  change()
  pushHistory(previous)
  persist()
  render()
}
function finishEdit() {
  if(!edit)return
  pushHistory(edit)
  edit=null
  if($('#history button'))$('#history button').disabled=!undoStack.length
  if($('#history button:last-child'))$('#history button:last-child').disabled=!redoStack.length
}
function travelHistory(direction) {
  motion.reset();closePopover()
  finishEdit()
  const from=direction==='undo'?undoStack:redoStack
  const to=direction==='undo'?redoStack:undoStack
  const prior=from.pop()
  if(!prior)return
  to.push(state())
  const changedPage=pageId!==prior.pageId
  ;({project,pageId}=prior)
  selected=new Set(prior.selected)
  selectedEdges=new Set(prior.edgeIds)
  if(changedPage)fit()
  persist()
  render()
}

function renderSave() {
  const local=localError?'이 PC 저장 실패':localSaving?'이 PC에 저장 중…':phone.matches?'기기 저장됨':'이 PC에 저장됨'
  const google=connection?.type==='google'
  let cloud=''
  if(conflict)cloud='버전 선택 필요'
  else if(google&&!navigator.onLine)cloud='오프라인'
  else if(google&&!backendReady(connection))cloud='Drive 다시 로그인 필요'
  else if(connection&&syncRunning)cloud='동기화 중…'
  else if(connection&&syncProblem)cloud='Drive 재시도 대기'
  else if(connection&&pendingSave)cloud='동기화 대기'
  else if(connection?.type==='folder')cloud='Drive 폴더에 저장됨'
  else if(google)cloud='Drive 동기화됨'
  const status=backupIssue?'백업 확인 필요':cloud?`${local} · ${cloud}`:local
  const detail=connection?.type==='folder'?'Google Drive 데스크톱 앱이 파일을 클라우드에 동기화합니다.':''
  const message=[status,backupIssue,lastSaved?stamp(lastSaved):null,localError||syncProblem,detail].filter(Boolean).join(' — ')
  $('#save-state').innerHTML=`${icon(localError||conflict||syncProblem?'help':'cloud')}<span>${html(status)}${lastSaved&&!phone.matches&&!localSaving&&!localError?' · '+new Date(lastSaved).toTimeString().slice(0,5):''}</span>`
  $('#save-state').title=message
  $('#drive').innerHTML=`${icon('drive')} Google Drive ${icon('chevron')}`
}
function renderTools() {
  const nodes=mark().map(getNode).filter(Boolean)
  const node=nodes[0]
  $('#history').innerHTML=button('undo','실행 취소 (Ctrl+Z)','undo')+button('redo','다시 실행 (Ctrl+Shift+Z)','redo')
  $('#history button:first-child').disabled=!undoStack.length&&!edit
  $('#history button:last-child').disabled=!redoStack.length
  $('#modes').innerHTML=button('cursor','선택 (V)','select',mode==='select'?'active':'')+button('hand','손 도구 (H / 스페이스)','hand',mode==='hand'?'active':'')
  $('#typography').innerHTML=`
    <select id="font" aria-label="폰트" title="선택한 노드의 본문 폰트" ${node?'':'disabled'}>${fonts.map(f=>`<option ${f===(node?.font??fonts[0])?'selected':''}>${f}</option>`).join('')}</select>
    <input id="font-size" class="format-field" type="number" min="9" max="44" value="${node?.size??13}" aria-label="글씨 크기" title="선택한 노드의 본문 글씨 크기" ${node?'':'disabled'}>
    <button class="icon-button text-button ${node?.bold?'active':''}" data-action="bold" aria-label="굵게" aria-pressed="${!!node?.bold}" title="굵게 · 글자 선택 후 Ctrl+B / ⌘B" ${node?'':'disabled'}>B</button>
    <button class="icon-button text-button ${node?.italic?'active':''}" data-action="italic" aria-label="기울임" aria-pressed="${!!node?.italic}" title="기울임" ${node?'':'disabled'}><em>I</em></button>
    <button class="icon-button ink-tool" data-palette="ink" title="글자색 · 글자를 선택한 뒤 클릭" aria-label="글자색">A</button>
    <button class="icon-button mark-tool" data-palette="mark" title="형광펜 · 글자를 선택한 뒤 클릭" aria-label="형광펜">${icon('marker')}</button>`
  const editable=nodes.filter(n=>!attachKind(n))
  $('#text-align').innerHTML=Object.entries(textAlignments).map(([value,label])=>{
    const active=editable.length>0&&editable.every(n=>textAlignment(n)===value)
    return `<button class="icon-button ${active?'active':''}" data-text-align="${value}" aria-label="텍스트 ${label} 정렬" title="텍스트 ${label} 정렬" aria-pressed="${active}" ${editable.length?'':'disabled'}>${icon('text-'+value)}</button>`
  }).join('')
  $('#align-tools').innerHTML=button('left','노드 왼쪽 정렬 (여러 노드 선택)','align-left')+button('center','노드 가로 중앙 정렬 (여러 노드 선택)','align-center')
  $$('#align-tools button').forEach(el=>el.disabled=nodes.length<2)
  $('#arrange').disabled=nodes.length<2
  $('#arrange').innerHTML=icon('nodes')+' 자동 정리'
  $('#snap').innerHTML=icon('magnet')+' 자석 정렬'
  $('#snap').setAttribute('aria-pressed',String(snap))
}
function closedTabs() {
  if(!closedTabsByProject.has(project.id)){
    let stored=[]
    try{
      const value=JSON.parse(localStorage.getItem('nodeleaf-closed-tabs:'+project.id)??'[]')
      if(Array.isArray(value))stored=value
    }catch{/* The current session can still track closed tabs. */}
    closedTabsByProject.set(project.id,new Set(stored))
  }
  return closedTabsByProject.get(project.id)
}
function setTabClosed(id,closed) {
  const tabs=closedTabs()
  if(closed)tabs.add(id)
  else if(!tabs.delete(id))return
  try {localStorage.setItem('nodeleaf-closed-tabs:'+project.id,JSON.stringify([...tabs]))}
  catch{/* Closing a tab remains available without local preferences. */}
}
function openPages() {
  const tabs=closedTabs()
  return project.pages.filter(p=>p.id===pageId&&!homeOpen||!tabs.has(p.id))
}
function pageDeleteButton(page,extra) {
  return `<button type="button" class="page-delete ${extra}" data-remove-page="${page.id}" aria-label="${attr(page.name)} 페이지 삭제" title="페이지 삭제">${icon('trash')}</button>`
}
function renderPages() {
  const page=activePage()
  $('#pages').innerHTML=project.pages.map(p=>`<div class="page-row-wrap"><button data-page="${p.id}" class="page-row ${p.id===page.id?'active':''}" title="${attr(p.name)}">${icon('note')}<span>${html(p.name)}</span></button>${pageDeleteButton(p,'page-delete-sidebar')}</div>`).join('')
  $('#tabs').innerHTML=openPages().map(p=>`<div class="tab ${p.id===page.id?'active':''}"><button data-page="${p.id}" title="두 번 클릭하여 이름 변경">${icon('note')} ${html(p.name)}</button><button class="tab-close" data-close-tab="${p.id}" aria-label="${attr(p.name)} 탭 닫기" title="탭 닫기">${icon('close')}</button></div>`).join('')+button('plus','새 페이지 추가','new-page')
  const activeTab=$('#tabs .active')
  if(activeTab){
    const tabBox=activeTab.getBoundingClientRect(), track=$('#tabs').getBoundingClientRect()
    if(tabBox.right>track.right-33)$('#tabs').scrollLeft+=tabBox.right-track.right+36
    if(tabBox.left<track.left+3)$('#tabs').scrollLeft+=tabBox.left-track.left-6
  }
  $('#board-title').textContent=page.name
  $('#board-count').textContent=`${page.nodes.length}개 노드 · ${page.edges.length}개 연결`
  $('#empty').hidden=!!page.nodes.length
}
function renderStatus() {
  const counts=[selected.size&&`${selected.size}개 노드`,selectedEdges.size&&`${selectedEdges.size}개 연결선`].filter(Boolean)
  const selection=counts.length?`${counts.join(' · ')} 선택됨`:'캔버스'
  $('#status').innerHTML=`<span>${icon('nodes')} ${html(activePage().name)} &nbsp;·&nbsp; ${selection}</span><span>${icon('keyboard')} 빈 곳 드래그 일괄 선택 &nbsp; · &nbsp; 스페이스+드래그 이동 &nbsp; · &nbsp; 포트 드래그 연결</span>`
}
function renderZoom() {
  $('#zoom').innerHTML=button('minus','축소','zoom-out')+`<button class="zoom-percent" data-action="zoom-reset" title="100%로 설정">${Math.round(zoom*100)}%</button>`+button('plus','확대','zoom-in')+button('expand','전체 노드 보기','fit')
}
const toneName=(name,strong)=>(strong?'진한 ':'연한 ')+name
function palette(index,vivid=false){
  const [name,soft]=colours[index]
  const swatches=colours.map(([name],i)=>{
    const halves=[false,true].map(strong=>{
      const label=toneName(name,strong)
      const chosen=i===index&&strong===vivid
      return `<button data-colour="${i}" data-tone="${strong?'vivid':'soft'}" title="${label}" aria-label="${label}" aria-pressed="${chosen}" style="background:var(--${strong?'vivid':'soft'})">${chosen?icon('check'):''}</button>`
    }).join('')
    return `<div class="swatch ${i===index?'active':''}" style="${colourStyle(i,i===index&&vivid)};--soft:${colours[i][1]};--vivid:${vividColours[i][1]}" role="group" aria-label="${name}">${halves}</div>`
  }).join('')
  return `<div class="palette" aria-label="컬러 레이블">${swatches}</div><div class="tone-guide"><div>${toneName(name,false)} <span aria-hidden="true" style="--soft:${soft};--vivid:${vividColours[index][1]}"></span> ${toneName(name,true)}</div><output hidden></output></div>`
}
// Keep the hover sample local to its palette. It never changes the selected nodes.
function showTone(e){
  const button=e.target.closest('.swatch button')
  if(!button)return
  const guide=button.closest('.palette').nextElementSibling
  const sample=guide.querySelector('output')
  const visible=e.type==='pointerover'||e.type==='focusin'
  guide.firstElementChild.hidden=visible
  sample.hidden=!visible
  if(visible){
    sample.style.setProperty('--sample',getComputedStyle(button).backgroundColor)
    sample.textContent=button.getAttribute('aria-label')
  }
}
for(const event of ['pointerover','pointerout','focusin','focusout'])document.addEventListener(event,showTone)
function renderInspector() {
  const el=$('#inspector')
  el.classList.toggle('mobile-open',inspectorOpen)
  const node=picked(), chosenEdges=pickedEdges()
  const head=`<div class="inspect-top">${icon('settings')} 속성</div>`
  if(chosenEdges.length){
    const edge=chosenEdges[0]
    const edgeLabel=chosenEdges.length===1?`${html(getNode(edge.from)?.title)} → ${html(getNode(edge.to)?.title)}`:`${chosenEdges.length}개 연결선 선택`
    const arrow=chosenEdges.every(item=>item.arrow===edge.arrow)?edge.arrow:null
    el.innerHTML=head+`<section class="inspector-section">
      <h2 class="section-title">연결선</h2>
      <p class="inspector-note">${edgeLabel}${selected.size?` · ${selected.size}개 노드 선택`:''}</p>
    </section><section class="inspector-section">
      <h2 class="section-title">화살표</h2><div class="arrow-options">${[['none','—','없음'],['start','←','시작'],['end','→','끝'],['both','↔','양쪽']].map(([value,symbol,label])=>`<button data-arrow="${value}" class="${arrow===value?'active':''}" title="${label}" aria-label="${label}" aria-pressed="${arrow===value}">${symbol}</button>`).join('')}</div>
    </section><section class="inspector-section"><button class="danger" data-action="remove">${selected.size?'선택 삭제':'연결 삭제'}</button></section>`
    return
  }
  if(!node){
    el.innerHTML=head+(selected.size>1?`<section class="inspector-section"><h2 class="section-title">${selected.size}개 노드 선택</h2><div class="dialog-actions"><button class="soft" data-action="align-left">왼쪽 정렬</button><button class="soft" data-action="align-center">가로 중앙 정렬</button></div></section>`:'<section class="inspector-section"><p class="inspector-note">노드 또는 연결선을 선택하면 속성을 편집할 수 있어요.</p></section>')+
      `<section class="inspector-section"><h2 class="section-title">${selected.size?'선택한 노드의 컬러 레이블':'새 노드의 컬러 레이블'}</h2>${palette(project.lastColour,project.lastVivid)}</section>`
    return
  }
  const info=kinds[node.type]
  const edges=activePage().edges.filter(e=>e.from===node.id||e.to===node.id)
  el.innerHTML=head+`<section class="inspector-section">
    <div class="inspect-node"><div class="node-tile" style="${colourStyle(node.colour,node.vivid)}">${icon(info.icon)}</div><div><strong id="inspect-title-display">${html(node.title||info.label)}</strong><small>${info.label} 노드</small></div></div>
    <label class="field-label" for="inspect-title">노드 이름</label><input id="inspect-title" class="inspect-input" data-field="title" data-id="${node.id}" value="${attr(node.title)}">
  </section><section class="inspector-section">
    <h2 class="section-title">컬러 레이블</h2>${palette(node.colour,node.vivid)}
  </section><section class="inspector-section"><h2 class="section-title">크기</h2>
    <div class="field-grid"><label class="dimension-wrap"><span>W</span><input type="number" id="node-width" class="inspect-input" aria-label="노드 너비" min="160" max="1600" value="${Math.round(node.w)}"></label>
    <label class="dimension-wrap"><span>H</span><input type="number" id="node-height" class="inspect-input" aria-label="노드 높이" min="89" max="1400" value="${Math.round(node.h)}"></label></div>
  </section><section class="inspector-section"><h2 class="section-title">연결 (${edges.length})</h2>
    ${edges.length?edges.map(e=>`<button class="line-item" data-edge="${e.id}">${icon('link')}<span>${html(getNode(e.from===node.id?e.to:e.from)?.title)}</span></button>`).join(''):'<p class="inspector-note">포트를 드래그하여 연결하세요.</p>'}
  </section>${node.type==='link'&&node.url?linkTools(node):attachKind(node)?`<section class="inspector-section"><button class="soft" data-replace="${node.id}">${node.type==='link'?'링크 수정':'첨부 교체'}</button></section>`:''}`
}
function attachment(node) {
  const expand=`<button class="icon-button expand" data-expand="${node.id}" title="전체 보기" aria-label="전체 보기">${icon('expand')}</button>`
  if(node.type==='image'&&node.asset)return `<div class="attachment"><img src="${attr(node.asset)}" alt="${attr(node.assetName)}" draggable="false">${expand}</div>`
  if(node.type==='doc'&&node.asset)return `<div class="attachment"><iframe title="${attr(node.assetName)}" data-pdf="${node.id}" loading="lazy"></iframe>${expand}</div>`
  if(node.type==='doc'&&node.docText!==undefined)return `<div class="attachment"><pre>${html(node.docText)}</pre>${expand}</div>`
  if(node.type==='link'&&node.url)return linkAttachment(node,expand)
  return `<button class="soft" data-replace="${node.id}">첨부 추가</button>`
}
// Store only offsets into plain text, never pasted markup.
// Stable palette indices in project files. Only the rendered colours depend on the theme.
const paints={
  ink:{title:'글자색',field:'inkRanges',command:'foreColor',css:'color',colors:['#111111','#b11020','#a43800','#066237','#004bad','#5b26b6','#a10d61','#404858']},
  mark:{title:'형광펜',field:'markRanges',command:'hiliteColor',css:'background-color',colors:['transparent','#ffec82','#ffd3a1','#b9f4c9','#bedfff','#e0d0ff','#ffcbe0','#d8e1eb']}
}
const paintNames=['기본','빨강','주황','초록','파랑','보라','분홍','회색']
const sample=document.createElement('span')
for(const p of Object.values(paints)){
  p.rgb=p.colors.map(c=>{sample.style.color=c;return sample.style.color})
}
function paintMenu(anchor,type){
  const p=paints[type]
  if(!selectedEditor()){toast('메모나 할 일에서 색을 바꿀 글자를 먼저 선택하세요.');return}
  openPopover(anchor,`<div class="paint-menu"><strong>${p.title}</strong><div>
    ${p.colors.slice(1).map((color,i)=>{
      const name=type==='mark'&&i===0?'노랑':paintNames[i+1]
      return `<button data-paint="${type}" data-index="${i+1}" title="${name}" aria-label="${name}" style="--chip:${color}"></button>`
    }).join('')}
    </div><button class="menu-item" data-paint="${type}" data-index="0">${type==='mark'?'형광펜 지우기':'기본 글자색'}</button></div>`)
}
function paintText(type,i){
  closePopover()
  if(!selectedEditor())return
  const p=paints[type],editor=document.activeElement
  const old=document.queryCommandState('styleWithCSS')
  document.execCommand('styleWithCSS',false,true)
  try{
    if(!document.execCommand(p.command,false,p.colors[i]))toast('이 브라우저에서 서식을 적용할 수 없어요.')
    else changeField(editor)
  }finally{document.execCommand('styleWithCSS',false,old)}
}
// Merge the boundaries of independent styles, including partially overlapping runs.
function richText(item,base){
  const runs=[item.weightRanges||[],item.inkRanges||[],item.markRanges||[]]
  if(!runs.some(r=>r.length))return html(item.text)
  const boundaries=new Set([0,item.text.length])
  for(const run of runs)for(const [a,b] of run){boundaries.add(a);boundaries.add(b)}
  const cursor=[0,0,0]
  let pos=0,out=''
  for(const end of [...boundaries].sort((a,b)=>a-b)){
    if(end<=pos)continue
    const [bold,ink,mark]=runs.map((run,i)=>{
      while(run[cursor[i]]?.[1]<=pos)cursor[i]++
      const range=run[cursor[i]]
      return range&&range[0]<=pos?range[2]??1:0
    })
    const styles=[bold&&'font-weight:'+(base?400:700),ink&&'color:'+paints.ink.colors[ink],mark&&'background-color:'+paints.mark.colors[mark]].filter(Boolean)
    const text=html(item.text.slice(pos,end))
    out+=styles.length?`<span style="${styles.join(';')}"${ink?' data-ink="'+ink+'"':''}${mark?' data-mark="'+mark+'"':''}>${text}</span>`:text
    pos=end
  }
  return out
}
function readRich(el,item,base){
  let text=''
  const weights=[],inks=[],marks=[]
  function append(ranges,start,value){
    if(!value||start>=text.length)return
    const last=ranges.at(-1)
    if(last?.[1]===start&&(last[2]??true)===value)last[1]=text.length
    else ranges.push(value===true?[start,text.length]:[start,text.length,value])
  }
  function visit(child,bold,ink,mark){
    if(child.nodeType===3||child.nodeName==='BR'){
      const start=text.length
      text+=child.nodeType===3?child.data:'\n'
      append(weights,start,bold!==base)
      append(inks,start,ink)
      append(marks,start,mark)
      return
    }
    const weight=child.style?.fontWeight
    if(weight)bold=weight==='bold'||Number(weight)>=600
    else if(child.matches?.('b,strong'))bold=true
    if(child!==el&&child.style){
      for(const [type,p] of Object.entries(paints)){
        const raw=child.style.getPropertyValue(p.css)
        const index=raw?p.rgb.indexOf(raw):-1
        if(index>=0){
          if(type==='ink')ink=index
          else mark=index
        }
        if(index>0)child.dataset[type]=index
        else delete child.dataset[type]
      }
    }
    child.childNodes.forEach(c=>visit(c,bold,ink,mark))
  }
  visit(el,base,0,0)
  if(el.lastChild?.nodeName==='BR')text=text.slice(0,-1)
  item.text=text
  for(const [key,ranges] of Object.entries({weightRanges:weights,inkRanges:inks,markRanges:marks})){
    if(ranges.at(-1)?.[1]>text.length)ranges.at(-1)[1]=text.length
    if(ranges.length) item[key]=ranges.filter(([a,b])=>a<b)
    else delete item[key]
  }
}
function selectedEditor(){
  const sel=getSelection(),el=document.activeElement
  return el?.matches('.rich')&&!sel.isCollapsed&&el.contains(sel.anchorNode)&&el.contains(sel.focusNode)
}
function toggleBold(){
  if(selectedEditor())document.execCommand('bold')
  else setFormat('bold',!getNode(mark()[0])?.bold)
}
document.addEventListener('mousedown',e=>{
  if(e.target.closest('[data-text-align]')&&document.activeElement.matches('.rich,.node-title'))e.preventDefault()
  if(e.target.closest('[data-action="bold"],[data-palette],[data-paint]')&&selectedEditor())e.preventDefault()
})
document.addEventListener('selectionchange',()=>{
  const btn=$('[data-action="bold"]')
  if(!btn)return
  const on=selectedEditor()?document.queryCommandState('bold'):!!picked()?.bold
  btn.classList.toggle('active',on)
  btn.setAttribute('aria-pressed',String(on))
})
canvas.addEventListener('beforeinput',e=>{
  if(!e.target.matches('.rich'))return
  if(e.inputType==='insertParagraph'||e.inputType==='insertLineBreak'){
    if(e.inputType==='insertParagraph'){
      e.preventDefault()
      document.execCommand('insertLineBreak')
    }
  }else if(e.inputType.startsWith('format')&&!['formatBold','formatFontColor','formatBackColor'].includes(e.inputType))e.preventDefault()
})
canvas.addEventListener('paste',e=>{
  if(!e.target.matches('.rich'))return
  e.preventDefault()
  const lines=e.clipboardData.getData('text/plain').split(/\r\n?|\n/)
  lines.forEach((line,i)=>{
    if(i)document.execCommand('insertLineBreak')
    if(line)document.execCommand('insertText',false,line)
  })
})
canvas.addEventListener('drop',e=>{
  if(e.target.closest('.rich'))e.preventDefault()
})
function renderNode(node) {
  const kind=kinds[node.type]
  const chapter=node.type==='chapter'
  const fontStyle=`font-family:${node.font==='Pretendard'?"'Pretendard Variable',Pretendard,Arial,sans-serif":attr(node.font)};font-size:${node.size}px;font-weight:${node.bold?700:400};font-style:${node.italic?'italic':'normal'}`
  const body=chapter?'':attachKind(node)?attachment(node):taskKind(node)?
    node.tasks.map(t=>`<div class="check-row ${t.done?'checked':''}"><input type="checkbox" data-task-check="${t.id}" aria-label="${attr(t.text||'항목 완료')}" ${t.done?'checked':''}><div class="check-editor" data-value="${attr(t.text)}"><div class="check-text rich" contenteditable="true" role="textbox" aria-multiline="true" data-task-text="${t.id}" placeholder="할 일 입력" aria-label="할 일 입력">${richText(t,node.bold)}</div></div><button class="check-remove" data-task-remove="${t.id}" title="항목 삭제" aria-label="항목 삭제">${icon('close')}</button></div>`).join('')+`<button class="check-add" data-task-add="${node.id}">${icon('plus')} 항목 추가</button>`:
    `<div class="note-text rich" role="textbox" contenteditable="true" aria-multiline="true" data-field="text" data-id="${node.id}" placeholder="메모를 입력하세요" aria-label="메모 본문" spellcheck="false">${richText(node,node.bold)}</div>`
  return `<article class="node ${node.vivid?'vivid':''} ${chapter?'node-chapter':''} ${selected.has(node.id)?'selected':''}" data-node="${node.id}" style="left:${node.x}px;top:${node.y}px;width:${node.w}px;height:${node.h}px;--text-align:${textAlignment(node)};${colourStyle(node.colour,node.vivid)}">
    <div class="node-head">${chapter?'':icon(kind.icon)}<input class="node-title" data-field="title" data-id="${node.id}" aria-label="노드 제목" value="${attr(node.title)}" placeholder="${kind.label}" ${chapter?`style="${fontStyle}"`:''}>${taskKind(node)&&node.tasks.length?`<span class="task-count" title="완료 / 전체">${node.tasks.filter(t=>t.done).length}/${node.tasks.length}</span>`:''}<button class="node-colour" data-label="${node.id}" title="컬러 레이블" aria-label="컬러 레이블"><span></span></button></div>
    <button class="port in" data-port="in" title="왼쪽 연결점" aria-label="왼쪽 연결점"></button><button class="port out" data-port="out" title="오른쪽 연결점" aria-label="오른쪽 연결점"></button>
    ${chapter?'':`<div class="node-body" style="${fontStyle}">${body}</div>`}
    <button class="resize" data-resize="${node.id}" title="드래그하여 크기 변경" aria-label="노드 크기 변경">${icon('resize')}<svg class="stretch-arrow" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10V4h6M10 16h6v-6M4 4l12 12"/></svg></button>
  </article>`
}

const pdfUrls=new Map()
function pdfURL(node) {
  if(!pdfUrls.has(node.asset)){
    const bytes=Uint8Array.from(atob(node.asset.split(',')[1]),c=>c.charCodeAt(0))
    pdfUrls.set(node.asset,URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})))
  }
  return pdfUrls.get(node.asset)
}
function renderNodes() {
  const target=$('#nodes')
  const existing=new Map([...target.children].map(el=>[el.dataset.node,el]))
  const currentAssets=new Set(project.pages.flatMap(p=>p.nodes.map(n=>n.asset)))
  for(const [asset,url] of pdfUrls) if(!currentAssets.has(asset)){URL.revokeObjectURL(url);pdfUrls.delete(asset)}
  for(const node of activePage().nodes){
    const old=existing.get(node.id)
    const signature=JSON.stringify(node)
    if(old?.nodeSignature===signature){old.classList.toggle('selected',selected.has(node.id));existing.delete(node.id);continue}
    const template=document.createElement('template')
    template.innerHTML=renderNode(node)
    const el=template.content.firstElementChild
    el.nodeSignature=signature
    if(old){old.replaceWith(el);existing.delete(node.id)}
    else target.append(el)
    const pdf=el.querySelector('[data-pdf]')
    if(pdf)pdf.src=pdfURL(node)+'#toolbar=0&navpanes=0'
  }
  for(const el of existing.values())el.remove()
}
const portOffset=node=>node.type==='chapter'?node.h/2:19
const endpoint=(node,side)=>({x:node.x+(side==='out'?node.w:0),y:node.y+portOffset(node),dir:side==='out'?1:-1})
function curvePoints(a,b) {
  const gap=Math.max(40,Math.min(220,Math.abs(b.x-a.x)*.55+Math.abs(b.y-a.y)*.18))
  return [a,{x:a.x+gap*a.dir,y:a.y},{x:b.x+gap*b.dir,y:b.y},b]
}
function curve(a,b) {
  const [,aControl,bControl]=curvePoints(a,b)
  return `M ${a.x} ${a.y} C ${aControl.x} ${aControl.y}, ${bControl.x} ${bControl.y}, ${b.x} ${b.y}`
}
const motion=createMotion({world,reduceMotion,endpoint,curve,curvePoints,getNode,nodeColour,getNodes:()=>activePage().nodes})
// A deliberate hover traces one connection. Merely crossing wires while
// working should not trigger a series of animations.
let traceTimer
$('#wires').addEventListener('pointerover',e=>{
  const line=e.target.closest('.wire-hit')
  if(!line||pointer||pendingSource||e.pointerType==='touch'||!motion.active())return
  clearTimeout(traceTimer)
  traceTimer=setTimeout(()=>{
    if(pointer||pendingSource||homeOpen||!line.isConnected||!line.matches(':hover')||$('.motion-layer [data-effect]'))return
    const edge=activePage().edges.find(e=>e.id===line.dataset.edge)
    if(edge)motion.startFlow(line,edge.arrow==='start')
  },120)
})
function stopWireHover(){
  clearTimeout(traceTimer)
  motion.stopFlow()
}
$('#wires').addEventListener('pointerout',stopWireHover)
function renderWires() {
  stopWireHover()
  motion.settleNow()
  $('#wires').innerHTML=wireMarkup(activePage())+'<g id="wire-draft" aria-hidden="true"></g>'
  renderWirePreview()
}
function wireMarkup(page,preview=false){
  const prefix=preview?'read-':''
  const defs=[], paths=[], byId=new Map(page.nodes.map(n=>[n.id,n]))
  for(const edge of page.edges){
    const from=byId.get(edge.from), to=byId.get(edge.to)
    if(!from||!to)continue
    const a=endpoint(from,edge.fromSide),b=endpoint(to,edge.toSide)
    const d=curve(a,b), c1=nodeColour(from)[1], c2=nodeColour(to)[1], active=!preview&&selectedEdges.has(edge.id)
    defs.push(`<linearGradient id="g-${prefix}${edge.id}" gradientUnits="userSpaceOnUse" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`)
    for(const [key,colour] of [['start',c1],['end',c2]]) if(edge.arrow===key||edge.arrow==='both')defs.push(`<marker id="${key}-${prefix}${edge.id}" markerUnits="userSpaceOnUse" markerWidth="20" markerHeight="18" viewBox="0 0 20 18" refX="24" refY="9" orient="auto-start-reverse" overflow="visible"><path d="M 2 2 L 17 9 L 2 16 L 5 9 Z" fill="${colour}" stroke="${colour}" stroke-width="1.25" stroke-linejoin="round"/></marker>`)
    const arrows=['start','end'].filter(key=>edge.arrow===key||edge.arrow==='both').map(key=>`marker-${key}="url(#${key}-${prefix}${edge.id})"`).join(' ')
    paths.push(`<path class="wire-visible ${active?'selected':''}" data-edge-line="${prefix}${edge.id}" d="${d}" fill="none" stroke="url(#g-${prefix}${edge.id})" ${arrows}/>`)
    if(!preview)paths.push(`<path class="wire-hit" data-edge="${prefix}${edge.id}" tabindex="0" role="button" aria-label="${attr(from.title)}에서 ${attr(to.title)} 연결" d="${d}" fill="none" stroke="transparent" stroke-width="14"/>`)
  }
  return `<defs>${defs.join('')}</defs>${paths.join('')}`
}
// The cursor moves far more often than the graph changes. Keep the animated
// paths alive and update only their geometry during a connection gesture.
function renderWirePreview(){
  const wire=pointer?.type==='wire'?pointer:pendingSource
  if(!wire)return
  const draft=$('#wire-draft')
  let i=0
  for(const id of wire.sources){
    const node=getNode(id)
    if(!node||id===wire.target?.id)continue
    const a=endpoint(node,wire.side)
    const b=wire.target?endpoint(getNode(wire.target.id),wire.target.side):{...wire.end,dir:-a.dir}
    const colour=wire.invalid?'#ef7792':nodeColour(node)[1]
    if(!i&&pointer?.type==='wire')motion.aim(b,wire.target?nodeColour(getNode(wire.target.id))[1]:colour)
    if(!draft.children[i])draft.insertAdjacentHTML('beforeend','<g><path class="wire-preview" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-dasharray="6 6"/><circle r="4.5" fill="currentColor"/></g>')
    const group=draft.children[i++]
    group.style.color=colour
    group.firstElementChild.setAttribute('d',curve(a,b))
    group.lastElementChild.setAttribute('cx',b.x)
    group.lastElementChild.setAttribute('cy',b.y)
  }
  while(draft.children.length>i)draft.lastElementChild.remove()
}
function bounds(nodes=activePage().nodes) {
  if(!nodes.length)return {x:0,y:0,w:880,h:570}
  const x=Math.min(...nodes.map(n=>n.x))-38,y=Math.min(...nodes.map(n=>n.y))-42
  return {x,y,w:Math.max(...nodes.map(n=>n.x+n.w))+38-x,h:Math.max(...nodes.map(n=>n.y+n.h))+48-y}
}
function drawMinimap() {
  const b=bounds(), view={x:-pan.x/zoom,y:-pan.y/zoom,w:canvas.clientWidth/zoom,h:canvas.clientHeight/zoom}
  $('#minimap').innerHTML=`<svg viewBox="${b.x} ${b.y} ${b.w} ${b.h}" aria-hidden="true"><rect id="minimap-viewport" x="${view.x}" y="${view.y}" width="${view.w}" height="${view.h}" fill="#f4efff" stroke="#d4c2f7" stroke-width="6"/>${activePage().nodes.map(n=>`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${nodeColour(n)[1]}" opacity=".8"/>`).join('')}</svg>`
}
function applyCamera() {
  world.style.transform=`translate(${pan.x}px,${pan.y}px) scale(${zoom})`
  canvas.style.setProperty('--grid',`${20*zoom}px`)
  canvas.style.setProperty('--gx',`${pan.x}px`)
  canvas.style.setProperty('--gy',`${pan.y}px`)
}
function applyView(updateZoom=true) {
  applyCamera()
  if(updateZoom)renderZoom()
  drawMinimap()
}
function fit() {
  stopWheelZoom()
  if(homeOpen)return
  const b=bounds()
  zoom=clamp(Math.min((canvas.clientWidth-21)/b.w,(canvas.clientHeight-22)/b.h,1),.15,1)
  pan={x:(canvas.clientWidth-b.w*zoom)/2-b.x*zoom,y:(canvas.clientHeight-b.h*zoom)/2-b.y*zoom}
  applyView()
}
function setZoomAt(next,x,y) {
  pan={x:x-(x-pan.x)*next/zoom,y:y-(y-pan.y)*next/zoom}
  zoom=next
}
function zoomAt(next,x=canvas.clientWidth/2,y=canvas.clientHeight/2) {
  stopWheelZoom()
  setZoomAt(clamp(next,.15,2.5),x,y)
  applyView()
}
function stopWheelZoom() {
  if(!wheelZoom)return
  cancelAnimationFrame(wheelZoom.frame)
  wheelZoom=undefined
}
function animateWheelZoom(now) {
  const animation=wheelZoom
  const remaining=Math.log(animation.target/zoom)
  const settled=Math.abs(remaining)<.001
  const fraction=1-Math.exp(-Math.max(0,now-animation.time)/35)
  setZoomAt(settled?animation.target:zoom*Math.exp(remaining*fraction),animation.x,animation.y)
  applyCamera()
  const percent=$('#zoom .zoom-percent')
  const label=`${Math.round(zoom*100)}%`
  if(percent.textContent!==label)percent.textContent=label
  const viewport=$('#minimap-viewport')
  viewport.setAttribute('x',-pan.x/zoom)
  viewport.setAttribute('y',-pan.y/zoom)
  viewport.setAttribute('width',canvas.clientWidth/zoom)
  viewport.setAttribute('height',canvas.clientHeight/zoom)
  if(settled)wheelZoom=undefined
  else{
    animation.time=now
    animation.frame=requestAnimationFrame(animateWheelZoom)
  }
}
function queueWheelZoom(event) {
  const unit=event.deltaMode===WheelEvent.DOM_DELTA_LINE?16:event.deltaMode===WheelEvent.DOM_DELTA_PAGE?canvas.clientHeight:1
  const delta=clamp(event.deltaY*unit,-160,160)
  if(!delta)return
  const rect=canvas.getBoundingClientRect()
  const x=event.clientX-rect.left, y=event.clientY-rect.top
  const target=clamp((wheelZoom?.target??zoom)*Math.exp(-delta*.00095),.15,2.5)
  if(!motion.active()){zoomAt(target,x,y);return}
  if(wheelZoom)Object.assign(wheelZoom,{target,x,y})
  else if(target!==zoom)wheelZoom={target,x,y,time:performance.now(),frame:requestAnimationFrame(animateWheelZoom)}
}
function setFocusView(enabled) {
  focusView=enabled
  $('#app').classList.toggle('focus-view',enabled)
  focusToggle.setAttribute('aria-pressed',String(enabled))
  focusToggle.title=enabled?'집중 보기 나가기 (Esc)':'집중 보기 (Shift+F)'
  focusToggle.innerHTML=icon(enabled?'close':'expand')+`<span>${enabled?'집중 보기 나가기':'집중 보기'}</span>`
}
function toggleFocusView() {
  if(homeOpen||pointer)return
  stopWheelZoom()
  finishEdit()
  closePopover()
  pendingSource=null
  const center={x:(canvas.clientWidth/2-pan.x)/zoom,y:(canvas.clientHeight/2-pan.y)/zoom}
  setFocusView(!focusView)
  pan={x:canvas.clientWidth/2-center.x*zoom,y:canvas.clientHeight/2-center.y*zoom}
  applyView()
  canvas.focus({preventScroll:true})
}

function pagePreview(page) {
  if(!page.nodes.length)return `<span class="home-preview home-preview-empty" aria-hidden="true">${icon('nodes')}<span>빈 페이지</span></span>`
  const b=bounds(page.nodes)
  const w=Math.max(b.w,430),h=Math.max(b.h,260)
  const x=b.x-(w-b.w)/2,y=b.y-(h-b.h)/2
  const nodesById=new Map(page.nodes.map(node=>[node.id,node]))
  const wires=page.edges.map(edge=>{
    const from=nodesById.get(edge.from),to=nodesById.get(edge.to)
    if(!from||!to)return ''
    return `<path d="${curve(endpoint(from,edge.fromSide),endpoint(to,edge.toSide))}" fill="none" stroke="${nodeColour(from)[1]}" stroke-width="4"/>`
  }).join('')
  const nodes=page.nodes.map(node=>{
    const {x,y,w,h}=node
    const [,colour,,tint,border,ink]=nodeColour(node)
    const title=node.title||kinds[node.type].label
    const chapter=node.type==='chapter'
    const titleSize=chapter?node.size:15
    const titleLimit=Math.max(1,Math.floor((w-25)/(chapter?titleSize*.9:12)))
    const shortTitle=title.length>titleLimit?title.slice(0,titleLimit-1)+'…':title
    const align=textAlignment(node)
    const lineX=width=>align==='right'?x+w-11-width:align==='center'?x+(w-width)/2:x+11
    if(chapter)return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${tint}" stroke="${colour}" stroke-width="2"/>
      <text x="${align==='left'?x+25:align==='right'?x+w-25:x+w/2}" y="${y+h/2}" text-anchor="${align==='left'?'start':align==='right'?'end':'middle'}" dominant-baseline="central" fill="${ink}" font-size="${titleSize}" font-weight="${node.bold?700:400}">${html(shortTitle)}</text>`
    const lineCount=taskKind(node)?node.tasks.length:(node.text||node.docText||node.linkName||'').split('\n').filter(Boolean).length
    const body=node.type==='image'&&node.asset?
      `<image x="${x+8}" y="${y+41}" width="${w-16}" height="${h-49}" href="${attr(node.asset)}" preserveAspectRatio="xMidYMid meet"/>`:
      Array.from({length:Math.min(3,lineCount)},(_,i)=>{
        const width=Math.round((w-22)*[.65,.49,.56][i])
        return `<rect x="${lineX(width)}" y="${y+49+i*13}" width="${width}" height="4" rx="2" fill="${colour}" opacity=".45"/>`
      }).join('')
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="11" fill="#fff" stroke="${border}" stroke-width="2"/>
      <rect x="${x+2}" y="${y+2}" width="${w-4}" height="34" rx="9" fill="${tint}"/>
      <text x="${x+11}" y="${y+24}" fill="${ink}" font-size="15" font-weight="700">${html(shortTitle)}</text>${body}`
  }).join('')
  return `<span class="home-preview"><svg viewBox="${x} ${y} ${w} ${h}" aria-hidden="true">${wires}${nodes}</svg></span>`
}
function renderHome() {
  $('#home-pages').innerHTML=project.pages.map(page=>`<div class="home-entry"><button type="button" class="home-card" data-page="${page.id}" aria-label="${attr(page.name)} 열기">
    ${pagePreview(page)}
    <span class="home-card-caption"><span class="home-card-title" title="${attr(page.name)}">${icon('note')}<span>${html(page.name)}</span></span><span class="home-card-count">${page.nodes.length}개 노드</span></span>
  </button>${pageDeleteButton(page,'page-delete-home')}</div>`).join('')
}
function setHome(open) {
  motion.reset()
  homeOpen=open
  if(open&&focusView)setFocusView(false)
  $('#home').hidden=!open
  editorPanels.forEach(panel=>{panel.hidden=open})
  if(open)$('[data-action="home"]').setAttribute('aria-current','page')
  else $('[data-action="home"]').removeAttribute('aria-current')
}
function showHome() {
  stopWheelZoom()
  if(!homeOpen)views.set(pageId,{zoom,pan})
  finishEdit()
  setHome(true)
  renderHome()
  $('#home-title').focus()
}
function render() {
  renderSave()
  if(homeOpen){renderHome();return}
  renderPages()
  renderTools()
  renderNodes()
  renderWires()
  renderInspector()
  renderStatus()
  applyView()
}

function openDialog(title,content,{preview=false}={}) {
  closePopover()
  dialog.className=preview?'preview-dialog':''
  dialog.innerHTML=`<div class="dialog-heading"><span>${html(title)}</span>${button('close','닫기','close-dialog')}</div><div class="dialog-content">${content}</div>`
  if(!dialog.open)dialog.showModal()
}
dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren()})
function promptFor(title,label,value,callback) {
  openDialog(title,`<form id="prompt-form"><label class="field-label" for="prompt-value">${html(label)}</label><input class="inspect-input" id="prompt-value" value="${attr(value)}" required maxlength="100"><div class="dialog-actions" style="margin-top:12px"><button type="button" class="soft" data-action="close-dialog">취소</button><button class="primary">확인</button></div></form>`)
  $('#prompt-value').select()
  $('#prompt-form').onsubmit=event=>{
    event.preventDefault()
    const result=$('#prompt-value').value.trim()
    if(result){dialog.close();callback(result)}
  }
}
function askRemove(title,text,callback) {
  openDialog(title,`<p>${html(text)}</p><div class="dialog-actions"><button class="soft" data-action="close-dialog">취소</button><button class="danger" id="confirm-remove">삭제</button></div>`)
  $('#confirm-remove').onclick=()=>{dialog.close();callback()}
}
function openPopover(anchor,content,labelNode) {
  popover.innerHTML=content
  popover.dataset.node=labelNode??''
  popover.hidden=false
  const rect=anchor.getBoundingClientRect()
  popover.style.left=clamp(rect.left,4,innerWidth-popover.offsetWidth-5)+'px'
  popover.style.top=(rect.bottom+4+popover.offsetHeight>innerHeight?Math.max(4,rect.top-popover.offsetHeight-4):rect.bottom+4)+'px'
}
function closePopover(keepBranch=false) {
  popover.hidden=true;popover.dataset.node=''
  if(pendingSource&&!keepBranch){
    motion.reject(pendingSource)
    pendingSource=null
    renderWires()
  }
}
const menus={
  '파일':[['백업 및 복원','backups'],['새 페이지','new-page'],['프로젝트 가져오기','import'],['프로젝트 내보내기','export'],['Google Drive','drive']],
  '편집':[['실행 취소','undo','Ctrl+Z'],['다시 실행','redo','Ctrl+Shift+Z'],['선택 복제','duplicate','Ctrl+D'],['선택 삭제','remove','Delete']],
  '노드':Object.entries(kinds).map(([type,kind])=>[`${kind.label} 추가`,`add-${type}`,kind.key]),
  '보기':[['전체 검색','find','Ctrl+F'],['링크 모아보기','links'],['선택 자동 정리','arrange'],['전체 노드 보기','fit','F'],['집중 보기','focus-view','Shift+F'],['실제 크기','zoom-reset'],['자석 정렬 전환','snap'],['애니메이션','motion'],['속성 패널 전환','inspector']],
  '도움말':[['사용법과 단축키','help']],
}
function motionControls(){
  const options=[['auto','자동'],['always','켜기'],['off','끄기']]
  return `<div class="motion-settings" role="group" aria-label="애니메이션 및 조명">
    <div>애니메이션 · 조명<small>${motion.status()}</small></div>
    <div>${options.map(([value,label])=>`<button data-action="motion" data-motion="${value}" aria-pressed="${motion.preference()===value}" title="${value==='auto'?'시스템의 모션 줄이기 설정 따르기':'Nodeleaf에서 항상 '+label}">${label}</button>`).join('')}</div>
  </div>`
}
reduceMotion.addEventListener('change',()=>{
  const controls=popover.querySelector('.motion-settings')
  if(!popover.hidden&&controls)controls.outerHTML=motionControls()
})
function menuContent(items) {
  return items.map(([name,action,key])=>action==='motion'?
    motionControls():`<button class="menu-item" data-action="${action}" ${action==='arrange'&&selected.size<2?'disabled':''}>${name}${key?`<small>${key}</small>`:''}</button>`).join('')
}
function selectPage(id) {
  if(!project.pages.some(p=>p.id===id)||(!homeOpen&&id===pageId))return
  const returning=homeOpen
  stopWheelZoom()
  finishEdit()
  if(!homeOpen)views.set(pageId,{zoom,pan})
  if(id!==pageId){selected=new Set();selectedEdges.clear()}
  canvas.scrollTop=0
  pageId=id
  setTabClosed(id,false)
  pendingSource=null
  setHome(false)
  if(views.has(id)){({zoom,pan}=views.get(id))}else fit()
  render()
  if(returning)canvas.focus({preventScroll:true})
}
function closeTab(id) {
  const opened=openPages()
  const index=opened.findIndex(p=>p.id===id)
  if(index<0)return
  setTabClosed(id,true)
  if(id===pageId){
    const next=opened[index+1]??opened[index-1]
    if(next)selectPage(next.id)
    else showHome()
  }else renderPages()
  $('#tabs .active [data-page]')?.focus({preventScroll:true})
}
function pageAdd() {
  promptFor('새 페이지','페이지 이름',`새 페이지 ${project.pages.length+1}`,name=>{
    const page=blankPage(name)
    commit(()=>{
      if(!homeOpen)views.set(pageId,{zoom,pan})
      project.pages.push(page);pageId=page.id;selected=new Set();selectedEdges.clear();pendingSource=null
      setHome(false)
      fit()
    })
    canvas.focus({preventScroll:true})
  })
}
function renamePage(id) {
  const page=project.pages.find(p=>p.id===id)
  if(page)promptFor('페이지 이름 변경','페이지 이름',page.name,name=>commit(()=>{page.name=name}))
}
function removePage(id) {
  const page=project.pages.find(p=>p.id===id)
  if(!page)return
  if(project.pages.length===1){toast('페이지는 하나 이상 있어야 합니다.');return}
  askRemove('페이지 삭제',`‘${page.name}’의 노드와 연결을 삭제할까요?`,()=>commit(()=>{
    const index=project.pages.indexOf(page)
    project.pages.splice(index,1)
    if(id!==pageId)return
    const remaining=openPages()
    const next=remaining.find(p=>project.pages.indexOf(p)>=index)??remaining.at(-1)
    pageId=(next??project.pages[0]).id
    selected=new Set();selectedEdges.clear();pendingSource=null
    if(!next)setHome(true)
    else fit()
  }))
}
function chooseNode(id,toggle=false) {
  if(toggle){if(selected.has(id))selected.delete(id);else selected.add(id)}
  else{selected=new Set([id]);selectedEdges.clear()}
  renderSelection()
}
function paintSelection(ids) {
  for(const el of $('#nodes').children)el.classList.toggle('selected',ids.has(el.dataset.node))
}
function renderSelection() {
  paintSelection(selected)
  renderTools();renderInspector();renderStatus();renderWires()
}
function chooseEdges(ids) {
  finishEdit()
  selected.clear()
  selectedEdges=new Set(ids)
  if(innerWidth<=840&&!phone.matches)inspectorOpen=true
  renderSelection()
}
function traceEdge(id){
  if(!motion.active())return
  const edge=activePage().edges.find(edge=>edge.id===id)
  if(edge)motion.connect([edge],[edge.arrow==='start'?edge.to:edge.from],true)
}
function chooseEdge(id,append=false) {
  clearTimeout(traceTimer)
  if(!append){chooseEdges([id]);traceEdge(id);return}
  finishEdit()
  if(selectedEdges.has(id))selectedEdges.delete(id)
  else selectedEdges.add(id)
  renderSelection()
}
function worldPoint(clientX,clientY) {
  const rect=canvas.getBoundingClientRect()
  return {x:(clientX-rect.left-pan.x)/zoom,y:(clientY-rect.top-pan.y)/zoom}
}
function wireConnections(sources,sourceSide,target,targetSide) {
  const added=[], ids=[]
  const key=edge=>[edge.from,edge.to,edge.fromSide,edge.toSide].join(':')
  const existing=new Map(activePage().edges.map(edge=>[key(edge),edge]))
  for(const source of sources){
    if(source===target||!getNode(source))continue
    const reversed=sourceSide==='in'&&targetSide==='out'
    const wire=reversed?{from:target,to:source,fromSide:targetSide,toSide:sourceSide}:{from:source,to:target,fromSide:sourceSide,toSide:targetSide}
    const present=existing.get(key(wire))
    if(present){ids.push(present.id);continue}
    const edge={id:uid(),...wire,arrow:'none'}
    added.push(edge)
    ids.push(edge.id)
    existing.set(key(edge),edge)
  }
  return {added,ids}
}
function addNode(type,props={},replace,origin,point) {
  if(replace&&getNode(replace)){
    commit(()=>Object.assign(getNode(replace),props))
    return
  }
  const p=activePage(), source=origin?getNode(origin.id):null
  const center=point||{x:(canvas.clientWidth/2-pan.x)/zoom,y:(canvas.clientHeight/2-pan.y)/zoom}
  const side=source&&origin.x<source.x+source.w/2?'out':'in'
  const node=makeNode(type,0,0,project.lastColour,project.lastVivid?{...props,vivid:true}:props)
  const x=source?origin.x-(side==='out'?node.w:0):center.x-node.w/2
  const y=source?origin.y-portOffset(node):center.y-node.h/2
  const positions=[{x,y}]
  for(let ring=1;ring<=6;ring++){
    for(const [dx,dy] of [[0,1],[1,0],[-1,0],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
      positions.push({x:x+ring*dx*(node.w+24),y:y+ring*dy*(node.h+24)})
    }
  }
  const free=positions.filter(pos=>p.nodes.every(n=>pos.x+node.w+16<=n.x||n.x+n.w+16<=pos.x||pos.y+node.h+16<=n.y||n.y+n.h+16<=pos.y))
  const onCanvas=pos=>pos.x*zoom+pan.x>=8&&pos.y*zoom+pan.y>=42&&(pos.x+node.w)*zoom+pan.x<=canvas.clientWidth-8&&(pos.y+node.h)*zoom+pan.y<=canvas.clientHeight-40
  const pos=source&&free[0]===positions[0]?free[0]:free.find(onCanvas)??free[0]??positions[0]
  Object.assign(node,{x:Math.round(pos.x),y:Math.round(pos.y)})
  if(taskKind(node))node.tasks.push({id:uid(),text:'',done:false})
  const added=source?wireConnections(origin.sources,origin.side,node.id,side).added:[]
  commit(()=>{
    p.nodes.push(node)
    p.edges.push(...added)
    selected=new Set([node.id]);selectedEdges.clear()
    if(!onCanvas(node)){
      pan={x:canvas.clientWidth/2-(node.x+node.w/2)*zoom,y:canvas.clientHeight/2-(node.y+node.h/2)*zoom}
    }
  })
  if(added.length)motion.connect(added,origin.sources)
  if(!attachKind(node))$('[data-node="'+node.id+'"] .node-title')?.select()
}
function requestAdd(type,replace) {
  const origin=pendingSource
  pendingSource=null
  if(origin)renderWires()
  if(type==='link'){linkDialog(replace,origin);return}
  if(type==='image'||type==='doc'){
    pendingAttachment={type,replace,origin,pageId}
    $(`#${type==='image'?'image':'doc'}-file`).click()
    return
  }
  addNode(type,{},replace,origin)
}
function originalLink(node,label='원본 열기'){
  return `<a class="open-original" href="${attr(node.url)}" target="_blank" rel="noopener noreferrer" title="원본 새 탭에서 열기" aria-label="원본 새 탭에서 열기">${icon('external')}${label}</a>`
}
function linkAttachment(node,expand){
  const info=describeLink(node.url)
  const frame=info.preview&&!node.cardOnly
  return `<div class="attachment web-card ${frame?'with-frame':''}">
    <div class="web-strip">
      <span class="service-dot ${info.tone}"></span>
      <span class="web-caption" title="${attr(node.url)}">${html(node.linkName||info.service)}</span>
      ${originalLink(node,'')}${expand}
    </div>
    ${frame?`<iframe title="${attr(node.linkName||node.title)}" src="${attr(info.preview)}" loading="lazy" referrerpolicy="no-referrer"></iframe>`:`<small title="${attr(info.detail)}">${html(info.detail)}</small>`}
  </div>`
}
function linkTools(node){
  const info=describeLink(node.url)
  return `<section class="inspector-section link-tools">
    <strong>${html(info.service)}</strong><small>${html(info.detail)}</small>
    ${originalLink(node)}
    <div><button class="soft" data-replace="${node.id}">링크 수정</button>
    <button class="soft" data-copy-url="${node.id}">주소 복사</button></div>
    ${info.preview?`<button class="soft" data-card="${node.id}">${node.cardOnly?'미리보기 표시':'간단한 카드로 보기'}</button>`:''}
  </section>`
}
function pastedLinks(data){
  const plain=data.getData('text/uri-list').split(/\r?\n/).filter(l=>!l.startsWith('#')).join('\n').trim()||data.getData('text/plain').trim()
  const markup=data.getData('text/html')
  if(markup&&!plain.includes('\n')){
    const template=document.createElement('template')
    template.innerHTML=markup
    const links=template.content.querySelectorAll('a[href]')
    if(links.length===1){
      const url=links[0].getAttribute('href'),name=links[0].textContent.trim()
      if(name&&name!==url&&!/^https?:/i.test(name)&&(!plain||plain===name||plain===url))return name+'\t'+url
    }
  }
  return plain
}
function linkDialog(replace,origin,initial='',point=null){
  const node=replace?getNode(replace):null,board=activePage()
  openDialog(node?'링크 수정':'링크 추가',`<form id="link-form">
    <label for="link-url">문서 또는 웹 주소</label>
    <textarea class="inspect-input" id="link-url" rows="2" spellcheck="false" required placeholder="https://docs.google.com/…"></textarea>
    <small>${node?'주소를 바꿔도 노드 위치와 연결선은 유지돼요.':'여러 주소는 한 줄에 하나씩 붙여 넣으세요. 제목과 주소 두 열도 가능해요.'}</small>
    <div id="link-summary" role="status"></div>
    <div id="link-single"><label for="link-name">표시 이름</label><input class="inspect-input" id="link-name" value="${attr(node?.linkName||'')}" placeholder="비워 두면 서비스 이름 사용">
    <div id="sheet-fields" hidden><label for="sheet-range">셀 범위 (선택)</label><input class="inspect-input" id="sheet-range" placeholder="예: B3:F20" spellcheck="false"></div></div>
    <label id="card-option" hidden><input type="checkbox" id="card-only" ${node?.cardOnly?'checked':''}> 미리보기 없이 카드로 표시</label>
    <div class="dialog-actions"><button type="button" class="soft" data-action="close-dialog">취소</button><button class="primary" id="link-save">저장</button></div>
    </form>`)
  const input=$('#link-url'),name=$('#link-name'),range=$('#sheet-range'),save=$('#link-save')
  input.value=node?.url||initial
  function update(){
    const {rows,invalid,duplicates}=parseLinks(input.value)
    const one=rows.length===1?rows[0]:null
    const error=invalid.length?invalid.join(', ')+'행의 http 또는 https 주소를 확인하세요.':node&&rows.length>1?'수정할 때는 주소를 하나만 입력하세요.':rows.length>50?'한 번에 50개까지 추가할 수 있어요.':''
    $('#link-single').hidden=rows.length>1
    $('#sheet-fields').hidden=one?.tone!=='spreadsheets'
    $('#card-option').hidden=!rows.some(row=>row.preview)
    range.value=one?.range||''
    name.placeholder=one?.name||one?.service||'비워 두면 서비스 이름 사용'
    const existing=board.nodes.filter(n=>n.type==='link'&&n!==node&&rows.some(r=>r.url===n.url))
    $('#link-summary').innerHTML=error?`<span class="link-error">${html(error)}</span>`:rows.slice(0,5).map(r=>`<div class="link-summary-row"><span class="service-dot ${r.tone}"></span><b>${html(r.name||r.service)}</b><span>${html(r.detail)}</span></div>`).join('')+
      (rows.length>5?`<small>외 ${rows.length-5}개</small>`:'')+(duplicates?`<small>중복 주소 ${duplicates}개 제외</small>`:'')+
      (existing.length?`<small>이미 이 페이지에 있는 링크가 있어요. 저장하면 ${node?'선택한 링크만 바뀝니다.':'새 노드로 추가됩니다.'}</small>`:'')
    save.disabled=!!error||!rows.length
    save.textContent=node?'저장':rows.length>1?rows.length+'개 추가':'추가'
  }
  input.oninput=update
  input.onpaste=e=>{
    const value=pastedLinks(e.clipboardData)
    if(value&&value!==e.clipboardData.getData('text/plain').trim()){
      e.preventDefault()
      input.setRangeText(value,input.selectionStart,input.selectionEnd,'end')
      update()
    }
  }
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault()
      if(!save.disabled)save.click()
    }
  }
  $('#link-form').onsubmit=event=>{
    event.preventDefault()
    if(save.disabled)return
    if(board!==activePage()||(node&&node!==getNode(replace))){
      dialog.close();toast('페이지가 바뀌었습니다. 링크를 다시 확인해 주세요.');return
    }
    const {rows}=parseLinks(input.value)
    const props=rows.map(row=>{
      const single=rows.length===1
      const url=single&&row.tone==='spreadsheets'?withRange(row.url,range.value.trim()):row.url
      const linkName=(single&&name.value.trim())||row.name||row.service
      const cardOnly=!!row.preview&&$('#card-only').checked
      const frame=row.preview&&!cardOnly
      return {url,linkName,cardOnly,...(node?node.title===node.linkName?{title:linkName}:{}:{title:linkName,w:frame?380:255,h:frame?226:128})}
    })
    dialog.close()
    if(props.length===1)addNode('link',props[0],replace,origin,point)
    else addLinkGroup(props,origin,point)
  }
  update()
  input.focus()
  if(node)input.select()
  else if(initial&&parseLinks(initial).rows.length===1)name.focus()
}
function addLinkGroup(items,origin,point){
  const page=activePage(),cols=Math.ceil(Math.sqrt(items.length))
  const width=Math.max(...items.map(n=>n.w))+24,height=Math.max(...items.map(n=>n.h))+24
  const center=point||{x:(canvas.clientWidth/2-pan.x)/zoom,y:(canvas.clientHeight/2-pan.y)/zoom}
  let x=origin?.x??center.x-cols*width/2, y=(origin?.y??center.y)-Math.ceil(items.length/cols)*height/2
  const right=x+width*cols,bottom=()=>y+Math.ceil(items.length/cols)*height
  for(const n of [...page.nodes].sort((a,b)=>a.y-b.y)){
    if(n.x<right&&n.x+n.w+16>x&&n.y<bottom()&&n.y+n.h+16>y)y=n.y+n.h+24
  }
  const nodes=items.map((props,i)=>makeNode('link',Math.round(x+i%cols*width),Math.round(y+Math.floor(i/cols)*height),project.lastColour,project.lastVivid?{...props,vivid:true}:props))
  const added=origin?nodes.flatMap(n=>wireConnections(origin.sources,origin.side,n.id,'in').added):[]
  commit(()=>{
    page.nodes.push(...nodes)
    page.edges.push(...added)
    selected=new Set(nodes.map(n=>n.id));selectedEdges.clear()
    centerNodes(nodes)
  })
  if(added.length)motion.connect(added,origin.sources)
}
function centerNodes(nodes){
  stopWheelZoom()
  const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y))
  const w=Math.max(...nodes.map(n=>n.x+n.w))-x,h=Math.max(...nodes.map(n=>n.y+n.h))-y
  zoom=clamp(Math.min((canvas.clientWidth-60)/w,(canvas.clientHeight-100)/h,1),.15,1)
  pan={x:canvas.clientWidth/2-(x+w/2)*zoom,y:canvas.clientHeight/2-(y+h/2)*zoom}
  applyView()
}
function searchBoard(filter='all'){
  openDialog('전체 페이지 검색',`<input id="find-query" class="inspect-input" type="search" aria-label="노드 검색" placeholder="제목, 내용, 할 일, 주소 검색">
    <div class="find-filter">${[['all','전체'],['link','링크'],['tasks','할 일 · 체크리스트']].map(([key,label])=>`<button data-filter="${key}">${label}</button>`).join('')}<small id="find-count"></small></div>
    <div id="find-results"></div>`)
  const query=$('#find-query'),list=$('#find-results')
  const entries=project.pages.flatMap(page=>page.nodes.map(node=>({page,node})))
  function refresh(){
    const q=query.value.trim().toLowerCase()
    $$('.find-filter button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===filter)))
    const matches=[]
    for(const {page,node:n} of entries){
      if(filter==='link'&&n.type!=='link'||filter==='tasks'&&!taskKind(n))continue
      const fields=[n.title,n.linkName,n.text,...n.tasks.map(t=>t.text),n.assetName,n.docText,n.url,page.name]
      const match=fields.find(f=>f?.toLowerCase().includes(q))
      if(q&&!match)continue
      const detail=q&&match!==n.title?match:n.url?describeLink(n.url).detail:n.text||n.tasks[0]?.text||n.assetName
      const start=Math.max(0,(detail?.toLowerCase().indexOf(q)??0)-16)
      matches.push({page,n,excerpt:detail?.slice(start,start+95)})
    }
    $('#find-count').textContent=matches.length+'개'
    list.innerHTML=matches.map(({page,n,excerpt},i)=>`<div class="find-row">
      <button class="find-jump" data-jump="${i}" title="노드로 이동"><span class="node-tile" style="${colourStyle(n.colour,n.vivid)}">${icon(kinds[n.type].icon)}</span>
      <span><strong>${html(n.title||n.linkName||kinds[n.type].label)}</strong><small>${html(page.name)}${excerpt?' · '+html(excerpt):''}</small></span></button>
      ${n.type==='link'&&n.url?originalLink(n,'')+(!homeOpen?`<button class="icon-button" data-reuse="${i}" title="현재 페이지에 링크 복사" aria-label="현재 페이지에 링크 복사">${icon('plus')}</button>`:''):''}</div>`).join('')||'<p>일치하는 노드가 없어요.</p>'
    list.scrollTop=0
    list.onclick=e=>{
      const btn=e.target.closest('button')
      if(!btn)return
      const {page,n}=matches[btn.dataset.jump??btn.dataset.reuse]
      dialog.close()
      if(!project.pages.includes(page)||!page.nodes.includes(n)){toast('페이지가 변경됐어요. 다시 검색해 주세요.');return}
      if(btn.dataset.reuse!==undefined){
        const {url,linkName,title,cardOnly,w,h}=n
        addNode('link',{url,linkName,title,cardOnly,w,h})
      }else{
        selectPage(page.id);chooseNode(n.id);centerNodes([n]);canvas.focus({preventScroll:true})
      }
    }
  }
  query.oninput=refresh
  query.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)list.querySelector('button')?.click()}
  $$('.find-filter button').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;refresh();query.focus()})
  refresh();query.focus()
}
function setDark(enabled){
  document.documentElement.classList.toggle('dark',enabled)
  const btn=$('#theme')
  btn.title=enabled?'라이트 모드로 전환':'다크 모드로 전환'
  btn.setAttribute('aria-label',btn.title)
  btn.innerHTML=icon(enabled?'sun':'moon')
  $('meta[name="theme-color"]').content=enabled?'#171821':'#f7f6fc'
}
let savedDark=false
try{savedDark=localStorage.getItem('nodeleaf-theme')==='dark'}catch{}
setDark(savedDark)
$('#theme').onclick=()=>{
  const dark=!document.documentElement.classList.contains('dark')
  setDark(dark)
  try{localStorage.setItem('nodeleaf-theme',dark?'dark':'light')}catch{toast('현재 창에만 테마를 적용했어요.')}
}
function showAttachment(node) {
  if(!node)return
  const title=node.title||node.assetName||kinds[node.type].label
  if(node.type==='image'&&node.asset){
    openDialog(title,`<img src="${attr(node.asset)}" alt="${attr(node.assetName)}">`,{preview:true})
  }else if(node.type==='doc'&&node.asset){
    openDialog(title,`<iframe title="${attr(title)}" src="${pdfURL(node)}"></iframe>`,{preview:true})
  }else if(node.type==='doc'){
    openDialog(title,`<pre>${html(node.docText)}</pre>`,{preview:true})
  }else if(node.type==='link'&&node.url){
    const preview=describeLink(node.url).preview
    const link=`<a href="${attr(node.url)}" target="_blank" rel="noopener noreferrer">${icon('external')} 원본 열기</a>`
    const frame=preview?`<iframe src="${attr(preview)}" title="${attr(title)}" referrerpolicy="no-referrer"></iframe>`:`<p>${html(node.url)}</p>`
    openDialog(title,'<div class="preview-tools">'+link+(preview?'<small>미리보기가 안 보이면 원본에서 로그인과 접근 권한을 확인하세요.</small>':'')+'</div>'+frame,{preview:!!preview})
  }
}
function alignNodes(center) {
  const nodes=mark().map(getNode).filter(Boolean)
  if(nodes.length<2)return
  const anchor=nodes[0].x+(center?nodes[0].w/2:0)
  commit(()=>nodes.forEach(n=>{n.x=anchor-(center?n.w/2:0)}))
}
function removeSelected() {
  if(!selected.size&&!selectedEdges.size)return
  const page=activePage()
  motion.reset()
  motion.disconnect(page.edges.filter(edge=>selectedEdges.has(edge.id)||selected.has(edge.from)||selected.has(edge.to)))
  commit(()=>{
    page.nodes=page.nodes.filter(n=>!selected.has(n.id))
    page.edges=page.edges.filter(e=>!selectedEdges.has(e.id)&&!selected.has(e.from)&&!selected.has(e.to))
    selected.clear();selectedEdges.clear();pendingSource=null
  })
}
function cloneNodes(nodes,offset,includeOutside=false) {
  const page=activePage(), ids=new Map(nodes.map(node=>[node.id,uid()]))
  for(const node of nodes){
    const cloned=copy(node)
    cloned.tasks.forEach(task=>{task.id=uid()})
    page.nodes.push({...cloned,id:ids.get(node.id),x:node.x+offset,y:node.y+offset})
  }
  const edges=page.edges.filter(edge=>includeOutside?ids.has(edge.from)||ids.has(edge.to):ids.has(edge.from)&&ids.has(edge.to))
  page.edges.push(...edges.map(edge=>({...edge,id:uid(),from:ids.get(edge.from)??edge.from,to:ids.get(edge.to)??edge.to})))
  return new Set(ids.values())
}
function duplicate() {
  if(!selected.size)return
  commit(()=>{selected=cloneNodes(mark().map(getNode).filter(Boolean),32);selectedEdges.clear()})
}
let lastSaved=0,backupIssue='',dailyDone='',dailyRunning=false,replacing=false
const stamp=time=>new Date(time).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const folder=()=>connection?.type==='folder'&&!needsChoice&&!conflict?connection.handle:null
function reportBackup(error){
  const message=error?.name==='QuotaExceededError'?'백업 저장 공간이 부족해요. 프로젝트를 내보내세요.':error.message||'백업을 확인하세요.'
  if(backupIssue!==message)toast(message)
  backupIssue=message
  renderSave()
}
async function backupNow(kind){
  const handle=folder()
  const [row]=await capture([[kind,copy(project)]])
  await mirrorBackup(row,handle)
  backupIssue=''
  renderSave()
}
async function dailyBackup(){
  if(phone.matches)return
  if(!project||localError||dailyRunning||replacing||needsChoice||conflict||pointer)return
  const handle=folder()
  const key=dayKey()+':'+project.id+':'+(handle?connection.backupScope:'browser')
  if(dailyDone===key)return
  dailyRunning=true
  try{
    const [row]=await capture([['daily',copy(project),key]])
    await mirrorBackup(row,handle)
    await pruneBackups(handle)
    dailyDone=key
    backupIssue=''
    renderSave()
  }catch(error){reportBackup(error)}
  finally{dailyRunning=false}
}
async function protectConflict(){
  const remote=conflict?.remote?.project
  const items=[['local',copy(project),'local:'+versionOf({project})]]
  if(remote)items.push(['remote',copy(remote),'remote:'+versionOf(conflict.remote)])
  // Never transfer an unchosen local board into a newly linked folder.
  await capture(items)
}
function conflictDetected(remote){
  conflict={remote}
  needsChoice=true
  protectConflict().catch(reportBackup)
}
async function resolveVersion(useRemote){
  const choice=conflict
  const current=await readRemote(connection)
  if(!choice||versionOf(current)!==versionOf(choice.remote)){
    conflictDetected(current)
    throw new Error('Drive 파일이 바뀌었어요. 두 버전을 다시 확인하세요.')
  }
  await protectConflict()
  if(useRemote){
    if(!current)throw new Error('Drive 파일이 없습니다.')
    loadRemote(current)
  }else{
    lastRemote=versionOf(current)
    uploadingRevision=null
  }
  conflict=null;needsChoice=false;syncProblem=''
  if(useRemote){await localWrite;await saveBinding();renderSave();dailyBackup()}
  else{persist();await sync()}
}
async function replaceBoard(next,kind,button){
  function warn(message){
    const notice=dialog.querySelector('.backup-warning')||document.createElement('p')
    notice.className='backup-warning'
    notice.setAttribute('role','alert')
    notice.textContent=message
    button.parentElement?.before(notice)
  }
  if(replacing||syncRunning||needsChoice||conflict||localError){
    warn('저장 상태와 Drive 버전 선택을 먼저 확인해 주세요.')
    return
  }
  replacing=true
  button.disabled=true
  const old=project,revision=project.revision
  try{
    await backupNow(kind)
    if(!dialog.open||!button.isConnected||project!==old||revision!==project.revision)return
    dialog.close()
    commit(()=>{
      project=next;pageId=next.pages[0].id;selected.clear();selectedEdges.clear()
      pendingSource=null;views.clear();fit()
    })
    await localWrite
    if(localError)throw new Error('이 기기에 저장하지 못했어요. 이전 보드는 백업에 남아 있어요.')
    toast(kind==='restore'?'백업을 복원했어요.':'프로젝트를 가져왔어요.')
  }catch(error){reportBackup(error);if(dialog.open)warn(error.message)}
  finally{button.disabled=false;replacing=false;dailyBackup()}
}
function previewBackup(snapshot,caption){
  showReader(snapshot,caption)
  const reader=$('.reader')
  reader.insertAdjacentHTML('afterend',`<div class="dialog-actions"><button class="soft" data-action="backups">목록</button><button class="soft" id="backup-download">JSON 저장</button><button class="primary" id="backup-restore">복원…</button></div>`)
  $('#backup-download').onclick=()=>download(snapshot,'Nodeleaf-'+dayKey(snapshot.updated)+'.json')
  $('#backup-restore').onclick=()=>{
    openDialog('프로젝트 전체 복원',`<p>${html(caption)} · ${snapshot.pages.length}개 페이지</p><p>현재 보드를 먼저 백업하고 모든 페이지를 교체합니다. ${connection?'연결된 Drive에도 복원한 내용이 동기화됩니다.':''}</p><div class="dialog-actions"><button id="backup-back" class="soft">취소</button><button class="primary" id="restore-confirm">백업 후 복원</button></div>`)
    $('#backup-back').onclick=()=>previewBackup(snapshot,caption)
    $('#restore-confirm').onclick=e=>replaceBoard(snapshot,'restore',e.currentTarget)
  }
}
async function backups(){
  openDialog('백업 및 복원',`<section class="history-panel">
    <div class="history-top"><div><strong>최근 30일</strong><small>마지막 기기 저장 · ${lastSaved?stamp(lastSaved):'확인 중'}</small></div><button class="primary" id="backup-now">지금 백업</button></div>
    <p>앱을 연 날 첫 사용 시 기기에 자동 백업합니다. ${folder()?'연결된 Nodeleaf/Backups 폴더에도 복사합니다.':'브라우저 데이터를 지우기 전에 JSON을 따로 저장하세요.'} 충돌본은 이 기기에만 보관합니다.</p>
    <div role="status" id="backup-notice"></div>
    <div id="backup-list"></div>
    <label class="soft backup-open">백업 JSON 열기<input type="file" accept=".json,application/json" id="backup-file" hidden></label></section>`)
  const list=$('#backup-list'),notice=$('#backup-notice')
  async function refresh(){
    try{
      const rows=await listBackups()
      list.innerHTML=rows.map((r,i)=>`<button data-snapshot="${i}"><div><strong>${labels[r.kind]} · ${html(stamp(r.time))}</strong><small>${html(r.title)} · 페이지 ${r.pages}개 · 노드 ${r.nodes}개</small></div><span>${r.mirrored?'폴더 사본 저장':'이 기기'} ›</span></button>`).join('')||'<p>아직 백업이 없어요.</p>'
      list.onclick=async e=>{
        const target=e.target.closest('[data-snapshot]')
        if(!target)return
        const row=rows[target.dataset.snapshot]
        try{
          const snapshot=normalize(await getBackup(row.id))
          if(list.isConnected&&dialog.open)previewBackup(snapshot,labels[row.kind]+' · '+stamp(row.time))
        }catch{notice.textContent='백업을 열 수 없어요. 폴더 사본을 확인하세요.'}
      }
    }catch(e){notice.textContent=e.message}
  }
  $('#backup-file').onchange=async e=>{
    const file=e.target.files[0]
    if(!file)return
    try{
      const data=JSON.parse(await file.text())
      if(!data.pages?.every(p=>Array.isArray(p.nodes)&&Array.isArray(p.edges)))throw new Error()
      const snapshot=normalize(data)
      if(list.isConnected&&dialog.open)previewBackup(snapshot,file.name)
    }catch{notice.textContent='올바른 Nodeleaf 백업 파일을 선택하세요.'}
  }
  $('#backup-now').onclick=async e=>{
    const btn=e.currentTarget
    btn.disabled=true
    notice.textContent='저장 중…'
    try{await backupNow('manual');notice.textContent='백업을 저장했어요.'}
    catch(error){reportBackup(error);notice.textContent=backupIssue}
    finally{btn.disabled=false;await refresh()}
  }
  notice.textContent=backupIssue
  await refresh()
}

function download(data=project,filename='Nodeleaf.project.json') {
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'})
  const url=URL.createObjectURL(blob)
  const link=Object.assign(document.createElement('a'),{href:url,download:filename})
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function help() {
  openDialog('Nodeleaf 사용법',`<p><strong>노드</strong> · G 챕터, N 메모, T 할 일, C 체크리스트, I 이미지, L 링크, D 문서</p><p><strong>연결</strong> · 노드 양옆의 포트를 드래그하세요. 빈 캔버스에 놓으면 새 가지를 추가할 수 있어요. 여러 노드를 선택한 채 포트를 끌면 같은 대상에 함께 이어져요. 선을 클릭하면 화살표 방향을 바꿀 수 있어요.</p><p><strong>컬러 레이블</strong> · 색상 원의 왼쪽을 누르면 연한 색이, 오른쪽을 누르면 진한 색이 적용돼요. 새 노드는 마지막으로 고른 색과 농도를 기억해요.</p><p><strong>모션</strong> · 연결선에 마우스를 올려두면 빛이 은은하게 흐르고, 클릭하면 별빛이 한 번 지나가요. Esc로 연결을 취소하면 선이 돌아와요. 보기 → 애니메이션 · 조명에서 자동은 기기의 모션 줄이기 설정을 따릅니다. 켜기를 선택하면 이 앱에서만 효과를 켜고 예시를 보여 줘요.</p><p><strong>정렬</strong> · 제목 영역을 잡아 옮기세요. 선택 도구로 빈 캔버스를 드래그하면 영역에 닿은 노드와 연결선을 모두 선택해요. 빈 곳에서 Shift+드래그는 기존 선택에 추가해요. 노드를 Shift+드래그하면 이동이나 크기를 한 축으로 제한하고, Alt+드래그하면 연결선과 함께 복사해요. 자석 정렬을 켜면 크기를 조절하는 변도 다른 노드의 변과 중앙에 맞춰져요.</p><p><strong>체크리스트</strong> · Enter로 다음 항목을 추가하고 Shift+Enter로 현재 항목에서 줄을 바꿔요.</p><p><strong>화면</strong> · 스페이스+드래그로 이동, Ctrl+휠로 확대·축소, F로 전체 보기. Shift+F로 집중 보기, Esc로 나가기. 탭 이름은 두 번 클릭하여 바꿀 수 있어요.</p><p><strong>텍스트 정렬</strong> · 메모, 챕터, 할 일, 체크리스트를 선택하고 상단 형광펜 옆에서 왼쪽, 가운데, 오른쪽 정렬을 고르세요. 여러 노드를 함께 선택해도 글자만 정렬되고 노드 위치는 유지돼요.</p><p><strong>글자 강조</strong> · 메모나 할 일에서 글자를 선택한 다음 Ctrl+B(⌘B), A(글자색), 형광펜을 사용하세요. 각 색 메뉴에서 개별 서식을 지울 수 있어요.</p><p><strong>검색</strong> · 캔버스에서 Ctrl+F 또는 ⌘F로 전체 페이지를 검색해요. 링크 모아보기에서 원본을 열거나 +로 현재 페이지에 복사할 수 있어요.</p><p><strong>링크</strong> · L 또는 캔버스에 붙여넣기. 여러 주소는 한 줄에 하나씩 입력하세요. 시트의 특정 셀로 이동하려면 Google Sheets에서 범위 링크를 복사해 붙이세요. 미리보기로 보기 어려운 문서는 카드로 전환할 수 있어요.</p><p><strong>첨부</strong> · 캔버스에 이미지·PDF·텍스트 파일을 놓거나 Google Workspace 주소를 붙여넣을 수 있어요. 첨부당 최대 12 MB입니다.</p>`)
}

async function saveBinding() {
  await put('binding',bindingState())
}
function loadRemote(remote) {
  motion.reset();pendingSource=null
  project=normalize(remote.project)
  undoStack=[];redoStack=[];edit=null;pointer=null;selected=new Set();selectedEdges.clear()
  if(!project.pages.some(p=>p.id===pageId))pageId=project.pages[0].id
  views.clear()
  pendingSave=null
  uploadingRevision=null
  lastRemote=versionOf(remote)
  updateLocal()
  fit();render()
}
async function sync() {
  if(phone.matches)return
  if(localSaving)await localWrite
  if(!connection||syncRunning||conflict||pointer||localSaving||localError||replacing)return
  if(connection.type==='google'&&!navigator.onLine){renderSave();return}
  if(!backendReady(connection)){
    syncProblem='Google Drive에 다시 로그인해 주세요.'
    renderSave()
    return
  }
  const binding=connection
  syncRunning=true
  renderSave()
  try {
    const remote=await readRemote(binding), current=versionOf(remote)
    if(phone.matches||binding!==connection||pointer)return
    if(!remote&&lastRemote){
      throw new Error('기존 프로젝트 파일을 확인할 수 없어 이 PC의 편집 내용을 보관하고 다시 시도합니다.')
    }
    if(needsChoice){
      conflictDetected(remote)
      syncProblem='동기화할 버전을 선택해 주세요.'
      return
    }
    if(current!==lastRemote){
      if(remote&&(pendingSave===current||uploadingRevision===current)){
        lastRemote=current
        uploadingRevision=null
        if(pendingSave===current)pendingSave=null
      }else if(pendingSave){
        conflictDetected(remote)
        needsChoice=true
        syncProblem='다른 기기의 버전과 충돌했습니다.'
        await saveBinding()
        return
      }else{
        loadRemote(remote)
        await localWrite
      }
    }
    if(pendingSave){
      if(localSaving)await localWrite
      if(localSaving||localError||pointer||binding!==connection)return
      const snapshot=copy(project)
      uploadingRevision=snapshot.revision
      await saveBinding()
      if(phone.matches)return
      await writeRemote(binding,snapshot,remote)
      const saved=await readRemote(binding)
      if(versionOf(saved)!==snapshot.revision)throw new DriveConflictError()
      if(binding!==connection)return
      lastRemote=snapshot.revision
      uploadingRevision=null
      if(pendingSave===lastRemote)pendingSave=null
    }
    syncProblem=''
    await saveBinding()
    dailyBackup()
  }catch(error){
    syncProblem=error.message
    if(error instanceof DriveConflictError){
      clearTimeout(persist.timer)
      persist.timer=setTimeout(sync,1500)
    }
  }finally{
    syncRunning=false;renderSave()
    if(connection&&!conflict&&!syncProblem&&pendingSave){
      clearTimeout(persist.timer)
      persist.timer=setTimeout(sync,250)
    }
  }
}
async function bind(binding) {
  const remote=await readRemote(binding)
  if(remote)normalize(remote.project)
  connection=binding
  if(folder())binding.backupScope=uid()
  syncProblem='';conflict=null;needsChoice=false;uploadingRevision=null
  lastRemote=versionOf(remote)
  if(!remote){persist()}
  else if(versionOf(remote)===project.revision){pendingSave=null}
  else{
    needsChoice=true
    conflictDetected(remote)
    syncProblem='기존 Drive 프로젝트와 현재 브라우저 프로젝트 중 사용할 버전을 골라 주세요.'
  }
  await saveBinding()
  await sync()
}
function driveDialog(message='') {
  const origin=location.origin==='null'?'웹 서버 주소':location.origin
  const current=connection
  const folderLink=current?.folderURL?`<a href="${attr(current.folderURL)}" target="_blank" rel="noopener noreferrer">Drive 프로젝트 폴더 열기 ${icon('external')}</a>`:''
  const conflicted=conflict?`<p><strong>두 저장본을 확인해 주세요.</strong> ${conflict.remote?'브라우저와 Drive에 서로 다른 버전이 있습니다.':'Drive에서 기존 프로젝트 파일을 찾을 수 없습니다.'}</p><div class="dialog-actions"><button class="soft" data-action="export">현재 편집본 내보내기</button>${conflict.remote?'<button class="soft" id="choose-remote">Drive 버전 사용</button>':''}<button class="primary" id="choose-local">브라우저 버전 저장</button></div>`:''
  const controls=current?`<p>${current.type==='folder'?'동기화 폴더 연결됨 · 업로드는 Drive 데스크톱 앱에서 확인':'Google 계정 연결됨'} · ${html(syncProblem||'Nodeleaf.project.json')}</p>${folderLink}<div class="dialog-actions"><button class="soft" id="reconnect">다시 연결</button><button class="soft" id="sync-now">지금 동기화</button><button class="danger" id="disconnect">연결 해제</button></div>`:
    `<p>Drive의 <strong>내 드라이브 / Nodeleaf</strong>에 노드, 연결, 첨부를 하나의 프로젝트 파일로 저장합니다.</p>
    <div><label class="field-label" for="drive-client">Google 계정으로 연결</label><input class="inspect-input" id="drive-client" placeholder="웹 OAuth 클라이언트 ID" value="${attr(localStorage.getItem('nodeleaf-client')??'')}"></div>
    <p>Google Cloud에서 Drive API를 켜고 웹 OAuth 클라이언트의 승인된 JavaScript 원본에 <code>${html(origin)}</code>을 등록하세요. 같은 Google 계정과 클라이언트 ID로 다른 기기에서 열 수 있어요.</p>
    <div class="dialog-actions"><button class="primary" id="google-connect">Google 로그인</button></div>
    <div><label class="field-label">Drive 데스크톱 앱으로 연결</label><p>Chrome 또는 Edge에서 PC에 동기화된 ‘내 드라이브’나 기존 ‘Nodeleaf’ 폴더를 선택하세요.</p></div>
    <div class="dialog-actions"><button class="soft" id="folder-connect">동기화 폴더 선택</button></div>`
  openDialog('Google Drive 저장',`${conflicted}${controls}<div class="dialog-message" role="status">${html(message)}</div>`)
  const run=(selector,action)=>{const el=$(selector);if(el)el.onclick=async()=>{
    if(syncRunning){toast('현재 동기화가 끝난 뒤 다시 시도해 주세요.');return}
    $$('.dialog-content button').forEach(btn=>btn.disabled=true)
    $('.dialog-message').textContent='연결 확인 중…'
    try {await action();driveDialog(syncProblem||'완료되었습니다.')}
    catch(error){driveDialog(error.name==='AbortError'?'폴더 선택이 취소되었습니다.':error.message)}
  }}
  run('#google-connect',async()=>{
    const client=$('#drive-client').value.trim()
    const binding=await openGoogle(client)
    localStorage.setItem('nodeleaf-client',client)
    await bind(binding)
  })
  run('#folder-connect',async()=>bind(await openFolder()))
  run('#reconnect',async()=>{
    if(connection.type==='google')await authorize(connection.clientId,{reconnect:true})
    else if(!await restoreFolder(connection))throw new Error('폴더의 쓰기 권한을 허용해 주세요.')
    syncProblem=''
    await sync()
  })
  run('#sync-now',sync)
  run('#disconnect',async()=>{connection=null;conflict=null;needsChoice=false;lastRemote=null;uploadingRevision=null;syncProblem='';forgetToken();await saveBinding();renderSave()})
  run('#choose-remote',()=>resolveVersion(true))
  run('#choose-local',()=>resolveVersion(false))
}

function colourChange(index,vivid) {
  const node=popover.dataset.node?getNode(popover.dataset.node):picked()
  closePopover()
  commit(()=>{
    const targets=node?[node]:mark().map(getNode).filter(Boolean)
    for(const target of targets){
      target.colour=index
      if(vivid)target.vivid=true
      else delete target.vivid
    }
    if(vivid)project.lastVivid=true
    else delete project.lastVivid
    project.lastColour=index
  })
}
function alignText(value) {
  if(!Object.hasOwn(textAlignments,value))return
  const changed=activePage().nodes.filter(n=>selected.has(n.id)&&!attachKind(n)&&textAlignment(n)!==value)
  if(!changed.length)return
  commit(()=>{
    for(const node of changed){
      node.textAlign=value
      // Keep the live editor and its caret when only the alignment changed.
      const el=$('[data-node="'+node.id+'"]')
      if(el){
        el.style.setProperty('--text-align',value)
        el.nodeSignature=JSON.stringify(node)
      }
    }
  })
}
function setFormat(key,value) {
  const nodes=mark().map(getNode).filter(Boolean)
  if(nodes.length)commit(()=>nodes.forEach(n=>{
    n[key]=value
    if(key==='bold'){
      delete n.weightRanges
      n.tasks.forEach(t=>delete t.weightRanges)
    }
  }))
}
const actions={
  undo:()=>travelHistory('undo'),redo:()=>travelHistory('redo'),
  backups,find:()=>searchBoard(),links:()=>searchBoard('link'),home:showHome,'new-page':pageAdd,duplicate,remove:removeSelected,export:download,import:()=>$('#import-file').click(),drive:()=>driveDialog(),
  'close-dialog':()=>dialog.close(),
  select:()=>{mode='select';renderTools()},hand:()=>{mode='hand';renderTools()},
  snap:()=>{snap=!snap;renderTools()},inspector:()=>{inspectorOpen=!inspectorOpen;$('#inspector').classList.toggle('manual-hide',!$('#inspector').classList.contains('manual-hide')&&innerWidth>840);renderInspector()},
  bold:toggleBold,italic:()=>setFormat('italic',!getNode(mark()[0])?.italic),
  'align-left':()=>alignNodes(false),'align-center':()=>alignNodes(true),
  arrange:()=>{
    if(selected.size<2)return
    const positions=layoutSelection(activePage(),selected)
    if(!positions){toast('선택한 노드 근처에 정리할 공간이 부족해요.');return}
    if(!positions.some(({id,x,y})=>{const node=getNode(id);return node.x!==x||node.y!==y})){
      toast('선택한 노드가 이미 정리되어 있어요.')
      return
    }
    commit(()=>{
      for(const {id,x,y} of positions)Object.assign(getNode(id),{x,y})
    })
    toast(`선택한 노드 ${positions.length}개를 정리했어요.`)
  },
  'focus-view':toggleFocusView,fit:()=>fit(),'zoom-in':()=>zoomAt(zoom*1.2),'zoom-out':()=>zoomAt(zoom/1.2),'zoom-reset':()=>zoomAt(1),help,
}
document.addEventListener('click',event=>{
  if(phone.matches)return
  if(!project)return
  if(suppressCanvasClick&&event.target.closest('#canvas'))return
  const t=event.target.closest('button,[data-edge]')
  if(!t){if(!event.target.closest('#popover'))closePopover();return}
  const d=t.dataset
  if(d.palette){paintMenu(t,d.palette);return}
  if(d.paint){paintText(d.paint,Number(d.index));return}
  if(d.menu){openPopover(t,menuContent(menus[d.menu]));return}
  if(d.label){
    chooseNode(d.label)
    openPopover(t,palette(getNode(d.label).colour,getNode(d.label).vivid),d.label)
    return
  }
  if(d.colour!==undefined){colourChange(Number(d.colour),d.tone==='vivid');return}
  if(!popover.hidden&&!t.closest('#popover')){closePopover();pendingSource=null}
  if(d.textAlign){alignText(d.textAlign);return}
  if(d.action){
    closePopover(d.action.startsWith('add-'))
    if(d.action==='motion'){
      motion.setPreference(d.motion)
      const message=toast('애니메이션 · 조명 '+(d.motion==='auto'?'자동 · ':'')+motion.status())
      motion.preview(message)
    }
    else if(d.action.startsWith('add-')) requestAdd(d.action.slice(4))
    else {if(!t.closest('#popover'))pendingSource=null;actions[d.action]?.()}
    return
  }
  if(d.add){requestAdd(d.add);return}
  if(d.page){selectPage(d.page);return}
  if(d.closeTab){closeTab(d.closeTab);return}
  if(d.removePage){removePage(d.removePage);return}
  if(d.edge){chooseEdge(d.edge,event.shiftKey);return}
  if(d.arrow){const edges=pickedEdges();if(edges.length)commit(()=>edges.forEach(edge=>{edge.arrow=d.arrow}));return}
  if(d.card){
    const node=getNode(d.card)
    if(node)commit(()=>{node.cardOnly=!node.cardOnly})
    return
  }
  if(d.copyUrl){
    const node=getNode(d.copyUrl)
    if(!node)return
    const fallback=()=>{
      openDialog('주소 복사','<input id="copy-address" class="inspect-input" readonly aria-label="링크 주소"><p>Ctrl+C 또는 ⌘C로 복사하세요.</p>')
      $('#copy-address').value=node.url;$('#copy-address').select()
    }
    if(navigator.clipboard?.writeText)navigator.clipboard.writeText(node.url).then(()=>toast('주소를 복사했어요.'),fallback)
    else fallback()
    return
  }
  if(d.expand){showAttachment(getNode(d.expand));return}
  if(d.replace){const node=getNode(d.replace);if(node)requestAdd(node.type,node.id);return}
  if(d.taskAdd){addTask(getNode(d.taskAdd));return}
  if(d.taskRemove){const node=getNode(t.closest('.node').dataset.node);commit(()=>{node.tasks=node.tasks.filter(task=>task.id!==d.taskRemove)});return}
  if(t.id==='add-page')pageAdd()
  if(t.id==='drive')driveDialog()
  if(t.id==='help')help()
  if(t.id==='snap')actions.snap()
})
$('#tabs').addEventListener('dblclick',e=>{
  const id=e.target.closest('[data-page]')?.dataset.page
  if(id)renamePage(id)
})
$('#minimap').addEventListener('click',event=>{
  stopWheelZoom()
  const svg=$('#minimap svg')
  const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse())
  pan={x:canvas.clientWidth/2-point.x*zoom,y:canvas.clientHeight/2-point.y*zoom}
  applyView()
})
function addTask(node,after) {
  if(!node)return
  const id=uid()
  const index=after?node.tasks.findIndex(task=>task.id===after)+1:node.tasks.length
  commit(()=>node.tasks.splice(index,0,{id,text:'',done:false}))
  $('[data-task-text="'+id+'"]')?.focus()
}
function changeField(el) {
  const node=getNode(el.dataset.id??el.closest('.node')?.dataset.node)
  const key=el.dataset.field
  const task=el.dataset.taskText&&node?.tasks.find(t=>t.id===el.dataset.taskText)
  if(!node||(!key&&!task))return
  if(!edit)edit=state()
  if(el.matches('.rich')){
    readRich(el,task||node,node.bold)
    if(task){
      el.closest('.check-editor').dataset.value=task.text
      el.closest('.check-row').querySelector('[data-task-check]').setAttribute('aria-label',task.text||'항목 완료')
    }
  }else{
    node[key]=el.value
    if(key==='title'){
      $$('[data-field="title"]').filter(input=>input!==el&&input.dataset.id===node.id).forEach(input=>{input.value=el.value})
      if($('#inspect-title-display')&&picked()?.id===node.id)$('#inspect-title-display').textContent=el.value||kinds[node.type].label
    }
  }
  const article=$('[data-node="'+node.id+'"]')
  if(article)article.nodeSignature=JSON.stringify(node)
  persist()
}
document.addEventListener('input',e=>{
  if(e.target.matches('[data-field],[data-task-text]'))changeField(e.target)
})
document.addEventListener('focusout',e=>{
  if(e.target.matches('[data-field],[data-task-text]'))finishEdit()
})
document.addEventListener('change',e=>{
  const el=e.target
  const node=picked()
  if(el.id==='font')setFormat('font',el.value)
  if(el.id==='font-size')setFormat('size',el.valueAsNumber?clamp(el.valueAsNumber,9,44):node?.size??13)
  if(node&&['node-width','node-height'].includes(el.id)){
    const key=el.id==='node-width'?'w':'h'
    commit(()=>{node[key]=Number.isFinite(el.valueAsNumber)?clamp(el.valueAsNumber,key==='w'?160:89,key==='w'?1600:1400):node[key]})
  }
  if(el.dataset.taskCheck){
    const n=getNode(el.closest('.node')?.dataset.node), task=n?.tasks.find(t=>t.id===el.dataset.taskCheck)
    if(task)commit(()=>{task.done=el.checked})
  }
})

async function fileProps(file,type) {
  if(file.size>12*1024*1024)throw new Error('첨부당 12 MB 이하의 파일을 선택해 주세요.')
  const title=file.name.replace(/\.[^.]+$/,'')
  if(type==='image'){
    if(!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type))throw new Error('PNG, JPG, WebP, GIF 또는 AVIF 이미지를 선택해 주세요.')
    return {title,asset:await dataURL(file),assetName:file.name}
  }
  if(/\.pdf$/i.test(file.name)||file.type==='application/pdf')return {title,asset:await dataURL(new Blob([file],{type:'application/pdf'})),assetName:file.name,docText:undefined}
  if(/\.(txt|md)$/i.test(file.name)||file.type==='text/plain')return {title,docText:await file.text(),asset:'',assetName:file.name}
  throw new Error('PDF, TXT, Markdown 파일을 첨부하세요. Google 문서는 링크를 붙여넣을 수 있어요.')
}
for(const id of ['image','doc'])$(`#${id}-file`).addEventListener('change',async e=>{
  const file=e.target.files[0], info=pendingAttachment
  e.target.value='';pendingAttachment=null
  if(!file||!info)return
  try{
    const props=await fileProps(file,info.type)
    if(info.pageId!==pageId){toast('첨부를 시작한 페이지로 돌아가 다시 추가해 주세요.');return}
    if(info.replace&&getNode(info.replace))props.title=getNode(info.replace).title
    addNode(info.type,props,info.replace,info.origin)
  }catch(error){toast(error.message)}
})
$('#import-file').addEventListener('change',async e=>{
  const file=e.target.files[0]
  e.target.value=''
  if(!file)return
  try{
    const imported=normalize(JSON.parse(await file.text()))
    openDialog('프로젝트 가져오기',`<p>페이지 ${imported.pages.length}개를 불러옵니다. 현재 보드를 먼저 백업하고 전체 프로젝트를 교체합니다.</p><div class="dialog-actions"><button class="soft" data-action="export">현재 프로젝트 내보내기</button><button class="primary" id="apply-import">가져오기</button></div>`)
    $('#apply-import').onclick=e=>replaceBoard(imported,'import',e.currentTarget)
  }catch(error){toast(error instanceof SyntaxError?'JSON 프로젝트 파일을 읽지 못했습니다.':error.message)}
})
canvas.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes('text/uri-list')||(!isField(e.target)&&e.dataTransfer.types.includes('text/plain'))){e.preventDefault();e.dataTransfer.dropEffect='copy'}})
canvas.addEventListener('drop',async e=>{
  if(!e.dataTransfer.files.length){
    if(isField(e.target)&&!e.dataTransfer.types.includes('text/uri-list'))return
    e.preventDefault()
    const value=pastedLinks(e.dataTransfer)
    if(parseLinks(value).rows.length)linkDialog(null,null,value,worldPoint(e.clientX,e.clientY))
    return
  }
  e.preventDefault()
  const original=pageId
  for(const file of e.dataTransfer.files){
    const type=file.type.startsWith('image/')?'image':'doc'
    try{
      const props=await fileProps(file,type)
      if(original!==pageId)break
      addNode(type,props)
    }catch(error){toast(error.message)}
  }
})
document.addEventListener('paste',e=>{
  if(phone.matches)return
  if(homeOpen||isField(e.target)||dialog.open)return
  const url=pastedLinks(e.clipboardData)
  if(parseLinks(url).rows.length){e.preventDefault();linkDialog(null,null,url)}
})
canvas.addEventListener('wheel',e=>{
  if(e.target.closest('.node-body')&&!e.ctrlKey&&!e.metaKey)return
  e.preventDefault()
  if(pointer)return
  if(e.ctrlKey||e.metaKey)queueWheelZoom(e)
  else{
    stopWheelZoom()
    pan={x:pan.x-e.deltaX,y:pan.y-e.deltaY}
    applyView(false)
  }
},{passive:false})

const snapScreenDistance=8
const snapPoints=[0,.5,1]
function snapAxis(axis,moving,targets,delta) {
  const size=axis==='x'?'w':'h', limit=snapScreenDistance/zoom
  let best
  for(const n of moving)for(const other of targets)for(const fraction of snapPoints){
    const fixed=other[axis]+other[size]*fraction
    const difference=fixed-(n[axis]+n[size]*fraction+delta)
    if(Math.abs(difference)<=limit&&(!best||Math.abs(difference)<Math.abs(best.delta)))best={delta:difference,at:fixed}
  }
  return best
}
function snapResizeAxis(axis,node,targets,desired,min,max) {
  const size=axis==='x'?'w':'h'
  const origin=node[axis], limit=snapScreenDistance/zoom
  let best
  for(const other of targets)for(const fraction of snapPoints){
    const at=other[axis]+other[size]*fraction
    const dimension=at-origin
    const distance=Math.abs(dimension-desired)
    if(dimension>=min&&dimension<=max&&distance<=limit&&(!best||distance<best.distance)){
      best={at,dimension,distance}
    }
  }
  return best
}
// Cache only the paths affected by this gesture. Keep the other SVG nodes
// (including arrow markers) intact even on densely connected pages.
function bindMovingWires(nodes){
  const moving=new Set(nodes.map(n=>n.id)),wires=[]
  const byId=new Map(activePage().nodes.map(n=>[n.id,n]))
  const elements=new Map($$('#wires [data-edge-line]').map(el=>[el.dataset.edgeLine,el]))
  for(const edge of activePage().edges){
    if(!moving.has(edge.from)&&!moving.has(edge.to))continue
    const line=elements.get(edge.id),gradient=document.getElementById('g-'+edge.id)
    const from=byId.get(edge.from),to=byId.get(edge.to)
    if(line&&gradient&&from&&to)wires.push({line,gradient,from,to,edge})
  }
  return (dx=0,dy=0,resize=false)=>{
    function port(n,side){
      const p=endpoint(n,side)
      if(moving.has(n.id)){
        p.x+=resize?(side==='out'?dx:0):dx
        p.y+=resize?dy*portOffset(n)/n.h:dy
      }
      return p
    }
    for(const {line,gradient,from,to,edge} of wires){
      const a=port(from,edge.fromSide),b=port(to,edge.toSide),d=curve(a,b)
      line.setAttribute('d',d)
      line.nextElementSibling.setAttribute('d',d)
      gradient.setAttribute('x1',a.x);gradient.setAttribute('y1',a.y)
      gradient.setAttribute('x2',b.x);gradient.setAttribute('y2',b.y)
    }
  }
}
function paintDrag(nodes,gx,gy,now) {
  if(pointer?.moved)motion.sample(pointer,nodes[0],now,zoom,gx,gy)
  for(const node of nodes) {
    const el=$('[data-node="'+node.id+'"]')
    if(!el)continue
    if(pointer?.moved){
      if(pointer.type==='drag')el.classList.add('moving')
      if(pointer.type==='resize'){
        el.classList.add('resizing')
        el.dataset.dimensions=Math.round(node.w)+' × '+Math.round(node.h)
      }
      el.classList.toggle('snapped',!!(gx||gy))
    }
    Object.assign(el.style,{left:node.x+'px',top:node.y+'px',width:node.w+'px',height:node.h+'px'})
  }
  $('#guides').innerHTML=(gx?`<div class="guide vertical" style="left:${gx.at}px"></div>`:'')+(gy?`<div class="guide horizontal" style="top:${gy.at}px"></div>`:'')
  if(pointer){
    pointer.wireFrame??=bindMovingWires(nodes)
    pointer.wireFrame()
    const drag=pointer
    if(!drag.mapFrame)drag.mapFrame=requestAnimationFrame(()=>{
      drag.mapFrame=null
      if(pointer===drag)drawMinimap()
    })
  }else{renderWires();drawMinimap()}
}
canvas.addEventListener('pointerdown',e=>{
  if(pointer||![0,1].includes(e.button)||e.target.closest('.canvas-top,.zoom,.minimap,.empty,.focus-toggle'))return
  motion.reset()
  if(pendingSource)closePopover()
  stopWheelZoom()
  const nodeEl=e.target.closest('.node'), id=nodeEl?.dataset.node
  const port=e.target.closest('[data-port]'), resize=e.target.closest('[data-resize]')
  const panning=e.button===1||space||mode==='hand'||(e.pointerType==='touch'&&!nodeEl&&!e.target.closest('[data-edge]'))
  if(!panning&&e.target.closest('[data-edge]'))return
  if(panning){
    pointer={type:'pan',pan:{...pan}}
  }else if(port||resize){
    e.preventDefault()
    finishEdit()
    if(!selected.has(id))chooseNode(id)
    if(port)motion.pulse(id,port.dataset.port)
    pointer=port?{type:'wire',id,sources:mark(),side:port.dataset.port,end:worldPoint(e.clientX,e.clientY)}:{type:'resize',id,original:{...getNode(id)},before:state()}
  }else if(id){
    const inControl=(isField(e.target)&&!e.target.matches('.node-title:not(:focus)'))||!!e.target.closest('button')
    if(inControl||!e.target.closest('.node-head')){
      if(!selected.has(id)||e.shiftKey)chooseNode(id,e.shiftKey)
      return
    }
    finishEdit()
    if(!e.shiftKey&&!selected.has(id))chooseNode(id)
    const startingNodes=selected.has(id)?mark().map(getNode).filter(Boolean):[getNode(id)]
    pointer={
      type:'drag',id,shiftClick:e.shiftKey,altStart:e.altKey,
      title:e.target.matches('.node-title')?e.target:null,
      orig:startingNodes.map(n=>({...n})),before:state(),
    }
  }else{
    closePopover();pendingSource=null
    finishEdit()
    pointer={type:'marquee',baseNodes:e.shiftKey?new Set(selected):new Set(),baseEdges:e.shiftKey?new Set(selectedEdges):new Set()}
  }
  e.preventDefault()
  if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
  Object.assign(pointer,{time:e.timeStamp,x:e.clientX,y:e.clientY,pointerId:e.pointerId})
  canvas.setPointerCapture(e.pointerId)
})
function marqueeBounds(start,event) {
  const canvasRect=canvas.getBoundingClientRect()
  const left=Math.min(start.x,event.clientX)-canvasRect.left
  const top=Math.min(start.y,event.clientY)-canvasRect.top
  return {left,top,width:Math.abs(event.clientX-start.x),height:Math.abs(event.clientY-start.y)}
}
const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
function curveTouches(points,hit,tolerance,depth=0) {
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y)
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys)
  if(right<hit.left||left>hit.right||bottom<hit.top||top>hit.bottom)return false
  if(left>=hit.left&&right<=hit.right&&top>=hit.top&&bottom<=hit.bottom)return true
  if(depth===13||Math.max(right-left,bottom-top)<=tolerance)return true
  const [a,b,c,d]=points
  const ab=midpoint(a,b),bc=midpoint(b,c),cd=midpoint(c,d)
  const leftControl=midpoint(ab,bc),rightControl=midpoint(bc,cd),middle=midpoint(leftControl,rightControl)
  return curveTouches([a,ab,leftControl,middle],hit,tolerance,depth+1)||
    curveTouches([middle,rightControl,cd,d],hit,tolerance,depth+1)
}
function marqueeSelection(rect,start) {
  const hit={
    left:(rect.left-pan.x)/zoom,right:(rect.left+rect.width-pan.x)/zoom,
    top:(rect.top-pan.y)/zoom,bottom:(rect.top+rect.height-pan.y)/zoom,
  }
  const nodes=new Set(start.baseNodes),edges=new Set(start.baseEdges)
  const page=activePage(), byId=new Map(page.nodes.map(node=>[node.id,node]))
  for(const node of page.nodes){
    if(node.x<=hit.right&&node.x+node.w>=hit.left&&node.y<=hit.bottom&&node.y+node.h>=hit.top)nodes.add(node.id)
  }
  for(const edge of page.edges){
    if(edges.has(edge.id))continue
    const a=endpoint(byId.get(edge.from),edge.fromSide), b=endpoint(byId.get(edge.to),edge.toSide)
    if(curveTouches(curvePoints(a,b),hit,1/zoom))edges.add(edge.id)
  }
  return {nodes,edges}
}
canvas.addEventListener('pointermove',e=>{
  if(!pointer||pointer.pointerId!==e.pointerId)return
  const screenX=e.clientX-pointer.x,screenY=e.clientY-pointer.y
  if(Math.hypot(screenX,screenY)>2)pointer.moved=true
  if(!e.shiftKey)pointer.axis=null
  else if(pointer.moved&&!pointer.axis)pointer.axis=Math.abs(screenX)>=Math.abs(screenY)?'x':'y'
  const dx=pointer.axis==='y'?0:screenX/zoom
  const dy=pointer.axis==='x'?0:screenY/zoom
  if(pointer.type==='marquee'){
    if(!pointer.moved)return
    const rect=marqueeBounds(pointer,e)
    Object.assign(selectionBox.style,Object.fromEntries(Object.entries(rect).map(([key,value])=>[key,`${value}px`])))
    selectionBox.hidden=false
    const preview=marqueeSelection(rect,pointer)
    paintSelection(preview.nodes)
    for(const line of $('#wires').querySelectorAll('[data-edge-line]'))line.classList.toggle('selected',preview.edges.has(line.dataset.edgeLine))
  }else if(pointer.type==='pan'){
    pan={x:pointer.pan.x+screenX,y:pointer.pan.y+screenY}
    applyView(false)
  }else if(pointer.type==='wire'){
    pointer.end=worldPoint(e.clientX,e.clientY)
    const over=document.elementFromPoint(e.clientX,e.clientY), nodeEl=over?.closest('.node'), target=getNode(nodeEl?.dataset.node)
    const port=over?.closest('[data-port]')
    pointer.target=target&&(target.id!==pointer.id||pointer.sources.length>1)?{id:target.id,side:port?.dataset.port??(pointer.end.x<target.x+target.w/2?'in':'out')}:null
    pointer.invalid=!!target&&!pointer.target
    const hot=pointer.target?nodeEl.querySelector('.port.'+pointer.target.side):null
    if(pointer.hot!==hot){
      pointer.hot?.classList.remove('hot')
      pointer.hot?.closest('.node')?.classList.remove('drop-target')
      hot?.classList.add('hot')
      hot?.closest('.node')?.classList.add('drop-target')
      pointer.hot=hot
    }
    renderWirePreview()
  }else if(pointer.type==='resize'){
    if(!pointer.moved)return
    const node=getNode(pointer.id), start=pointer.original
    const width=start.w+dx, height=start.h+dy
    const magnetic=snap&&!e.altKey
    const targets=magnetic?activePage().nodes.filter(other=>other.id!==node.id):[]
    const gx=magnetic&&dx?snapResizeAxis('x',start,targets,width,160,1600):null
    const gy=magnetic&&dy?snapResizeAxis('y',start,targets,height,89,1400):null
    node.w=dx?gx?.dimension??Math.round(clamp(width,160,1600)):start.w
    node.h=dy?gy?.dimension??Math.round(clamp(height,89,1400)):start.h
    paintDrag([node],gx,gy,e.timeStamp)
  }else if(pointer.type==='drag'){
    if(!pointer.moved)return
    if(!pointer.started){
      pointer.started=true
      if(pointer.altStart||e.altKey){
        pointer.clones=cloneNodes(pointer.orig,0,true)
        selected=pointer.clones
        selectedEdges.clear()
        pointer.orig=mark().map(getNode).map(node=>({...node}))
        renderNodes()
        renderSelection()
      }else if(!selected.has(pointer.id))chooseNode(pointer.id)
    }
    const targets=activePage().nodes.filter(n=>!selected.has(n.id))
    const magnetic=snap&&!e.altKey
    const gx=magnetic&&pointer.axis!=='y'?snapAxis('x',pointer.orig,targets,dx):null
    const gy=magnetic&&pointer.axis!=='x'?snapAxis('y',pointer.orig,targets,dy):null
    const moving=pointer.orig.map(start=>{
      const n=getNode(start.id)
      n.x=start.x+dx+(gx?.delta??0)
      n.y=start.y+dy+(gy?.delta??0)
      return n
    })
    paintDrag(moving,gx,gy,e.timeStamp)
  }
})
function finishPointer(e,cancelled=false) {
  if(!pointer||pointer.pointerId!==e.pointerId)return
  const p=pointer
  pointer=null
  if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId)
  if(p.type==='marquee'){
    selectionBox.hidden=true
    if(!cancelled){
      const result=p.moved?marqueeSelection(marqueeBounds(p,e),p):{nodes:p.baseNodes,edges:p.baseEdges}
      selected=result.nodes
      selectedEdges=result.edges
    }
    renderSelection()
    return
  }
  if(p.type==='wire'){
    motion.aim(null)
    p.hot?.classList.remove('hot')
    const over=cancelled?null:document.elementFromPoint(e.clientX,e.clientY)
    const landing=over?.closest('#canvas')&&!over.closest('.canvas-top,.zoom,.minimap,.focus-toggle')
    if(!cancelled&&p.moved&&landing&&p.target&&over.closest('.node')?.dataset.node===p.target.id){
      const result=wireConnections(p.sources,p.side,p.target.id,p.target.side)
      if(result.added.length){
        commit(()=>{
          activePage().edges.push(...result.added)
          selected.clear()
          selectedEdges=new Set(result.ids)
        })
        motion.connect(result.added,p.sources)
      }else{
        if(result.ids.length)chooseEdges(result.ids)
        motion.reject(p)
        toast('이미 연결된 포트예요.')
      }
    }else if(!cancelled&&p.moved&&landing&&!over.closest('.node')){
      pendingSource={id:p.id,sources:p.sources,side:p.side,end:p.end,...p.end}
      suppressCanvasClick=true
      setTimeout(()=>{suppressCanvasClick=false},80)
      openPopover({getBoundingClientRect:()=>({left:e.clientX,top:e.clientY,bottom:e.clientY})},menuContent(menus['노드']))
    }else if(p.moved)motion.reject(p)
  }
  for(const el of $$('.node.moving,.node.resizing')){
    el.classList.remove('moving','resizing','snapped')
    delete el.dataset.dimensions
  }
  if(p.before){
    if(!cancelled&&!p.moved){
      if(p.shiftClick)chooseNode(p.id,true)
      else p.title?.focus({preventScroll:true})
    }
    if(cancelled||!p.moved){
      if(p.clones){
        const page=activePage()
        page.nodes=page.nodes.filter(node=>!p.clones.has(node.id))
        page.edges=page.edges.filter(edge=>!p.clones.has(edge.from)&&!p.clones.has(edge.to))
        selected=new Set(p.before.selected)
        selectedEdges=new Set(p.before.edgeIds)
        render()
      }else if(p.type==='resize'){
        const node=getNode(p.id)
        if(node){node.w=p.original.w;node.h=p.original.h;paintDrag([node])}
      }else{
        const nodes=p.orig.map(start=>{const node=getNode(start.id);node.x=start.x;node.y=start.y;return node})
        paintDrag(nodes)
      }
    }else{
      // Preserve document frames and scroll positions after moving a node.
      const moved=p.type==='resize'?[getNode(p.id)]:p.orig.map(n=>getNode(n.id))
      for(const node of moved){
        const el=$('[data-node="'+node.id+'"]')
        if(el)el.nodeSignature=JSON.stringify(node)
      }
      pushHistory(p.before);persist();render()
      motion.finishMove(moved,p,e.timeStamp,zoom,bindMovingWires(moved))
    }
  }
  $('#guides').replaceChildren()
  $$('.drop-target').forEach(el=>el.classList.remove('drop-target'))
  if(p.type==='wire')renderWires()
}
canvas.addEventListener('pointerup',e=>finishPointer(e))
canvas.addEventListener('pointercancel',e=>finishPointer(e,true))
canvas.addEventListener('lostpointercapture',e=>finishPointer(e,true))
canvas.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('.wire-hit'))chooseEdge(e.target.dataset.edge,e.shiftKey)
})
document.addEventListener('keydown',e=>{
  if(phone.matches)return
  if(!project||dialog.open)return
  if(!pointer&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!isField(e.target)){
    e.preventDefault();searchBoard();return
  }
  if(homeOpen)return
  if(pointer&&['marquee','drag','resize','wire'].includes(pointer.type)){
    if(e.key==='Escape'){
      e.preventDefault()
      finishPointer(pointer,true)
    }
    return
  }
  const key=e.key.toLowerCase(), mod=e.ctrlKey||e.metaKey
  if(key==='escape'){
    if(focusView&&popover.hidden&&!pointer){
      e.preventDefault()
      toggleFocusView()
    }else{closePopover();pendingSource=null}
    return
  }
  if(mod&&key==='b'&&e.target.matches('.rich')){
    e.preventDefault()
    if(!e.repeat)toggleBold()
    return
  }
  if(e.target.matches('[data-task-text]')&&key==='enter'&&!e.shiftKey&&!e.altKey&&!mod&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault()
    if(!e.repeat)addTask(getNode(e.target.closest('.node')?.dataset.node),e.target.dataset.taskText)
    return
  }
  if(isField(e.target))return
  if(key==='f'&&e.shiftKey&&!mod&&!e.altKey&&!e.repeat){
    e.preventDefault()
    toggleFocusView()
    return
  }
  if(key===' '&&!(e.target instanceof HTMLButtonElement)){space=true;e.preventDefault();return}
  if(mod){
    const action=key==='z'?(e.shiftKey?'redo':'undo'):key==='y'?'redo':key==='d'?'duplicate':key==='s'?(connection?'sync':'export'):null
    if(action){e.preventDefault();if(action==='sync')sync();else actions[action]()}
    return
  }
  if(e.altKey||e.repeat)return
  const action={delete:'remove',backspace:'remove',v:'select',h:'hand',f:'fit','+':'zoom-in','-':'zoom-out'}[key]
  if(action){e.preventDefault();actions[action]();return}
  const kind=Object.keys(kinds).find(type=>kinds[type].key.toLowerCase()===key)
  if(kind){e.preventDefault();requestAdd(kind)}
})
window.addEventListener('keyup',e=>{if(e.key===' ')space=false})
window.addEventListener('blur',()=>{space=false})

function readCard(n){
  const body=taskKind(n)?n.tasks.map(t=>`<div>${t.done?'☑':'☐'} ${richText(t,n.bold)}</div>`).join(''):
    n.type==='image'&&n.asset?`<img loading="lazy" src="${attr(n.asset)}" alt="${attr(n.assetName)}">`:
    n.type==='doc'&&n.asset?`<a href="${attr(n.asset)}" download="${attr(n.assetName)}">PDF 내려받기</a>`:
    n.type==='link'&&n.url?originalLink(n,html(n.linkName||'원본 열기')):n.type==='doc'?html(n.docText):richText(n,n.bold)
  return `<strong>${html(n.title)}</strong><div class="rich" style="text-align:${textAlignment(n)};font-weight:${n.bold?700:400};font-style:${n.italic?'italic':'normal'}">${body}</div>`
}
function showReader(snapshot,caption){
    openDialog('프로젝트 파일 보기',`<div class="reader">
      <small>읽기 전용 · ${html(caption)}</small>
      <select aria-label="페이지 선택">${snapshot.pages.map((p,i)=>`<option value="${i}">${html(p.name)}</option>`).join('')}</select>
      <input type="search" placeholder="이 페이지에서 검색" aria-label="이 페이지에서 검색">
      <div class="read-cards"></div></div>`)
    const pages=$('.reader select'),query=$('.reader input'),list=$('.read-cards')
    function refresh(){
      const q=query.value.toLowerCase().trim()
      list.innerHTML=snapshot.pages[pages.value].nodes.filter(n=>[n.title,n.text,n.docText,n.linkName,n.url,n.assetName,...n.tasks.map(t=>t.text)].some(t=>t?.toLowerCase().includes(q))).map(n=>{
        return `<article style="border-color:${nodeColour(n)[1]}">${readCard(n)}</article>`
      }).join('')||'<p>표시할 노드가 없어요.</p>'
      list.scrollTop=0
    }
    pages.onchange=()=>{query.value='';refresh()}
    query.oninput=refresh
    refresh()
}
async function init() {
  $('#menus').innerHTML=Object.keys(menus).map(name=>`<button data-menu="${name}">${name}</button>`).join('')
  $('.home-add').insertAdjacentHTML('afterbegin',icon('plus'))
  $('#add-page').innerHTML=icon('plus')
  $('#show-links').innerHTML=icon('link')+' 링크 모아보기'
  $('#help').innerHTML=icon('help')+' 사용법'
  $('#add-nodes').innerHTML=Object.entries(kinds).map(([type,kind])=>`<button class="add-item" data-add="${type}"><span class="node-tile" style="${colourStyle(kind.colour)}">${icon(kind.icon)}</span><span>${kind.label}</span><span class="shortcut">${kind.key}</span></button>`).join('')
  try {
    const saved=await get('project')
    const binding=await get('binding')
    if(saved){project=normalize(saved);lastSaved=project.updated}
    if(binding){
      ;({connection,lastRemote,pendingSave,uploadingRevision,needsChoice=false}=binding)
      if(connection?.type==='folder')connection.backupScope??=uid()
      pendingSave=project?.revision&&project.revision!==lastRemote?project.revision:null
      if(connection?.type==='google'&&!backendReady(connection))syncProblem='Google Drive에 다시 로그인해 주세요.'
    }
  }catch(error){localError=error.message}
  if(!project){project=await initialProject($('#starter-image')?.content);if(!phone.matches)updateLocal()}
  pageId=project.pages[0].id
  if(activePage().nodes.some(n=>n.id==='hub'))selected=new Set(['hub'])
  setHome(true)
  setFocusView(false)
  render()
  layoutInitialized=true
  let unmount
  function adapt(){
    if(phone.matches){
      if(dialog.open)dialog.close()
      closePopover()
      $('#app').hidden=true
      unmount=mountViewer(project,{bounds,wireMarkup,readCard,html,nodeColour,motion})
    }else{
      unmount?.()
      $('#app').hidden=false
      if(!homeOpen)fit()
      dailyBackup()
      if(connection)sync()
    }
  }
  phone.addEventListener('change',adapt)
  adapt()
  setInterval(()=>{if(document.visibilityState==='visible')dailyBackup()},60000)
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')dailyBackup()})
  setInterval(()=>{if(document.visibilityState==='visible'&&connection)sync()},15000)
  window.addEventListener('focus',()=>{if(connection)sync()})
  window.addEventListener('online',()=>{renderSave();if(connection)sync()})
  window.addEventListener('offline',renderSave)
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&connection)sync()})
  new ResizeObserver(()=>{
    if(!layoutInitialized||homeOpen)return
    applyView()
  }).observe(canvas)
}
init().then(()=>{
  if(!$('#starter-image')&&['https:','http:'].includes(location.protocol)&&'serviceWorker' in navigator){
    navigator.serviceWorker.register('./offline.js',{updateViaCache:'none'}).catch(error=>console.warn('Nodeleaf offline cache unavailable',error))
  }
}).catch(error=>{toast(error.message);console.error(error)})
