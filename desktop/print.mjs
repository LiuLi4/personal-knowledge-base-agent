import { BrowserWindow, session } from 'electron';
import { checkLayout, checkedPDF, fitPage, resumeHTML } from '../lib/resume.mjs';

// The print renderer is transient, offline and has no preload or application privileges.
export async function printResume(data) {
  const isolated = session.fromPartition('pkb-print', { cache: false });
  isolated.setPermissionRequestHandler((_wc, _name, answer) => answer(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }));
  const paper = new BrowserWindow({
    width: 800,
    height: 1124,
    show: false,
    skipTaskbar: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      session: isolated,
      spellcheck: false,
      devTools: false,
    },
  });
  const wc = paper.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  try {
    await paper.loadURL('about:blank');
    const content = JSON.stringify(resumeHTML(data));
    const fit = await wc.executeJavaScript(
      `document.open();document.write(${content});document.close(); (${fitPage.toString()})()`,
    );
    checkLayout(fit);
    const buffer = await wc.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      generateTaggedPDF: true,
    });
    return await checkedPDF(buffer, fit);
  } finally {
    paper.destroy();
  }
}
