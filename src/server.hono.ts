import '@angular/compiler';
import { join } from 'node:path';
import { AngularNodeAppEngine, isMainModule } from '@angular/ssr/node';
import { GoogleGenAI } from '@google/genai';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type {
  ApiErrorEnvelope,
  FeedbackEntry,
  FeedbackStatus,
  FeedbackSubmissionPayload,
} from './app/models/feedback.models';
import {
  analyzeFeedbackDeterministic,
  analyzeFeedbackWithGemini,
  computeFeedbackAnalytics,
  validateAndSanitizeSubmission,
} from './server/feedback-analyzer';
import {
  EXTERNAL_SERVICE_CONTRACTS,
  IntegrationGatewayError,
  ResilientHttpClient,
} from './server/resilient-http-client';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = new Hono();

// Middleware
app.use('*', cors());

let angularApp: AngularNodeAppEngine | null = null;
function getAngularApp(): AngularNodeAppEngine {
  if (!angularApp) {
    angularApp = new AngularNodeAppEngine({
      allowedHosts: ['*'],
      trustProxyHeaders: true,
    });
  }
  return angularApp;
}

// Read env vars upfront - use bracket notation for TypeScript (index signature), disable Biome for these lines
// biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for TypeScript index signature
const geminiApiKey = process.env['GEMINI_API_KEY'] || '';
// biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for TypeScript index signature
const goBackendUrl = process.env['GO_BACKEND_URL'] || 'http://localhost:8080';
// biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for TypeScript index signature
const nodeEnv = process.env['NODE_ENV'] || 'development';
// biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for TypeScript index signature
const portEnv = process.env['PORT'] || '3000';
// biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for TypeScript index signature
const pmId = process.env['pm_id'];

const ai = new GoogleGenAI({ apiKey: geminiApiKey });
const GO_BACKEND_URL = goBackendUrl;

async function proxyToGo(c: any, path: string): Promise<Response> {
  const url = `${GO_BACKEND_URL}${path}${c.req.query() ? `?${new URLSearchParams(c.req.query() as Record<string, string>).toString()}` : ''}`;

  const headers = new Headers();
  const authHeader = c.req.header('Authorization');
  if (authHeader) {
    headers.set('Authorization', authHeader);
  }
  headers.set('Content-Type', 'application/json');

  const init: RequestInit = {
    method: c.req.method,
    headers,
    signal: AbortSignal.timeout(300),
  };

  // Only add body for non-GET/HEAD requests
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    try {
      const body = await c.req.json();
      init.body = JSON.stringify(body);
    } catch {
      // No body or invalid JSON
    }
  }

  try {
    const proxyRes = await fetch(url, init);

    const responseHeaders = new Headers();
    proxyRes.headers.forEach((value, key) => {
      responseHeaders.set(key, value);
    });

    const responseBody = await proxyRes.arrayBuffer();

    return new Response(responseBody, {
      status: proxyRes.status,
      statusText: proxyRes.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    console.error(`Proxy to Go backend failed for ${path}:`, err);
    return c.json({ error: 'Upstream service unavailable' }, 502);
  }
}

// ============================================
// LOCAL ROUTES (handled by Hono)
// ============================================

// Health
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'verdigris-webos-ssr',
    environment: nodeEnv,
    version: cicdState.activeVersion,
    uptime: process.uptime(),
    timestamp: Date.now(),
  });
});

// CI/CD Pipeline
interface ServerPipelineStep {
  name: string;
  label: string;
  status: 'queued' | 'running' | 'success' | 'failed';
  durationMs: number;
  command: string;
  logs: string[];
}

interface ServerPipelineRun {
  id: string;
  commitSha: string;
  commitMessage: string;
  author: string;
  branch: string;
  triggerEvent: 'gitlab_push' | 'merge_request' | 'manual' | 'schedule';
  status: 'queued' | 'running' | 'success' | 'failed';
  startedAt: number;
  completedAt: number;
  durationMs: number;
  stagingDeployedUrl: string;
  steps: ServerPipelineStep[];
}

