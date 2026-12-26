import { jsPDF } from 'jspdf';
import { showToast } from './utils';
import { toPdfJpeg } from './pdf/pdf-page-image';

export function exportSinglePage(canvas, name, type) {
  try {
    if (type === 'jpg' || type === 'png') {
      const mime = type === 'jpg' ? 'image/jpeg' : 'image/png';
      const link = document.createElement('a');
      link.download = `doc-${name}.${type}`;
      link.href = canvas.toDataURL(mime, 1.0);
      link.click();
      showToast(`Exported as ${type.toUpperCase()}`);
    } else {
      const orient = canvas.width > canvas.height ? 'l' : 'p';
      const doc = new jsPDF({
        orientation: orient,
        unit: 'px',
        format: [canvas.width, canvas.height],
      });
      doc.addImage(toPdfJpeg(canvas), 'JPEG', 0, 0, canvas.width, canvas.height);
      doc.save(`doc-${name}.pdf`);
      showToast('Exported as PDF');
    }
  } catch (err) {
    showToast(`Export failed: ${err.message}`, true);
  }
}

async function pdfOf(pages, onProgress) {
  let doc = null;

  for (let i = 0; i < pages.length; i++) {
    onProgress?.(`Adding page ${i + 1}/${pages.length}...`);
    const page = pages[i];

    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = page.src;
    });

    const orient = page.width > page.height ? 'l' : 'p';
    if (i === 0) {
      doc = new jsPDF({ orientation: orient, unit: 'px', format: [page.width, page.height] });
    } else {
      doc.addPage([page.width, page.height], orient);
    }
    doc.addImage(toPdfJpeg(img), 'JPEG', 0, 0, page.width, page.height);
  }

  return doc;
}

export async function exportAllAsPdf(pages, onProgress) {
  (await pdfOf(pages, onProgress)).save('document-all-pages.pdf');
  showToast(`Exported ${pages.length} page(s) as PDF`);
}

// Whether this device can hand a PDF to another app (mail, chat, ...).
export const canShare = () => {
  try {
    return !!navigator.canShare?.({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] });
  } catch {
    return false;
  }
};

// All pages as one PDF, to any app the person picks. Where that is refused, the
// PDF is saved instead.
export async function shareAsPdf(pages, name) {
  try {
    const doc = await pdfOf(pages);
    const file = `${pages.length > 1 ? 'document-all-pages' : `doc-${name}`}.pdf`;
    try {
      await navigator.share({ files: [new File([doc.output('blob')], file, { type: 'application/pdf' })] });
    } catch (err) {
      if (err.name === 'AbortError') return; // closed without picking an app
      doc.save(file);
      showToast('Saved as PDF');
    }
  } catch (err) {
    showToast(`Sharing failed: ${err.message}`, true);
  }
}