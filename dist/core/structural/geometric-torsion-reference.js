/** Geometric Saint-Venant torsion reference for solid rectangles and concentric
 * circular sections. Not an effective RC section, a design check, or a solver input.
 * All lengths are metres; J is m^4. Hollow rectangles and arbitrary sections
 * are deliberately unsupported by this closed-form reference.
 */
export function geometricTorsionReference(profile){
  const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
  if(!profile||typeof profile!=='object')return null;
  const {section}=profile,t=profile.wallThickness??0;
  if(typeof t!=='number'||!Number.isFinite(t)||t<0)return null;
  const finish=(method,J,seriesTailBoundM4=0)=>{
    if(!positive(J)||!Number.isFinite(seriesTailBoundM4)||seriesTailBoundM4<0)return null;
    return {method,geometricJm4:J,seriesTailBoundM4,unit:'m⁴',effectivePropertiesVerified:false,solverEligible:false};
  };
  if(section==='rectangle'&&t===0&&positive(profile.width)&&positive(profile.height)){
    const a=Math.max(profile.width,profile.height),b=Math.min(profile.width,profile.height);
    const coefficient=192*(b/a)/Math.PI**5,base=a*b**3/3;
    let sum=0;
    const lastOdd=201;
    for(let n=1;n<=lastOdd;n+=2)sum+=Math.tanh(n*Math.PI/2*(a/b))/n**5;
    // Positive omitted terms bounded conservatively by the integral of x^-5
    // from lastOdd to infinity (also includes even terms). Floating-point
    // roundoff is not covered by this analytical truncation bound.
    return finish('solid-rectangle-saint-venant-series',base*(1-coefficient*sum),base*coefficient/(4*lastOdd**4));
  }
  if(section==='circle'&&positive(profile.diameter)&&t<profile.diameter/2){
    const D=profile.diameter,d=t===0?0:D-2*t;
    const diff=t===0?D:2*t;
    return finish(t===0?'solid-circle-closed-form':'concentric-annulus-closed-form',Math.PI/32*diff*(D+d)*(D*D+d*d));
  }
  return null;
}