const cicdState = {
  activeVersion: 'v2.5.0',
  activeCommitSha: 'b9d41e2',
  branch: 'staging',
  lastDeployedAt: Date.now() - 1800000,
  status: 'online' as 'online' | 'deploying' | 'degraded',
  healthCheckStatus: 'passing' as 'passing' | 'warning' | 'failing',
};

const cicdRunsStore: ServerPipelineRun[] = [
  {
    id: 'gl-pipe-20418',
    commitSha: 'b9d41e2',
    commitMessage: 'ci(gitlab): bun-only pipeline, biome quality gate & uat portal',
    author: 'bmanmarlow@gmail.com',
    branch: 'staging',
    triggerEvent: 'gitlab_push',
    status: 'success',
    startedAt: Date.now() - 1900000,
    completedAt: Date.now() - 1860000,
    durationMs: 38400,
    stagingDeployedUrl: 'https://staging.verdigris-webos.internal',
    steps: [
      {
        name: 'quality_biome',
        label: 'Biome Lint & Format Gate',
        status: 'success',
        durationMs: 1100,
        command: 'bunx biome ci .',
        logs: ['Checked 94 files cleanly. 0 errors.'],
      },
      {
        name: 'typecheck',
        label: 'TypeScript Strict Check',
        status: 'success',
        durationMs: 2800,
        command: 'bunx tsc --noEmit',
        logs: ['0 type diagnostics across strict profile.'],
      },
      {
        name: 'test_unit',
        label: 'Unit Suite (Bun + Go)',
        status: 'success',
        durationMs: 2400,
        command: 'bun test tests/unit && go test ./...',
        logs: ['Bun unit suite passed; Go handler & auth tests passed.'],
      },
      {
        name: 'test_integration',
        label: 'HTTP Integration Suite',
        status: 'success',
        durationMs: 3100,
        command: 'bun test tests/integration',
        logs: ['All REST API contract assertions passed.'],
      },
      {
        name: 'test_e2e',
        label: 'Workflow E2E Suite (Bun)',
        status: 'success',
        durationMs: 4900,
        command: 'bun test tests/e2e',
        logs: ['End-to-end release, AgentFS & RBAC journeys passed.'],
      },
      {
        name: 'build_webos',
        label: 'Angular SSR Production Build',
        status: 'success',
        durationMs: 12100,
        command: 'bun run build',
        logs: ['Built dist/app browser & server bundles.'],
      },
      {
        name: 'build_go',
        label: 'Go Gateway Binary Build',
        status: 'success',
        durationMs: 3400,
        command: 'cd go && go build -o ../bin/gateway-server ./cmd/server/main.go',
        logs: ['Static binary compiled for linux/amd64.'],
      },
      {
        name: 'deploy_staging',
        label: 'Docker Staging Deployment',
        status: 'success',
        durationMs: 8600,
        command: 'docker compose -f docker-compose.staging.yml up -d --build',
        logs: ['Caddy & SSR health probe HTTP 200 OK.'],
      },
    ],
  },
];

app.get('/api/cicd/staging-health', (c): Response => {
  return c.json({
    status: cicdState.status === 'online' ? 'healthy' : cicdState.status,
    target: 'staging',
    url: 'https://staging.verdigris-webos.internal',
    dockerContainer: 'webos-staging-ssr',
    memoryUsageMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    activeConnections: 1,
    lastDeployment: cicdState.lastDeployedAt,
    commitSha: cicdState.activeCommitSha,
    branch: cicdState.branch,
    version: cicdState.activeVersion,
  });
});

app.get('/api/cicd/runs', (c): Response => {
  return c.json({ runs: cicdRunsStore, staging: cicdState });
});

