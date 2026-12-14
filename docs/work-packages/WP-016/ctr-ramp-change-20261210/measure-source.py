"""Independently measure issued PDF linework and the associated DWG's native dimension points."""
from pathlib import Path
import argparse, hashlib, json, math
import fitz
import ezdxf
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def linework(p):
    page=fitz.open(p)[0]
    assert page.rect.width==3024 and page.rect.height==2160
    mat=page.rotation_matrix
    lines=set()
    for path in page.get_drawings():
        for e in path['items']:
            if e[0]=='l':
                a,b=e[1]*mat,e[2]*mat
                lines.add(tuple(sorted(((round(a.x,2),round(a.y,2)),(round(b.x,2),round(b.y,2))))))
    def xs_at(y):
        return {a[0] for a,b in lines if a[0]==b[0] and a[1]<y<b[1] and b[1]-a[1]>160 and 235<a[0]<360}
    assert {243,315}<=xs_at(330) and {243,351}<=xs_at(670)
    left,right=(168.36,546.36) if p.name.startswith('aug04') else (108,486)
    assert ((left,1420.32),(right,1420.32)) in lines
    assert ((left,1294.32),(left,1420.32)) in lines
    text=page.get_text()
    assert 'FOOTING AT EAST/WEST RAMP WALLS' in text and 'HOLLOWCORE SLAB' in text
    assert '1 1/2" = 1\'-0"' in text
    # Paper uses 72 PDF points/inch and 1.5 printed inches per 12 model inches.
    points_per_inch=72*1.5/12
    return dict(sourceSHA256=digest(p),paperInches=[42,30],scale=8,detail3FaceCoordinatesPt=[243,315,351],
                upperIn=(315-243)/points_per_inch,lowerIn=(351-243)/points_per_inch,
                footingWidthIn=(right-left)/points_per_inch,footingDepthIn=round((1420.32-1294.32)/points_per_inch,6))
def main(root):
    src=root/'source';pdf={date:linework(src/(date+'-S202.pdf')) for date in ['nov07','nov22','aug04']}
    doc=ezdxf.readfile(root/'S202-readback.dxf')
    assert doc.header['$INSUNITS']==1
    dims={}
    for d in doc.modelspace().query('DIMENSION'):
        a=d.dxf.defpoint2; b=d.dxf.defpoint3
        angle=math.radians(d.dxf.get('angle',0.0))
        projection=abs((b.x-a.x)*math.cos(angle)+(b.y-a.y)*math.sin(angle))
        assert abs(d.get_measurement()-projection)<1e-7
        dims[d.dxf.handle]=dict(rawText=d.dxf.get('text'),measuredIn=round(projection,8),point1=[a.x,a.y],point2=[b.x,b.y])
    for k,v in {'2D78':12,'2D92':8,'2C73':42,'2C8F':14}.items():assert dims[k]['measuredIn']==v
    sections=dict(W4BeforeIn=10,W5BeforeIn=8,W4IssuedIn=12,W5IssuedIn=8)
    before=sections['W4BeforeIn']*.0254;after=pdf['nov07']['lowerIn']*.0254
    return dict(project='Cannery Trail Residences',originalIssue=79,
                earlierSchedule=dict(sourceSHA256=digest(src/'nov02-schedule.pdf'),page=1,method='visual reading of printed thickness column',W4In=10,W5In=8),
                dwgSHA256=digest(src/'nov07-S202.dwg'),derivedDXFSHA256=digest(root/'S202-readback.dxf'),
                dwgUnits='inch',dxfDimensionRecords=dims,pdf=pdf,dimensions=sections,
                grossWallVolumePerSquareMetre=dict(beforeM3=before,afterM3=after,deltaM3=round(after-before,8),percent=round(100*(after/before-1),6)),
                ledgeMetres=round((pdf['nov07']['lowerIn']-pdf['nov07']['upperIn'])*.0254,8),wholeProjectQuantity=False,
                structuralDesignSignedAgainstPlatformResults=False)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('root',type=Path);a=p.parse_args()
    print(json.dumps(main(a.root),indent=2))
