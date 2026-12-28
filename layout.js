const columnGap=94
const rowGap=34

function arrangeNodes(nodes,edges) {
  const byId=new Map(nodes.map(node=>[node.id,node]))
  const neighbors=new Map(nodes.map(node=>[node.id,new Map()]))
  for(const edge of edges){
    if(!byId.has(edge.from)||!byId.has(edge.to)||edge.from===edge.to)continue
    neighbors.get(edge.from).set(edge.to,edge.fromSide)
    neighbors.get(edge.to).set(edge.from,edge.toSide)
  }

  // Lay out each connected component around its most connected node.
  const roots=[...nodes].sort((a,b)=>neighbors.get(b.id).size-neighbors.get(a.id).size||a.y-b.y||a.x-b.x)
  const placed=new Map()
  let componentTop=50
  for(const root of roots){
    if(placed.has(root.id))continue
    const tree={node:root,column:0,children:[]}
    const branch=[tree]
    placed.set(root.id,tree)
    for(const entry of branch){
      const related=[...neighbors.get(entry.node.id)].sort(([a],[b])=>byId.get(a).y-byId.get(b).y)
      for(const [id,port] of related){
        if(placed.has(id))continue
        const node=byId.get(id)
        const side=entry.column?Math.sign(entry.column):port==='in'?-1:1
        const child={node,column:entry.column+side,children:[]}
        entry.children.push(child)
        branch.push(child)
        placed.set(id,child)
      }
    }

    const widthByColumn=new Map()
    for(const {node,column} of branch)widthByColumn.set(column,Math.max(widthByColumn.get(column)??0,node.w))
    const leftByColumn=new Map([[0,-root.w/2]])
    for(let column=1;widthByColumn.has(column);column++){
      leftByColumn.set(column,leftByColumn.get(column-1)+widthByColumn.get(column-1)+columnGap)
    }
    for(let column=-1;widthByColumn.has(column);column--){
      leftByColumn.set(column,leftByColumn.get(column+1)-columnGap-widthByColumn.get(column))
    }

    const span=entries=>entries.reduce((total,entry)=>total+entry.height,0)+rowGap*Math.max(entries.length-1,0)
    for(const entry of branch.slice(1).reverse())entry.height=Math.max(entry.node.h,span(entry.children))
    const left=tree.children.filter(entry=>entry.column<0)
    const right=tree.children.filter(entry=>entry.column>0)
    const height=Math.max(root.h,span(left),span(right))
    const center=componentTop+height/2
    tree.top=center-root.h/2
    const assignTops=(children,middle)=>{
      let top=middle-span(children)/2
      for(const child of children){
        child.top=top+(child.height-child.node.h)/2
        top+=child.height+rowGap
      }
    }
    assignTops(left,center)
    assignTops(right,center)
    for(const entry of branch.slice(1))assignTops(entry.children,entry.top+entry.node.h/2)
    for(const entry of branch){
      const {node,column,top}=entry
      entry.position={x:Math.round(leftByColumn.get(column)+(widthByColumn.get(column)-node.w)/2),y:Math.round(top)}
    }
    componentTop+=height+64
  }

  for(const {node,position} of placed.values())Object.assign(node,position)
}
function centerOf(nodes) {
  const left=Math.min(...nodes.map(node=>node.x)), top=Math.min(...nodes.map(node=>node.y))
  const right=Math.max(...nodes.map(node=>node.x+node.w)), bottom=Math.max(...nodes.map(node=>node.y+node.h))
  return {x:(left+right)/2,y:(top+bottom)/2}
}

const nearbyOffsets=[]
for(let x=-120;x<=120;x+=24){
  for(let y=-120;y<=120;y+=24)nearbyOffsets.push({x,y})
}
nearbyOffsets.sort((a,b)=>a.x*a.x+a.y*a.y-b.x*b.x-b.y*b.y)

export function layoutSelection(page,selected) {
  const source=page.nodes.filter(node=>selected.has(node.id))
  if(source.length<2)return null
  const fixed=page.nodes.filter(node=>!selected.has(node.id))
  const arranged=source.map(node=>({id:node.id,x:node.x,y:node.y,w:node.w,h:node.h}))
  arrangeNodes(arranged,page.edges)
  const before=centerOf(source),after=centerOf(arranged)
  const offset={x:before.x-after.x,y:before.y-after.y}
  const padding=14

  // Keep the grouped layout near its starting point and avoid stationary nodes.
  for(const shift of nearbyOffsets){
    const positions=arranged.map(node=>({...node,x:node.x+offset.x+shift.x,y:node.y+offset.y+shift.y}))
    const overlaps=positions.some(node=>fixed.some(other=>
      node.x<other.x+other.w+padding&&node.x+node.w+padding>other.x&&
      node.y<other.y+other.h+padding&&node.y+node.h+padding>other.y
    ))
    if(!overlaps)return positions
  }
  return null
}
