import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { compileAllFontFormats } from './server/fontCompiler.ts';
import { recognizeAnnotatedGlyphs } from './server/geminiVision.ts';
import { attachMcpRoutes, McpWorkspaceHub } from './server/mcpServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/compile-font', async (req, res) => {
    try {
      const { metadata, glyphs, kerningPairs, gsubRules } = req.body ?? {};
      if (!metadata || !Array.isArray(glyphs)) {
        res.status(400).json({ error: 'חסרים נתוני פונט או רשימת גליפים תקינה.' });
        return;
      }

      const result = await compileAllFontFormats(
        metadata,
        glyphs,
        Array.isArray(kerningPairs) ? kerningPairs : [],
        Array.isArray(gsubRules) ? gsubRules : []
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'שגיאה בקומפילציית הפונט';
      console.error('compile-font error:', err);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/recognize-glyphs', async (req, res) => {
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

  const mcpHub = new McpWorkspaceHub();
  mcpHub.setHostInfo({
    isDesktop: false,
    enabled: true,
    running: true,
    host: 'localhost',
    port: PORT,
    stdioScriptPath: path.resolve(__dirname, 'dist-electron', 'mcp-server.cjs'),
    appExecPath: process.execPath,
  });
  attachMcpRoutes(app, mcpHub);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GlyphCraft Font Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