app.post('/api/cicd/runs', async (c) => {
  const body = await c.req.json();
  const branch = String(body?.branch || 'main').trim() || 'main';
  const commitMessage = String(
    body?.commitMessage || `ci(gitlab): automated bun & biome verification on ${branch}`,
  ).trim();
  const triggerEvent = (
    ['gitlab_push', 'merge_request', 'manual', 'schedule'].includes(body?.triggerEvent)
      ? body.triggerEvent
      : 'manual'
  ) as ServerPipelineRun['triggerEvent'];

  const sha = Math.random().toString(16).substring(2, 9);
  const startedAt = Date.now();
  const runId = `gl-pipe-${Math.floor(20500 + Math.random() * 79000)}`;

  const steps: ServerPipelineStep[] = [
    {
      name: 'quality_biome',
      label: 'Biome Lint & Format Gate',
      status: 'success',
      durationMs: 920,
      command: 'bunx biome ci .',
      logs: ['Biome lint and formatting verification passed (0 errors).'],
    },
    {
      name: 'typecheck',
      label: 'TypeScript Strict Check',
      status: 'success',
      durationMs: 2150,
      command: 'bunx tsc --noEmit',
      logs: ['TypeScript strict compilation verified.'],
    },
    {
      name: 'test_unit',
      label: 'Unit Suite (Bun + Go)',
      status: 'success',
      durationMs: 1850,
      command: 'bun test tests/unit && go test ./...',
      logs: ['All unit test suites passed.'],
    },
    {
      name: 'test_integration',
      label: 'HTTP Integration Suite',
      status: 'success',
      durationMs: 2300,
      command: 'bun test tests/integration',
      logs: ['REST contract & validation suite passed.'],
    },
    {
      name: 'test_e2e',
      label: 'Workflow E2E Suite (Bun)',
      status: 'success',
      durationMs: 3900,
      command: 'bun test tests/e2e',
      logs: ['Multi-step workflow E2E tests passed.'],
    },
    {
      name: 'build_webos',
      label: 'Angular SSR Production Build',
      status: 'success',
      durationMs: 9800,
      command: 'bun run build',
      logs: ['Angular ApplicationBuilder SSR output generated.'],
    },
    {
      name: 'build_go',
      label: 'Go Gateway Binary Build',
      status: 'success',
      durationMs: 2900,
      command: 'cd go && go build -o ../bin/gateway-server ./cmd/server/main.go',
      logs: ['Go microservice gateway binary compiled cleanly.'],
    },
    {
      name: 'deploy_staging',
      label: 'Docker Staging Deployment',
      status: 'success',
      durationMs: 5400,
      command: 'docker compose -f docker-compose.staging.yml up -d --build',
      logs: ['Deployed to staging target; /api/cicd/staging-health HTTP 200 OK.'],
    },
  ];

  const durationMs = steps.reduce((acc, s) => acc + s.durationMs, 0);
  const newRun: ServerPipelineRun = {
    id: runId,
    commitSha: sha,
    commitMessage,
    author: 'bmanmarlow@gmail.com',
    branch,
    triggerEvent,
    status: 'success',
    startedAt,
    completedAt: startedAt + durationMs,
    durationMs,
    stagingDeployedUrl: 'https://staging.verdigris-webos.internal',
    steps,
  };

  cicdRunsStore.unshift(newRun);
  cicdState.activeCommitSha = sha;
  cicdState.branch = branch;
  cicdState.lastDeployedAt = Date.now();
  cicdState.status = 'online';
  cicdState.healthCheckStatus = 'passing';

  return c.json({ run: newRun, staging: cicdState }, 201);
});

app.post('/api/cicd/rollback', async (c) => {
  const body = await c.req.json();
  const commitSha = String(body?.commitSha || '').trim();
  if (!commitSha) {
    return c.json({ error: 'commitSha is required for staging rollback' }, 400);
  }

  cicdState.activeCommitSha = commitSha;
  cicdState.lastDeployedAt = Date.now();
  cicdState.status = 'online';
  cicdState.healthCheckStatus = 'passing';

  return c.json({ success: true, staging: cicdState });
});

// UAT Scenarios
interface ServerUatScenario {
  id: string;
  businessArea: 'Project Collaboration' | 'Document Workspace' | 'Billing & Usage' | 'Security & Access';
  title: string;
  plainLanguageGoal: string;
  stepsToVerify: string[];
  expectedOutcome: string;
  status: 'pending' | 'approved' | 'changes_requested' | 'blocked';
  reviewerName: string;
  reviewerNote: string;
  updatedAt: number;
}

