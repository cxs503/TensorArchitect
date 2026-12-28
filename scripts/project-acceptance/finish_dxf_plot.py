"""A3 monochrome print proof for the LINE/TEXT subset of finish DXF archives."""
import argparse
import hashlib
import io
import json
import tempfile
import zipfile
from pathlib import Path

import ezdxf
import fitz
from fontTools.ttLib import TTFont
from fontTools import subset

from finish_dxf_receipt import check_pair

MM = 72 / 25.4


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def proof(archive, archive_sha, project_sha, input_sha, font_path, font_index, output):
    raw = Path(archive).read_bytes()
    require(sha(raw) == archive_sha, 'archive digest mismatch')
    output = Path(output)
    require(not output.exists(), 'refuse overwrite')
    with zipfile.ZipFile(io.BytesIO(raw)) as z, tempfile.TemporaryDirectory() as temp:
        names = z.namelist()
        require(len(names) == len(set(names)), 'duplicate members')
        m = json.loads(z.read('manifest.json'))
        a = m['association']
        require(a['projectSHA256'] == project_sha and a['inputSHA256'] == input_sha, 'source or input mismatch')
        require(m['engineeringApproved'] is False and m['readyForConstruction'] is False, 'not draft')
        listed = [f['name'] for f in m['files']]
        require(len(listed) == len(set(listed)) and 'manifest.json' not in listed and set(names) == set(listed) | {'manifest.json'}, 'member mismatch')
        for f in m['files']:
            require(sha(z.read(f['name'])) == f['sha256'], 'member digest mismatch')
        sheets = [s['dxf'] for s in m['sheets']]
        require(sheets and len(sheets) == len(set(sheets)) and set(sheets) == {n for n in listed if n.endswith('.dxf')}, 'sheet mismatch')
        source_font = Path(font_path).read_bytes()
        tt = TTFont(io.BytesIO(source_font), fontNumber=font_index)
        cmap = tt.getBestCmap()
        cap_ratio = tt['OS/2'].sCapHeight / tt['head'].unitsPerEm
        require(cap_ratio > 0, 'invalid cap height')
        font_file = str(Path(temp) / 'proof.otf')
        used = ''.join(e.dxf.text for name in sheets for e in ezdxf.read(io.StringIO(z.read(name).decode('utf-8'))).modelspace().query('TEXT'))
        require(all(ord(c) in cmap for c in used), 'missing glyph')
        sub = subset.Subsetter()
        sub.populate(text=used)
        sub.subset(tt)
        tt.save(font_file)
        tt.close()
        font = fitz.Font(fontfile=font_file)
        records = []
        with fitz.open() as pdf:
            for sheet, name in zip(m['sheets'], sheets):
                d = ezdxf.read(io.StringIO(z.read(name).decode('utf-8')))
                audit = d.audit()
                require(not audit.errors and not audit.fixes and d.units == 4, 'DXF audit or units')
                check_pair(z, sheet, d, input_sha)
                entities = list(d.modelspace())
                require(entities and all(e.dxftype() in ('LINE', 'TEXT') for e in entities), 'unsupported entity')
                page = pdf.new_page(width=420 * MM, height=297 * MM)
                page.insert_font(fontname='TAProof', fontfile=font_file)
                overflows, glyphs, lines, texts = [], set(), 0, 0
                def point(v):
                    require(abs(v.z) < 1e-8, 'nonplanar entity')
                    return (v.x * MM, (297 - v.y) * MM)
                for e in entities:
                    if e.dxftype() == 'LINE':
                        layer = d.layers.get(e.dxf.layer)
                        require(e.dxf.linetype.upper() in ('BYLAYER', 'CONTINUOUS') and layer.dxf.linetype.upper() == 'CONTINUOUS', 'unsupported linetype')
                        p, q = point(e.dxf.start), point(e.dxf.end)
                        width = e.dxf.lineweight if e.dxf.lineweight >= 0 else layer.dxf.lineweight
                        require(width > 0, 'unresolved lineweight')
                        require(all(0 <= x <= page.rect.width and 0 <= y <= page.rect.height for x, y in (p, q)), 'line outside A3')
                        page.draw_line(p, q, color=(0, 0, 0), width=width / 100 * MM)
                        lines += 1
                    else:
                        require(e.get_align_enum().name == 'LEFT' and e.dxf.rotation == 0 and e.dxf.width == 1 and e.dxf.oblique == 0 and e.dxf.text_generation_flag == 0 and tuple(e.dxf.extrusion) == (0, 0, 1), 'unsupported text transform')
                        require(d.styles.get(e.dxf.style).dxf.font == 'NotoSansCJKsc-Regular.otf', 'unmapped font')
                        value = e.dxf.text
                        require(all(ord(c) in cmap and font.has_glyph(ord(c)) for c in value), 'missing glyph')
                        glyphs.update(value)
                        x, y = point(e.dxf.insert)
                        size = e.dxf.height * MM / cap_ratio
                        require(size > 0, 'invalid text height')
                        # Conservative font-metric rectangle, not exact ink or overlap test.
                        box = (x, y - font.ascender * size, x + font.text_length(value, fontsize=size), y - font.descender * size)
                        if box[0] < 10 * MM or box[1] < 10 * MM or box[2] > 410 * MM or box[3] > 287 * MM:
                            overflows.append({'handle': e.dxf.handle, 'text': value, 'boxMM': [round(v/MM, 3) for v in box]})
                        require(box[0] >= 0 and box[1] >= 0 and box[2] <= page.rect.width and box[3] <= page.rect.height, 'text outside A3')
                        page.insert_text((x, y), value, fontname='TAProof', fontsize=size, color=(0, 0, 0))
                        texts += 1
                require(lines and texts and any(e.dxf.text == 'INPUT SHA256 ' + input_sha for e in entities if e.dxftype() == 'TEXT'), 'missing geometry or marker')
                records.append({'sheet': name, 'lines': lines, 'texts': texts, 'distinctGlyphs': len(glyphs), 'frameWarnings': overflows})
            payload = pdf.tobytes(garbage=4, deflate=True)
        with fitz.open(stream=payload, filetype='pdf') as reopened:
            require(len(reopened) == len(records), 'PDF page count')
            for page, record in zip(reopened, records):
                require(abs(page.rect.width - 420 * MM) < .01 and abs(page.rect.height - 297 * MM) < .01, 'PDF paper size')
                pix = page.get_pixmap(matrix=fitz.Matrix(.5, .5), colorspace=fitz.csGRAY, alpha=False)
                require(min(pix.samples) < 128 and input_sha in page.get_text(), 'blank plot or missing input marker')
                record['renderSHA256'] = sha(pix.samples)
        require(sha(Path(archive).read_bytes()) == archive_sha, 'source changed')
        with output.open('xb') as stream:
            stream.write(payload)
        return {'association': a, 'archiveSHA256': archive_sha, 'pdfSHA256': sha(payload), 'fontSHA256': sha(source_font), 'fontIndex': font_index, 'fontName': font.name, 'fontSubstitution': True, 'pageMM': [420, 297], 'sheets': records, 'engineeringApproved': False, 'targetFontPrintVerified': False, 'nativeDWGVerified': False}


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('archive')
    for arg in ('archive-sha', 'project-sha', 'input-sha', 'font', 'output'):
        cli.add_argument('--' + arg, required=True)
    cli.add_argument('--font-index', type=int, required=True)
    args = cli.parse_args()
    print(json.dumps(proof(args.archive, args.archive_sha, args.project_sha, args.input_sha, args.font, args.font_index, args.output), ensure_ascii=False, indent=2))
