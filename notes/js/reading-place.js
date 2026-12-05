// Use document coordinates so a bookmark also works on a different screen size.
export function readingPlace({ root, item, attachmentId, pdfPage, surfaces, cellPlace }) {
  if (attachmentId) {
    const file = item.data.attachments?.find(file => file.id === attachmentId);
    if (file) return { label: file.name + (file.mime === 'application/pdf' ? ' · стр. ' + pdfPage : ''), target: { file: file.id, pdfPage } };
  }
  if (item.data.format === 'python' && cellPlace) {
    const index = item.data.cells.findIndex(cell => cell.id === cellPlace.cell);
    if (index >= 0) return { label: 'Ячейка ' + (index + 1), target: cellPlace };
  }
  if (item.data.kind === 'board') {
    const board = surfaces.find(surface => surface.host.classList.contains('board'));
    if (board) {
      const { x, y, zoom } = board.camera();
      return { label: 'Область доски', target: { x, y, zoom } };
    }
  }
  if (item.data.kind === 'pages') {
    const top = root.getBoundingClientRect().top;
    const pages = [...root.querySelectorAll('[data-page-id]')];
    const page = pages.find(page => page.getBoundingClientRect().bottom > top) ?? pages.at(-1);
    if (page) {
      const rect = page.getBoundingClientRect();
      return { label: 'Страница ' + (pages.indexOf(page) + 1), target: { page: page.dataset.pageId, y: Math.max(0, top - rect.top) * (Number(page.dataset.pageWidth) || 794) / Math.max(1, rect.width) } };
    }
  }
  const field = root.querySelector('.text-note textarea');
  const cursor = field?.selectionStart ?? 0;
  const line = (item.data.body ?? '').slice(0, cursor).split('\n').length;
  return { label: 'Строка ' + line, target: { text: true, cursor } };
}
