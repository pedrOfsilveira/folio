"""Browser integration with simulated Google Identity Services and private Drive storage."""
from shutil import which
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which("chromium"))
    page = browser.new_page(service_workers="block", viewport={"width": 375, "height": 780})
    page.route("**/js/main.js", lambda r: r.fulfill(body="", content_type="application/javascript"))
    page.route("https://accounts.google.com/gsi/client", lambda r: r.fulfill(
        content_type="application/javascript", body="""window.google = {accounts:{oauth2:{
        initTokenClient: opts => ({requestAccessToken() {
          window.requestedClient = opts.client_id;
          if (opts.scope !== 'https://www.googleapis.com/auth/drive.appdata') throw Error('Wrong scope');
          opts.callback({access_token:'fake-access', expires_in:3600});
        }}), hasGrantedAllScopes: () => true
    }}}"""))
    page.goto('http://127.0.0.1:3000/')
    page.evaluate("""async () => {
        // A device's older saved setting must not override the shared ID.
        localStorage.setItem('drive-client-id:/', '123-old.apps.googleusercontent.com');
        const {mountDrive} = await import('/js/drive-ui.js');
        const store = await import('/js/store.js');
        const {restoreBackup} = await import('/js/backup.js');
        const files = window.files = [];
        const localFetch = window.fetch;
        window.fetch = async (url, opts) => {
            if (!url.startsWith('https://www.googleapis.com/')) return localFetch(url, opts);
            if (opts.headers.Authorization !== 'Bearer fake-access') throw Error('Missing access token');
            if (window.fail) return new Response('', {status:window.fail});
            if (opts.method === 'POST') {
                const boundary = opts.headers['Content-Type'].split('boundary=')[1];
                const body = await opts.body.text();
                const meta = JSON.parse(body.split('\\r\\n')[3]);
                if (meta.parents[0] !== 'appDataFolder') throw Error('Wrong folder');
                const payload = body.split('--'+boundary)[2].split('\\r\\n\\r\\n')[1].slice(0,-2);
                const id = String(files.length+1);
                const info = {id, name:meta.name, createdTime:new Date().toISOString(),size:String(new Blob([payload]).size)};
                files.push({info, payload});
                return Response.json(info);
            }
            const u = new URL(url);
            if (u.searchParams.get('alt') === 'media') return new Response(files[+u.pathname.split('/').pop()-1].payload);
            if (u.searchParams.get('spaces') !== 'appDataFolder') throw Error('Missing appDataFolder');
            return Response.json({files:files.filter(f=>u.searchParams.get('q').includes(f.info.name.slice(0,14))).map(f=>f.info)});
        };
        const book = {id:'test', title:'Book', fileName:'Book.pdf', originalName:'Book.epub', fingerprint:'demo',
                      stickies:[{text:'remember', id:'n1'}], bookmarks:[2], pages:12, spread:2};
        await store.addBook(book, new Blob(['pdf']), new Blob(['cover']), new Blob(['original']));
        const app = window.testApp = {
          metas:[book], saveNow(){}, ui:{closePanel(){}},
          async bringBack(_,data){ window.restored = await restoreBackup(data, []); },
        };
        const panel = document.createElement('section');
        panel.id='drive';
        document.body.replaceChildren(panel);
        mountDrive(panel, app);
    }""")
    page.set_default_timeout(6000)
    status = page.locator('#drive output')
    expect(page.locator('#drive details')).to_be_hidden()
    expect(page.locator('#drive-connect')).to_have_text('Load Google sign-in')
    page.click('#drive-connect')
    expect(page.locator('#drive-connect')).to_have_text('Connect Google Drive')
    page.click('#drive-connect')
    expect(status).to_have_text('Connected for this session.')
    assert page.evaluate('window.requestedClient') == '489914370256-mb68mlvg9cg1a40d3sg61n75fnnio8ng.apps.googleusercontent.com'
    page.click('#drive-backup')
    expect(status).to_have_text('Backup saved to Google Drive.')
    assert page.evaluate("files.length") == 5
    page.click('#drive-backup')
    expect(status).to_contain_text('Already backed up')
    page.evaluate("testApp.metas[0].spread = 4")
    page.click('#drive-backup')
    expect(status).to_have_text('Backup saved to Google Drive.')
    assert page.evaluate("files.length") == 7
    assert page.evaluate("!JSON.stringify(localStorage).includes('fake-access')")
    page.on('dialog', lambda d: d.accept())
    page.evaluate("async()=> (await import('/js/store.js')).deleteBook('test')")
    page.click('#drive-restore')
    page.wait_for_function('window.restored')
    assert page.evaluate("restored.added[0].spread") == 4
    assert page.evaluate("restored.added[0].stickies[0].text") == 'remember'
    assert page.evaluate("async()=> (await (await import('/js/store.js')).getOriginal('test')).text()") == 'original'
    page.evaluate('window.fail=403')
    page.click('#drive-backup')
    expect(status).to_contain_text('Drive denied access')
    assert page.evaluate('files.length') == 7
    page.evaluate("window.fail=0; files[0].payload='damaged'")
    page.click('#drive-restore')
    expect(status).to_contain_text('verification failed')
    page.evaluate('window.fail=401')
    page.click('#drive-refresh')
    expect(status).to_contain_text('Session expired')
    expect(page.locator('#drive-actions')).to_be_hidden()
    browser.close()
    print('Drive incremental upload, restore, integrity and expiry checks passed')
