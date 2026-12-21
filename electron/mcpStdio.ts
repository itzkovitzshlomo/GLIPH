import { McpWorkspaceHub } from '../server/mcpServer.ts';

interface CliOptions {
  mcpUrl: string;
  projectPath: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  let mcpUrl = process.env.GLYPHCRAFT_MCP_URL || 'http://127.0.0.1:47831/mcp';
  let projectPath: string | null = process.env.GLYPHCRAFT_PROJECT || null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--url' || arg === '-u') && argv[i + 1]) {
      mcpUrl = argv[++i];
    } else if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      mcpUrl = `http://127.0.0.1:${argv[++i]}/mcp`;
    } else if ((arg === '--project' || arg === '-f') && argv[i + 1]) {
      projectPath = argv[++i];
    }
  }

  return { mcpUrl, projectPath };
}

const opts = parseArgs(process.argv.slice(2));
const offlineHub = new McpWorkspaceHub();
if (opts.projectPath) {
  try {
    offlineHub.loadProjectFromDiskSync(opts.projectPath);
  } catch (err) {
    process.stderr.write(
      `[GlyphCraft MCP] Warning loading initial project: ${err instanceof Error ? err.message : String(err)}\n`
    );
  }
}

async function forwardToLiveDesktop(payload: unknown): Promise<{ handled: boolean; response?: unknown }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(opts.mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok && res.status !== 202) {
      return { handled: false };
    }
    if (res.status === 202) {
      return { handled: true };
    }
    const json = await res.json();
    return { handled: true, response: json };
  } catch {
    return { handled: false };
  }
}

function writeMessage(msg: unknown): void {
  if (!msg) return;
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

let processingQueue = Promise.resolve();

async function dispatchRawJson(rawJson: string): Promise<void> {
  const trimmed = rawJson.trim();
  if (!trimmed) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeMessage({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }

  const msgObj = parsed as { method?: string; id?: string | number | null };
  // Try live running GlyphCraft Studio first; fall back to offline hub when closed
  const live = await forwardToLiveDesktop(parsed);
  if (live.handled) {
    if (live.response) writeMessage(live.response);
    return;
  }

  const fallback = await offlineHub.handleJsonRpc(
    msgObj as Parameters<McpWorkspaceHub['handleJsonRpc']>[0]
  );
  if (fallback) {
    writeMessage(fallback);
  }
}

let buffer = Buffer.alloc(0);

function drainBuffer(): void {
  while (buffer.length > 0) {
    const textPreview = buffer.toString('utf8', 0, Math.min(buffer.length, 64));
    if (textPreview.startsWith('Content-Length:')) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const headerText = buffer.toString('utf8', 0, headerEnd);
      const match = headerText.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }
      const len = Number.parseInt(match[1], 10);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + len) return;
      const bodyJson = buffer.toString('utf8', bodyStart, bodyStart + len);
      buffer = buffer.subarray(bodyStart + len);
      processingQueue = processingQueue.then(() => dispatchRawJson(bodyJson));
    } else {
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx < 0) return;
      const line = buffer.toString('utf8', 0, nlIdx).trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (line) {
        processingQueue = processingQueue.then(() => dispatchRawJson(line));
      }
    }
  }
}

process.stdin.on('data', (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  drainBuffer();
});

process.stdin.on('end', () => {
  void processingQueue.finally(() => process.exit(0));
});
