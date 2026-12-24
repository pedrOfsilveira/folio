"""Chromium + Python Playwright, Folio on localhost:3000. All external requests intercepted."""
from shutil import which
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'), args=['--enable-unsafe-swiftshader'])
    p = browser.new_page(locale='pt-BR', viewport={'width':375,'height':800})
    errors, calls = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(60000)

    def intercept(route):
        request = route.request
        url = urlparse(request.url)
        query = parse_qs(url.query).get('q', [''])[0]
        if url.hostname == 'openlibrary.org':
            if url.path.startswith('/works/'):
                return route.fulfill(json={'description':'Primeira fonte'})
            calls.append(('OL', query))
            hit = {'key':'/works/OL1W', 'title':query, 'author_name':['Autor']}
            return route.fulfill(json={'docs':[hit] if query == 'Primeiro' else []})
        if url.hostname != 'www.googleapis.com' or url.path != '/books/v1/volumes':
            errors.append(request.url)
            return route.abort()
        if request.method == 'OPTIONS':
            return route.fulfill(headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'})
        calls.append(('GB', query))
        assert request.headers.get('x-goog-api-key') == 'mock-only'
        assert 'authorization' not in request.headers and 'mock-only' not in request.url
        if query == 'quota':
            return route.fulfill(status=429, headers={'Retry-After':'1','Access-Control-Expose-Headers':'Retry-After'}, json={})
        volume = {'id':'Vol_1', 'volumeInfo':{
            'title':query, 'authors':['Outro Autor'], 'publisher':'Editora',
            'description':'<img src="https://invalid.example">', 'categories':['Ficção'],
            'industryIdentifiers':[{'type':'ISBN_13','identifier':'9788525406798'}],
            'averageRating':4.5, 'ratingsCount':9}}
        items = [volume, dict(volume, id='Vol2')] if query == 'Duplo' else [volume]
        route.fulfill(json={'items':items})

    p.route('https://**/*', intercept)
    p.goto('http://127.0.0.1:3000/')
    p.wait_for_function('window.folio?.reader && folio.ui && navigator.serviceWorker.controller', timeout=90000)
    p.evaluate("""async () => {
      const {PDFDocument} = await import('/vendor/pdf-lib/pdf-lib.esm.min.js');
      window.add = async title => {
        const pdf = await PDFDocument.create();
        pdf.setTitle(title);
        pdf.addPage([350,500]).drawText(title);
        await folio.addFiles([new File([await pdf.save()],title+'.pdf',{type:'application/pdf'})]);
      };
      window.book = title => folio.metas.find(b => b.title === title);
      await add('Privado');
    }""")
    p.wait_for_function('!folio.autoCatalog.queue.size')
    p.evaluate('folio.ui.openSettings()')
    p.fill('#books-key','mock-only')
    assert calls == [('OL','Privado')] and not errors, (calls,errors)
    p.click('#toggle-books')
    p.evaluate('folio.ui.closePanel()')
    for title in ['Primeiro','Duplo','Segundo']:
        p.evaluate('title => add(title)', title)
        p.wait_for_function('!folio.autoCatalog.queue.size')
    assert calls[1:] == [('OL','Primeiro'),('OL','Duplo'),('GB','Duplo'),('OL','Segundo'),('GB','Segundo')], calls
    assert p.evaluate("""book('Primeiro').catalog.work && !book('Duplo').catalog &&
      book('Segundo').catalog.googleId === 'Vol_1' && book('Segundo').catalog.publisher === 'Editora'""")
    p.evaluate("""async () => {
      const m = book('Privado');
      m.catalog = {genre:'Manual'};
      m.hasCatalogCover = true;
      m.look.catalog = true;
      m.bookmarks = [1];
      const store = await import('/js/store.js');
      const cover = await (await fetch('/icons/icon-192.png')).blob();
      await store.addBook(m, await store.getFile(m.id), cover, null, cover);
      await folio.ui.openDetails(m);
    }""")
    p.click('.catalog-editor summary')
    p.fill('#catalog input[type=search]', 'quota')
    p.click('.search-google')
    expect(p.locator('.catalog-editor [role=status]')).to_contain_text('Muitas buscas')
    p.fill('#catalog input[type=search]', '978-8525406798')
    p.click('.search-google')
    expect(p.locator('.catalog-results a')).to_have_attribute('href','https://books.google.com/books?id=Vol_1', timeout=16000)
    assert calls[-1] == ('GB','isbn:9788525406798')
    p.click('.catalog-results button')
    expect(p.locator('#catalog [name=genre]')).to_have_value('Manual')
    expect(p.locator('#catalog .rename')).not_to_be_checked()
    p.click('.apply')
    expect(p.locator('#catalog > .google-source a')).to_have_text('Google Livros')
    expect(p.locator('.synopsis')).to_have_text('<img src="https://invalid.example">')
    assert p.evaluate("""async () => {
      const store = await import('/js/store.js');
      const m = (await store.listBooks()).find(b => b.title === 'Privado');
      return m.catalog.genre === 'Manual' && m.catalog.googleId === 'Vol_1' &&
        m.look.catalog && m.bookmarks[0] === 1 && (await store.getCover(['catalog',m.id])).size &&
        !JSON.stringify([localStorage,sessionStorage,m]).includes('mock-only');
    }""")
    p.evaluate('folio.ui.openSettings()')
    p.click('#toggle-books')
    p.evaluate("async () => { folio.ui.closePanel(); await add('Desligado'); }")
    p.wait_for_function('!folio.autoCatalog.queue.size')
    assert calls[-1] == ('OL','Desligado') and not errors, (calls,errors)
    p.evaluate('folio.ui.openSettings()')
    p.fill('#books-key','mock-only')
    p.click('#toggle-books')
    p.context.set_offline(True)
    p.reload()
    p.wait_for_function('window.folio?.reader && folio.ui && folio.metas.some(m=>m.title==="Segundo")', timeout=90000)
    p.evaluate('folio.ui.openDetails(folio.metas.find(m=>m.title==="Segundo"))')
    expect(p.locator('#catalog > .google-source a')).to_have_text('Google Livros')
    p.wait_for_function('document.querySelector(".google-badge")?.naturalWidth === 62')
    assert not p.locator('.search-google').count() and not errors, errors
    print('Google Books consent, priority, ambiguity, manual review, attribution and opt-out passed')
    browser.close()
