/** Geometry of an isolated, repeated window cell. Coordinates: tangent x, up y, outward z. */
export const FACADES = ['N', 'E', 'S', 'W'];
const EPS = 1e-10;
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function facadeNormal(facade, rotation = 0) {
  const a = (({N:0,E:90,S:180,W:270}[facade] + rotation) * Math.PI) / 180;
  return {x:Math.sin(a), y:0, z:Math.cos(a)};
}
export function windowGeometry(model, facade) {
  const facadeWidth = (facade === 'N' || facade === 'S') ? model.width : model.depth;
  const bays = Math.ceil(facadeWidth / 4.5);
  const bayWidth = facadeWidth / bays;
  return {width:bayWidth*model.wwr[facade]/0.7, height:model.floorHeight*0.7,
    sill:model.floorHeight*0.2, top:model.floorHeight*0.9, bayWidth, bays,
    facadeWidth, facadeArea:facadeWidth*model.floorHeight*model.floors};
}
export function localDirection(direction, normal) {
  return {x:direction.x*normal.z-direction.z*normal.x, y:direction.y,
    z:direction.x*normal.x+direction.z*normal.z};
}
export function signedArea(polygon) {
  let s=0;
  for(let i=0;i<polygon.length;i++) {
    const p=polygon[i],q=polygon[(i+1)%polygon.length];
    s+=p[0]*q[1]-q[0]*p[1];
  }
  return s/2;
}
export const polygonArea = polygon => Math.abs(signedArea(polygon));
function ccw(poly) { return signedArea(poly)<0 ? [...poly].reverse() : poly; }
/** Sutherland-Hodgman intersection of two convex polygons. */
export function clipPolygon(subject, clipping) {
  if(subject.length<3 || clipping.length<3 || polygonArea(clipping)<EPS) return [];
  let result=ccw(subject);
  const edges=ccw(clipping);
  for(let i=0;i<edges.length;i++) {
    const a=edges[i], b=edges[(i+1)%edges.length];
    const cross=p=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
    const input=result; result=[];
    if(!input.length) break;
    let s=input[input.length-1],ds=cross(s);
    for(const e of input) {
      const de=cross(e), si=ds>=-EPS, ei=de>=-EPS;
      if(si!==ei) {
        const t=ds/(ds-de);
        result.push([s[0]+t*(e[0]-s[0]),s[1]+t*(e[1]-s[1])]);
      }
      if(ei) result.push(e);
      s=e; ds=de;
    }
  }
  return result;
}
/** Exact projected shadow union for one horizontal overhang and two side fins. */
export function windowSunlitFraction(window, overhang, fin, direction) {
  if(direction.y<=0 || direction.z<=EPS) return 0;
  const w=window.width, lo=window.sill, hi=window.sill+window.height;
  const rect=[[-w/2,lo],[w/2,lo],[w/2,hi],[-w/2,hi]];
  const u=direction.x/direction.z, v=direction.y/direction.z;
  const polygons=[];
  if(overhang>EPS) polygons.push([[-w/2,hi],[w/2,hi],
    [w/2-overhang*u,hi-overhang*v],[-w/2-overhang*u,hi-overhang*v]]);
  if(fin>EPS) for(const side of [-w/2,w/2]) polygons.push([[side,lo],[side,hi],
    [side-fin*u,hi-fin*v],[side-fin*u,lo-fin*v]]);
  let covered=0;
  // Inclusion-exclusion of at most three clipped convex shadows is exact.
  for(let mask=1;mask<(1<<polygons.length);mask++) {
    let poly=rect, count=0;
    for(let k=0;k<polygons.length;k++) if(mask&(1<<k)) {
      poly=clipPolygon(poly,polygons[k]); count++;
    }
    covered+=(count%2?1:-1)*polygonArea(poly);
  }
  return clamp(1-covered/(w*window.height),0,1);
}
/** Visibility from a point on the glazing into the exterior. No adjacent-window or site obstruction. */
export function isWindowRayBlocked(point, direction, window, overhang, fin) {
  if(direction.z<=0) return true;
  const h=window.sill+window.height, half=window.width/2;
  if(overhang>0 && direction.y>EPS) {
    const t=(h-point.y)/direction.y;
    const z=t*direction.z, x=point.x+t*direction.x;
    if(t>=-EPS && z>=-EPS && z<=overhang+EPS && x>=-half-EPS && x<=half+EPS) return true;
  }
  if(fin>0 && Math.abs(direction.x)>EPS) {
    const side=direction.x>0?half:-half;
    const t=(side-point.x)/direction.x;
    const z=t*direction.z,y=point.y+t*direction.y;
    if(t>=-EPS && z>=-EPS && z<=fin+EPS && y>=window.sill-EPS && y<=h+EPS) return true;
  }
  return false;
}
