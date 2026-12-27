---
name: PDF parser API
description: Public API constraint for the installed pdf-parse v2 parser.
---

In pdf-parse v2, `PDFParse.load()` is private; public extraction methods such as `getText()` load the document internally.

**Why:** Calling the internal loader directly blocks TypeScript validation after the library upgrade and duplicates work that the public extraction method already performs.

**How to apply:** Use the public `PDFParse` extraction methods directly. Recheck the installed type definitions before changing this integration during dependency upgrades.