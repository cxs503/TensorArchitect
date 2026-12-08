"""Render the fixed-scale A3 SVG drawing set without resizing its geometry."""
from pathlib import Path
import argparse
import hashlib
import json
import sys


def render(directory: Path):
    import cairosvg
    import fitz
    manifest_path = directory / 'drawing-set-export.json'
    manifest = json.loads(manifest_path.read_text())
    assert manifest['format'] == 'tensorarchitect-photo-drawing-set-export'
    assert manifest['paper'] == {'widthMm': 420, 'heightMm': 297}
    document = fitz.open()
    page_records = []
    expected = (420 * 72 / 25.4, 297 * 72 / 25.4)
    for sheet in manifest['sheets']:
        source = directory / (sheet['id'] + '.svg')
        svg = source.read_bytes()
        assert hashlib.sha256(svg).hexdigest() == manifest['files'][source.name]['sha256']
        pdf = cairosvg.svg2pdf(bytestring=svg)
        page_doc = fitz.open(stream=pdf, filetype='pdf')
        if len(page_doc) != 1:
            raise ValueError('Each SVG must produce exactly one drawing page.')
        rect = page_doc[0].rect
        if abs(rect.width - expected[0]) > .2 or abs(rect.height - expected[1]) > .2:
            raise ValueError('SVG dimensions are not A3 at physical size: ' + sheet['id'])
        document.insert_pdf(page_doc)
        page_records.append({'id': sheet['id'], 'widthPoints': rect.width, 'heightPoints': rect.height, 'scale': sheet['scale'], 'scaleLabel': sheet['scaleLabel']})
        page_doc.close()
    target = directory / 'stair-drawing-set.pdf'
    document.set_metadata({'title': manifest['projectName'] + ' · ' + manifest['revision'] + ' · 建筑施工图初稿', 'author': 'TensorArchitect', 'subject': 'Editable dimensions; regenerate from the same parameter snapshot; print at actual A3 size.'})
    document.save(target, garbage=4, deflate=True)
    document.close()
    reread = fitz.open(target)
    if len(reread) != manifest['sheetCount']:
        raise ValueError('PDF page count does not match drawing set.')
    report = {'format': 'tensorarchitect-photo-drawing-pdf', 'status': 'passed', 'revision': manifest['revision'], 'modelFingerprint': manifest['modelFingerprint'], 'pages': page_records, 'pdfSHA256': hashlib.sha256(target.read_bytes()).hexdigest(), 'constructionReady': False, 'actualScalePreserved': True, 'renderer': 'CairoSVG; independent PyMuPDF readback', 'visualInspection': 'pending'}
    reread.close()
    (directory / 'drawing-pdf-validation.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', required=True)
    args = parser.parse_args()
    result = render(Path(args.directory).resolve())
    print(json.dumps({'status': result['status'], 'revision': result['revision'], 'pages': len(result['pages']), 'pdfSHA256': result['pdfSHA256']}, ensure_ascii=False))
