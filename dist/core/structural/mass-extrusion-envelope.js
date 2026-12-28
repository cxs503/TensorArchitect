/** Distance in metres to the closed solid of a vertical polygon extrusion.
 * Normalized BIM profiles are simple rings; holes are disjoint and internal.
 * A geometric hit is not evidence of a physical support or connection.
 */
export function extrusionEnvelopeGap(g,p){
 const ring=(r)=>{
  let inside=false,edge=Infinity;
  for(let i=0,j=r.length-1;i<r.length;j=i++){
   const [ax,ay]=r[j],[bx,by]=r[i],dx=bx-ax,dy=by-ay;
   const t=Math.max(0,Math.min(1,((p[0]-ax)*dx+(p[1]-ay)*dy)/(dx*dx+dy*dy)));
   edge=Math.min(edge,Math.hypot(p[0]-ax-t*dx,p[1]-ay-t*dy));
   if((ay>p[1])!==(by>p[1])&&p[0]<ax+(p[1]-ay)*dx/dy)inside=!inside;
  }
  return {inside,edge};
 };
 const outer=ring(g.profile);
 let horizontal=outer.inside?0:outer.edge;
 if(outer.inside)for(const hole of g.holes){const h=ring(hole);if(h.inside)horizontal=Math.max(horizontal,h.edge);}
 const vertical=Math.max(g.z-p[2],p[2]-g.z-g.height,0);
 return Math.hypot(horizontal,vertical);
}
