// All light positions are in board coordinates. The beam sits behind the nodes.
// Only a thin rim and a cast shadow are painted on the node itself.
export function createLighting({world,layer,svg,getNodes}){
  const lights=new Set(),lit=new Set()
  let serial=0,frame=0,boxes=null
  const smooth=x=>x*x*(3-2*x)
  function clear(el){
    el.classList.remove('light-near')
    for(const prop of ['--source-x','--source-y','--lit','--light-colour','--cast-x','--cast-y'])el.style.removeProperty(prop)
    lit.delete(el)
  }
  function reset(){
    cancelAnimationFrame(frame)
    frame=0
    lights.clear()
    lit.forEach(clear)
    boxes=null
  }
  // Coalesce simultaneous connections into one shading pass per frame.
  function schedule(){
    if(!frame)frame=requestAnimationFrame(shade)
  }
  function shade(){
    frame=0
    for(const l of lights)if(!l.el.isConnected)lights.delete(l)
    if(!lights.size){reset();return}
    if(!boxes){
      const nodes=new Map(getNodes().map(n=>[n.id,n]))
      boxes=Array.from(world.querySelectorAll('#nodes > .node'),el=>({el,n:nodes.get(el.dataset.node)})).filter(b=>b.n)
    }
    for(const {el,n} of boxes){
      let total=0,sx=0,sy=0,strongest=0,colour
      for(const light of lights){
        const x=light.x-n.x,y=light.y-n.y
        const dx=Math.max(0,-x,x-n.w),dy=Math.max(0,-y,y-n.h)
        if(dx>=144||dy>=144)continue
        // A light passing under a card is occluded as it moves away from the edge.
        const distance=dx||dy?Math.hypot(dx,dy):Math.min(x,y,n.w-x,n.h-y)*4
        if(distance>=144)continue
        const intensity=light.strength*smooth(1-distance/144)
        total+=intensity
        sx+=x*intensity;sy+=y*intensity
        if(intensity>strongest){strongest=intensity;colour=light.colour}
      }
      if(total<.005||!el.isConnected){if(lit.has(el))clear(el);continue}
      const x=sx/total,y=sy/total
      const vx=n.w/2-x,vy=n.h/2-y,factor=15/Math.max(30,Math.hypot(vx,vy))
      const style=el.style
      style.setProperty('--source-x',x.toFixed(1)+'px')
      style.setProperty('--source-y',y.toFixed(1)+'px')
      style.setProperty('--cast-x',(vx*factor).toFixed(1)+'px')
      style.setProperty('--cast-y',(vy*factor).toFixed(1)+'px')
      style.setProperty('--lit',Math.min(1,total).toFixed(3))
      style.setProperty('--light-colour',colour)
      if(!lit.has(el)){lit.add(el);el.classList.add('light-near')}
    }
  }
  function lamp(parent,initial,size=1){
    const el=svg(parent,'g',{'class':'lantern'})
    const light={el,colour:initial,x:0,y:0,strength:0}
    const id='nodeleaf-halo-'+(++serial)
    const halo=svg(el,'radialGradient',{id})
    for(const [offset,color,opacity] of [[0,'white',1],[.048,'white',.96],[.12,'currentColor',.93],[.29,'currentColor',.48],[.58,'currentColor',.17],[1,'currentColor',0]]){
      svg(halo,'stop',{offset,'stop-color':color,'stop-opacity':opacity})
    }
    svg(el,'circle',{r:56,fill:'url(#'+id+')'})
    svg(el,'circle',{r:4.8,fill:'white'})
    svg(el,'path',{d:'M-17 0 Q-2 -1 0 -13 Q2 -1 17 0 Q2 1 0 13 Q-2 1 -17 0',fill:'white',opacity:.92})
    function move(p,strength,colour=initial){
      Object.assign(light,{x:p.x,y:p.y,strength,colour})
      el.style.color=colour
      el.setAttribute('transform','translate('+p.x+' '+p.y+') scale('+size*(.65+.35*strength)+')')
      el.setAttribute('opacity',strength)
      if(strength>0)lights.add(light)
      else lights.delete(light)
      schedule()
    }
    function remove(){
      lights.delete(light)
      el.remove()
      schedule()
    }
    return {move,remove}
  }
  // A distance table avoids SVG geometry reads during animation. The trailing
  // samples are taken at earlier times so they bunch up as the light slows.
  function comet(group,path,from,to,compact){
    const length=path.getTotalLength(),steps=Math.min(260,Math.max(24,Math.ceil(length/4)))
    const points=Array.from({length:steps+1},(_,i)=>path.getPointAtLength(i*length/steps))
    const mix=(a,b,t)=>a+(b-a)*t
    function point(t){
      const f=smooth(Math.max(0,Math.min(1,t)))*steps
      const i=Math.min(steps-1,Math.floor(f)),a=points[i],b=points[i+1]
      return {x:mix(a.x,b.x,f-i),y:mix(a.y,b.y,f-i)}
    }
    const rgb=hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16))
    const c1=rgb(from),c2=rgb(to)
    const tail=Array.from({length:compact?6:13},(_,i)=>{
      const f=i/(compact?6:13)
      return svg(group,'path',{fill:'none','stroke-linecap':'round',stroke:i<2?'white':'currentColor','stroke-width':5.2-4.5*f,opacity:(1-f)**1.5})
    })
    const motes=Array.from({length:compact?0:6},(_,i)=>svg(group,'circle',{r:i%3===0?1.9:1.25,fill:i%2?'currentColor':'white'}))
    const glow=lamp(group,from,compact ? .75 : 1.14)
    const span=Math.min(.24,94/Math.max(1,length))
    function draw(t){
      const p=point(t),f=smooth(t)
      const colour='rgb('+c1.map((v,i)=>Math.round(mix(v,c2[i],f))).join(',')+')'
      const power=smooth(Math.min(1,t/.14,(1-t)/.2))
      group.style.color=colour
      let last=p
      tail.forEach((part,i)=>{
        const q=point(t-span*(i+1)/tail.length)
        part.setAttribute('d','M'+last.x+' '+last.y+'L'+q.x+' '+q.y)
        last=q
      })
      motes.forEach((dot,i)=>{
        const age=(t*2.25+i*.371)%1,q=point(t-age*span)
        dot.setAttribute('cx',q.x+Math.sin(i*4.3)*age*15)
        dot.setAttribute('cy',q.y+Math.cos(i*3.7)*age*24)
        dot.setAttribute('opacity',Math.sin(Math.PI*age)**2)
      })
      group.style.opacity=Math.min(1,power*1.6)
      glow.move(p,power,colour)
    }
    return {draw,length}
  }
  return {reset,lamp,comet}
}
