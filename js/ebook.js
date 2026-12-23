// Build a stable, local reading copy. Folio can then use its normal page,
// annotation and backup paths without having to repeat layout on each open.


async function parse(file) {
  if (/\.epub$/i.test(file.name)) {
    const { EPUB } = await import('../vendor/foliate/epub.js');
    const zip = await import('../vendor/foliate/vendor/zip.js');
    zip.configure({ useWebWorkers: false });
    const reader = new zip.ZipReader(new zip.BlobReader(file));
    const entries = new Map((await reader.getEntries()).map(e => [e.filename, e]));
    const book = await new EPUB({
      loadText: name => entries.get(name)?.getData(new zip.TextWriter()),
      loadBlob: name => entries.get(name)?.getData(new zip.BlobWriter()),
      getSize: name => entries.get(name)?.uncompressedSize || 0,
    }).init();
    return book;
  }
  if (/\.fb2$/i.test(file.name)) {
    const { makeFB2 } = await import('../vendor/foliate/fb2.js');
    return makeFB2(file);
  }
  const { MOBI, isMOBI } = await import('../vendor/foliate/mobi.js');
  const { unzlibSync } = await import('../vendor/foliate/vendor/fflate.js');
  if (!await isMOBI(file)) throw new Error('Invalid Kindle file');
  return new MOBI({ unzlib: unzlibSync }).open(file);
}

function label(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(label).join(', ');
  return label(value.name || Object.values(value)[0]);
}

// Only read text and image references. Never attach book markup to the app.
function* blocks(root) {
  let text = '';
  function* flush(heading = 0) {
    const line = text.replace(/[\s\u0000-\u001f]+/g, ' ').trim();
    text = '';
    if (line) yield { line, heading };
  }
  function* visit(node, heading = 0) {
    if (node.nodeType === 3 || node.nodeType === 4) {
      text += node.data;
      return;
    }
    const tag = node.localName?.toLowerCase();
    if (!tag || /^(script|style|head|noscript|iframe|object|template)$/.test(tag) || node.hasAttribute('hidden')) return;
    const boundary = /^(p|br|div|li|blockquote|section|article|pre|tr|td|h[1-6]|img|image|hr)$/.test(tag);
    if (boundary) yield* flush(heading);
    if (tag === 'img' || tag === 'image') yield { image: node };
    const level = /^h[1-6]$/.test(tag) ? Number(tag[1]) : heading;
    for (const child of node.childNodes) yield* visit(child, level);
    if (boundary) yield* flush(level);
  }
  yield* visit(root);
  yield* flush();
}

async function illustration(book, section, node) {
  const src = node.getAttribute('src') || node.getAttribute('href') || node.getAttribute('xlink:href');
  if (/^data:image\//i.test(src)) return (await fetch(src)).blob();
  if (src && section.resolveHref && book.loadBlob) {
    const path = section.resolveHref(src).split('#')[0];
    return book.loadBlob(path);
  }
  const index = Number(node.getAttribute('recindex'));
  if (index && book.mobi) return new Blob([await book.mobi.loadResource(index - 1)]);
  if (src?.startsWith('kindle:embed:') && book.loadResourceBlob) return (await book.loadResourceBlob(src))[0];
}

async function picture(pdf, blob) {
  if (!blob?.size) return null;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  const limit = matchMedia('(max-width: 700px)').matches ? 1200 : 1800;
  const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const jpg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .91));
  canvas.width = canvas.height = 1;
  return pdf.embedJpg(await jpg.arrayBuffer());
}

async function sameImage(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  const left = new Uint8Array(await a.arrayBuffer());
  const right = new Uint8Array(await b.arrayBuffer());
  return left.every((byte, index) => byte === right[index]);
}