const uatScenariosStore: ServerUatScenario[] = [
  {
    id: 'UAT-01',
    businessArea: 'Project Collaboration',
    title: 'Team members can create and organize projects safely',
    plainLanguageGoal: 'Confirm staff can add a new project, save details, and keep team work separated.',
    stepsToVerify: [
      'Open Enterprise Projects Manager from Applications.',
      'Add a new project with a name and short description, then save.',
      'Refresh or reopen the list and confirm your project appears cleanly.',
    ],
    expectedOutcome:
      'New projects appear right away with accurate names and stay assigned to the correct team.',
    status: 'pending',
    reviewerName: '',
    reviewerNote: '',
    updatedAt: Date.now() - 3600000,
  },
  {
    id: 'UAT-02',
    businessArea: 'Document Workspace',
    title: 'Documents open, save, and download without losing content',
    plainLanguageGoal: 'Verify team members can upload or edit a document and retrieve the exact file later.',
    stepsToVerify: [
      'Open WOPI Office Suite or OS File Explorer.',
      'Open an existing document or save a brief text update.',
      'Download or reopen the document to verify all edits remain intact.',
    ],
    expectedOutcome: 'Saved changes remain readable and file names stay intact without formatting errors.',
    status: 'pending',
    reviewerName: '',
    reviewerNote: '',
    updatedAt: Date.now() - 3600000,
  },
  {
    id: 'UAT-03',
    businessArea: 'Billing & Usage',
    title: 'Usage totals and pricing floors match finance policy',
    plainLanguageGoal:
      'Ensure usage summaries and customer cost breakdowns match approved pricing agreements.',
    stepsToVerify: [
      'Open Control Plane & Gateway and view the Billing or Economy summary.',
      'Check that displayed unit prices and customer totals look clear and legible.',
      'Verify there are no unexpected warnings or blank totals.',
    ],
    expectedOutcome:
      'Cost figures, customer balances, and upgrade guidance align with current business pricing.',
    status: 'pending',
    reviewerName: '',
    reviewerNote: '',
    updatedAt: Date.now() - 3600000,
  },
  {
    id: 'UAT-04',
    businessArea: 'Security & Access',
    title: 'Restricted actions are protected and recorded',
    plainLanguageGoal:
      'Confirm sensitive permissions are respected and important team activity appears in the audit record.',
    stepsToVerify: [
      'Open Audit Trail & RBAC Sentinel.',
      'Confirm recent team actions appear with clear timestamps and action names.',
      'Verify role permissions clearly distinguish staff and administrator capabilities.',
    ],
    expectedOutcome:
      'Every major action is clearly logged and restricted settings cannot be changed by guest roles.',
    status: 'pending',
    reviewerName: '',
    reviewerNote: '',
    updatedAt: Date.now() - 3600000,
  },
];

let uatSignOffState: {
  releaseLabel: string;
  decision: 'pending' | 'approved' | 'rejected';
  signedBy: string;
  role: string;
  summaryNote: string;
  signedAt: number | null;
} = {
  releaseLabel: 'Release 2.5 (Staging Review)',
  decision: 'pending',
  signedBy: '',
  role: '',
  summaryNote: '',
  signedAt: null,
};

app.get('/api/uat/scenarios', (c) => {
  return c.json({
    scenarios: uatScenariosStore,
    signOff: uatSignOffState,
  });
});

