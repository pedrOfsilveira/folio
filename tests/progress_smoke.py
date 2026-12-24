"""Run with Playwright, Chromium and Folio on localhost:3000. No Google account required."""
from shutil import which
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright, expect

records = {}
writes = []
errors = []


def drive(route):
    req = route.request
    url = urlparse(req.url)
    if req.method == 'OPTIONS':
        return route.fulfill(headers={'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH'})
    assert req.headers['authorization'] == 'Bearer test'
    assert url.path.startswith('/drive/v3/files')
    if req.method == 'GET':
        params = parse_qs(url.query)
        assert params['spaces'] == ['appDataFolder']
        q = params['q'][0]
        if 'snapshot' in q:
            return route.fulfill(json={'files': []})
        assert 'folio-place-v1-' in q
        return route.fulfill(json={'files': [f for f in records.values() if f['name'] in q]})
    data = req.post_data_json
    assert set(data['appProperties']) == {'page', 'time', 'writer'}
    assert 'secret' not in req.post_data
    if req.method == 'POST':
        assert data['parents'] == ['appDataFolder']
        assert set(data) == {'name', 'parents', 'appProperties'}
        uid = str(len(records) + 1)
        records[uid] = dict(data, id=uid)
    else:
        assert req.method == 'PATCH' and set(data) == {'appProperties'}
        uid = url.path.split('/')[-1]
        assert records[uid]['appProperties']['writer'] == data['appProperties']['writer']
        records[uid].update(data)
    writes.append((uid, data['appProperties']['page']))
    route.fulfill(json={'id': uid})


def device(browser, name):
    p = browser.new_page(service_workers='block')
    p.on('pageerror', lambda error: errors.append(str(error)))
    p.route('**/js/main.js', lambda r: r.fulfill(body='', content_type='application/javascript'))
    p.route('https://www.googleapis.com/**', drive)
    p.route('https://accounts.google.com/gsi/client', lambda r: r.fulfill(
        content_type='application/javascript', body="""window.google={accounts:{oauth2:{
        initTokenClient:o=>({requestAccessToken(){o.callback({access_token:'test'})}}),
        hasGrantedAllScopes:()=>true}}}"""))
    p.goto('http://127.0.0.1:3000/')
    p.evaluate("""async name => {
      const {Reader} = await import('/js/reader.js');
      const {mountDrive} = await import('/js/drive-ui.js');
      const meta = {id:name, fingerprint:'secret-file', title:'secret', pages:80, spread:0,
        stickies:[{text:'secret'}], bookmarks:[5]};
      // Real persistence and page mapping, with instant 3D transitions.
      const r = window.r = Object.assign(Object.create(Reader.prototype), {
        active:true, phase:'reading', meta, d:{from:1,pages:80}, s:0, side:1,
        alone:1, flights:[], zoomTarget:1, rest:{z:1},
        goToSpread(s,side){ this.s=s; this.side=side; this.saveSpread() },
        look(side){ this.side=side; this.saveSpread() },
      });
      r.app = {metas:[meta],reader:r};
      window.turn = n => r.goToSpread(r.spreadWith(n),r.sideWith(n));
      window.wake = () => window.dispatchEvent(new Event('focus'));
      window.questions = [];
      window.confirm = question => {questions.push(question); return !window.decline};
      const panel=document.createElement('section');
      document.body.replaceChildren(panel);
      mountDrive(panel,r.app);
    }""", name)
    expect(p.locator('#drive-connect')).to_have_text('Load Google sign-in')
    p.click('#drive-connect')
    expect(p.locator('#drive-connect')).to_have_text('Connect Google Drive')
    p.click('#drive-connect')
    expect(p.locator('output')).to_have_text('Connected for this session.')
    assert not p.is_checked('#drive-auto') and not p.is_checked('#drive-sync')
    p.check('#drive-sync')
    return p


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'))
    a = device(browser, 'a')
    expect(a.locator('#sync-state')).to_contain_text('Waiting')
    a.evaluate('turn(6); turn(7)')
    expect(a.locator('#sync-state')).to_contain_text('Page synced', timeout=8000)
    assert writes == [('1', '7')]
    b = device(browser, 'b')
    b.wait_for_function('r.pageHere()===7')
    assert b.evaluate('questions.length===1 && !r.finger && r.meta.side===1')
    b.context.set_offline(True)
    b.evaluate('turn(12); wake()')
    expect(b.locator('#sync-state')).to_contain_text('paused')
    assert len(writes) == 1
    b.context.set_offline(False)
    expect(b.locator('#sync-state')).to_contain_text('Page synced')
    assert writes[-1] == ('2', '12')
    a.evaluate('decline=true; wake()')
    a.wait_for_function('questions.length===1')
    a.evaluate('wake()')
    a.wait_for_timeout(200)
    assert a.evaluate('questions.length===1 && r.pageHere()===7')
    a.evaluate('turn(4); r.app.progress.close(r.meta); r.active=false')
    a.wait_for_function("document.querySelector('#sync-state').textContent.startsWith('Page synced')")
    assert writes[-1] == ('1', '4')
    # No focus event here. The regular poll must find the other reader's rewind.
    b.evaluate('r.alone=0')
    b.wait_for_function('r.pageHere()===4', timeout=20000)
    assert b.evaluate('r.meta.side==null && r.meta.bookmarks[0]===5')
    b.uncheck('#drive-sync')
    b.evaluate('turn(18); wake()')
    a.click('#drive-disconnect')
    assert a.evaluate('!r.app.progress') and b.evaluate('!r.app.progress')
    assert len(writes) == 3 and not errors, (writes, errors)
    browser.close()
    print('Progress-only sync, debounce, offline retry, conflict, rewind and disconnect passed')
