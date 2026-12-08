import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ScenarioOverrides } from './server/types.ts';
import { getMarketData } from './server/services/marketData.ts';
import { getWeatherComposite } from './server/services/weatherEngine.ts';
import { getFundamentals } from './server/services/eiaAndCot.ts';
import { getTInvestGasContracts } from './server/services/tinvestService.ts';
import { buildQuantTerminalPayload } from './server/services/quantEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseNumberParam(raw: unknown, min: number, max: number, fallback = 0): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Number(num.toFixed(3))));
}

function parseScenario(input: Record<string, unknown>): ScenarioOverrides {
  return {
    tempShiftF: parseNumberParam(input.tempShiftF, -12, 12, 0),
    powerAndLngShiftBcfd: parseNumberParam(input.powerAndLngShiftBcfd, -4, 4, 0),
    storageSurpriseBcf: parseNumberParam(input.storageSurpriseBcf, -50, 50, 0),
    curveSpreadShiftUsd: parseNumberParam(input.curveSpreadShiftUsd, -0.35, 0.35, 0),
  };
}

async function computePayload(scenario: ScenarioOverrides, refreshMode: 'none' | 'quotes' | 'all' = 'none') {
  const forceAll = refreshMode === 'all';
  const forceQuotes = refreshMode === 'all' || refreshMode === 'quotes';

  const [marketBundle, weather, tinvestRaw] = await Promise.all([
    getMarketData(forceQuotes),
    getWeatherComposite(forceAll),
    getTInvestGasContracts(forceQuotes),
  ]);
  const fundamentals = await getFundamentals(weather, forceAll);
  return buildQuantTerminalPayload(
    marketBundle.market,
    marketBundle.termStructure,
    weather,
    fundamentals,
    scenario,
    tinvestRaw,
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/terminal', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const refreshMode: 'none' | 'quotes' | 'all' =
        req.query.refresh === '1' || req.query.refresh === 'true'
          ? 'all'
          : req.query.refresh === 'quotes'
            ? 'quotes'
            : 'none';
      const scenario = parseScenario(req.query as Record<string, unknown>);
      const payload = await computePayload(scenario, refreshMode);
      res.json(payload);
    } catch (err) {
      console.error('Error building terminal payload:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'Не удалось загрузить внешние рыночные и погодные данные.' });
    }
  });

  app.post('/api/scenario', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {};
      const scenario = parseScenario(body);
      const payload = await computePayload(scenario, 'none');
      res.json(payload);
    } catch (err) {
      console.error('Error recalculating scenario:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'Не удалось пересчитать сценарную модель.' });
    }
  });

  const isProd =
    process.env.NODE_ENV === 'production' ||
    (Boolean(process.env.RAILWAY_ENVIRONMENT) && fs.existsSync(path.join(__dirname, 'dist', 'index.html')));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Henry Hub Quant Forecast Terminal listening on port ${port}`);
  });
}

startServer();
