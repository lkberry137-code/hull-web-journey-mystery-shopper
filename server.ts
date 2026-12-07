import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import dotenv from 'dotenv';
import { PREBUILT_JOURNEYS_CATALOG } from './src/catalog/journeys.js';
import type { JourneyRunRecord } from './src/types.js';

dotenv.config();

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const BRIDGE_SCRIPT = path.join(ROOT, 'engine', 'api_bridge.py');
const SCREENSHOTS_DIR = path.join(ROOT, 'dashboard', 'screenshots');

function resolvePython(): string {
  const localAppData = process.env.LOCALAPPDATA || '';
  const winPy = path.join(localAppData, 'Python', 'pythoncore-3.15-64', 'python.exe');
  if (fs.existsSync(winPy)) return winPy;
  return 'python';
}

const PYTHON_BIN = resolvePython();
const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json());
app.use('/screenshots', express.static(SCREENSHOTS_DIR));

// Active in-flight runs (merged on top of persistent SQLite history)
const activeRuns = new Map<string, JourneyRunRecord>();
let cachedRuns: JourneyRunRecord[] = [];
let lastCacheMs = 0;

async function fetchStoredRuns(force = false): Promise<JourneyRunRecord[]> {
  const now = Date.now();
  if (!force && now - lastCacheMs < 1500 && cachedRuns.length > 0) {
    return cachedRuns;
  }
  try {
    const { stdout } = await execFileAsync(PYTHON_BIN, [BRIDGE_SCRIPT, 'list'], {
      cwd: ROOT,
      maxBuffer: 15 * 1024 * 1024,
      timeout: 15000,
    });
    cachedRuns = JSON.parse(stdout || '[]');
    lastCacheMs = Date.now();
  } catch (err) {
    console.error('[api_bridge list] error:', err);
  }
  return cachedRuns;
}

async function getMergedRuns(force = false): Promise<JourneyRunRecord[]> {
  const stored = await fetchStoredRuns(force);
  const storedIds = new Set(stored.map((r) => r.id));
  const running = Array.from(activeRuns.values()).filter((r) => !storedIds.has(r.id));
  return [...running, ...stored];
}

