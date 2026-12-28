export const textAlignments={left:'왼쪽',center:'가운데',right:'오른쪽'}
export const textAlignment=node=>node.textAlign??(node.type==='chapter'?'center':'left')
export const colours = [
  ['라벤더','#a588f2','#7954ca','#eee6ff','#dbcaf7','#5a4093'],
  ['스카이','#86adf6','#4778c3','#e8f0ff','#ccddfa','#345988'],
  ['민트','#6bcdb0','#30896f','#e1f7ef','#bce8d9','#266653'],
  ['피치','#f6af88','#b26844','#fff0e5','#f7d8c7','#884b32'],
  ['로즈','#ec9cbb','#ae5175','#fceaf2','#f5cfe0','#853d60'],
  ['레몬','#e5c45e','#927119','#fff8db','#eddfaa','#725812'],
  ['터쿼이즈','#61c5ce','#2e828f','#e4f8fa','#bce8eb','#266374'],
  ['코럴','#ef8d8b','#b24e54','#feecee','#f7ccd0','#8b3c45'],
  ['인디고','#848ce8','#544faa','#ecebff','#d6d4f7','#414087'],
  ['슬레이트','#9ca8bd','#56677f','#eef2f7','#d7deea','#435069'],
]
export const vividColours = [
  ['라벤더','#9052e3','#783bc5','#e5d5fc','#b895f1','#4d218b'],
  ['스카이','#2585e4','#1267be','#cde7ff','#87bff8','#10477f'],
  ['민트','#16a461','#087e48','#c6f2d9','#77d9a3','#0b5835'],
  ['피치','#ed791e','#ba5208','#ffdec1','#f5ac6c','#823704'],
  ['로즈','#dd4095','#b52677','#ffd2eb','#ef90c6','#811654'],
  ['레몬','#d9a000','#916800','#ffed9e','#ebc740','#654900'],
  ['터쿼이즈','#00a4b6','#037481','#bdf1f4','#66d0db','#064c59'],
  ['코럴','#ec4944','#c12c27','#ffd5cd','#ff9386','#8c201e'],
  ['인디고','#5254d9','#4143b5','#d7dbff','#9ca1f8','#2d3085'],
  ['슬레이트','#68778f','#4c5a74','#dce2ed','#a3b1c3','#2f3c54'],
]
export const kinds = {
  chapter:{label:'챕터',icon:'flag',colour:8,key:'G'},
  memo:{label:'메모',icon:'note',colour:0,key:'N'},
  todo:{label:'할 일',icon:'square',colour:1,key:'T'},
  check:{label:'체크리스트',icon:'list',colour:2,key:'C'},
  image:{label:'이미지',icon:'image',colour:4,key:'I'},
  link:{label:'링크',icon:'link',colour:3,key:'L'},
  doc:{label:'문서',icon:'file',colour:8,key:'D'},
}
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(36)).join('-')
export const fonts = ['Pretendard','Arial','Georgia','Courier New','sans-serif']
export function makeNode(type, x, y, colour, props={}) {
  const chapter=type==='chapter'
  return {id:uid(),type,x,y,w:chapter?340:220,h:chapter?114:['image','doc'].includes(type)?190:type==='check'?167:123,colour,title:kinds[type].label,text:'',tasks:[],font:'Pretendard',size:chapter?36:13,bold:chapter,italic:false,...props}
}
const task = (text,done=false) => ({id:uid(),text,done})
export const blankPage = name => ({id:uid(),name,nodes:[],edges:[]})
export async function initialProject(starterImage='') {
  const page=blankPage('프로젝트 보드')
  const photo = starterImage || await fetch('assets/morning-ridges.jpg').then(r=>r.ok?r.blob():null).then(blob=>blob?dataURL(blob):'').catch(()=> '')
  page.nodes=[
    makeNode('memo',318,242,0,{id:'hub',w:246,h:145,title:'새 프로젝트 기획',text:'흩어진 아이디어를 한 곳에 모으고\n다음에 할 일을 정리하는 보드.',size:15,bold:true}),
    makeNode('memo',45,110,1,{id:'idea',title:'아이디어',text:'첫인상은 가볍고 차분하게.\n메모와 레퍼런스를 연결해 보기.'}),
    makeNode('todo',45,337,3,{id:'todo',title:'이번 주 할 일',tasks:[task('프로젝트 목표 한 줄로 적기'),task('무드보드 만들기')],h:127}),
    makeNode('check',623,86,2,{id:'check',title:'시작 전 체크리스트',tasks:[task('작업 범위 정하기',true),task('레퍼런스 모으기'),task('첫 시안 정리하기')],h:156}),
    makeNode('image',623,294,4,{id:'photo',title:'비주얼 레퍼런스',asset:photo,assetName:'morning-ridges.jpg',h:190}),
    makeNode('link',322,463,8,{id:'drive-link',title:'워크스페이스 링크',url:'https://drive.google.com/drive/my-drive',linkName:'Google Drive',w:236,h:114}),
  ]
  page.edges=[['idea','hub','end'],['todo','hub','none'],['hub','check','end'],['hub','photo','none'],['hub','drive-link','none']].map(([from,to,arrow])=>({id:uid(),from,to,arrow,fromSide:from==='hub'&&to==='drive-link'?'in':'out',toSide:to==='drive-link'?'in':'in'}))
  const pages=[page,blankPage('아이디어 스케치')]
  return {id:uid(),name:'Nodeleaf',version:1,updated:Date.now(),lastColour:0,pages}
}
export function dataURL(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
export function safeURL(value) {
  try {const url=new URL(value); return ['http:','https:'].includes(url.protocol)?url.href:''} catch {return ''}
}
export const safeAsset = value => typeof value==='string'&&/^data:(?:image\/(?:png|jpeg|webp|gif|avif)|application\/pdf);base64,[a-z0-9+/=]+$/i.test(value)?value:''
const number = (value,min,max,fallback) => Number.isFinite(Number(value))?Math.max(min,Math.min(max,Number(value))):fallback
export function normalize(data) {
  if(data?.version!==1||!Array.isArray(data.pages)||!data.pages.length) throw new Error('Nodeleaf 프로젝트 파일을 선택해 주세요.')
  const text=(value, fallback='')=> typeof value==='string'?value:fallback
  const id=(value)=>/^[\w-]{1,110}$/.test(value??'')?value:uid()
  function formatting(item){
    const result={}
    for(const key of ['weightRanges','inkRanges','markRanges']){
      if(!Array.isArray(item[key]))continue
      let end=0
      const ranges=[]
      for(const pair of item[key]){
        if(!Array.isArray(pair))continue
        const [a,b,index]=pair
        if(!Number.isInteger(a)||!Number.isInteger(b)||a<end||a>=b||b>text(item.text).length)continue
        if(key==='weightRanges')ranges.push([a,b])
        else if(Number.isInteger(index)&&index>=1&&index<=7)ranges.push([a,b,index])
        else continue
        end=b
      }
      result[key]=ranges
    }
    return result
  }
  const pages=data.pages.map(raw=>{
    const seen=new Set()
    const nodes=(Array.isArray(raw.nodes)?raw.nodes:[]).filter(n=>n&&Object.hasOwn(kinds,n.type)).map(n=>{
      const nodeId=id(n.id), node=makeNode(n.type,number(n.x,-100000,100000,0),number(n.y,-100000,100000,0),Math.round(number(n.colour,0,9,0)),{
        ...(n.vivid===true?{vivid:true}:{}),id:seen.has(nodeId)?uid():nodeId,w:number(n.w,160,1600,n.type==='chapter'?340:220),h:number(n.h,89,1400,n.type==='chapter'?114:125),
        title:text(n.title,kinds[n.type].label),text:text(n.text),...formatting(n),asset:safeAsset(n.asset),assetName:text(n.assetName),docText:text(n.docText),url:safeURL(n.url),linkName:text(n.linkName),...(n.cardOnly===true?{cardOnly:true}:{}),
        tasks:(Array.isArray(n.tasks)?n.tasks:[]).filter(Boolean).map(t=>({id:id(t.id),text:text(t.text),...formatting(t),done:!!t.done})),
        ...(typeof n.textAlign==='string'&&Object.hasOwn(textAlignments,n.textAlign)?{textAlign:n.textAlign}:{}),
        font:fonts.includes(n.font)?n.font:fonts[0],size:number(n.size,9,44,n.type==='chapter'?36:13),bold:n.bold===undefined?n.type==='chapter':!!n.bold,italic:!!n.italic,
      })
      seen.add(node.id)
      return node
    })
    const edges=(Array.isArray(raw.edges)?raw.edges:[]).filter(e=>e&&e.from!==e.to&&seen.has(e.from)&&seen.has(e.to)).map(e=>({id:id(e.id),from:e.from,to:e.to,arrow:['start','end','both'].includes(e.arrow)?e.arrow:'none',fromSide:e.fromSide==='in'?'in':'out',toSide:e.toSide==='out'?'out':'in'}))
    return {id:id(raw.id),name:text(raw.name,'새 페이지'),nodes,edges}
  })
  return {id:id(data.id),name:'Nodeleaf',version:1,...(data.lastVivid===true?{lastVivid:true}:{}),lastColour:Math.round(number(data.lastColour,0,9,0)),updated:number(data.updated,0,Number.MAX_SAFE_INTEGER,0),revision:text(data.revision),pages}
}
