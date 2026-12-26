"""Render selected PDF pages to a private temporary review directory."""
import sys
from pathlib import Path
import pymupdf

document = pymupdf.open(sys.argv[1])
destination = Path(sys.argv[2])
destination.mkdir(parents=True, exist_ok=True)
for index in [0, len(document) - 1]:
    document[index].get_pixmap(matrix=pymupdf.Matrix(1, 1)).save(
        str(destination / f"page-{index + 1}.png")
    )
print(f"Rendered first and last pages of {len(document)}-page document")