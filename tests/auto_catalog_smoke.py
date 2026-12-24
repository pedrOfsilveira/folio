"""Run with Chromium and Python Playwright on a local Folio server."""
from shutil import which
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'), args=['--enable-unsafe-swiftshader'])
    p = browser.new_page(locale='pt-BR', viewport={'width':375,'height':800})
    errors, queries = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.route('https://**/*', lambda r:r.abort())
    def search(route):
        title = parse_qs(urlparse(route.request.url).query)['q'][0]
        queries.append(title)
        hits = [{'key':'/works/OL2W','title':'Dom Casmurro','author_name':['Machado de Assis'],
                 'subject':['Romance','Ficção brasileira'],'first_publish_year':1899,'ratings_average':4.5,
                 'ratings_count':24,'cover_i':1}]
        if title=='Ambiguous':
            hits=[{'key':'/works/OL1W','title':title,'author_name':['One']},
                  {'key':'/works/OL2W','title':title,'author_name':['Two']}]
        route.fulfill(json={'docs':hits})
    p.route('https://openlibrary.org/search.json*',search)
    p.route('https://openlibrary.org/works/OL2W.json',lambda r:r.fulfill(json={'description':'Bentinho relembra sua juventude no Rio de Janeiro e sua relação com Capitu. ' * 6}))
    p.route('https://covers.openlibrary.org/**',lambda r:r.fulfill(path='icons/icon-192.png',content_type='image/png'))
    p.goto('http://127.0.0.1:3000/')
    p.wait_for_function('window.folio?.reader && folio.ui && navigator.serviceWorker.controller', timeout=90000)
    p.evaluate("""async () => {
      const {PDFDocument}=await import('/vendor/pdf-lib/pdf-lib.esm.min.js');
      window.bookFile=async title=>{
        const pdf=await PDFDocument.create(); pdf.setTitle(title);
        pdf.addPage([350,500]).drawText(title,{x:10,y:400,size:22});
        pdf.addPage([350,500]);
        return new File([await pdf.save()],title+'.pdf',{type:'application/pdf'});
      };
      await folio.addFiles(await Promise.all(['Dom Casmurro','Ambiguous'].map(bookFile)));
      await folio.ui.openDetails(folio.metas.find(b=>b.title==='Dom Casmurro'));
    }""")
    expect(p.locator('.book-score')).to_contain_text('4,5',timeout=30000)
    expect(p.locator('.book-author')).to_have_text('Machado de Assis')
    expect(p.locator('.synopsis')).to_be_visible()
    p.wait_for_function('!folio.autoCatalog.queue.size')
    assert len(queries)==2,queries
    assert p.evaluate("!folio.metas.find(m=>m.title==='Ambiguous').catalog")
    expect(p.locator('.read-more')).to_be_visible()
    p.click('.read-more')
    expect(p.locator('.read-more')).to_have_text('Mostrar menos')
    for width in [320,375,1200]:
        p.set_viewport_size({'width':width,'height':800})
        assert p.evaluate('document.querySelector("#panel-body").scrollWidth<=document.querySelector("#panel-body").clientWidth+1')
    p.evaluate('folio.ui.closePanel()')
    p.context.set_offline(True)
    p.evaluate("async()=>folio.addFiles([await bookFile('Offline book')])")
    assert len(queries)==2
    p.context.set_offline(False)
    p.wait_for_function('!folio.autoCatalog.queue.size')
    assert queries[-1]=='Offline book'
    p.evaluate('folio.ui.openSettings()')
    p.click('#st-catalog')
    p.evaluate("async()=>folio.addFiles([await bookFile('Private book')])")
    assert len(queries)==3 and not errors,(queries,errors)
    print('Automatic import, ambiguous match, synopsis, offline retry, responsive layout and opt-out passed')
    browser.close()