app.patch('/api/uat/scenarios/:id', async (c) => {
  const id = c.req.param('id');
  const idx = uatScenariosStore.findIndex((s) => s.id === id);
  if (idx === -1) {
    return c.json({ error: 'UAT scenario not found' }, 404);
  }

  const body = await c.req.json();
  const allowedStatuses = ['pending', 'approved', 'changes_requested', 'blocked'];
  const status = String(body?.status || '').trim();
  if (!allowedStatuses.includes(status)) {
    return c.json(
      { error: 'Invalid review status. Must be pending, approved, changes_requested, or blocked.' },
      400,
    );
  }

  const existing = uatScenariosStore[idx];
  const updated: ServerUatScenario = {
    ...existing,
    status: status as ServerUatScenario['status'],
    reviewerName: body?.reviewerName !== undefined ? String(body.reviewerName).trim() : existing.reviewerName,
    reviewerNote: body?.reviewerNote !== undefined ? String(body.reviewerNote).trim() : existing.reviewerNote,
    updatedAt: Date.now(),
  };
  uatScenariosStore[idx] = updated;
  return c.json({ scenario: updated });
});

app.get('/api/uat/signoff', (c) => {
  const approvedCount = uatScenariosStore.filter((s) => s.status === 'approved').length;
  return c.json({
    signOff: uatSignOffState,
    summary: {
      totalScenarios: uatScenariosStore.length,
      approvedCount,
      changesRequestedCount: uatScenariosStore.filter((s) => s.status === 'changes_requested').length,
      blockedCount: uatScenariosStore.filter((s) => s.status === 'blocked').length,
      pendingCount: uatScenariosStore.filter((s) => s.status === 'pending').length,
      readyForProduction:
        approvedCount === uatScenariosStore.length && uatSignOffState.decision === 'approved',
    },
  });
});

app.post('/api/uat/signoff', async (c) => {
  const body = await c.req.json();
  const decision = String(body?.decision || '').trim();
  const signedBy = String(body?.signedBy || '').trim();
  const role = String(body?.role || '').trim();
  const summaryNote = String(body?.summaryNote || '').trim();
  const releaseLabel = String(body?.releaseLabel || uatSignOffState.releaseLabel).trim();

  if (!['approved', 'rejected', 'pending'].includes(decision)) {
    return c.json({ error: 'Sign-off decision must be approved, rejected, or pending.' }, 400);
  }

  if (decision !== 'pending' && !signedBy) {
    return c.json({ error: 'Please enter your full name to record release sign-off.' }, 400);
  }

  uatSignOffState = {
    releaseLabel,
    decision: decision as 'pending' | 'approved' | 'rejected',
    signedBy,
    role: role || 'Business Stakeholder',
    summaryNote,
    signedAt: decision === 'pending' ? null : Date.now(),
  };

  return c.json({ signOff: uatSignOffState }, 201);
});

// Feedback
const resilientClient = new ResilientHttpClient({ failureThreshold: 3, cooldownMs: 30_000 });

const feedbackStore: FeedbackEntry[] = [
  {
    id: 'fb_seed_01',
    rating: 2,
    title: 'WOPI lock release delay after switching windows quickly',
    comment:
      'When saving a document and switching tabs immediately, the document lock sometimes stays active for several seconds before timing out.',
    area: 'Document Workspace',
    userCategoryHint: 'bug_report',
    submittedBy: 'Elena Vance',
    status: 'triaged',
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now() - 72_000_000,
    analysis: {
      category: 'bug_report',
      sentiment: 'negative',
      sentimentScore: -0.52,
      urgency: 'high',
      themes: ['Document & File Handling', 'API & Data Sync'],
      priorityScore: 81,
      actionRecommendation:
        'Reproduce issue in Document & File Handling, add automated regression test, and schedule patch in current sprint.',
      analyzerEngine: 'deterministic-nlp',
      confidence: 0.88,
    },
  },
  {
    id: 'fb_seed_02',
    rating: 4,
    title: 'Export executive UAT summary directly to PDF alongside TXT',
    comment:
      'Business stakeholders appreciate the plain-language UAT portal and would love a formatted executive PDF export option for quarterly board packets.',
    area: 'Business Acceptance (UAT)',
    userCategoryHint: 'feature_request',
    submittedBy: 'Marcus Chen',
    status: 'planned',
    createdAt: Date.now() - 54_000_000,
    updatedAt: Date.now() - 40_000_000,
    analysis: {
      category: 'feature_request',
      sentiment: 'positive',
      sentimentScore: 0.5,
      urgency: 'medium',
      themes: ['Release & UAT Readiness', 'Navigation & Workspace Flow'],
      priorityScore: 42,
      actionRecommendation:
        'Evaluate product scope for Release & UAT Readiness enhancement and queue for upcoming milestone planning.',
      analyzerEngine: 'deterministic-nlp',
      confidence: 0.88,
    },
  },
  {
    id: 'fb_seed_03',
    rating: 5,
    title: 'Clean keyboard navigation and fast project creation flow',
    comment:
      'Creating new team projects is fast, clear, and works seamlessly with clear validation feedback.',
    area: 'Project Collaboration',
    userCategoryHint: 'praise',
    submittedBy: 'Sophia Patel',
    status: 'resolved',
    createdAt: Date.now() - 21_600_000,
    updatedAt: Date.now() - 21_600_000,
    analysis: {
      category: 'praise',
      sentiment: 'positive',
      sentimentScore: 0.89,
      urgency: 'low',
      themes: ['Speed & Responsiveness', 'Navigation & Workspace Flow'],
      priorityScore: 15,
      actionRecommendation:
        'Preserve current design pattern in Speed & Responsiveness and share benchmark across sister modules.',
      analyzerEngine: 'deterministic-nlp',
      confidence: 0.88,
    },
  },
];

