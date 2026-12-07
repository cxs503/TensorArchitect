"""Generate synthetic locked and raster-only PDF inputs, never customer material."""
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw
from reportlab.pdfgen import canvas
from reportlab.lib.pdfencrypt import StandardEncryption
from reportlab.lib.utils import ImageReader

directory = Path(__file__).resolve().parent
security = StandardEncryption(
    "fixture-only", ownerPassword="fixture-owner-only", canPrint=1,
    canModify=0, canCopy=0, canAnnotate=0, strength=128,
)
document = canvas.Canvas(str(directory / "brief-locked.pdf"), pagesize=(612, 792),
                         invariant=1, pageCompression=1, encrypt=security)
document.setTitle("Synthetic locked project brief fixture")
document.drawString(72, 720, "Synthetic task brief: keep the west entrance.")
document.save()

image = Image.new("RGB", (400, 60), "white")
ImageDraw.Draw(image).text((12, 20), "KEEP THE WEST ENTRANCE", fill="black")
png = BytesIO()
image.save(png, format="PNG")
png.seek(0)
document = canvas.Canvas(str(directory / "raster-only.pdf"), pagesize=(612, 792),
                         invariant=1, pageCompression=1)
document.setTitle("Synthetic raster-only project brief fixture")
document.drawImage(ImageReader(png), 72, 640, width=400, height=60)
document.save()
