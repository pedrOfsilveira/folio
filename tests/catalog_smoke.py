"""Run with Chromium, Python Playwright and Folio at localhost:3000."""
from shutil import which
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'), args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(locale='pt-BR', service_workers='block', viewport={'width':375,'height':800})
    page.set_default_timeout(25000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('https://**/*', lambda r: r.abort())
    def search(route):
        if 'q=quota' in route.request.url:
            return route.fulfill(status=429,json={})
        route.fulfill(json={'docs':[
            {'key':'/works/OL1W', 'title':'Outro livro'},
            {'key':'/works/OL2W', 'title':'Dom Casmurro','author_name':['Machado de Assis'],
             'cover_i':1,'subject':['Romance'],'ratings_average':4.5,'ratings_count':100,
             'editions':{'docs':[{'isbn':['9788525406798'],'publisher':['LPM']}]}}]})
    page.route('https://openlibrary.org/search.json*', search)
    page.route('https://openlibrary.org/works/OL2W.json', lambda r:r.fulfill(json={'description':{'value':'Uma **obra**.'}}))
    page.route('https://covers.openlibrary.org/**', lambda r:r.fulfill(path='icons/icon-192.png', content_type='image/png'))
    page.goto('http://127.0.0.1:3000/')
    page.wait_for_function('window.folio?.shelf && folio.ui && folio.reader')
    page.evaluate("""async () => {
      const store=await import('/js/store.js');
      const {chooseLook}=await import('/js/textures.js');
      const m={id:'m1',title:'Dom Casmurro',author:'',pages:180,spread:5,bookmarks:[8],
        aspect:0.7,size:1000,fileName:'m1.pdf',originalName:'m1.epub',fingerprint:'ebook-123',
        look:chooseLook('m1','Dom Casmurro'),addedAt:Date.now(),pageTone:'#ffffff'};
      const blob=await (await fetch('/icons/icon-192.png')).blob();
      await store.addBook(m,new Blob(['pdf']),blob,new Blob(['epub']));
      await folio.loadLibrary('m1');
      await folio.ui.openDetails(folio.metas[0]);
    }""")
    page.click('.catalog-editor summary')
    page.fill('#catalog input[type=search]','Dom Casmurro')
    page.click('#catalog form button')
    hit=page.locator('.catalog-results button').first
    expect(hit).to_contain_text('Machado de Assis')
    hit.click()
    expect(page.locator('#catalog textarea')).to_have_value('Uma obra.')
    expect(page.locator('#catalog .filename')).to_contain_text('Machado de Assis - Dom Casmurro.epub')
    expect(page.locator('.use-cover')).to_be_checked()
    assert page.evaluate('document.querySelector("#panel-body").scrollWidth<=document.querySelector("#panel-body").clientWidth+1')
    page.click('#catalog .apply')
    expect(page.locator('#catalog > .quiet')).to_contain_text('4.5/5')
    assert page.evaluate("folio.metas[0].look.catalog && folio.metas[0].spread===5")
    with page.expect_download() as d:
        page.click('#d-original')
    assert d.value.suggested_filename == 'Machado de Assis - Dom Casmurro.epub'
    page.click('.catalog-editor summary')
    page.fill('#catalog input[type=search]', '978-8525406798')
    page.click('#catalog form button')
    expect(hit).to_contain_text('LPM')
    page.fill('#catalog input[type=search]', 'quota')
    page.click('#catalog form button')
    expect(page.locator('#catalog [role=status]')).to_contain_text('Muitas buscas')
    page.click('#catalog .manual')
    page.fill('#catalog [name=title]', 'A/B: C?')
    expect(page.locator('#catalog .filename')).to_contain_text('A B C.epub')
    page.click('#catalog .cancel')
    assert page.evaluate("""async () => {
      const store=await import('/js/store.js');
      const {makeBackup,openBackup,restoreBackup}=await import('/js/backup.js');
      const data=await openBackup(await makeBackup(await store.listBooks()));
      await store.deleteBook('m1');
      const {added:[m]}=await restoreBackup(data,[]);
      return m.title==='Dom Casmurro' && m.catalog.genre==='Romance' && m.spread===5 &&
        m.bookmarks[0]===8 && m.fileName==='Machado de Assis - Dom Casmurro.pdf' &&
        (await store.getCover(['catalog','m1'])).size>100 && (await store.getCover('m1')).size>100 &&
        await (await store.getOriginal('m1')).text()==='epub';
    }""")
    assert not errors, errors
    print('Catalog search, ranking, review, cover, rename, cancel, quota and backup passed')
    browser.close()
