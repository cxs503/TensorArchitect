"""Local printable review of a decoded millimetre modelspace DXF, not a CAD approval.

Explicitly select an installed TrueType substitute and fixed print scale. The DXF
is never changed on disk. Render on A2 with margins; refuse unknown glyphs,
unsupported entities, audit fixes, or clipping. This is not a DWG writer.
"""
from __future__ import annotations
import argparse, hashlib, json, math
from pathlib import Path
import ezdxf
from ezdxf import bbox
from ezdxf.addons.drawing import Frontend, RenderContext, config, layout, pymupdf
from ezdxf.fonts import fonts
from ezdxf.lldxf.encoding import decode_dxf_unicode
from fontTools.ttLib import TTFont
import fitz

ALLOWED = {'LINE','LWPOLYLINE','CIRCLE','TEXT'}
MM = 72/25.4

def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()

def render_review(source, output, font_path, scale=100):
    source, output, font_path = map(Path, (source, output, font_path))
    if output.exists() or output.suffix.lower() != '.pdf': raise ValueError('new PDF required')
    if not math.isfinite(scale) or scale <= 0: raise ValueError('invalid print scale')
    if font_path.suffix.lower() != '.ttf': raise ValueError('explicit installed TrueType font required')
    font = TTFont(font_path); cmap=font.getBestCmap(); face=fonts.font_manager.get_font_face(font_path.name)
    if face.filename.lower() != font_path.name.lower() or not fonts.font_manager.has_font(font_path.name):
        raise ValueError('font not registered in CAD renderer')
    installed=Path(fonts.font_manager.get_ttf_font(font_path.name).reader.file.name)
    if digest(installed)!=digest(font_path): raise ValueError('renderer font bytes differ from selected font')
    old=digest(source); doc=ezdxf.readfile(source)
    if doc.header.get('$INSUNITS') != 4: raise ValueError('millimetres required')
    audit=doc.audit()
    if audit.errors or audit.fixes: raise ValueError('DXF audit is not clean')
    if any(len(l) for l in doc.layouts if l.name != 'Model'): raise ValueError('paper space not supported')
    if not len(doc.modelspace()) or set(e.dxftype() for e in doc.modelspace())-ALLOWED: raise ValueError('unsupported or empty modelspace')
    if any(not b.name.lower().startswith(('*model_space','*paper_space')) for b in doc.blocks): raise ValueError('custom blocks not supported')
    texts=list(doc.modelspace().query('TEXT')); glyphs={ord(c) for t in texts for c in decode_dxf_unicode(t.dxf.text) if not c.isspace()}
    missing=glyphs-set(cmap)
    if missing: raise ValueError('missing font glyphs: '+','.join(f'U+{c:04X}' for c in sorted(missing)))
    used={t.dxf.style.upper() for t in texts}; original_styles=[]
    for s in doc.styles:
        if s.dxf.name.upper() not in used: continue
        original_styles.append({'style':s.dxf.name,'font':s.dxf.font,'bigfont':s.dxf.bigfont})
        s.dxf.font=font_path.name; s.dxf.bigfont=''
    if len(original_styles)!=len(used): raise ValueError('unresolved text styles')
    for t in texts: t.dxf.text=decode_dxf_unicode(t.dxf.text)
    # BBox uses ezdxf text metrics: potential overlaps, not an exact glyph collision certificate.
    tb=[(t.dxf.handle,bbox.extents([t],fast=False)) for t in texts]; overlaps=[]
    for i,(aid,a) in enumerate(tb):
        if not a.has_data: continue
        for bid,b in tb[i+1:]:
            if not b.has_data: continue
            dx=min(a.extmax.x,b.extmax.x)-max(a.extmin.x,b.extmin.x)
            dy=min(a.extmax.y,b.extmax.y)-max(a.extmin.y,b.extmin.y)
            if dx>0 and dy>0: overlaps.append({'handles':[aid,bid],'boxOverlapMM2':dx*dy/scale**2})
    page=layout.Page(594,420,margins=layout.Margins(22,12,24,12)); bounds=bbox.extents(doc.modelspace(),fast=False)
    if not bounds.has_data or not all(math.isfinite(x) for x in [*bounds.extmin,*bounds.extmax]): raise ValueError('invalid bounds')
    settings=layout.Settings(fit_page=False,scale=1/scale,crop_at_margins=False,output_layers=True)
    back=pymupdf.PyMuPdfBackend(); ctx=RenderContext(doc,export_mode=True)
    for t in texts:
        actual=ctx.resolve_font(t)
        if actual is None or actual.filename.lower()!=font_path.name.lower(): raise ValueError('renderer selected different font')
    Frontend(ctx,back,config.Configuration(color_policy=config.ColorPolicy.BLACK,background_policy=config.BackgroundPolicy.WHITE)).draw_layout(doc.modelspace(),finalize=True)
    # Use the actual rendered bounds, not merely DXF geometry extents, as the clipping gate.
    rendered=back.player().bbox()
    if not rendered.has_data: raise ValueError('empty rendering')
    w,h=rendered.size.x/scale,rendered.size.y/scale
    if w>570 or h>374: raise ValueError('drawing does not fit fixed page and scale')
    raw=back.get_pdf_bytes(page,settings=settings)
    with fitz.open(stream=raw,filetype='pdf') as pdf:
        if len(pdf)!=1: raise ValueError('unexpected PDF page count')
        p=pdf[0]
        # The backend truncates page dimensions to integer points; restore exact A2 media box without scaling geometry.
        p.set_mediabox(fitz.Rect(0,0,594*MM,420*MM))
        paths=p.get_drawings(); boxes=[x['rect'] for x in paths if x['rect'].is_valid and not x['rect'].is_infinite]
        if not boxes: raise ValueError('no plotted vector paths')
        area=fitz.Rect(12*MM,22*MM,(594-12)*MM,(420-24)*MM)
        # Ignore the backend's white full-page background and require all actual vector paths within margins.
        content=[r for r in boxes if r.width<p.rect.width-1 or r.height<p.rect.height-1]
        if not content or any(r.x0<area.x0-1 or r.y0<area.y0-1 or r.x1>area.x1+1 or r.y1>area.y1+1 for r in content): raise ValueError('rendered path outside review frame')
        # Include degenerate axis-aligned line bounds (Rect union discards them).
        union=fitz.Rect(min(r.x0 for r in content),min(r.y0 for r in content),max(r.x1 for r in content),max(r.y1 for r in content))
        # Vector bounding size must agree with fixed mm scale to 0.5 mm (path quantization / stroke).
        if abs(union.width/MM-w)>0.5 or abs(union.height/MM-h)>0.5: raise ValueError(f'PDF scale differs from rendered extent: {union.width/MM}, {union.height/MM} vs {w}, {h}')
        p.insert_text((12*MM,10*MM),'REVIEW ONLY  |  '+source.stem.encode('ascii','replace').decode('ascii')+'  |  A2  |  1:'+str(scale),fontsize=13,fontname='helv')
        p.insert_text((12*MM,16*MM),'Not for construction, quantity take-off or sign-off. Local font substitution; not receiving CAD acceptance.',fontsize=10,fontname='helv')
        bar=50*MM; x=12*MM; y=(420-12)*MM
        p.draw_line((x,y),(x+bar,y),width=1); p.draw_line((x,y-4),(x,y+4));p.draw_line((x+bar,y-4),(x+bar,y+4))
        p.insert_text((x+bar+8,y+3),f'{50*scale/1000:g} m  |  print 100% (no fit-to-page)',fontsize=10)
        pdf.save(output,garbage=4,deflate=True)
    if digest(source)!=old: raise ValueError('input modified')
    return {'sourceSHA256':old,'pdfSHA256':digest(output),'entityCount':len(doc.modelspace()),'textCount':len(texts),'distinctGlyphs':len(glyphs),'missingGlyphs':0,'textOverlapCandidates':overlaps,'minNominalTextHeightMM':min((t.dxf.height/scale for t in texts),default=None),'below2_5MMReviewHint':sum(t.dxf.height/scale<2.5 for t in texts),'fontSHA256':digest(font_path),'originalTextStyles':original_styles,'explicitSubstitute':face.family,'fontFileName':font_path.name,'pageMM':[594,420],'scaleDenominator':scale,'renderedWidthMM':w,'renderedHeightMM':h,'pdfContentWidthMM':union.width/MM,'pdfContentHeightMM':union.height/MM,'scaleBarMM':50,'sourcePreserved':True,'engineeringApproved':False,'receivingCadAccepted':False,'physicalPrintVerified':False}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source');p.add_argument('output');p.add_argument('--font',required=True);p.add_argument('--scale',type=float,default=100);a=p.parse_args();print(json.dumps(render_review(a.source,a.output,a.font,a.scale),ensure_ascii=False,indent=2))
if __name__=='__main__':main()
