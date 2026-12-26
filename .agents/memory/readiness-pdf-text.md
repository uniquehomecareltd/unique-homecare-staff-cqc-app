---
name: Readiness PDF text
description: Font-encoding constraint for readable readiness-report PDFs.
---

Use ASCII-safe markers for PDF list items unless a custom font with the required glyphs is embedded.

**Why:** jsPDF's built-in Helvetica font does not reliably encode symbols such as a checkmark. An unsupported leading glyph can prevent the visible list text from being written to the PDF.

**How to apply:** Keep generated report labels and list markers within the built-in font's supported character set, or add and test an embedded Unicode-capable font before using non-ASCII symbols.