export async function convertEbook(file, progress) {
  const book = await parse(file);
  try {
    const { PDFDocument, StandardFonts } = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
    const pdf = await PDFDocument.create();
    const title = label(book.metadata?.title) || file.name.replace(/\.[^.]+$/, '');
    const author = label(book.metadata?.author);
    pdf.setTitle(title);
    pdf.setAuthor(author);
    const regular = await pdf.embedFont(StandardFonts.TimesRoman);
    const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
    const outline = [];
    const width = 432, height = 648, margin = 40, measure = width - margin * 2;
    let page, y, content = false;
    function newPage() {
      page = pdf.addPage([width, height]);
      y = height - margin;
    }
    const coverBlob = await Promise.resolve().then(() => book.getCover()).catch(() => null);
    const cover = await picture(pdf, coverBlob).catch(() => null);
    if (cover) {
      newPage();
      const box = cover.scaleToFit(width, height);
      page.drawImage(cover, { ...box, x: (width - box.width) / 2, y: (height - box.height) / 2 });
    }
    const sectionPages = new Map();
    let lastYield = performance.now();
    // Long sections can otherwise block input and prevent progress from painting.
    async function yieldToBrowser(index) {
      progress?.(index + 1, book.sections.length);
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
    for (const [index, section] of book.sections.entries()) {
      if (!section || section.linear === 'no') continue;
      if (performance.now() - lastYield > 80) await yieldToBrowser(index);
      const doc = await section.createDocument();
      if (doc.querySelector('parsererror')) throw new Error('Unreadable ebook section');
      page = null;
      sectionPages.set(index, pdf.getPageCount() + 1);
      for (const { line, heading, image } of blocks(doc.body || doc.documentElement)) {
        if (performance.now() - lastYield > 80) await yieldToBrowser(index);
        if (image) {
          const blob = await illustration(book, section, image).catch(() => null);
          if (!content && cover && await sameImage(coverBlob, blob)) continue;
          const img = await picture(pdf, blob).catch(() => null);
          if (!img) continue;
          const box = img.scaleToFit(measure, height - margin * 2);
          if (!page || y - box.height < margin) newPage();
          y -= box.height;
          page.drawImage(img, { ...box, x: (width - box.width) / 2, y });
          y -= 10;
          content = true;
          continue;
        }
        content = true;
        const font = heading ? bold : regular;
        const size = heading ? 19 : 14;
        const leading = size * 1.38;
        if (!page || y < margin + leading * (heading ? 3 : 1)) newPage();
        if (heading) outline.push({ title: line, page: pdf.getPageCount(), depth: heading - 1 });

        // Standard PDF fonts cover Western text. Rasterize other paragraphs
        // line by line using browser font fallback instead of dropping glyphs.
        let ctx;
        try { font.encodeText(line); } catch {
          const canvas = document.createElement('canvas');
          canvas.width = measure * 3;
          canvas.height = Math.ceil(leading * 3);
          ctx = canvas.getContext('2d');
          ctx.scale(3, 3);
          ctx.font = (heading ? 'bold ' : '') + size + 'px serif';
        }
        const length = s => ctx ? ctx.measureText(s).width : font.widthOfTextAtSize(s, size);
        async function draw(s) {
          if (performance.now() - lastYield > 80) await yieldToBrowser(index);
          if (y < margin + leading) newPage();
          if (ctx) {
            ctx.clearRect(0, 0, measure, leading + 1);
            ctx.fillText(s, 0, size);
            const png = await pdf.embedPng(ctx.canvas.toDataURL());
            page.drawImage(png, { x: margin, y: y - leading, width: measure, height: leading });
          } else page.drawText(s, { x: margin, y: y - size, size, font });
          y -= leading;
        }
        let row = '', used = 0;
        const space = length(' ');
        for (const word of line.split(' ')) {
          const wordWidth = length(word);
          if (row && used + space + wordWidth > measure) {
            await draw(row);
            row = '';
            used = 0;
          }
          if (row) {
            row += ' ';
            used += space;
          }
          if (wordWidth <= measure) {
            row += word;
            used += wordWidth;
            continue;
          }
          for (const char of word) {
            if (row && length(row + char) > measure) {
              await draw(row);
              row = '';
            }
            row += char;
          }
          used = length(row);
        }
        if (row) await draw(row);
        y -= heading ? 12 : 6;
      }
      section.unload?.();
    }
    if (!content) throw new Error('No readable content');
    // MOBI often uses styled paragraphs for chapter titles.
    if (!outline.length && book.toc && book.resolveHref) {
      async function addLinks(items, depth) {
        for (const item of items) {
          if (item.href) {
            const dest = await Promise.resolve().then(() => book.resolveHref(item.href)).catch(() => null);
            const page = sectionPages.get(dest?.index);
            if (page && page <= pdf.getPageCount() && item.label) {
              outline.push({ title: label(item.label), page, depth });
            }
          }
          if (item.subitems) await addLinks(item.subitems, depth + 1);
        }
      }
      await addLinks(book.toc, 0);
    }
    return { bytes: await pdf.save(), outline };
  } finally {
    book.destroy?.();
  }
}