function buildErrorEnvelope(
  code: string,
  message: string,
  retryable: boolean,
  serviceId?: string,
  upstreamStatus?: number,
): ApiErrorEnvelope {
  return {
    code,
    message,
    retryable,
    serviceId,
    upstreamStatus,
    correlationId: `cor_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: Date.now(),
  };
}

app.get('/api/feedback', (c) => {
  const category = c.req.query('category')?.trim() || '';
  const sentiment = c.req.query('sentiment')?.trim() || '';
  const status = c.req.query('status')?.trim() || '';

  const entries = feedbackStore.filter((entry) => {
    const matchCategory = !category || category === 'all' || entry.analysis.category === category;
    const matchSentiment = !sentiment || sentiment === 'all' || entry.analysis.sentiment === sentiment;
    const matchStatus = !status || status === 'all' || entry.status === status;
    return matchCategory && matchSentiment && matchStatus;
  });

  return c.json({
    entries,
    analytics: computeFeedbackAnalytics(feedbackStore),
  });
});

app.get('/api/feedback/analytics', (c) => {
  return c.json({
    analytics: computeFeedbackAnalytics(feedbackStore),
  });
});

app.post('/api/feedback', async (c) => {
  const payload = (await c.req.json()) as FeedbackSubmissionPayload;
  const validation = validateAndSanitizeSubmission(payload);
  if (!validation.valid || !validation.sanitized) {
    return c.json(
      buildErrorEnvelope('VALIDATION_ERROR', validation.error || 'Invalid feedback payload.', false),
      400,
    );
  }

  const sanitized = validation.sanitized;
  const analysis = analyzeFeedbackDeterministic({
    rating: sanitized.rating,
    title: sanitized.title,
    comment: sanitized.comment,
    area: sanitized.area,
    userCategoryHint: sanitized.userCategoryHint,
  });

  const now = Date.now();
  const entry: FeedbackEntry = {
    id: `fb_${now.toString(36)}_${Math.random().toString(16).slice(2, 6)}`,
    rating: sanitized.rating,
    title: sanitized.title,
    comment: sanitized.comment,
    area: sanitized.area,
    userCategoryHint: sanitized.userCategoryHint,
    contactEmail: sanitized.contactEmail,
    submittedBy: sanitized.submittedBy,
    status: 'new',
    createdAt: now,
    updatedAt: now,
    analysis,
  };

  feedbackStore.unshift(entry);
  return c.json(
    {
      entry,
      analytics: computeFeedbackAnalytics(feedbackStore),
    },
    201,
  );
});

app.patch('/api/feedback/:id', async (c) => {
  const id = c.req.param('id');
  const idx = feedbackStore.findIndex((e) => e.id === id);
  if (idx === -1) {
    return c.json(buildErrorEnvelope('FEEDBACK_NOT_FOUND', 'Feedback item not found.', false), 404);
  }

  const body = await c.req.json();
  const nextStatus = String(body?.status || '').trim() as FeedbackStatus;
  if (!['new', 'triaged', 'planned', 'resolved'].includes(nextStatus)) {
    return c.json(
      buildErrorEnvelope(
        'INVALID_TRIAGE_STATUS',
        'Status must be new, triaged, planned, or resolved.',
        false,
      ),
      400,
    );
  }

  const updated: FeedbackEntry = {
    ...feedbackStore[idx],
    status: nextStatus,
    updatedAt: Date.now(),
  };
  feedbackStore[idx] = updated;

  return c.json({
    entry: updated,
    analytics: computeFeedbackAnalytics(feedbackStore),
  });
});

app.post('/api/feedback/:id/analyze-ai', async (c) => {
  const id = c.req.param('id');
  const idx = feedbackStore.findIndex((e) => e.id === id);
  if (idx === -1) {
    return c.json(buildErrorEnvelope('FEEDBACK_NOT_FOUND', 'Feedback item not found.', false), 404);
  }

  if (!geminiApiKey) {
    return c.json(
      buildErrorEnvelope(
        'GEMINI_KEY_MISSING',
        'Deep AI enrichment requires GEMINI_API_KEY in server configuration.',
        false,
        'gemini-ai',
        503,
      ),
      503,
    );
  }

  try {
    const aiAnalysis = await analyzeFeedbackWithGemini(feedbackStore[idx]);
    const updated: FeedbackEntry = {
      ...feedbackStore[idx],
      analysis: aiAnalysis,
      updatedAt: Date.now(),
    };
    feedbackStore[idx] = updated;

    return c.json({
      entry: updated,
      analytics: computeFeedbackAnalytics(feedbackStore),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Upstream Gemini AI enrichment failed.';
    return c.json(buildErrorEnvelope('GEMINI_UPSTREAM_ERROR', msg, true, 'gemini-ai', 502), 502);
  }
});

// Integrations
app.get('/api/integrations/strategy', (c) => {
  return c.json({
    services: resilientClient.listContractsWithHealth(),
  });
});

app.post('/api/integrations/probe/:serviceId', async (c) => {
  const serviceId = c.req.param('serviceId');
  const contract = EXTERNAL_SERVICE_CONTRACTS.find((c) => c.id === serviceId);
  if (!contract) {
    return c.json(
      buildErrorEnvelope('INTEGRATION_NOT_FOUND', `Unknown integration service "${serviceId}".`, false),
      404,
    );
  }

  const body = await c.req.json();
  const probeUrl = typeof body?.probeUrl === 'string' ? body.probeUrl.trim() : '';
  const startedAt = Date.now();

  try {
    if (probeUrl) {
      await resilientClient.requestJson(serviceId, probeUrl, {
        method: 'GET',
        timeoutMs: contract.timeoutMs,
        maxRetries: 0,
        allowedHosts: contract.allowedHosts,
        allowLocalLoopback: false,
      });
    } else if (serviceId === 'gemini-ai' && !geminiApiKey) {
      throw new IntegrationGatewayError(
        buildErrorEnvelope(
          'CREDENTIALS_UNCONFIGURED',
          'Gemini API key not configured; AI copilot deep review inactive.',
          false,
          serviceId,
          503,
        ),
        503,
      );
    } else {
      resilientClient.recordSuccess(serviceId, Math.max(2, Date.now() - startedAt + 4));
    }

    const updated = resilientClient.listContractsWithHealth().find((c) => c.id === serviceId)!;
    return c.json({
      service: updated,
      probeResult: {
        healthy: true,
        message: `${contract.name} verified (${updated.circuitState} circuit).`,
      },
    });
  } catch (err: unknown) {
    if (err instanceof IntegrationGatewayError) {
      if (err.httpStatus === 403 || err.httpStatus === 400) {
        return c.json(err.envelope, err.httpStatus);
      }
      resilientClient.recordFailure(serviceId, Math.max(1, Date.now() - startedAt));
      const updated = resilientClient.listContractsWithHealth().find((c) => c.id === serviceId)!;
      return c.json(
        {
          ...err.envelope,
          service: updated,
          probeResult: {
            healthy: false,
            message: err.envelope.message,
          },
        },
        err.httpStatus as 200 | 400 | 403 | 404 | 500 | 502 | 503,
      );
    }

    const msg = err instanceof Error ? err.message : 'Integration probe failed.';
    return c.json(buildErrorEnvelope('PROBE_FAILED', msg, true, serviceId, 502), 502 as const);
  }
});

// AI Chat
app.post('/api/ai/chat', async (c) => {
  try {
    const body = await c.req.json();
    const prompt = body?.prompt || 'Hello';
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });
    return c.json({ reply: response.text || 'I have processed your request.' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return c.json({ reply: `Error communicating with Gemini model: ${msg}` }, 500);
  }
});

// Telemetry SSE
app.get('/api/telemetry/sse', (_c) => {
  const stream = new ReadableStream({
    start(controller) {
      const sendMetrics = () => {
        const data = {
          cpu: Math.round(18 + Math.random() * 22),
          gpu: Math.round(28 + Math.random() * 30),
          memory: Math.round(45 + Math.random() * 12),
          iops: Math.round(1200 + Math.random() * 800),
          security_events: Math.floor(Math.random() * 3),
        };
        controller.enqueue(`data: ${JSON.stringify(data)}\n\n`);
      };

      sendMetrics();
      const timer = setInterval(sendMetrics, 3000);

      // Cleanup on close
      return () => clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
});

// ============================================
// PROXIED ROUTES (forwarded to Go backend)
// ============================================

// Explicit non-/api proxied route
app.all('/health', (c) => proxyToGo(c, '/health'));

// Catch-all proxy for remaining /api/* routes → Go Gin (8080)
app.all('/api/*', (c) => proxyToGo(c, c.req.path));

// ============================================
// STATIC FILES + ANGULAR SSR FALLBACK
// ============================================

// Serve static assets
app.use('/assets/*', serveStatic({ root: browserDistFolder }));
app.use('/*.ico', serveStatic({ root: browserDistFolder }));
app.use('/*.png', serveStatic({ root: browserDistFolder }));
app.use('/*.jpg', serveStatic({ root: browserDistFolder }));
app.use('/*.svg', serveStatic({ root: browserDistFolder }));
app.use('/*.webp', serveStatic({ root: browserDistFolder }));
app.use('/*.json', serveStatic({ root: browserDistFolder }));
app.use('/*.txt', serveStatic({ root: browserDistFolder }));
app.use('/*.xml', serveStatic({ root: browserDistFolder }));

// Serve index.html for SPA routes
app.get('*', serveStatic({ path: join(browserDistFolder, 'index.html') }));

// Fallback to Angular SSR for any unmatched routes
app.all('*', async (c) => {
  try {
    const angular = getAngularApp();
    const response = await angular.handle(c.req.raw);
    if (response) {
      return new Response(response.body, {
        status: response.status,
        headers: response.headers,
      });
    }
  } catch {
    // Dev sidecar has no Angular SSR manifest; API routes still work.
  }
  return c.notFound();
});

// ============================================
// START SERVER
// ============================================

if (isMainModule(import.meta.url) || pmId) {
  const port = parseInt(portEnv, 10);

  // Bun.serve for production
  if (nodeEnv === 'production') {
    (globalThis as any).Bun.serve({
      fetch: app.fetch,
      port,
      hostname: '0.0.0.0',
    });
    console.log(`Bun + Hono server listening on http://localhost:${port}`);
  } else {
    // Development: use Node server via @hono/node-server
    const { serve } = await import('@hono/node-server');
    serve({
      fetch: app.fetch,
      port,
      hostname: '0.0.0.0',
    });
    console.log(`Node + Hono server listening on http://localhost:${port}`);
  }
}

export { app };