function launchPlaywrightRun(payload: {
  runId: string;
  journeyId: string;
  journeyName: string;
  persona: string;
  startUrl: string;
  goal: string;
  cohort?: string;
  journeyNumber?: number;
  mode?: string;
}): JourneyRunRecord {
  const initialRecord: JourneyRunRecord = {
    id: payload.runId,
    name: payload.journeyName,
    persona: payload.persona,
    targetUrl: payload.startUrl,
    goal: payload.goal,
    cohort: (payload.cohort as any) || 'undergraduate_home',
    journeyNumber: payload.journeyNumber,
    status: 'RUNNING',
    startTime: new Date().toISOString(),
    steps: [
      {
        id: `${payload.runId}_init`,
        timestamp: new Date().toISOString(),
        type: 'INITIALIZE',
        title: 'Launching headless Chromium (Playwright v2)',
        detail: `Starting real browser journey at ${payload.startUrl} with calibrated Gemini audit...`,
        url: payload.startUrl,
        status: 'info',
      },
    ],
    pathTaken: [
      {
        stepIndex: 0,
        url: payload.startUrl,
        pageTitle: 'Launching Playwright...',
        action: 'LAND',
        statusCode: 200,
        type: 'origin',
      },
    ],
    findings: [],
    summaryNote: 'Running live in Playwright Chromium...',
  };

  activeRuns.set(payload.runId, initialRecord);

  const tmpFile = path.join(os.tmpdir(), `hull_run_${payload.runId}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf-8');

  const child = spawn(PYTHON_BIN, [BRIDGE_SCRIPT, 'run', '--payload-file', tmpFile], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
  });

  child.on('close', async (code) => {
    try {
      fs.unlinkSync(tmpFile);
    } catch {}

    if (code === 0) {
      await fetchStoredRuns(true);
      activeRuns.delete(payload.runId);
    } else {
      const failed = activeRuns.get(payload.runId);
      if (failed) {
        failed.status = 'FAILED';
        failed.endTime = new Date().toISOString();
        failed.error = stderrBuf.slice(-400) || `Playwright runner exited with code ${code}`;
        failed.summaryNote = `Run failed: ${failed.error}`;
      }
    }
  });

  return initialRecord;
}

// API: System Status
app.get('/api/status', async (_req, res) => {
  const runs = await getMergedRuns();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  res.json({
    status: 'ONLINE',
    app: 'Hull Web Journey Mystery Shopper (Playwright v2 + SQLite)',
    hasGeminiKey,
    provider: hasGeminiKey
      ? `Playwright Chromium + Google Gemini (${model})`
      : 'Playwright Chromium (Deterministic Mode)',
    totalRuns: runs.length,
    activeRunsCount: runs.filter((r) => r.status === 'RUNNING').length,
  });
});

// API: Catalog of all 19 Defined Key Journeys
app.get('/api/journeys', (_req, res) => {
  res.json(PREBUILT_JOURNEYS_CATALOG);
});

// API: List all journey runs (persistent SQLite + active)
app.get('/api/runs', async (_req, res) => {
  const runs = await getMergedRuns();
  res.json(runs);
});

// API: Get specific journey run
app.get('/api/runs/:id', async (req, res) => {
  const runs = await getMergedRuns();
  const run = runs.find((r) => r.id === req.params.id);
  if (!run) {
    return res.status(404).json({ error: 'Run not found' });
  }
  res.json(run);
});

// API: Run Custom Mystery Shopper Journey
app.post('/api/run', (req, res) => {
  const {
    journeyName = 'Custom Journey Audit',
    persona = 'Prospective Student',
    startUrl = 'https://www.hull.ac.uk',
    goal = 'Navigate from homepage and verify primary call to action',
    mode = 'auto',
  } = req.body;

  const runId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialRun = launchPlaywrightRun({
    runId,
    journeyId: 'custom',
    journeyName,
    persona,
    startUrl,
    goal,
    mode,
  });

  res.status(202).json({
    message: 'Playwright Mystery Shopper journey started',
    runId: initialRun.id,
    run: initialRun,
  });
});

// API: Trigger Prebuilt Standard Journeys
app.post('/api/run/prebuilt', (req, res) => {
  const { id, journeyId, type, mode = 'auto' } = req.body;
  const lookupKey = id || journeyId || type || 'ug_open_day';

  const catalogItem =
    PREBUILT_JOURNEYS_CATALOG.find(
      (j) => j.id === lookupKey || `ug_${lookupKey}` === j.id || `pg_${lookupKey}` === j.id
    ) || PREBUILT_JOURNEYS_CATALOG[0];

  const runId = `${catalogItem.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialRun = launchPlaywrightRun({
    runId,
    journeyId: catalogItem.id,
    journeyName: catalogItem.title,
    persona: catalogItem.persona,
    startUrl: catalogItem.startUrl,
    goal: catalogItem.goal,
    cohort: catalogItem.cohort,
    journeyNumber: catalogItem.number,
    mode,
  });

  res.status(202).json({
    message: `${catalogItem.title} initiated (Playwright v2)`,
    runId: initialRun.id,
    run: initialRun,
  });
});

// API: Export CSV Audit Report
app.get('/api/export/csv', async (_req, res) => {
  const runs = await getMergedRuns(true);
  let csv = 'Run ID,Journey Name,Persona,Target URL,Path Taken,Status,Duration (s),Timestamp,Findings Count,Summary\n';
  for (const r of runs) {
    const cleanName = `"${(r.name || '').replace(/"/g, '""')}"`;
    const cleanPersona = `"${(r.persona || '').replace(/"/g, '""')}"`;
    const cleanUrl = `"${(r.targetUrl || '').replace(/"/g, '""')}"`;
    const pathStr = `"${(r.pathTaken && r.pathTaken.length > 0 ? r.pathTaken.map((p) => `[HTTP ${p.statusCode}] ${p.url}`).join(' -> ') : r.targetUrl).replace(/"/g, '""')}"`;
    const cleanSummary = `"${(r.summaryNote || r.goal || '').replace(/"/g, '""')}"`;
    csv += `"${r.id}",${cleanName},${cleanPersona},${cleanUrl},${pathStr},"${r.status}",${r.durationSeconds || 0},"${r.startTime}",${r.findings.length},${cleanSummary}\n`;
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="hull_journey_mystery_shopper_audit.csv"');
  res.send(csv);
});

// API: Export JSON Audit Report
app.get('/api/export/json', async (_req, res) => {
  const runs = await getMergedRuns(true);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="hull_journey_mystery_shopper_audit.json"');
  res.json(runs);
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api')) {
    console.error('API Error:', err);
    return res.status(500).json({ error: err?.message || 'Internal Server Error' });
  }
  next(err);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(ROOT, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '127.0.0.1', () => {
    console.log(`\n======================================================`);
    console.log(` University of Hull - AI Mystery Shopper (Playwright v2)`);
    console.log(` Server active on http://127.0.0.1:${PORT}`);
    console.log(` Python Engine: ${PYTHON_BIN}`);
    console.log(` Gemini AI Key Status: ${process.env.GEMINI_API_KEY ? 'CONFIGURED (Active)' : 'NOT DETECTED'}`);
    console.log(`======================================================\n`);
  });
}

startServer();
