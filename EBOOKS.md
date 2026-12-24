# Reading ebooks in Folio

Serve this directory over HTTPS or run `python3 -m http.server 3000 --bind 127.0.0.1` and visit http://127.0.0.1:3000/. Use **Add books** or drop a file or folder onto the library. Allow the first online load to finish before going offline.

## 3D reading

The 3D book uses a fixed PDF for page turns, search, bookmarks, drawing and annotated exports. For DRM-free EPUB, MOBI, AZW3 and FB2 files, Folio builds this copy on the device and keeps the original alongside it. Large imports can still take time and use substantial memory. A Folio backup includes both files. Keep your own copies since browser storage can be cleared.

In **About this book**, **Save original** in book details downloads the source. For ebooks added before original storage was introduced, import the same file again to attach it to the existing book.

Book details show estimated time spent reading and distinct days per book. The timer samples the visible view every three seconds, pausing after two minutes without interaction. Statistics are stored locally and included in the settings of a full backup. Settings restore into an empty library.

Designed for prose. Headings, paragraphs and common raster images are supported. Publisher CSS, tables, complex layouts, embedded fonts and some illustrations may be lost. Characters outside the PDF font are drawn using browser fonts and may be unsearchable. Chapter links reconstructed from a table of contents go to the start of the corresponding section.

## Catalog details and filenames

Each new book triggers a background Open Library lookup by title and author. The title may come from the filename. Turn this off in Settings or the Add books menu before importing private documents. Offline requests resume when the browser reconnects. An exact match fills missing details and can add a jacket to a stamped book. Your files and reading positions stay unchanged. Open **About this book → Overview** to see the synopsis, rating and publication details when available.

For an uncertain match choose **About this book → Find book details** (in Portuguese, **Buscar dados do livro**). Search Open Library by title, author or ISBN. Prefer the ISBN for a specific edition. Folio requests a description only for the selected work. Ratings belong to the work, and subjects are suggestions for the genre. Check the language, publisher and year before applying changes. **Edit manually** also works offline.

Check **Use this cover** or choose a JPEG, PNG or WebP from your device up to 8 MB. Use the cover choices under the book tab to switch back to the original. **Rename in Folio and downloads** suggests an author and title, preserving the original extension. **Save original** or **Save PDF** downloads a copy under the chosen name. No embedded metadata or files outside the browser are modified. Catalog lookup applies to imported books and does not grant access to DRM-protected content.

Full backups include the catalog record and custom jacket. Restoring into an existing library keeps local details for matching books. Reading progress sync is independent. Test with `python tests/auto_catalog_smoke.py` and `python tests/catalog_smoke.py` while serving this directory on port 3000.

## Sticky notes

Select the yellow folded corner icon in the top bar, then tap a page. Type or draw, choose a color and save. Drag a note to move it on its page. With the pen and eraser put away, tap a note to edit, fold, unfold or delete it. Long notes show a preview. Open **Your notes** to find them by page. Folio backups include sticky notes. PDF exports and original ebook downloads do not.

## Automated checks

With the server running on port 3000, run `python3 tests/ebook_smoke.py` in an environment with Python Playwright, Pillow and Chromium. The test creates its own EPUB fixtures in memory.

## Manual checks

1. Import a PDF and DRM-free examples of each ebook format. Check titles, page turns and the chapter list. Repeat the same import and verify the shelf count stays unchanged.
2. Bookmark a spread and mark a page. Reload offline and reopen the book. Check the bookmark and mark, then export an annotated PDF.
3. With the app already cached, disable networking and import a new ebook. Check that it opens with no external requests.

## Sources

Based on proclus381/folio at 6c78697b0489fb5304d8665b91c0c5f430307aea. No root license was present in the cloned snapshot. Check permissions before redistributing.

The parser files and prebuilt compression modules in vendor/foliate come from johnfactotum/foliate-js at 78914aef4466eb960965702401634c2cb348e9b1. See the included Foliate, zip.js and fflate license notices.

The bundled FB2 parser restricts cover loading to embedded images so imported books cannot request a remote cover.

## Online backup

See [Google Drive setup and restore instructions](GOOGLE_DRIVE.md).
