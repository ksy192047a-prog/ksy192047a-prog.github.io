// PDF의 한 쪽을 그림으로 그린다 (pdf.js 사용).
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

const documents = new Map();

function loadPdf(url) {
  if (!documents.has(url)) {
    const task = pdfjsLib.getDocument({ url, isEvalSupported: false });
    documents.set(url, task.promise.catch((err) => {
      documents.delete(url);
      throw err;
    }));
  }
  return documents.get(url);
}

export async function pdfPageCount(url) {
  return (await loadPdf(url)).numPages;
}

// 선생님 모의고사 PDF는 한 쪽이 시험 화면 전체(제목 줄 + 내용 + 시간 상자)라서,
// 앱이 제목 줄과 시간을 따로 그릴 때는 내용 부분만 잘라서 보여 준다. [왼쪽, 위, 오른쪽, 아래] 비율.
export const CROPS = {
  text: [0.06, 0.268, 0.94, 0.62],
  picture: [0.08, 0.215, 0.69, 0.93],
  table: [0.06, 0.25, 0.655, 1],
};

/**
 * canvas에 PDF의 page쪽(1부터)을 그린다. 가로는 maxWidth에 맞춘다.
 * opts.crop: CROPS의 이름 또는 [왼쪽, 위, 오른쪽, 아래] 비율. 없으면 쪽 전체.
 */
export async function renderPdfPage(canvas, url, page, { maxWidth = 900, crop = null } = {}) {
  const pdf = await loadPdf(url);
  const pdfPage = await pdf.getPage(page);
  const base = pdfPage.getViewport({ scale: 1 });
  const ratio = window.devicePixelRatio || 1;
  const box = (Array.isArray(crop) ? crop : CROPS[crop]) || [0, 0, 1, 1];
  const [x0, y0, x1, y1] = box;
  const scale = (maxWidth / (base.width * (x1 - x0))) * ratio;
  const viewport = pdfPage.getViewport({ scale });

  const cropped = Array.isArray(crop) || Boolean(CROPS[crop]);
  const full = cropped ? document.createElement('canvas') : canvas;
  full.width = Math.floor(viewport.width);
  full.height = Math.floor(viewport.height);
  await pdfPage.render({ canvas: full, canvasContext: full.getContext('2d'), viewport }).promise;

  if (full !== canvas) {
    const sx = Math.floor(full.width * x0);
    const sy = Math.floor(full.height * y0);
    const sw = Math.floor(full.width * (x1 - x0));
    const sh = Math.floor(full.height * (y1 - y0));
    canvas.width = sw;
    canvas.height = sh;
    canvas.getContext('2d').drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
  }
  canvas.style.width = Math.floor(canvas.width / ratio) + 'px';
  canvas.style.height = 'auto';
}
