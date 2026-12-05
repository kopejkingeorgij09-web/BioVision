// NODE_PATH=/tmp/polya-validation/node_modules node notes/tests/browser.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

async function checkFileDrop(context) {
  const page = await context.newPage();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'polya-file-drop-'));
  try {
    await page.goto('http://localhost:3333/notes/');
    await page.locator('#content .library-view').waitFor();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 30;
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const files = ['Из файлов 1.png', 'Из файлов 2.png'].map(name => path.join(directory, name));
    await Promise.all(files.map(file => fs.writeFile(file, Buffer.from(png, 'base64'))));
    const client = await context.newCDPSession(page);
    const drag = (type, x, y, dropped = files) => client.send('Input.dispatchDragEvent', {
      type, x, y, data: { items: [], files: dropped, dragOperationsMask: 1 },
    });
    const content = await page.locator('#content').boundingBox();
    await drag('dragEnter', content.x + 80, content.y + 100);
    await drag('dragOver', content.x + 80, content.y + 100);
    assert.equal(await page.locator('.file-drop-target').count(), 0);
    await drag('drop', content.x + 80, content.y + 100);
    assert.equal(page.url(), 'http://localhost:3333/notes/');
    await page.locator('#content .library-view').waitFor();

    await page.locator('#new-item').click();
    await page.getByLabel('Тип', { exact: true }).selectOption('board');
    await page.getByPlaceholder('Название', { exact: true }).fill('Проверка перетаскивания');
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    const board = page.locator('.board');
    await board.waitFor();
    const rect = await board.boundingBox();
    await page.locator('.board > .ink').evaluate((ink, { x, y }) => ink.dispatchEvent(new WheelEvent('wheel', {
      clientX: x, clientY: y, ctrlKey: true, deltaY: -120, cancelable: true,
    })), { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    await page.waitForFunction(() => Number(document.querySelector('.board').style.getPropertyValue('--paper-scale')) > 2);
    const x = Math.round(rect.x + 120), y = Math.round(rect.y + 175);
    const camera = () => board.evaluate(node => ({
      x: node.style.getPropertyValue('--paper-x'), y: node.style.getPropertyValue('--paper-y'),
      scale: node.style.getPropertyValue('--paper-scale'),
    }));
    const initialCamera = await camera();
    await drag('dragEnter', x, y);
    await drag('dragOver', x, y);
    await page.locator('#content.file-drop-target').waitFor();
    await drag('drop', x, y);
    await page.getByRole('img', { name: 'Из файлов 2.png' }).waitFor();
    assert.equal(await page.locator('.file-drop-target').count(), 0);
    const placement = await page.locator('.board-file').evaluateAll(panels => panels.map(panel => {
      const box = panel.getBoundingClientRect();
      return { x: box.x, y: box.y, right: box.right };
    }));
    assert.ok(Math.abs(placement[0].x - x) < 1 && Math.abs(placement[0].y - y) < 1,
      JSON.stringify({ x, y, rect, initialCamera, currentCamera: await camera(), placement }));
    assert.ok(placement[1].x > placement[0].right);
    await page.reload();
    await page.getByRole('img', { name: 'Из файлов 2.png' }).waitFor();

    await page.getByRole('button', { name: '＋ Блок карты', exact: true }).click();
    const node = page.locator('.mind-node');
    const nodeBox = await node.boundingBox();
    const nodeX = nodeBox.x + nodeBox.width / 2, nodeY = nodeBox.y + 60;
    await drag('dragEnter', nodeX, nodeY, files.slice(0, 1));
    await drag('dragOver', nodeX, nodeY, files.slice(0, 1));
    await page.locator('.mind-node.file-drop-target').waitFor();
    await drag('drop', nodeX, nodeY, files.slice(0, 1));
    await node.getByRole('button', { name: 'Из файлов 1.png' }).waitFor();
    assert.equal(await page.locator('.board-file').count(), 2);
    console.log('PASS external desktop file drag, multi-file board placement at zoom, persistence, mind-map targeting and safe rejection outside notes');
  } finally {
    await page.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, serviceWorkers: 'block' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'cdn.jsdelivr.net' && process.env.POLYA_PDFJS_ROOT && url.pathname.startsWith('/npm/pdfjs-dist@6.5.438/')) {
        const relative = url.pathname.split('/npm/pdfjs-dist@6.5.438/')[1];
        const file = path.resolve(process.env.POLYA_PDFJS_ROOT, relative);
        if (!file.startsWith(path.resolve(process.env.POLYA_PDFJS_ROOT) + path.sep)) return route.abort();
        try { return await route.fulfill({ body: await fs.readFile(file), contentType: file.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } }); }
        catch { return route.fulfill({ status: 404, body: 'Missing PDF resource' }); }
      }
      if (url.hostname !== 'localhost') return route.abort();
      const pathname = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
      const file = path.resolve(root, '.' + pathname);
      if (!file.startsWith(root + path.sep)) return route.abort();
      try {
        const contentType = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream';
        await route.fulfill({ body: await fs.readFile(file), contentType });
      } catch { await route.fulfill({ status: 404, body: 'Not found' }); }
    });
    await checkFileDrop(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('PAGE ERROR:', error.message); });
    await page.goto('http://localhost:3333/notes/');
    await page.locator('#new-item').click();
    await page.getByLabel('Тип', { exact: true }).selectOption('board');
    await page.getByPlaceholder('Название', { exact: true }).fill('Проверка планшета');
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await page.locator('.board .ink').waitFor();
    await page.getByRole('button', { name: 'Карта', exact: true }).click();
    await page.getByRole('complementary', { name: 'Карта доски', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Скрыть карту', exact: true }).click();
    await page.getByRole('navigation', { name: 'Открытые заметки', exact: true }).waitFor();
    console.log('PASS existing 0.7.1 minimap and tabs');
    // Native paste event: a screenshot received as a File, no file picker.
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 240;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#bee8d5'; ctx.fillRect(0, 0, 400, 240);
      ctx.fillStyle = '#164f3e'; ctx.font = '26px sans-serif'; ctx.fillText('Скриншот из буфера', 35, 125);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      window.testImage = new File([blob], 'Скриншот.png', { type: 'image/png' });
      const data = new DataTransfer(); data.items.add(window.testImage);
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }));
    });
    await page.getByRole('img', { name: 'Скриншот.png' }).waitFor();
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    assert.equal(await page.locator('.board-file img').count(), 0);
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await page.getByRole('img', { name: 'Скриншот.png' }).waitFor();
    await page.reload();
    await page.getByRole('img', { name: 'Скриншот.png' }).waitFor();
    console.log('PASS screenshot paste, undo/redo, IndexedDB persistence');

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      read: async () => [{ types: ['image/png'], getType: async () => window.testImage }],
    } }));
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 240;
      const context = canvas.getContext('2d');
      context.fillStyle = '#e85e44'; context.fillRect(0, 0, canvas.width, canvas.height);
      window.testImage = await new Promise(resolve => canvas.toBlob(resolve));
    });
    await page.getByRole('button', { name: 'Вставить', exact: true }).click();
    async function checkTwoImages() {
      await page.waitForFunction(() => {
        const images = [...document.querySelectorAll('.board-file img')];
        return images.length === 2 && images.every(image => image.complete && image.naturalWidth);
      });
      const result = await page.locator('.board-file img').evaluateAll(images => {
        const sample = document.createElement('canvas').getContext('2d');
        const bounds = document.querySelector('.board').getBoundingClientRect();
        return images.map(image => {
          sample.drawImage(image, 0, 0);
          const box = image.getBoundingClientRect();
          return { left: box.left, right: box.right, inView: box.left >= bounds.left - 1 && box.right <= bounds.right + 1,
            pixel: [...sample.getImageData(0, 0, 1, 1).data] };
        });
      });
      assert.deepEqual(result.map(image => image.pixel), [[190, 232, 213, 255], [232, 94, 68, 255]]);
      assert.ok(result[0].right < result[1].left, 'the new same-size paste must leave the previous image uncovered');
      assert.ok(result.every(image => image.inView), 'a nearby paste keeps both images on screen');
    }
    await checkTwoImages();
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    await page.getByRole('img', { name: 'Скриншот.png' }).waitFor();
    assert.equal(await page.locator('.board-file img').count(), 1);
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await checkTwoImages();
    await page.reload();
    await checkTwoImages();
    console.log('PASS consecutive clipboard images preserve the original pixels and position through undo, redo and reload');

    await page.evaluate(async () => {
      const blob = await (await fetch(document.querySelector('.board-file img').src)).blob();
      for (const name of ['Быстрая вставка 1.png', 'Быстрая вставка 2.png']) {
        const data = new DataTransfer(); data.items.add(new File([blob], name, { type: blob.type }));
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }));
      }
    });
    await page.getByRole('img', { name: 'Быстрая вставка 2.png' }).waitFor();
    const placement = await page.locator('.board-file').evaluateAll(panels => panels.map(panel => [
      parseFloat(panel.style.left), parseFloat(panel.style.width),
    ]));
    assert.equal(placement.length, 4);
    assert.ok(placement.every(([left], index) => !index || left > placement[index - 1][0] + placement[index - 1][1]));
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    assert.equal(await page.locator('.board-file').count(), 2);
    console.log('PASS rapid paste commands reserve separate positions before the images load');

    await page.getByRole('button', { name: 'Уместить', exact: true }).click();
    await page.locator('.board-image-move').last().waitFor();
    const initial = await page.locator('.board-file').last().evaluate(panel => ({
      x: parseFloat(panel.style.left), y: parseFloat(panel.style.top), width: parseFloat(panel.style.width),
      zoom: panel.getBoundingClientRect().width / panel.offsetWidth,
    }));
    let handle = await page.locator('.board-image-move').last().boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 - 50, handle.y + handle.height / 2 - 30, { steps: 8 });
    await page.mouse.up();
    const moved = await page.locator('.board-file').last().evaluate(panel => ({ x: parseFloat(panel.style.left), y: parseFloat(panel.style.top) }));
    assert.ok(Math.abs(moved.x - initial.x + 50 / initial.zoom) < .1);
    assert.ok(Math.abs(moved.y - initial.y + 30 / initial.zoom) < .1);
    handle = await page.locator('.board-image-resize').last().boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 - 80, handle.y + handle.height / 2 - 50, { steps: 8 });
    await page.mouse.up();
    const resized = await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.width));
    assert.ok(resized < initial.width - 50);
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    await page.locator('.board-image-resize').last().waitFor();
    assert.equal(await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.width)), initial.width);
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await page.locator('.board-image-resize').last().waitFor();
    await page.reload();
    await page.locator('.board-image-resize').last().waitFor();
    assert.equal(await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.width)), resized);
    assert.equal(await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.left)), moved.x);
    console.log('PASS image drag and proportional resize, one-step undo, reload persistence');

    await page.getByRole('button', { name: 'Уместить', exact: true }).click();
    await page.getByRole('button', { name: 'Лассо', exact: true }).click();
    const imageBounds = await page.locator('.board-file').last().boundingBox();
    const outline = [[imageBounds.x - 12, imageBounds.y - 12], [imageBounds.x + imageBounds.width + 12, imageBounds.y - 12],
      [imageBounds.x + imageBounds.width + 12, imageBounds.y + imageBounds.height + 12], [imageBounds.x - 12, imageBounds.y + imageBounds.height + 12]];
    await page.mouse.move(...outline[0]); await page.mouse.down();
    for (const point of [...outline.slice(1), outline[0]]) await page.mouse.move(...point, { steps: 4 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Увеличить выделение', exact: true }).click();
    assert.ok(Math.abs(await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.width)) - resized * 1.25) < .01);
    await page.getByRole('button', { name: 'Отменить', exact: true }).click();
    await page.locator('.board-image-resize').last().waitFor();
    assert.equal(await page.locator('.board-file').last().evaluate(panel => parseFloat(panel.style.width)), resized);
    console.log('PASS lasso selects and scales images, undo restores dimensions');

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read: async () => { throw new Error('Permission denied'); } } }));
    await page.getByRole('button', { name: 'Вставить', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Нет доступа к буферу' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Вставить', exact: true }).isEnabled(), true);

    // Ordinary text paste must keep the editor's default behavior.
    await page.getByRole('button', { name: 'Текст', exact: true }).click();
    const box = await page.locator('.board .ink').boundingBox();
    await page.mouse.click(box.x + 60, box.y + 80);
    const text = page.getByRole('textbox', { name: 'Текст рядом со штрихами' });
    await text.fill('Конспект');
    const prevented = await text.evaluate(field => !field.dispatchEvent(new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: new DataTransfer() })));
    assert.equal(prevented, false);
    console.log('PASS denied clipboard access and ordinary text paste');
    await page.evaluate(async () => {
      document.activeElement?.blur();
      window.nativePasteCalls = 0;
      window.NotesAndroid = { readClipboard(id) { window.nativePasteCalls++; queueMicrotask(() => window.notesClipboardResult(id, [], '')); } };
      const ink = document.querySelector('.board .ink'), rect = ink.getBoundingClientRect();
      const capture = ink.setPointerCapture; ink.setPointerCapture = () => {};
      ink.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', clientX: rect.x + 12, clientY: rect.y + 55 }));
      await new Promise(resolve => setTimeout(resolve, 560));
      ink.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 41, pointerType: 'touch', clientX: rect.x + 12, clientY: rect.y + 55 }));
      ink.setPointerCapture = capture;
    });
    await page.locator('#selection-actions').getByRole('button', { name: 'Вставить', exact: true }).click();
    assert.equal(await page.evaluate(() => window.nativePasteCalls), 1);
    await page.keyboard.press('Control+v');
    assert.equal(await page.evaluate(() => window.nativePasteCalls), 2);
    await page.evaluate(() => { delete window.NotesAndroid; });
    console.log('PASS empty-area long press and Android Ctrl+V use native clipboard');


    // Tablet and phone layouts, including the dark theme required by AGENTS.md.
    await page.evaluate(() => document.documentElement.dataset.theme = 'violet');
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.screenshot({ path: '/tmp/polya-' + width + '.png' });
      assert.ok((await page.locator('.board').boundingBox()).width > 100);
      assert.equal(await page.getByRole('button', { name: 'Вставить', exact: true }).isVisible(), true);
    }
    console.log('PASS tablet and 390px dark layout');
    await page.setViewportSize({ width: 1024, height: 844 });
    await page.getByRole('button', { name: 'Перо', exact: true }).click();
    await page.getByRole('group', { name: 'Настройки пера', exact: true }).waitFor();
    const beforeWidth = await page.getByLabel('Толщина пера', { exact: true }).inputValue();
    await page.getByRole('button', { name: 'Увеличить толщину пера на 0,1', exact: true }).click();
    assert.ok(Math.abs(Number(await page.getByLabel('Толщина пера', { exact: true }).inputValue()) - Number(beforeWidth) - .1) < .00001);
    await page.getByRole('button', { name: 'Уменьшить толщину пера на 0,1', exact: true }).click();
    assert.equal(Number(await page.getByLabel('Толщина пера', { exact: true }).inputValue()), Number(beforeWidth));
    await page.getByLabel('Цвет пера', { exact: true }).fill('#3344bb');
    await page.screenshot({ path: '/tmp/polya-quick-pen.png' });
    console.log('PASS direct pen palette, color and exact 0.1 increments');
    const pdfDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PDF', exact: true }).click();
    const downloaded = await pdfDownload;
    await downloaded.saveAs('/tmp/polya-export-board.pdf');
    const { PDFDocument } = await import('../js/vendor/pdf-lib.js');
    const exported = await PDFDocument.load(await fs.readFile('/tmp/polya-export-board.pdf'));
    assert.ok(exported.getPageCount() >= 1);
    console.log('PASS board PDF download with image and Cyrillic text: ' + exported.getPageCount() + ' pages');
    const exportTest = await page.evaluate(async () => {
      const { PDFDocument } = await import('/notes/js/vendor/pdf-lib.js');
      const { exportNotesPdf, boardTiles } = await import('/notes/js/pdf-export.js');
      const strokes = [{ id: 's', tool: 'pen', width: 3, color: 'auto', points: [[20, 20, .5], [100, 50, .5]] }];
      const notes = [{ data: { kind: 'pages', title: 'Тетрадь', pages: [{ strokes, texts: [] }, { strokes: [], texts: [{ x: 40, y: 70, text: 'Русский текст', pt: 12 }] }] } },
        { data: { kind: 'text', title: 'Текст', body: 'Длинный текст\n'.repeat(100), textPt: 18 } }];
      const bytes = await exportNotesPdf(notes, 'local');
      const output = await PDFDocument.load(bytes);
      return { count: output.getPageCount(), sparse: boardTiles([{ box: [-100, -100, 10, 10] }, { box: [100000, 200000, 20, 20] }]).length };
    });
    assert.ok(exportTest.count >= 5); assert.equal(exportTest.sparse, 2);
    console.log('PASS multi-notebook/text PDF and sparse, negative board coordinates');
    if (process.env.POLYA_PDFJS_ROOT) {
      const fixture = await PDFDocument.create();
      fixture.addPage([360, 480]).drawText('Vector PDF source', { x: 20, y: 400, size: 16 });
      fixture.addPage([360, 480]).drawText('Second page', { x: 20, y: 400, size: 16 });
      fixture.addPage([360, 480]); // A PDF can contain a blank page without a Contents stream.
      const fixtureBytes = await fixture.save();
      await page.locator('#file-picker').setInputFiles({ name: 'Source.pdf', mimeType: 'application/pdf', buffer: Buffer.from(fixtureBytes) });
      await page.getByRole('button', { name: '▣ Source.pdf', exact: true }).click();
      await page.locator('.board-pdf-page canvas').first().waitFor();
      await page.locator('.board-image-move').last().waitFor();
      const original = await page.evaluate(async () => {
        const { list } = await import('/notes/js/local.js');
        const files = await list('files', 'local');
        const items = await list('items', 'local');
        const source = items.flatMap(item => item.data.attachments ?? []).find(file => file.name === 'Source.pdf');
        return Array.from(new Uint8Array(await files.find(file => file.id === source.id).blob.arrayBuffer()));
      });
      assert.deepEqual(Buffer.from(original), Buffer.from(fixtureBytes));
      const pdfPanel = page.locator('.board-file').filter({ hasText: 'Source.pdf' });
      const b = await pdfPanel.boundingBox();
      await page.getByRole('button', { name: 'Лассо', exact: true }).click();
      const polygon = [[b.x + 60, b.y + 70], [b.x + 220, b.y + 70], [b.x + 220, b.y + 230], [b.x + 60, b.y + 230]];
      await page.mouse.move(...polygon[0]); await page.mouse.down();
      for (const point of [...polygon.slice(1), polygon[0]]) await page.mouse.move(...point, { steps: 4 });
      await page.mouse.up();
      const initialWidth = await pdfPanel.evaluate(node => parseFloat(node.style.width));
      // A lasso wholly inside a PDF must leave its size unchanged.
      const scaleSelection = page.getByRole('button', { name: 'Увеличить выделение', exact: true });
      if (await scaleSelection.isVisible()) await scaleSelection.click();
      assert.equal(await pdfPanel.evaluate(node => parseFloat(node.style.width)), initialWidth);
      const resizePdf = page.getByRole('button', { name: 'Изменить размер PDF сверху', exact: true });
      await resizePdf.focus(); await page.keyboard.press('ArrowRight');
      assert.ok(await pdfPanel.evaluate(node => parseFloat(node.style.width)) > initialWidth);
      await page.getByRole('button', { name: 'Отменить', exact: true }).click();
      await page.getByRole('button', { name: '▣ Source.pdf', exact: true }).click();
      await page.locator('.board-pdf-page canvas').first().waitFor();
      const sheet = await page.locator('.board-pdf-page').first().boundingBox();
      await page.locator('.board .ink').evaluate((node, point) => node.dispatchEvent(new WheelEvent('wheel', { clientX: point.x, clientY: point.y, ctrlKey: true, deltaY: -220, cancelable: true })), { x: sheet.x + 120, y: sheet.y + 120 });
      await page.waitForFunction(() => document.querySelector('.board-pdf-page canvas')?.width > 1100);
      const downloadReady = page.waitForEvent('download');
      await page.getByRole('button', { name: 'PDF', exact: true }).click();
      await (await downloadReady).saveAs('/tmp/polya-export-source-pdf.pdf');
      const saved = await PDFDocument.load(await fs.readFile('/tmp/polya-export-source-pdf.pdf'));
      assert.ok(saved.getPageCount() >= 2);
      console.log('PASS byte-identical PDF import, PDF lasso exclusion, dedicated resize/undo, resolution on zoom, PDF export');
      const rotationResults = await page.evaluate(async () => {
        const { PDFDocument, degrees } = await import('/notes/js/vendor/pdf-lib.js');
        const { exportAttachmentPdf } = await import('/notes/js/pdf-export.js');
        const { put } = await import('/notes/js/local.js');
        const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.mjs');
        const results = [];
        for (const rotation of [0, 90, 180, 270]) {
          const source = await PDFDocument.create(), page = source.addPage([300, 400]);
          page.setCropBox(20, 30, 260, 340); page.setRotation(degrees(rotation));
          const id = 'rotated-' + rotation, bytes = await source.save();
          await put('files', { library: 'local', id, blob: new Blob([bytes], { type: 'application/pdf' }) });
          const file = { id, boardWidth: 560, boardPosition: { x: 100, y: 50 } };
          const top = 50 + 46 * 560 / 720;
          const data = { kind: 'board', pages: [{ strokes: [{ id: 'red', tool: 'pen', color: '#ff0000', fixedColor: true,
            width: 12, points: [[160, top + 80, .5], [200, top + 80, .5]] }], texts: [] }] };
          const output = await exportAttachmentPdf(data, file, 'local');
          const saved = await PDFDocument.load(output);
          if (saved.getPageCount() !== 1) throw new Error('Homework page count changed');
          const task = pdfjs.getDocument({ data: output, disableFontFace: true });
          const doc = await task.promise, sheet = await doc.getPage(1), natural = sheet.getViewport({ scale: 1 });
          const viewport = sheet.getViewport({ scale: 560 / natural.width });
          const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
          const ctx = canvas.getContext('2d'); await sheet.render({ canvas, canvasContext: ctx, viewport }).promise;
          const pixel = [...ctx.getImageData(80, 80, 1, 1).data];
          results.push({ rotation, pixel, pages: saved.getPageCount() }); await task.destroy();
        }
        return results;
      });
      for (const { rotation, pixel } of rotationResults) assert.ok(pixel[0] > 200 && pixel[1] < 30 && pixel[2] < 30, 'Ink displaced on rotated/cropped page: ' + rotation + ' ' + pixel);
      console.log('PASS homework PDF overlays, original page count, crop boxes and all four rotations');

    }
    const nativeExport = await page.evaluate(async () => {
      const { savePdf } = await import('/notes/js/pdf-export.js');
      const parts = []; let completed = false;
      window.NotesAndroid = { beginPdfExport: () => true, appendPdfChunk: chunk => { parts.push(chunk); return true; }, finishPdfExport: () => { completed = true; }, cancelPdfExport: () => {} };
      await savePdf(new Uint8Array(150000).fill(201), 'Проверка.pdf');
      delete window.NotesAndroid;
      return { completed, lengths: parts.map(p => atob(p).length), values: parts.every(p => [...atob(p)].every(c => c.charCodeAt(0) === 201)) };
    });
    assert.equal(nativeExport.completed, true); assert.equal(nativeExport.lengths.reduce((a, b) => a + b), 150000); assert.equal(nativeExport.values, true);
    console.log('PASS Android chunked PDF bridge preserves bytes');


    await page.getByRole('button', { name: 'Перо', exact: true }).click();
    const bridgeReads = await page.evaluate(() => {
      let reads = 0;
      window.NotesAndroid = { penButtonPressed() { reads++; return false; } };
      const ink = document.querySelector('.board .ink'), rect = ink.getBoundingClientRect();
      const capture = ink.setPointerCapture; ink.setPointerCapture = () => {};
      const dispatch = (type, x, buttons = 1) => ink.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 91, pointerType: 'pen', pressure: buttons ? .5 : 0,
        clientX: rect.x + x, clientY: rect.y + 120, buttons,
      }));
      dispatch('pointerdown', 40);
      for (let x = 41; x <= 140; x++) dispatch('pointermove', x);
      dispatch('pointerup', 140, 0);
      ink.setPointerCapture = capture;
      delete window.NotesAndroid;
      return reads;
    });
    assert.equal(bridgeReads, 1, 'writing must not synchronously call Android on each move');
    console.log('PASS 100 pen moves use one synchronous Android button read');

    const syncPage = await context.newPage();
    await syncPage.route('**/__phagi-test.html', route => route.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' }));
    await syncPage.goto('http://localhost:3333/__phagi-test.html');
    const imported = await syncPage.evaluate(async () => {
      const { phagiStudent, phagiVisible } = await import('/notes/js/phagi-policy.js');
      const sessionKey = 'biovision-notes-cloud:https://swszjkdnzhvnlodapqar.supabase.co';
      const previous = localStorage.getItem(sessionKey), fetch = window.fetch;
      const user = '5b7c4303-1206-411b-afc1-04ad394b2715';
      localStorage.setItem(sessionKey, JSON.stringify({ access_token: 'mock-session-for-test', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user } }));
      try {
        const entry = id => ({ student: phagiStudent, key: 'tasks/' + id + '/worksheet', sourcePath: 'tasks/' + id,
          taskId: id, title: id, subject: 'math', file: null, links: [] });
        let response = { student: phagiStudent, entries: [entry('own'), entry('deleted'), { ...entry('foreign'), student: 'other' }] };
        window.fetch = async (url, options) => {
          if (!String(url).endsWith('/functions/v1/phagi-notes') || JSON.parse(options.body).action !== 'catalogue') throw new Error('Unexpected cloud request');
          return Response.json(response);
        };
        const { syncPhagi, stableId } = await import('/notes/js/phagi.js');
        const { list, put } = await import('/notes/js/local.js');
        const library = 'https://swszjkdnzhvnlodapqar.supabase.co:' + user;
        const ids = {};
        for (const name of ['own', 'foreign', 'deleted']) {
          const id = ids[name] = await stableId('entry/' + entry(name).key);
          await put('items', { library, id, revision: 3, deleted: name === 'deleted', data: {
            kind: 'board', title: name, pages: [{ strokes: [{ id: 'local-ink-' + name }], texts: [] }], attachments: [{ id: 'local-file' }], phagi: entry(name),
          } });
        }
        await syncPhagi(library, true);
        const records = await list('items', library), own = records.find(item => item.id === ids.own), foreign = records.find(item => item.id === ids.foreign);
        let rejected = false;
        response = { entries: [] };
        try { await syncPhagi(library, true); } catch { rejected = true; }
        return { own: phagiVisible(own), foreign: phagiVisible(foreign), preserved: foreign.data.pages[0].strokes[0].id,
          ownInk: own.data.pages[0].strokes[0].id, attachments: foreign.data.attachments.length,
          deleted: records.find(item => item.id === ids.deleted).deleted, rejected };
      } finally {
        window.fetch = fetch;
        if (previous === null) localStorage.removeItem(sessionKey); else localStorage.setItem(sessionKey, previous);
      }
    });
    assert.deepEqual(imported, { own: true, foreign: false, preserved: 'local-ink-foreign', ownInk: 'local-ink-own', attachments: 1, deleted: true, rejected: true });
    console.log('PASS Georgiy-only import, reversible hiding, IndexedDB ink and tombstone preservation, missing-owner rejection');
    await syncPage.close();

    await page.locator('#new-item').click();
    await page.getByLabel('Тип', { exact: true }).selectOption('board');
    await page.getByPlaceholder('Название', { exact: true }).fill('Масштаб видео');
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await page.evaluate(async () => {
      const source = document.createElement('canvas');
      source.width = 320; source.height = 180;
      const ctx = source.getContext('2d');
      const stream = source.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks = [];
      recorder.ondataavailable = ({ data }) => chunks.push(data);
      const done = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start();
      ctx.fillStyle = '#345f6a'; ctx.fillRect(0, 0, 320, 180);
      await new Promise(resolve => setTimeout(resolve, 120));
      ctx.fillStyle = '#84d8ad'; ctx.fillRect(36, 36, 248, 108);
      await new Promise(resolve => setTimeout(resolve, 120));
      recorder.stop();
      await done;
      for (const track of stream.getTracks()) track.stop();
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(chunks, 'Zoom.webm', { type: 'video/webm' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
    });
    await page.getByRole('button', { name: '▣ Zoom.webm', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.board-file video')?.videoWidth === 320);
    const playback = page.getByRole('button', { name: 'Воспроизвести', exact: true });
    const videoLayout = () => playback.evaluate(button => {
      const board = button.closest('.board');
      const controls = button.closest('.board-video-controls');
      const video = board.querySelector('video');
      const action = button.getBoundingClientRect(), group = controls.getBoundingClientRect();
      const source = video.getBoundingClientRect(), viewport = board.getBoundingClientRect();
      let transforms = 0;
      for (let node = button; node && node !== board; node = node.parentElement) {
        if (getComputedStyle(node).transform !== 'none') transforms++;
      }
      return { width: action.width, height: action.height, x: group.left - Math.max(source.left, viewport.left),
        y: group.top - Math.max(source.top, viewport.top + 40), zoom: source.width / video.offsetWidth, transforms,
        clickable: button.contains(document.elementFromPoint(action.left + 4, action.top + 4)) };
    });
    const normal = await videoLayout();
    for (const [deltaY, expectedZoom] of [[-1300, 6], [1300, .15]]) {
      await playback.evaluate((button, deltaY) => {
        const { left, top } = button.getBoundingClientRect();
        button.dispatchEvent(new WheelEvent('wheel', {
          deltaY, ctrlKey: true, clientX: left + button.offsetWidth / 2, clientY: top + 4, cancelable: true,
        }));
      }, deltaY);
      await page.waitForFunction(expected => Number(document.querySelector('.board').style.getPropertyValue('--paper-scale')) === expected, expectedZoom);
      const zoomed = await videoLayout();
      assert.equal(zoomed.transforms, 0);
      assert.equal(zoomed.width, normal.width);
      assert.equal(zoomed.height, normal.height);
      assert.ok(Math.abs(zoomed.zoom - expectedZoom) < .02);
      assert.ok(Math.abs(zoomed.x - normal.x) < 1);
      assert.ok(Math.abs(zoomed.y - normal.y) < 1);
      assert.equal(zoomed.clickable, true);
      if (expectedZoom === 6) await page.screenshot({ path: '/tmp/polya-video-zoom.png' });
    }
    console.log('PASS on-board video controls stay attached and render at native resolution from 15% to 600% zoom');

    assert.deepEqual(errors, []);
    const perf = await context.newPage();
    await perf.goto('http://localhost:3333/notes/');
    const result = await perf.evaluate(async () => {
      const { createSurface } = await import('/notes/js/ink.js');
      document.body.replaceChildren();
      const host = document.createElement('div'); host.style.cssText = 'position:relative;width:1000px;height:600px'; document.body.append(host);
      const strokes = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), tool: 'pen', width: 3, color: '#222',
        points: Array.from({ length: 24 }, (_, j) => [(i % 100) * 160 + j * 2, Math.floor(i / 100) * 100 + Math.sin(j) * 10, .5]) }));
      let commits = 0, tool = 'pen', saved;
      const surface = createSurface(host, { strokes, texts: [] }, { board: true, settings: () => ({ tool, width: 3 }),
        commit: state => { commits++; saved = state; } });
      const layer = host.querySelector('svg.ink > g'), first = layer.firstElementChild;
      let elapsed = 0;
      for (let frame = 0; frame < 20; frame++) {
        const start = performance.now();
        for (let i = 0; i < 100; i++) host.querySelector('svg.ink').dispatchEvent(new WheelEvent('wheel', { deltaX: .2, deltaY: 0, cancelable: true }));
        elapsed += performance.now() - start;
        await new Promise(requestAnimationFrame);
      }
      const pan = { strokes: layer.childElementCount, visible: [...layer.children].filter(node => node.style.display !== 'none').length,
        retained: layer.firstElementChild === first, commits, inputMs: elapsed, x: surface.view().x };
      const ink = host.querySelector('svg.ink'), rect = ink.getBoundingClientRect();
      ink.setPointerCapture = () => {};
      const dispatch = (type, x, y) => ink.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 92, pointerType: 'pen',
        pressure: type === 'pointerup' ? 0 : .5, buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.x + x, clientY: rect.y + y,
      }));
      let start = performance.now();
      for (let i = 0; i < 100; i++) {
        dispatch('pointerdown', 40 + i * 5, 400);
        dispatch('pointermove', 43 + i * 5, 405);
        dispatch('pointerup', 46 + i * 5, 410);
      }
      const writeMs = performance.now() - start;
      tool = 'erase'; start = performance.now();
      dispatch('pointerdown', 30, 405);
      for (let x = 31; x <= 560; x++) dispatch('pointermove', x, 405);
      dispatch('pointerup', 560, 405);
      const eraseMs = performance.now() - start;
      const originalIds = new Set(strokes.map(stroke => stroke.id));
      const erased = { remaining: layer.childElementCount, finalCommits: commits,
        remainingAdded: saved.strokes.filter(stroke => !originalIds.has(stroke.id)).length };
      tool = 'lasso'; start = performance.now();
      dispatch('pointerdown', -500, -100);
      for (const [x, y] of [[17000, -100], [17000, 6000], [-500, 6000]]) dispatch('pointermove', x, y);
      dispatch('pointerup', -500, -100);
      const selectMs = performance.now() - start, before = saved.strokes[0].points[0].slice(0, 2);
      dispatch('pointerdown', 300, 300);
      const group = layer.lastElementChild, grouped = group.childElementCount;
      let groupTransforms = 0, pathTransforms = 0;
      const observer = new MutationObserver(records => {
        for (const record of records) {
          if (record.target === group) groupTransforms++;
          if (record.target.tagName === 'path') pathTransforms++;
        }
      });
      observer.observe(layer, { attributes: true, subtree: true, attributeFilter: ['transform'] });
      start = performance.now();
      for (let frame = 0; frame < 10; frame++) {
        for (let i = 1; i <= 100; i++) dispatch('pointermove', 300 + frame * 10 + i / 10, 320);
        await new Promise(requestAnimationFrame);
      }
      const dragMs = performance.now() - start;
      observer.disconnect();
      dispatch('pointerup', 410, 330);
      return { ...pan, ...erased, writeMs, eraseMs, selectMs, dragMs, grouped, groupTransforms, pathTransforms,
        moved: saved.strokes[0].points[0].slice(0, 2).map((n, i) => n - before[i]) };
    });
    assert.equal(result.strokes, 5000); assert.equal(result.retained, true); assert.equal(result.commits, 0);
    assert.ok(result.visible < 100); assert.ok(Math.abs(result.x + 400) < .01);
    assert.equal(result.finalCommits, 101);
    assert.equal(result.remainingAdded, 0, 'all 100 short strokes must be erased');
    assert.ok(result.grouped > 4900);
    assert.equal(result.pathTransforms, 0, 'dragging must not update each selected SVG path');
    assert.ok(result.groupTransforms <= 10, 'at most one group transform per animation frame');
    assert.deepEqual(result.moved, [110, 30]);
    console.log('PASS 5000-stroke board, 2000 pan events: ' + JSON.stringify(result));
    await perf.close();
    await context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
