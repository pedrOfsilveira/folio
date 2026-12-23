"""Run with Python, Playwright, Pillow and a local Folio server on port 3000."""
from io import BytesIO
from shutil import which
from zipfile import ZipFile

from PIL import Image
from playwright.sync_api import sync_playwright


def epub(first_image):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml", """<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>""")
        z.writestr("book.opf", """<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Illustrations</dc:title>
        <dc:identifier id="id">test</dc:identifier><dc:language>en</dc:language></metadata>
        <manifest><item id="cover" properties="cover-image" href="cover.png" media-type="image/png"/>
        <item id="art" href="map.png" media-type="image/png"/>
        <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="chapter"/></spine></package>""")
        z.writestr("chapter.xhtml", f"""<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Test</title></head>
        <body><img src="{first_image}.png#view"/><h1>First chapter</h1><p>Opening sentence.</p></body></html>""")
        for name, color in (("cover", "red"), ("map", "green")):
            image = BytesIO()
            Image.new("RGB", (100, 40), color).save(image, "PNG")
            z.writestr(name + ".png", image.getvalue())
    return out.getvalue()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which("chromium"))
    page = browser.new_page(service_workers="block")
    # Test the import path independently of GPU availability.
    page.route("**/js/main.js", lambda route: route.fulfill(body="", content_type="application/javascript"))
    page.goto("http://127.0.0.1:3000/")
    page.set_input_files("#file-input", [
        dict(name="invalid.epub", mimeType="application/epub+zip", buffer=b"invalid"),
        *[dict(name=name + ".epub", mimeType="application/epub+zip", buffer=epub(name))
          for name in ("map", "cover")],
    ])
    result = page.evaluate("""async () => {
        const {importFiles} = await import('/js/library.js');
        const {getFile} = await import('/js/store.js');
        const {openPdf} = await import('/js/pdfdoc.js');
        const files = [...document.querySelector('#file-input').files];
        const {added, failed} = await importFiles(files, []);
        const {known} = await importFiles(files.slice(1), added);
        const checks = [];
        for (const meta of added) {
            const pdf = await openPdf(await (await getFile(meta.id)).arrayBuffer());
            const page = await pdf.getPage(2);
            const text = (await page.getTextContent()).items.map(it => it.str).join(' ');
            const ops = await page.getOperatorList();
            checks.push([meta.outline[0].title, meta.outline[0].page, text.includes('Opening sentence.'),
                ops.argsArray.some(args => args?.[0]?.toString().startsWith('img_'))]);
            await pdf.destroy();
        }
        return [failed, known.length, checks];
    }""")
    assert result == [["invalid.epub"], 2, [
        ["First chapter", 2, True, True], ["First chapter", 2, True, False]
    ]], result
    print("Ebook import checks passed")

    # Verify original files survive a backup round trip.
    page.evaluate("""async () => {
        const store = await import('/js/store.js');
        const {makeBackup, openBackup, restoreBackup} = await import('/js/backup.js');
        const books = await store.listBooks();
        const backup = await makeBackup(books);
        for (const book of books) {
            await store.deleteBook(book.id);
            if (await store.getOriginal(book.id)) throw Error('Original was not removed');
        }
        const {added} = await restoreBackup(await openBackup(backup), []);
        const files = [...document.querySelector('#file-input').files];
        for (const book of added) {
            const original = await store.getOriginal(book.id);
            const source = files.find(f => f.name === book.originalName);
            const a = new Uint8Array(await original.arrayBuffer());
            const b = new Uint8Array(await source.arrayBuffer());
            if (a.length !== b.length || !a.every((v, i) => v === b[i])) throw Error('Backup changed the original');
        }
    }""")
    # Exercise the note editor and merged restores without a WebGL device.
    page.evaluate("""async () => {
        const {listBooks} = await import('/js/store.js');
        const notes = await import('/js/sticky.js');
        const r = window.testReader = {
            meta: (await listBooks())[0], ink: {aspect: .7}, app: {ui: {pokeChrome() {}, hideToast() {}}},
            placingNote: true, pageName: String, onInkChanged() {}
        };
        window.tapNote = () => {
            if (!notes.noteDown(r, {page: 2, u: .45, v: .5})) throw Error('Missed note');
            notes.finishNote(r, false);
        };
        window.tapNote();
    }""")
    page.fill('#sticky-editor textarea', 'Remember this')
    page.click('#sticky-editor [title="Mint"]')
    page.click('#sticky-editor canvas')
    page.click('#sticky-save')
    page.wait_for_selector('#sticky-editor', state='detached')
    page.evaluate("""async () => {
        const {listBooks} = await import('/js/store.js');
        const {makeBackup, openBackup} = await import('/js/backup.js');
        window.noteBackup = await openBackup(await makeBackup(await listBooks()));
        window.tapNote();
    }""")
    assert page.input_value('#sticky-editor textarea') == 'Remember this'
    page.click('#sticky-delete')
    page.click('#sticky-delete')
    page.wait_for_selector('#sticky-editor', state='detached')
    assert page.evaluate("""async () => {
        const {restoreBackup} = await import('/js/backup.js');
        const {listBooks} = await import('/js/store.js');
        const r = window.testReader;
        if (r.meta.stickies.length) throw Error('Delete failed');
        const books = await listBooks();
        const result = await restoreBackup(window.noteBackup, books);
        await restoreBackup(window.noteBackup, books);
        const {stickies} = (await listBooks()).find(b => b.id === r.meta.id);
        return [result.marked.includes(r.meta.id), stickies.length, stickies[0].color, stickies[0].paths.length];
    }""") == [True, 1, 'Mint', 1]
    print("Sticky note save, delete and restore checks passed")
    browser.close()
    print("Originals and backup checks passed")
