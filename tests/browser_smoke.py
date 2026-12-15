from playwright.sync_api import sync_playwright
from pathlib import Path
root = Path(__file__).resolve().parent.parent / 'docs'

# Render local assets in an isolated browser without a network or HTTP server.
html = (root / 'index.html').read_text().replace('<link rel="stylesheet" href="style.css">', '<style>' + (root / 'style.css').read_text() + '</style>').replace('<script defer src="config.js"></script>', '').replace('<script defer src="app.js"></script>', '').replace('</body>', '<script>' + (root / 'app.js').read_text() + '</script></body>')
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_content(html)
    page.locator('#demo').evaluate('(el)=>el.click()')
    page.locator('#prompt').wait_for()
    assert page.locator('#prompt').inner_text() == 'resilient'
    page.locator('#reveal').click()
    assert 'kiên cường' in page.locator('#solution').inner_text()
    page.locator('[data-rating="Good"]').click()
    page.wait_for_function("document.querySelector('#prompt').textContent==='sustainable'")
    page.locator('nav [data-view="vocabulary"]').click()
    assert '3 từ' in page.locator('#total').inner_text()
    page.locator('#query').fill('sustain')
    page.locator('#searchForm button').click()
    assert '1 từ' in page.locator('#total').inner_text()
    page.locator('#newWord').fill('coherent')
    page.locator('#addForm button').click()
    page.wait_for_function("document.querySelector('#notice').textContent.includes('coherent')")
    page.locator('nav [data-view="dashboard"]').click()
    assert '4' in page.locator('#progressStats').inner_text()
    assert '100%' in page.locator('#progressStats').inner_text()
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    assert not errors, errors
    print('PASS: mobile demo connect, flashcard, rating, search, add, dashboard; no JS errors or horizontal overflow.')
    browser.close()
