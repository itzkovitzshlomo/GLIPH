import { app, BrowserWindow, Menu, shell } from 'electron';
import express from 'express';
import http from 'http';
import path from 'path';
import { compileAllFontFormats } from '../server/fontCompiler.ts';
import { recognizeAnnotatedGlyphs } from '../server/geminiVision.ts';

let mainWindow: BrowserWindow | null = null;
let httpServer: http.Server | null = null;

function resolveAppRoot(): string {
  // When bundled as dist-electron/main.cjs, __dirname is <appRoot>/dist-electron
  return path.resolve(__dirname, '..');
}

async function startEmbeddedServer(): Promise<number> {
  const expressApp = express();
  expressApp.use(express.json({ limit: '25mb' }));

  expressApp.get('/api/health', (_req, res) => {
    res.json({ ok: true, desktop: true });
  });

  expressApp.post('/api/compile-font', async (req, res) => {
    try {
      const { metadata, glyphs, kerningPairs } = req.body ?? {};
      if (!metadata || !Array.isArray(glyphs)) {
        res.status(400).json({ error: 'חסרים נתוני פונט או רשימת גליפים תקינה.' });
        return;
      }
      const result = await compileAllFontFormats(
        metadata,
        glyphs,
        Array.isArray(kerningPairs) ? kerningPairs : []
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'שגיאה בקומפילציית הפונט';
      console.error('compile-font error:', err);
      res.status(500).json({ error: message });
    }
  });

  expressApp.post('/api/recognize-glyphs', async (req, res) => {
    try {
      const { imageBase64, mimeType, expectedIds, hintLanguage } = req.body ?? {};
      if (!imageBase64 || !Array.isArray(expectedIds) || expectedIds.length === 0) {
        res.status(400).json({ error: 'נדרשת תמונה ורשימת תיבות לזיהוי תווים.' });
        return;
      }
      const cleanBase64 = String(imageBase64).replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      const labels = await recognizeAnnotatedGlyphs(
        cleanBase64,
        mimeType || 'image/png',
        expectedIds,
        hintLanguage || 'Hebrew and English'
      );
      res.json({ labels });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'שגיאה בזיהוי תווים באמצעות AI';
      console.error('recognize-glyphs error:', err);
      res.status(500).json({ error: message });
    }
  });

  const appRoot = resolveAppRoot();
  const distDir = path.join(appRoot, 'dist');
  expressApp.use(express.static(distDir));
  expressApp.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  return await new Promise<number>((resolve, reject) => {
    const srv = expressApp.listen(0, '127.0.0.1', () => {
      httpServer = srv;
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind embedded HTTP server port'));
      }
    });
    srv.on('error', reject);
  });
}

async function createWindow(port: number): Promise<void> {
  const appRoot = resolveAppRoot();
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'GlyphCraft Font Studio',
    backgroundColor: '#F8FAFC',
    show: false,
    webPreferences: {
      preload: path.join(appRoot, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    // Allow Firebase / Google OAuth popups inside Electron, open external links in system browser
    if (
      url.startsWith('https://accounts.google.com') ||
      url.includes('firebaseapp.com/__/auth') ||
      url.startsWith(`http://localhost:${port}`) ||
      url.startsWith(`http://127.0.0.1:${port}`)
    ) {
      return { action: 'allow' };
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://localhost:${port}`);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const port = await startEmbeddedServer();
    await createWindow(port);

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow(port);
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (httpServer) {
      httpServer.close();
      httpServer = null;
    }
  });
}
