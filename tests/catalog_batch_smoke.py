"""Run against Folio on port 3000. Chromium, Playwright, simulated catalogs."""
from shutil import which
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'), args=['--enable-unsafe-swiftshader'])
    p = browser.new_page(locale='pt-BR', viewport={'width':375,'height':800})
    calls, errors, held = [], [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(45000)

    def catalog(route):
        req = route.request
        url = urlparse(req.url)
        query = parse_qs(url.query).get('q',[''])[0]
        if url.hostname == 'openlibrary.org':
            if url.path.startswith('/works/'):
                return route.fulfill(json={'description':'Resumo'})
            calls.append(query)
            hit = {'key':'/works/OL1W','title':query,'author_name':['Autor'],'cover_i':1}
            if query.startswith('title:'):
                docs = [dict(hit, title=f'Grupo {i}', key=f'/works/OL{i+1}W') for i in range(5)]
                return route.fulfill(json={'docs':docs, 'numFound':6 if truncated else 5})
            if query == 'Falha' and calls.count(query) == 1:
                return route.fulfill(status=429,headers={'Retry-After':'1','Access-Control-Expose-Headers':'Retry-After'},json={})
            if query == 'Pausa':
                held.append(route)
                return
            if query == 'Duplo' and calls.count(query) == 1:
                return route.fulfill(json={'docs':[hit,dict(hit,key='/works/OL2W')]})
            return route.fulfill(json={'docs':[] if query == 'Alternativa' else [hit]})
        if url.hostname == 'www.googleapis.com' and url.path == '/books/v1/volumes':
            assert req.headers['x-goog-api-key'] == 'mock-only'
            calls.append('Google ' + query)
            return route.fulfill(json={'items':[{'id':'abc','volumeInfo':{'title':query,'authors':['Autor']}}]})
        errors.append(req.url)
        route.abort()

    p.route('https://**/*', catalog)
    p.goto('http://127.0.0.1:3000/')
    p.wait_for_function('window.folio?.reader && folio.ui && navigator.serviceWorker.controller', timeout=90000)
    p.evaluate("""async () => {
      window.store = await import('/js/store.js');
      const {chooseLook} = await import('/js/textures.js');
      folio.autoCatalog.enabled = false;
      const image = await (await fetch('/icons/icon-192.png')).blob();
      for (const [i,title] of ['Manual','Mesmo','Mesmo','Duplo','Falha','Pausa','Alternativa'].entries()) {
        const id = 'test'+i;
        const m = {id,title,author:'',pages:40,spread:6,bookmarks:[3],fileName:id+'.pdf',
          aspect:0.7,size:1000,addedAt:Date.now()+i,pageTone:'#ffffff',look:chooseLook(id,title)};
        if (!i) m.catalog = {genre:'Meu gênero'};
        if (i===1) { m.hasCatalogCover=true; m.look.catalog=true; }
        await store.addBook(m,new Blob(['pdf']),image,null,i===1 ? image : null);
      }
      await folio.loadLibrary('test1');
      folio.ui.openIndex();
    }""")
    p.click('#catalog-batch summary')
    start = p.locator('[data-batch=start]')
    status = p.locator('#catalog-batch output')
    cancel = p.locator('[data-batch=cancel]')
    retry = p.locator('[data-batch=retry]')
    expect(start).to_contain_text('(6)')
    p.click('[data-batch=pick]')
    expect(start).to_be_disabled()
    for i in range(5):
        p.click(f'.rows [data-id=test{i}]')
    expect(start).to_contain_text('(4)')
    p.context.set_offline(True)
    start.click()
    expect(status).to_contain_text('Aguardando conexão')
    p.evaluate('folio.ui.closePanel(); folio.ui.openIndex()')
    expect(cancel).to_be_visible()
    assert not calls
    p.context.set_offline(False)
    expect(status).to_contain_text('Concluído 4/4',timeout=45000)
    expect(status).to_contain_text('1 com erro')
    expect(status).to_contain_text('1 sem correspondência segura')
    assert sorted(calls) == ['Duplo','Falha','Mesmo'], calls
    assert p.evaluate("""async () => {
      const books = await store.listBooks();
      const get = i => books.find(m => m.id==='test'+i);
      return get(0).catalog.genre==='Meu gênero' && !get(3).catalog && !get(4).catalog &&
        get(1).look.catalog && get(1).spread===6 && get(1).bookmarks[0]===3 &&
        (await store.getCover(['catalog','test1'])).size && (await store.getCover('test1')).size &&
        get(1).author==='Autor' && get(2).catalog.synopsis==='Resumo';
    }""")
    p.locator('.batch-review button').first.click()
    expect(p.locator('.catalog-editor input[type=search]')).to_be_visible()
    p.evaluate('folio.ui.openIndex()')
    retry.click()
    expect(status).to_contain_text('Concluído 2/2',timeout=45000)
    assert sorted(calls[3:]) == ['Duplo','Falha']
    expect(start).to_contain_text('(2)')
    with p.expect_request('**/search.json?q=Pausa*'):
        start.click()
    cancel.click()
    expect(status).to_contain_text('Cancelado')
    held[0].fulfill(json={'docs':[{'key':'/works/OL1W','title':'Pausa','author_name':['Autor']}]})
    assert 'Alternativa' not in calls, calls
    p.evaluate('folio.ui.openSettings()')
    p.fill('#books-key','mock-only')
    p.click('#toggle-books')
    p.evaluate('folio.ui.openIndex()')
    p.click('[data-batch=pick]')
    p.click('.rows [data-id=test6]')
    p.check('#catalog-batch input')
    start.click()
    expect(status).to_contain_text('Concluído 1/1',timeout=45000)
    assert calls[-2:]==['Alternativa','Google Alternativa'],calls
    assert p.evaluate("""async () => {
      const books = await store.listBooks();
      return !books.find(m=>m.id==='test5').catalog && books.find(m=>m.id==='test6').catalog.googleId==='abc';
    }""")
    # An edit in another tab wins even when a matching response arrives later.
    p.evaluate('''async () => {
      const m = folio.metas.find(m => m.id === 'test5');
      await store.putBook({...m, catalog:{publisher:'Manual'}, spread:12});
      if (await store.applyLookup(m, {catalog:{publisher:'Late'}})) throw Error('Overwrote manual edit');
      const saved = (await store.listBooks()).find(m => m.id === 'test5');
      if (saved.catalog.publisher !== 'Manual' || saved.spread !== 12) throw Error('Lost progress');
      Object.defineProperty(navigator, 'language', {value:'en-US',configurable:true});
      folio.ui.openIndex();
    }''')
    expect(start).to_contain_text('Search all missing')
    expect(p.locator('#catalog-batch input')).not_to_be_checked()
    p.evaluate('''async () => {
      const template = folio.metas.find(m=>m.id==='test5');
      const cover = await store.getCover(template.id);
      for (let i=0; i<5; i++) {
        await store.addBook({...template,id:'group'+i,title:'Grupo '+i},new Blob(['pdf']),cover);
      }
      await folio.loadLibrary('group0');
      folio.ui.openIndex();
    }''')
    truncated = True
    start.click()
    expect(status).to_contain_text('5 no safe match', timeout=30000)
    truncated = False
    retry.click()
    expect(status).to_contain_text('5 updated', timeout=30000)
    assert len([q for q in calls if ' OR ' in q]) == 2, calls
    assert not errors, errors
    print('Existing library, selection, deduplication, offline resume, retry, review, cancellation, consent and preservation passed')
    browser.close()
