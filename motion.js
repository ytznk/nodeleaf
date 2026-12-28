import {createLighting} from './light.js?v=21'
// Motion is transient. Keep the world coordinates, hit areas and undo snapshots authoritative.
export function createMotion({world,reduceMotion,endpoint,curve,curvePoints,getNode,nodeColour,getNodes}){
  const ns='http://www.w3.org/2000/svg'
  const layer=document.createElementNS(ns,'svg')
  layer.setAttribute('class','wires motion-layer')
  layer.setAttribute('aria-hidden','true')
  world.querySelector('#wires').after(layer)
  const lighting=createLighting({world,layer,svg,getNodes})
  let draftLight,flow
  function aim(point,colour){
    if(!point||!active()){
      draftLight?.remove()
      draftLight=null
      return
    }
    draftLight??=lighting.lamp(layer,colour,.94)
    draftLight.move(point,.84,colour)
  }
  const animations=new Set()
  // The legacy 'on' value still followed the system preference. Only an
  // explicit choice in the new controls opts into motion on reduced devices.
  let preference='auto',demo
  try{
    const saved=localStorage.getItem('nodeleaf-motion')
    if(saved==='always'||saved==='off')preference=saved
  }catch{}
  const active=()=>preference==='always'||(preference==='auto'&&!reduceMotion.matches)
  let stopSettle
  function settleNow(){stopSettle?.()}
  function reset(){
    settleNow()
    draftLight=null
    flow=null
    lighting.reset()
    layer.replaceChildren()
    for(const a of animations)a.cancel()
    animations.clear()
  }
  function configure(){
    demo?.remove()
    reset()
    world.classList.toggle('motion-on',active())
    document.documentElement.classList.toggle('effects',active())
  }
  configure()
  reduceMotion.addEventListener('change',()=>{if(preference==='auto')configure()})
  function setPreference(value){
    if(!['auto','always','off'].includes(value))return
    preference=value
    configure()
    try{localStorage.setItem('nodeleaf-motion',preference)}catch{}
  }
  function status(){
    return active()?'켜짐':preference==='auto'?'시스템에서 모션 줄임':'꺼짐'
  }
  // The preview shares the real wire renderer, with no dependence on board
  // contents, viewport scale, or which nodes happen to be visible.
  function preview(parent){
    if(!active())return
    const root=demo=svg(parent,'svg',{'aria-hidden':'true',viewBox:'0 0 216 44',width:216,height:44})
    root.style.display='block'
    const path=svg(root,'path',{d:'M12 31C100 31 116 13 204 13',stroke:'#bdaeff','stroke-width':2,fill:'none'})
    const group=svg(root,'g')
    const sample=createLighting({world:root,svg,getNodes:()=>[]})
    const beam=sample.comet(group,path,'#bc94ff','#58efd7',false)
    play(group,1350,t=>beam.draw(t))
    for(const [cx,cy,fill] of [[12,31,'#bc94ff'],[204,13,'#58efd7']]){
      svg(root,'circle',{cx,cy,r:4,fill,stroke:'white'})
    }
  }
  function animate(el,frames,duration){
    if(!active()||!el?.animate)return
    const a=el.animate(frames,{duration,easing:'linear'})
    animations.add(a)
    a.onfinish=a.oncancel=()=>animations.delete(a)
  }
  function svg(parent,name,attrs={}){
    const el=document.createElementNS(ns,name)
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
    parent.append(el)
    return el
  }
  function play(group,duration,draw){
    const start=performance.now()
    function frame(now){
      if(!group.isConnected)return
      const t=Math.max(0,Math.min(1,(now-start)/duration))
      draw(t)
      if(t<1)requestAnimationFrame(frame)
      else group.remove()
    }
    draw(0)
    requestAnimationFrame(frame)
  }
  // Smooth acceleration, including zero velocity and acceleration at the ends.
  const glide=t=>t*t*t*(10+t*(6*t-15))
  function ring(p,colour){
    const circle=svg(layer,'circle',{cx:p.x,cy:p.y,fill:'none',stroke:colour,'stroke-width':2.5})
    play(circle,380,t=>{
      circle.setAttribute('r',6+19*(1-(1-t)**3))
      circle.style.opacity=.9*(1-glide(t))
    })
  }
  const nodeEl=id=>world.querySelector('[data-node="'+id+'"]')
  function pulse(id,side){
    const n=getNode(id)
    if(!n||!active())return
    const pos=endpoint(n,side),colour=nodeColour(n)[1]
    ring(pos,colour)
    const burst=svg(layer,'g')
    const glow=lighting.lamp(burst,colour,1.2)
    play(burst,400,t=>glow.move(pos,.8*glide(Math.min(1,t*6))*(1-glide(t))))
    const easing='cubic-bezier(.37,0,.26,1)'
    animate(nodeEl(id)?.querySelector('.port.'+side),[
      {scale:'1',easing},{scale:'1.52',offset:.29,easing},{scale:'.93',offset:.62,easing},
      {scale:'1.025',offset:.84,easing},{scale:'1'}
    ],370)
  }
  // Measure the actual motion in screen px/ms, so snaps and constrained axes
  // do not inherit velocity from motion of the mouse alone.
  function sample(p,node,now,zoom,gx,gy){
    const resize=p.type==='resize'
    const pos=n=>resize?[n.w,n.h]:[n.x,n.y]
    const previous=p.sample??{pos:pos(resize?p.original:p.orig[0]),time:p.time,v:[0,0]}
    const dt=Math.max(1,now-previous.time)
    const at=pos(node),weight=1-Math.exp(-dt/38)
    const v=at.map((x,i)=>previous.v[i]*(1-weight)+weight*(x-previous.pos[i])*zoom/dt)
    p.sample={pos:at,time:now,v,snapped:[!!gx,!!gy]}
  }
  function finishMove(nodes,p,now,zoom,wireFrame){
    if(!active()||!p.sample||nodes.length>60)return
    const resize=p.type==='resize',sample=p.sample
    const decay=Math.exp(-Math.max(0,now-sample.time-12)/45)
    const [vx,vy]=sample.v.map((v,i)=>{
      if(p.axis&&p.axis!==['x','y'][i])return 0
      const limit=sample.snapped[i] ? .075 : resize ? .29 : .38
      return limit*Math.tanh(v*decay/limit)
    })
    if(Math.hypot(vx,vy)<.012)return
    const items=nodes.map(n=>[n,nodeEl(n.id)]).filter(([,el])=>el)
    const duration=resize?360:410,start=performance.now()
    let frame
    function stop(){
      cancelAnimationFrame(frame)
      for(const [,el] of items){
        el.style.removeProperty('transform')
        el.style.removeProperty('transform-origin')
      }
      wireFrame(0,0,resize)
      stopSettle=null
    }
    function tick(time){
      const t=Math.max(0,(time-start)/duration)
      if(t>=1){stop();return}
      // Damped spring with the measured release velocity as initial slope.
      const omega=10.4
      const s=duration/omega*Math.sin(omega*t)*Math.exp(-5.9*t)*(1-t*t)**2/zoom
      const dx=vx*s,dy=vy*s
      for(const [n,el] of items){
        if(resize)el.style.transformOrigin='top left'
        el.style.transform=resize?'scale('+(1+dx/n.w)+','+(1+dy/n.h)+')':'translate('+dx+'px,'+dy+'px)'
      }
      wireFrame(dx,dy,resize)
      frame=requestAnimationFrame(tick)
    }
    stopSettle=stop
    frame=requestAnimationFrame(tick)
  }
  // Concentric bands travel along the actual curve. All share one phase,
  // so hovering reveals a current already in motion, even on a short wire.
  function stopFlow(){
    const group=flow
    flow=null
    if(!group?.isConnected)return
    const opacity=getComputedStyle(group).opacity
    group.animate([{opacity},{opacity:0}],{duration:190,fill:'forwards'}).onfinish=()=>group.remove()
  }
  function startFlow(line,reverse){
    if(!active())return
    stopFlow()
    const period=Math.max(76,Math.min(248,line.getTotalLength()))
    const duration=1750+period*5
    const group=flow=svg(layer,'g',{class:'wire-flowing',fill:'none',stroke:'white','stroke-width':2.6})
    const d=line.getAttribute('d')
    const colour=line.previousElementSibling.getAttribute('stroke')
    svg(group,'path',{d,stroke:colour,'stroke-width':9,opacity:.12})
    for(let i=0;i<12;i++){
      const gap=period*(i+.5)/24
      svg(group,'path',{d,'stroke-dasharray':[0,gap,period-2*gap,gap].join(' '),opacity:.064*Math.sin(Math.PI*(i+.5)/12)})
    }
    group.animate([{strokeDashoffset:'0px'},{strokeDashoffset:(reverse?period:-period)+'px'}],
      {duration,delay:-(performance.now()%duration),iterations:Infinity})
    group.animate([{opacity:0},{opacity:1}],{duration:280,easing:'ease-out'})
  }
  // A bead travels along the actual curve, including backwards input-to-output gestures.
  function connect(edges,sourceIds,traceOnly=false){
    if(!active())return
    const sources=new Set(sourceIds)
    const arrivals=new Set()
    for(const edge of edges.slice(0,16)){
      const reverse=sources.has(edge.to)&&!sources.has(edge.from)
      const [from,to,fs,ts]=reverse?[edge.to,edge.from,edge.toSide,edge.fromSide]:[edge.from,edge.to,edge.fromSide,edge.toSide]
      const a=endpoint(getNode(from),fs),b=endpoint(getNode(to),ts)
      const group=svg(layer,'g',{'data-effect':'connect'})
      const path=svg(group,'path',{d:curve(a,b),fill:'none'})
      const beam=lighting.comet(group,path,nodeColour(getNode(from))[1],nodeColour(getNode(to))[1],edges.length>4)
      const duration=Math.min(980,560+beam.length*.78)
      play(group,duration,t=>{
        beam.draw(t)
        if(!traceOnly&&t>=.87&&!arrivals.has(to)){arrivals.add(to);pulse(to,ts)}
      })
    }
  }
  // Retract a loose cubic segment, bending its free end before it springs home.
  function retract(points,colour,kind,arrive){
    const [a,c,d,b]=points
    const group=svg(layer,'g',{'data-effect':kind})
    const path=svg(group,'path',{fill:'none',stroke:colour,'stroke-width':3,'stroke-linecap':'round'})
    const tip=lighting.lamp(group,colour,.67)
    const bend=Math.min(32,Math.hypot(b.y-a.y,b.x-a.x)*.22)
    const travel=Math.min(110,Math.hypot(b.x-a.x,b.y-a.y)*.25)
    play(group,(kind==='cut'?355:410)+travel,t=>{
      const s=1-glide(t)
      const bounce=Math.sin(2.5*Math.PI*t)*16*t*t*(1-t)*(1-t)
      const pos=(p,k)=>[a.x+(p.x-a.x)*s+a.dir*k*bounce*15,a.y+(p.y-a.y)*s+k*bounce*bend]
      const end=pos(b,1)
      path.setAttribute('d','M'+a.x+','+a.y+' C'+pos(c,0)+' '+pos(d,1.4)+' '+end)
      tip.move({x:end[0],y:end[1]},.8*(1-glide(Math.max(0,(t-.55)/.45))))
      group.style.opacity=1-glide(Math.max(0,(t-.68)/.32))
      if(t===1)arrive()
    })
  }
  function reject(p){
    if(!active())return
    for(const id of p.sources.slice(0,12)){
      const source=getNode(id)
      if(!source||id===p.target?.id)continue
      const a=endpoint(source,p.side),target=getNode(p.target?.id)
      const b=target?endpoint(target,p.target.side):{...p.end,dir:-a.dir}
      retract(curvePoints(a,b),'#ef7792','reject',()=>pulse(id,p.side))
    }
  }
  function disconnect(edges){
    if(!active())return
    const mid=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2})
    for(const e of edges.slice(0,12)){
      const from=getNode(e.from),to=getNode(e.to)
      if(!from||!to)continue
      const [a,b,c,d]=curvePoints(endpoint(from,e.fromSide),endpoint(to,e.toSide))
      const left=mid(a,b),right=mid(c,d),middle=mid(b,c)
      const l=mid(left,middle),r=mid(middle,right),center=mid(l,r)
      ring(center,'#af8bfa')
      retract([a,left,l,center],nodeColour(from)[1],'cut',()=>pulse(e.from,e.fromSide))
      retract([d,right,r,center],nodeColour(to)[1],'cut',()=>pulse(e.to,e.toSide))
    }
  }
  return {reset,setPreference,preview,status,preference:()=>preference,active,aim,sample,settleNow,startFlow,stopFlow,connect,reject,disconnect,finishMove,pulse}
}
