# Synthetic PDF fixtures

These files contain no customer information. `brief-locked.pdf` is a real PDF encrypted with the deliberately public fixture password `fixture-only`; the owner password is `fixture-owner-only`. The production API does not accept passwords and must report `pdf_locked` for this file.

`raster-only.pdf` contains an image of words, with no PDF text layer. The expected extraction is empty text, not OCR.

Regenerate the static fixtures with `python tests/fixtures/project-pdf/generate-fixtures.py`. This maintenance command uses ReportLab and Pillow; these Python packages are not required to run the Node regression tests against the checked-in files. The other test cases build complete, minimal PDF files in the Node test and parse them with the actual pinned PDF.js engine.
