import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

const EXT_DIR = path.resolve(process.env.PSNAP_EXT_DIR ?? '.output/chrome-mv3');
const SHOT_DIR = process.env.PSNAP_SHOT_DIR ?? path.resolve('tests/visual/__captures__');

const REAL_ASSETS = {
  crm: path.resolve('tests/fixtures/assets/real-riseup-crm.png'),
  erp: path.resolve('tests/fixtures/assets/real-telal-erp.png'),
  vat: path.resolve('tests/fixtures/assets/real-telal-vat.png'),
  web: path.resolve('tests/fixtures/assets/real-riseup-web.png'),
  glitzAnalytics: path.resolve('tests/fixtures/assets/real-glitz-analytics.png'),
  glitzWeb: path.resolve('tests/fixtures/assets/real-glitz-web.png'),
} as const;

function cleanupDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  } catch {
    // Ignore transient Windows SQLite lock on temp profile cleanup.
  }
}

async function launchExtension(
  deviceScaleFactor = 2,
  extDir = EXT_DIR,
): Promise<{
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
}> {
  if (!fs.existsSync(path.join(extDir, 'manifest.json'))) {
    throw new Error(`Extension build missing at ${extDir}. Run pnpm build first.`);
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-visual-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    deviceScaleFactor,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  const extensionId = worker.url().split('/')[2] ?? '';
  return { context, extensionId, userDataDir };
}

/** Crisp daylight billing & payouts workbench (high contrast behind dark P-Snap Quick Preview). */
function startBillingAppFixture(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Northstar Ledger — Payouts &amp; Invoices</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; background: #f7f8fa; color: #0f172a; -webkit-font-smoothing: antialiased; }
    .app { display: grid; grid-template-columns: 224px 1fr; min-height: 100vh; }
    aside { background: #ffffff; border-right: 1px solid #e5e7eb; padding: 20px 14px; display: flex; flex-direction: column; gap: 20px; }
    .org { display: flex; align-items: center; gap: 10px; padding: 4px 8px; }
    .org-mark { width: 28px; height: 28px; border-radius: 7px; background: #0f172a; color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; }
    .org-name { font-weight: 600; font-size: 14px; color: #0f172a; }
    .org-plan { font-size: 11px; color: #64748b; }
    nav { display: flex; flex-direction: column; gap: 2px; }
    .nav-item { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px; border-radius: 7px; font-size: 13px; color: #475569; font-weight: 500; }
    .nav-item.active { background: #f1f5f9; color: #0f172a; font-weight: 600; }
    .nav-count { font-size: 11px; background: #e2e8f0; color: #334155; padding: 1px 6px; border-radius: 99px; font-variant-numeric: tabular-nums; }
    .nav-group { font-size: 11px; font-weight: 600; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 10px 4px; }
    main { padding: 24px 32px; display: flex; flex-direction: column; gap: 18px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; }
    .crumb { font-size: 12px; color: #64748b; margin-bottom: 2px; }
    h1 { margin: 0; font-size: 21px; font-weight: 650; letter-spacing: -0.02em; color: #0f172a; }
    .actions { display: flex; gap: 8px; }
    .btn { border: 1px solid #d1d5db; background: #fff; color: #1e293b; border-radius: 8px; padding: 8px 13px; font-size: 12.5px; font-weight: 550; }
    .btn-primary { background: #0f172a; color: #fff; border-color: #0f172a; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .kpi { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px 16px; }
    .kpi-label { font-size: 12px; color: #64748b; font-weight: 500; }
    .kpi-value { font-size: 22px; font-weight: 700; color: #0f172a; margin-top: 6px; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
    .kpi-meta { font-size: 11.5px; color: #059669; margin-top: 4px; font-weight: 500; }
    .kpi-meta.muted { color: #64748b; }
    .grid { display: grid; grid-template-columns: 1.55fr 1fr; gap: 16px; align-items: start; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; }
    .card-head { padding: 13px 16px; border-bottom: 1px solid #eef0f3; display: flex; justify-content: space-between; align-items: center; }
    .card-title { font-size: 13.5px; font-weight: 600; color: #0f172a; }
    .card-sub { font-size: 12px; color: #64748b; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { text-align: left; font-size: 11px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; padding: 10px 16px; border-bottom: 1px solid #eef0f3; background: #fafbfc; }
    td { padding: 11px 16px; border-bottom: 1px solid #f1f5f9; color: #1e293b; font-variant-numeric: tabular-nums; }
    tr:last-child td { border-bottom: none; }
    .cust-name { font-weight: 600; color: #0f172a; }
    .cust-email { font-size: 11.5px; color: #64748b; margin-top: 1px; }
    .badge { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600; }
    .badge-paid { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .badge-pending { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .badge-review { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .detail-body { padding: 15px 16px; display: flex; flex-direction: column; gap: 11px; }
    .detail-row { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; padding-bottom: 9px; border-bottom: 1px solid #f1f5f9; }
    .detail-row:last-child { border-bottom: none; padding-bottom: 0; }
    .detail-k { color: #64748b; }
    .detail-v { font-weight: 600; color: #0f172a; font-variant-numeric: tabular-nums; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 4px 8px; border-radius: 6px; color: #0f172a; }
    .notice { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; font-size: 11.5px; color: #475569; line-height: 1.45; }
  </style>
</head>
<body>
  <div class="app">
    <aside>
      <div class="org">
        <div class="org-mark">N</div>
        <div>
          <div class="org-name">Northstar Ledger</div>
          <div class="org-plan">Production · USD</div>
        </div>
      </div>
      <nav>
        <div class="nav-group">Finance</div>
        <div class="nav-item active"><span>Payouts &amp; Invoices</span><span class="nav-count">14</span></div>
        <div class="nav-item"><span>Subscriptions</span><span class="nav-count">82</span></div>
        <div class="nav-item"><span>Tax &amp; VAT Reports</span></div>
        <div class="nav-item"><span>Bank Settlements</span></div>
        <div class="nav-group">Operations</div>
        <div class="nav-item"><span>Customers</span></div>
        <div class="nav-item"><span>Webhooks &amp; Keys</span></div>
        <div class="nav-item"><span>Audit Trail</span></div>
      </nav>
    </aside>
    <main>
      <div class="topbar">
        <div>
          <div class="crumb">Finance / Q4 Settlements</div>
          <h1>Payouts &amp; Customer Invoices</h1>
        </div>
        <div class="actions">
          <div class="btn">Export CSV</div>
          <div class="btn btn-primary">+ Create Invoice</div>
        </div>
      </div>

      <section class="kpis">
        <div class="kpi">
          <div class="kpi-label">Net Settled (30d)</div>
          <div class="kpi-value">$48,920.00</div>
          <div class="kpi-meta">+11.4% vs November</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Pending Payout</div>
          <div class="kpi-value">$6,410.00</div>
          <div class="kpi-meta muted">Scheduled Dec 27</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Open Invoices</div>
          <div class="kpi-value">4</div>
          <div class="kpi-meta muted">$2,180.00 awaiting ACH</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Dispute Rate</div>
          <div class="kpi-value">0.08%</div>
          <div class="kpi-meta">Healthy threshold</div>
        </div>
      </section>

      <section class="grid">
        <div class="card">
          <div class="card-head">
            <span class="card-title">Recent Invoices</span>
            <span class="card-sub">Showing 5 of 14 settled this cycle</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Method</th>
                <th>Status</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>INV-2026-0841</strong></td>
                <td><div class="cust-name">Meridian Labs LLC</div><div class="cust-email">finance@meridian-labs.example</div></td>
                <td>ACH ···8814</td>
                <td><span class="badge badge-paid">Paid</span></td>
                <td><strong>$14,500.00</strong></td>
              </tr>
              <tr>
                <td><strong>INV-2026-0840</strong></td>
                <td><div class="cust-name">Harborline Logistics</div><div class="cust-email">ap@harborline-ops.example</div></td>
                <td>Visa ···4242</td>
                <td><span class="badge badge-pending">Pending</span></td>
                <td><strong>$6,410.00</strong></td>
              </tr>
              <tr>
                <td><strong>INV-2026-0839</strong></td>
                <td><div class="cust-name">Kestrel Systems Inc.</div><div class="cust-email">billing@kestrel-sys.example</div></td>
                <td>Wire ···3091</td>
                <td><span class="badge badge-paid">Paid</span></td>
                <td><strong>$9,850.00</strong></td>
              </tr>
              <tr>
                <td><strong>INV-2026-0838</strong></td>
                <td><div class="cust-name">Bayside Studio Co.</div><div class="cust-email">accounts@bayside.example</div></td>
                <td>MC ···5518</td>
                <td><span class="badge badge-review">In Review</span></td>
                <td><strong>$3,240.00</strong></td>
              </tr>
              <tr>
                <td><strong>INV-2026-0837</strong></td>
                <td><div class="cust-name">Redwood Health Ops</div><div class="cust-email">finance@redwood-ops.example</div></td>
                <td>ACH ···7720</td>
                <td><span class="badge badge-paid">Paid</span></td>
                <td><strong>$14,920.00</strong></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">Settlement Details · INV-0840</span>
            <span class="badge badge-pending">Pending</span>
          </div>
          <div class="detail-body">
            <div class="detail-row"><span class="detail-k">Account holder</span><span class="detail-v">Harborline Logistics</span></div>
            <div class="detail-row"><span class="detail-k">Billing contact</span><span class="mono">ap@harborline-ops.example</span></div>
            <div class="detail-row"><span class="detail-k">Card on file</span><span class="mono">4242 4242 4242 4242</span></div>
            <div class="detail-row"><span class="detail-k">Webhook key</span><span class="mono">whsec_test_94f2a8c1e7b0</span></div>
            <div class="detail-row"><span class="detail-k">Origin IP</span><span class="mono">198.51.100.42</span></div>
            <div class="notice">Auto-reconciled with bank settlement batch #B-409. Sensitive payment fields should be redacted before external review.</div>
          </div>
        </div>
      </section>
    </main>
  </div>
</body>
</html>`);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

function readB64(filePath: string): string {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath).toString('base64') : '';
}

async function seedDemoWorkspace(page: Page): Promise<void> {
  const payload = {
    crm: readB64(REAL_ASSETS.crm),
    erp: readB64(REAL_ASSETS.erp),
    vat: readB64(REAL_ASSETS.vat),
    web: readB64(REAL_ASSETS.web),
    glitzAnalytics: readB64(REAL_ASSETS.glitzAnalytics),
    glitzWeb: readB64(REAL_ASSETS.glitzWeb),
  };

  await page.evaluate(async (imgs) => {
    const toBlob = (b64: string): Blob => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      return new Blob([bytes], { type: 'image/png' });
    };

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('psnap-db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction(['assets', 'thumbnails', 'captures', 'projects'], 'readwrite');
    const now = Date.now();

    const seeds = [
      {
        id: 'asset-crm',
        capId: 'cap-crm',
        title: 'RiseUp 8-Step CRM Pipeline',
        domain: 'app.riseuproofing.example',
        mode: 'viewport',
        w: 1440,
        h: 900,
        b64: imgs.crm,
        fav: 1,
        tags: ['crm', 'kanban'],
      },
      {
        id: 'asset-erp',
        capId: 'cap-erp',
        title: 'Telal Property Operations ERP',
        domain: 'erp.telal-property.example',
        mode: 'full-page',
        w: 1440,
        h: 900,
        b64: imgs.erp,
        fav: 1,
        tags: ['erp', 'dashboard'],
      },
      {
        id: 'asset-vat',
        capId: 'cap-vat',
        title: 'VAT Tax Invoice Ledger',
        domain: 'erp.telal-property.example',
        mode: 'element',
        w: 1440,
        h: 900,
        b64: imgs.vat,
        fav: 1,
        tags: ['finance', 'redaction'],
      },
      {
        id: 'asset-web',
        capId: 'cap-web',
        title: 'RiseUp Coastal Web Storefront',
        domain: 'riseuproofing.example',
        mode: 'responsive',
        w: 1440,
        h: 900,
        b64: imgs.web,
        fav: 0,
        tags: ['landing', 'responsive'],
      },
      {
        id: 'asset-glitz-analytics',
        capId: 'cap-glitz-analytics',
        title: 'Glitz Web Presence Analytics',
        domain: 'admin.glitzstudio.example',
        mode: 'container',
        w: 1440,
        h: 900,
        b64: imgs.glitzAnalytics,
        fav: 0,
        tags: ['analytics'],
      },
      {
        id: 'asset-glitz-web',
        capId: 'cap-glitz-web',
        title: 'Glitz & Glamour Storefront',
        domain: 'glitzstudio.example',
        mode: 'viewport',
        w: 1440,
        h: 900,
        b64: imgs.glitzWeb,
        fav: 0,
        tags: ['storefront'],
      },
    ];

    for (const [idx, s] of seeds.entries()) {
      const blob = toBlob(s.b64);
      const ts = now - idx * 120_000;
      tx.objectStore('assets').put({
        id: s.id,
        kind: 'image',
        mimeType: 'image/png',
        width: s.w,
        height: s.h,
        byteSize: blob.size,
        createdAt: ts,
        updatedAt: ts,
        blob,
      });
      tx.objectStore('thumbnails').put({
        id: `thumb-${s.id}`,
        assetId: s.id,
        mimeType: 'image/png',
        width: s.w,
        height: s.h,
        byteSize: blob.size,
        updatedAt: ts,
        blob,
      });
      tx.objectStore('captures').put({
        id: s.capId,
        title: s.title,
        domain: s.domain,
        mode: s.mode,
        assetIds: [s.id],
        primaryAssetId: s.id,
        cssDimensions: { width: s.w, height: s.h },
        pixelDimensions: { width: s.w, height: s.h },
        devicePixelRatio: 2,
        strategy: s.mode,
        tags: s.tags,
        favorite: s.fav,
        warnings: [],
        createdAt: ts,
        updatedAt: ts,
      });
    }

    // Project 1: Studio Hero framing real RiseUp 8-Step CRM Pipeline with callouts + arrow
    tx.objectStore('projects').put({
      id: 'demo-project',
      name: 'CRM Pipeline Release Walkthrough',
      documentId: 'demo-doc',
      assetIds: ['asset-crm'],
      tags: ['crm', 'release'],
      favorite: 1,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      document: {
        schemaVersion: 1,
        id: 'demo-doc',
        name: 'CRM Pipeline Release Walkthrough',
        canvas: {
          width: 1440,
          height: 900,
          background: {
            type: 'linear-gradient',
            angleDeg: 135,
            stops: [
              { offset: 0, color: '#0c0d14' },
              { offset: 0.5, color: '#141726' },
              { offset: 1, color: '#1e2138' },
            ],
          },
          padding: { top: 44, right: 44, bottom: 44, left: 44 },
          cornerRadius: 16,
          shadow: {
            enabled: false,
            offsetX: 0,
            offsetY: 0,
            blur: 0,
            spread: 0,
            color: '#000000',
          },
        },
        layers: [
          {
            id: 'frame-1',
            type: 'frame',
            name: 'Browser Frame',
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 80,
              y: 56,
              width: 1280,
              height: 788,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            borderRadius: 14,
            frameKind: 'browser',
            theme: 'dark',
            addressLabel: 'app.riseuproofing.example/pipeline',
            backgroundColor: '#0e131f',
            borderColor: 'rgba(255,255,255,0.16)',
            chromeHeight: 42,
            padding: 0,
            showControls: true,
            childLayerIds: ['img-crm'],
          },
          {
            id: 'img-crm',
            type: 'image',
            name: 'RiseUp CRM Pipeline',
            visible: true,
            locked: false,
            opacity: 1,
            parentId: 'frame-1',
            transform: {
              x: 80,
              y: 98,
              width: 1280,
              height: 746,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            assetId: 'asset-crm',
            fit: 'cover',
          },
          {
            id: 'step-1',
            type: 'annotation',
            name: 'Step 1 · SLA Metric',
            kind: 'step',
            stepNumber: 1,
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 660,
              y: 230,
              width: 34,
              height: 34,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            stroke: { color: '#050507', width: 2 },
            fill: '#B9A6FF',
            textColor: '#050507',
            fontFamily: 'Outfit, sans-serif',
            fontSize: 16,
          },
          {
            id: 'step-2',
            type: 'annotation',
            name: 'Step 2 · Kanban Stage',
            kind: 'step',
            stepNumber: 2,
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 878,
              y: 455,
              width: 34,
              height: 34,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            stroke: { color: '#050507', width: 2 },
            fill: '#34D399',
            textColor: '#050507',
            fontFamily: 'Outfit, sans-serif',
            fontSize: 16,
          },
          {
            id: 'arrow-1',
            type: 'annotation',
            name: 'Pipeline Highlight Arrow',
            kind: 'arrow',
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 696,
              y: 256,
              width: 178,
              height: 196,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            points: [
              { x: 0, y: 0 },
              { x: 176, y: 192 },
            ],
            stroke: { color: '#F87171', width: 4 },
            arrowHead: 'triangle',
          },
        ],
        createdAt: now,
        updatedAt: now,
        revision: 1,
      },
    });

    // Project 2: Privacy Shield over real Telal VAT Tax Invoice with opaque redaction masks
    tx.objectStore('projects').put({
      id: 'demo-privacy-project',
      name: 'VAT Tax Invoice (Redacted)',
      documentId: 'demo-privacy-doc',
      assetIds: ['asset-vat'],
      tags: ['privacy', 'finance'],
      favorite: 1,
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
      revision: 1,
      document: {
        schemaVersion: 1,
        id: 'demo-privacy-doc',
        name: 'VAT Tax Invoice (Redacted)',
        canvas: {
          width: 1440,
          height: 900,
          background: {
            type: 'solid',
            color: '#0b0b10',
          },
          padding: { top: 32, right: 32, bottom: 32, left: 32 },
          cornerRadius: 12,
          shadow: {
            enabled: false,
            offsetX: 0,
            offsetY: 0,
            blur: 0,
            spread: 0,
            color: '#000000',
          },
        },
        layers: [
          {
            id: 'img-vat',
            type: 'image',
            name: 'Telal VAT Tax Invoice',
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 40,
              y: 30,
              width: 1360,
              height: 840,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            assetId: 'asset-vat',
            fit: 'cover',
          },
          {
            id: 'mask-tenant',
            type: 'redaction',
            name: 'Mask · Payer / Tenant',
            visible: true,
            locked: false,
            opacity: 1,
            mode: 'mask',
            intensity: 16,
            fillColor: '#050507',
            sanitized: true,
            transform: {
              x: 742,
              y: 256,
              width: 215,
              height: 30,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
          },
          {
            id: 'mask-tax-owner',
            type: 'redaction',
            name: 'Mask · Company Tax ID',
            visible: true,
            locked: false,
            opacity: 1,
            mode: 'mask',
            intensity: 16,
            fillColor: '#050507',
            sanitized: true,
            transform: {
              x: 484,
              y: 556,
              width: 196,
              height: 36,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
          },
          {
            id: 'mask-tax-customer',
            type: 'redaction',
            name: 'Mask · Customer Tax ID',
            visible: true,
            locked: false,
            opacity: 1,
            mode: 'mask',
            intensity: 16,
            fillColor: '#050507',
            sanitized: true,
            transform: {
              x: 734,
              y: 556,
              width: 196,
              height: 36,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
          },
        ],
        createdAt: now - 30_000,
        updatedAt: now - 30_000,
        revision: 1,
      },
    });

    // Project 3: Responsive Showcase over bright RiseUp coastal storefront
    tx.objectStore('projects').put({
      id: 'demo-showcase-project',
      name: 'RiseUp Storefront Showcase',
      documentId: 'demo-showcase-doc',
      assetIds: ['asset-web'],
      tags: ['responsive', 'showcase'],
      favorite: 0,
      createdAt: now - 60_000,
      updatedAt: now - 60_000,
      revision: 1,
      document: {
        schemaVersion: 1,
        id: 'demo-showcase-doc',
        name: 'RiseUp Storefront Showcase',
        canvas: {
          width: 1440,
          height: 900,
          background: {
            type: 'linear-gradient',
            angleDeg: 145,
            stops: [
              { offset: 0, color: '#0d111d' },
              { offset: 1, color: '#1b2640' },
            ],
          },
          padding: { top: 44, right: 44, bottom: 44, left: 44 },
          cornerRadius: 16,
          shadow: {
            enabled: false,
            offsetX: 0,
            offsetY: 0,
            blur: 0,
            spread: 0,
            color: '#000000',
          },
        },
        layers: [
          {
            id: 'frame-web',
            type: 'frame',
            name: 'Desktop Browser',
            visible: true,
            locked: false,
            opacity: 1,
            transform: {
              x: 80,
              y: 62,
              width: 1280,
              height: 776,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            borderRadius: 14,
            frameKind: 'browser',
            theme: 'light',
            addressLabel: 'riseuproofing.example',
            backgroundColor: '#f8fafc',
            borderColor: 'rgba(15,23,42,0.12)',
            chromeHeight: 40,
            padding: 0,
            showControls: true,
            childLayerIds: ['img-web'],
          },
          {
            id: 'img-web',
            type: 'image',
            name: 'RiseUp Storefront',
            visible: true,
            locked: false,
            opacity: 1,
            parentId: 'frame-web',
            transform: {
              x: 80,
              y: 102,
              width: 1280,
              height: 736,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
            assetId: 'asset-web',
            fit: 'cover',
          },
        ],
        createdAt: now - 60_000,
        updatedAt: now - 60_000,
        revision: 1,
      },
    });

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, payload);
}

test('Capture real high-DPI screenshots of all core P-Snap surfaces (dark & light)', async () => {
  test.setTimeout(120_000);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const { context, extensionId, userDataDir } = await launchExtension(2);
  const base = `chrome-extension://${extensionId}`;
  try {
    const page = await context.newPage();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${base}/library.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    await seedDemoWorkspace(page);

    // 1. Library (dark & light) — 6 real production apps
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOT_DIR, 'library-dark.png'), fullPage: false });

    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, 'library-light.png'), fullPage: false });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));

    // 2. Settings / Options
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${base}/options.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SHOT_DIR, 'settings-dark.png'), fullPage: false });

    // 3. Studio Editor (dark & light) framing real RiseUp CRM Pipeline
    await page.goto(`${base}/studio.html?projectId=demo-project`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(SHOT_DIR, 'studio-dark.png'), fullPage: false });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOT_DIR, 'studio-light.png'), fullPage: false });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.waitForTimeout(150);

    // 4. Command Center overlay
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(SHOT_DIR, 'command-center-dark.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 5. Before & After + Step Builder on real CRM project
    for (const drawer of [
      { label: /before & after/i, file: 'before-after-dark.png' },
      { label: /step builder/i, file: 'step-builder-dark.png' },
    ]) {
      const btn = page.getByRole('button', { name: drawer.label }).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        await btn.click();
        await page.waitForTimeout(280);
      }
      await page.screenshot({ path: path.join(SHOT_DIR, drawer.file), fullPage: false });
    }

    // 6. Privacy Shield drawer over real Telal VAT Tax Invoice with opaque redaction masks
    await page.goto(`${base}/studio.html?projectId=demo-privacy-project`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForTimeout(600);
    const privacyBtn = page.getByRole('button', { name: /privacy shield/i }).first();
    if ((await privacyBtn.count()) > 0) {
      await privacyBtn.click();
      await page.waitForTimeout(300);
    }
    await page.screenshot({
      path: path.join(SHOT_DIR, 'privacy-shield-dark.png'),
      fullPage: false,
    });

    // 7. Responsive Showcase drawer over bright RiseUp Storefront
    await page.goto(`${base}/studio.html?projectId=demo-showcase-project`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForTimeout(600);
    const showcaseBtn = page.getByRole('button', { name: /responsive showcase/i }).first();
    if ((await showcaseBtn.count()) > 0) {
      await showcaseBtn.click();
      await page.waitForTimeout(300);
    }
    await page.screenshot({
      path: path.join(SHOT_DIR, 'responsive-showcase-dark.png'),
      fullPage: false,
    });

    for (const file of [
      'studio-dark.png',
      'studio-light.png',
      'library-dark.png',
      'library-light.png',
      'settings-dark.png',
      'command-center-dark.png',
      'privacy-shield-dark.png',
      'responsive-showcase-dark.png',
      'before-after-dark.png',
      'step-builder-dark.png',
    ]) {
      const full = path.join(SHOT_DIR, file);
      expect(fs.existsSync(full), `expected screenshot ${file}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(2000);
    }
  } finally {
    await context.close();
    cleanupDir(userDataDir);
  }
});

test('Capture real 2x DPR hero screenshot of live QuickPreviewOverlay over crisp daylight app', async () => {
  test.setTimeout(90_000);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const fixture = await startBillingAppFixture();
  const tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-visual-qp-'));
  fs.cpSync(EXT_DIR, tmpExt, { recursive: true });
  const manifestPath = path.join(tmpExt, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  const { context, extensionId, userDataDir } = await launchExtension(2, tmpExt);
  try {
    const appTab = await context.newPage();
    await appTab.setViewportSize({ width: 1280, height: 800 });
    await appTab.goto(fixture.url, { waitUntil: 'networkidle' });

    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/library.html`, {
      waitUntil: 'domcontentloaded',
    });
    await extPage.waitForTimeout(350);
    await seedDemoWorkspace(extPage);

    const appTabId = await extPage.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({});
      const target = tabs.find((t) => t.url?.startsWith(url));
      if (!target || typeof target.id !== 'number') throw new Error('Billing app tab not found');
      return target.id;
    }, fixture.url);

    // Active, enabled Quick Capture Popup (dark & light) targeting the real daylight app tab
    await extPage.setViewportSize({ width: 400, height: 640 });
    await extPage.goto(`chrome-extension://${extensionId}/popup.html?sourceTabId=${appTabId}`, {
      waitUntil: 'domcontentloaded',
    });
    await extPage.waitForTimeout(450);
    await expect(extPage.getByRole('button', { name: /Capture Visible Viewport/i })).toBeEnabled();
    await extPage.screenshot({ path: path.join(SHOT_DIR, 'popup-dark.png'), fullPage: true });
    await extPage.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await extPage.waitForTimeout(200);
    await extPage.screenshot({ path: path.join(SHOT_DIR, 'popup-light.png'), fullPage: true });
    await extPage.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));

    await extPage.setViewportSize({ width: 1280, height: 800 });
    await extPage.evaluate(async (tabId) => {
      await chrome.tabs.update(tabId, { active: true });
      const res = (await chrome.runtime.sendMessage({
        protocolVersion: 1,
        type: 'capture:start',
        requestId: `vis-qp-${Date.now()}`,
        timestamp: Date.now(),
        payload: {
          request: {
            id: `cap-vis-qp-${Date.now()}`,
            tabId,
            mode: 'viewport',
            destination: 'preview',
            autoCopy: true,
          },
        },
      })) as { ok: boolean; error?: { message?: string } };
      if (!res?.ok) throw new Error(res?.error?.message ?? 'capture:start failed');
    }, appTabId);

    await appTab.bringToFront();
    const dialog = appTab.getByRole('dialog', { name: 'P-Snap Quick Preview' });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await appTab.waitForTimeout(350);

    const canvas = appTab.locator('canvas[aria-label="Screenshot annotation canvas"]');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const pt = (fx: number, fy: number) => ({
      x: box!.x + box!.width * fx,
      y: box!.y + box!.height * fy,
    });

    // 1. Highlight (amber) across "Payouts & Customer Invoices"
    await appTab.getByRole('button', { name: 'Highlight tool' }).click();
    await appTab.getByRole('button', { name: 'Annotation color #FBBF24' }).click();
    const h1 = pt(0.2, 0.085);
    const h2 = pt(0.45, 0.085);
    await appTab.mouse.move(h1.x, h1.y);
    await appTab.mouse.down();
    await appTab.mouse.move(h2.x, h2.y, { steps: 10 });
    await appTab.mouse.up();

    // 2. Rect (lavender) framing Pending Payout KPI ($6,410.00)
    await appTab.getByRole('button', { name: 'Rect tool' }).click();
    await appTab.getByRole('button', { name: 'Annotation color #B9A6FF' }).click();
    const r1 = pt(0.39, 0.145);
    const r2 = pt(0.585, 0.285);
    await appTab.mouse.move(r1.x, r1.y);
    await appTab.mouse.down();
    await appTab.mouse.move(r2.x, r2.y, { steps: 8 });
    await appTab.mouse.up();

    // 3. Arrow (coral red) pointing straight to Pending Payout KPI
    await appTab.getByRole('button', { name: 'Arrow tool' }).click();
    await appTab.getByRole('button', { name: 'Annotation color #F87171' }).click();
    const a1 = pt(0.67, 0.125);
    const a2 = pt(0.59, 0.21);
    await appTab.mouse.move(a1.x, a1.y);
    await appTab.mouse.down();
    await appTab.mouse.move(a2.x, a2.y, { steps: 8 });
    await appTab.mouse.up();

    // 4. Real frosted-mosaic Blur redacting billing email, card digits & webhook secret
    await appTab.getByRole('button', { name: 'Blur tool' }).click();
    const b1 = pt(0.75, 0.44);
    const b2 = pt(0.955, 0.67);
    await appTab.mouse.move(b1.x, b1.y);
    await appTab.mouse.down();
    await appTab.mouse.move(b2.x, b2.y, { steps: 8 });
    await appTab.mouse.up();

    await appTab.waitForTimeout(250);
    const shotPath = path.join(SHOT_DIR, 'quick-preview-live.png');
    await appTab.screenshot({ path: shotPath, fullPage: false });
    expect(fs.existsSync(shotPath)).toBe(true);
    expect(fs.statSync(shotPath).size).toBeGreaterThan(20_000);

    await extPage.close();
    await appTab.close();
  } finally {
    await context.close();
    await fixture.close();
    cleanupDir(userDataDir);
    cleanupDir(tmpExt);
  }
});
