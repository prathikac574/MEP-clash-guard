import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  extractIfcBufferFromUpload,
  generateSampleIfcContent,
  parseIfcModel,
  type ParsedIfcElement,
} from './server/ifcService.ts';
import { detectBoundingBoxClashes, type DetectedClashCandidate } from './server/clashEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '60mb' }));

// Hosting platforms (Render, Railway, ...) tell the app which port to use through PORT
const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = path.resolve(__dirname, 'database.json');
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Signing secret: SESSION_SECRET from the environment, otherwise a secret persisted next to the server so
// tokens (including freshly registered users) survive restarts instead of silently becoming invalid.
function loadSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  const secretFile = path.resolve(__dirname, '.session-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf-8').trim();
      if (saved.length >= 32) return saved;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    console.warn('[auth] Could not persist a session secret; sessions will reset when the server restarts. Set SESSION_SECRET.');
    return crypto.randomBytes(32).toString('hex');
  }
}
const SESSION_SECRET = loadSessionSecret();

// Basic per-IP throttle for credential endpoints (30 attempts / 15 minutes)
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 30;
const authHits = new Map<string, { count: number; resetAt: number }>();
app.use(
  [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/setup-admin',
  ],
  (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') return next();
    const now = Date.now();
    if (authHits.size > 5000) {
      for (const [k, v] of authHits) if (v.resetAt <= now) authHits.delete(k);
    }
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const entry = authHits.get(key);
    if (!entry || entry.resetAt <= now) {
      authHits.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
      return next();
    }
    entry.count++;
    if (entry.count > AUTH_MAX_ATTEMPTS) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
      return;
    }
    next();
  }
);

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function signToken(payload: { userId: string; email: string; name: string; role: string }): string {
  const now = Date.now();
  const data = {
    ...payload,
    iat: now,
    exp: now + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const b64 = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyToken(
  token: string
): { userId: string; email: string; name: string; role: string; iat?: number } | null {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(b64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf-8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return {
      userId: parsed.userId,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      iat: typeof parsed.iat === 'number' ? parsed.iat : undefined,
    };
  } catch {
    return null;
  }
}

interface TenantRecord {
  id: string;
  name: string;
  slug: string;
  status: 'Active' | 'Trial' | 'Suspended' | 'Closed';
  planId: string;
  legalHold: boolean;
  billingContactEmail: string;
  suspendedReason?: string;
  closedAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface PlanRecord {
  id: string;
  name: string;
  maxMembers: number;
  maxProjects: number;
  maxFileSizeMb: number;
  maxStorageMb: number;
  maxConcurrentJobs: number;
  monthlyProcessingLimit: number;
  retentionDays: number;
  isDefault?: boolean;
  createdAt: string;
}

interface AuditEventRecord {
  id: string;
  correlationId: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  action: string;
  targetType: 'tenant' | 'plan' | 'user' | 'project' | 'model' | 'job' | 'storage' | 'clash' | 'issue' | 'permissions' | 'settings' | 'audit';
  targetId: string;
  targetLabel: string;
  tenantId?: string;
  severity: 'info' | 'high';
  reason: string;
  timestamp: string;
}

interface DatabaseSchema {
  tenants?: TenantRecord[];
  plans?: PlanRecord[];
  auditEvents?: AuditEventRecord[];
  users: Array<{
    id: string;
    name: string;
    email: string;
    passwordHash: string;
    role: string;
    status?: 'Active' | 'Suspended';
    tenantId?: string;
    sessionValidAfter?: number;
    mfaEnabled?: boolean;
    lastLoginAt?: string;
    createdAt: string;
  }>;
  projects: Array<{
    id: string;
    ownerId: string;
    tenantId?: string;
    name: string;
    description: string;
    buildingType: string;
    location: string;
    clientName: string;
    startDate: string;
    status: 'Active' | 'In Review' | 'Completed' | 'Archived';
    createdAt: string;
    updatedAt: string;
  }>;
  modelVersions: Array<{
    id: string;
    projectId: string;
    ownerId: string;
    filename: string;
    safePath: string;
    fileSize: string;
    byteSize: number;
    sha256: string;
    schema: string;
    isSample: boolean;
    status: 'Completed' | 'Failed';
    elementCount: number;
    elementsWithGeometry: number;
    storeys: string[];
    categorySummary: Record<string, number>;
    spatialStructure: any;
    uploadedAt: string;
  }>;
  processingJobs: Array<{
    id: string;
    correlationId?: string;
    tenantId?: string;
    projectId: string;
    modelId: string;
    ownerId: string;
    filename: string;
    jobType?: 'IFC_INGEST' | 'CLASH_RUN';
    stage: string;
    status: 'Completed' | 'Failed' | 'Queued' | 'Processing' | 'Cancelled';
    attempts?: number;
    durationMs?: number;
    errorMessage?: string;
    createdAt: string;
    completedAt: string;
  }>;
  modelElements: Array<
    ParsedIfcElement & {
      projectId: string;
      modelId: string;
      ownerId: string;
    }
  >;
  clashRuns: Array<{
    id: string;
    correlationId?: string;
    projectId: string;
    modelId: string;
    ownerId: string;
    eligibleElementsCount: number;
    pairsEvaluated: number;
    clashesDetected: number;
    toleranceMeters: number;
    method: string;
    createdAt: string;
  }>;
  clashes: DetectedClashCandidate[];
  issues: Array<{
    id: string;
    projectId: string;
    ownerId: string;
    clashId: string;
    title: string;
    description: string;
    assignee: string;
    status: 'Open' | 'In Progress' | 'Resolved';
    priority: 'Critical' | 'High' | 'Medium' | 'Low';
    dueDate: string;
    createdAt: string;
    updatedAt: string;
    history: Array<{
      action: string;
      by: string;
      timestamp: string;
    }>;
  }>;
  comments: Array<{
    id: string;
    issueId: string;
    projectId: string;
    ownerId: string;
    author: string;
    text: string;
    timestamp: string;
  }>;
  reports: Array<{
    id: string;
    projectId: string;
    ownerId: string;
    filename: string;
    totalClashes: number;
    totalElements: number;
    generatedBy: string;
    createdAt: string;
  }>;
  activityLogs: Array<{
    id: string;
    ownerId: string;
    projectId?: string;
    type: 'project' | 'model' | 'clash' | 'issue' | 'report' | 'auth' | 'admin';
    message: string;
    timestamp: string;
  }>;
  passwordResets: Array<{
    email: string;
    token: string;
    expiresAt: number;
  }>;
  rolePermissions?: Record<string, Record<string, boolean>>;
  systemSettings?: {
    defaultToleranceMm: number;
    maxUploadSizeMb: number;
    allowSelfRegistration: boolean;
    maintenanceBanner: string;
    logRetentionLimit: number;
    requireAdminMfa?: boolean;
    sourceIfcRetentionDays?: number;
    derivedGeometryRetentionDays?: number;
    reportsRetentionDays?: number;
    auditLogsRetentionDays?: number;
  };
}

function defaultRolePermissions(): Record<string, Record<string, boolean>> {
  return {
    Admin: {
      'admin.dashboard': true,
      'users.manage': true,
      'projects.view_all': true,
      'projects.manage_own': true,
      'models.upload': true,
      'clashes.detect': true,
      'issues.manage': true,
      'reports.export': true,
      'settings.manage': true,
    },
    'BIM Coordinator': {
      'admin.dashboard': false,
      'users.manage': false,
      'projects.view_all': false,
      'projects.manage_own': true,
      'models.upload': true,
      'clashes.detect': true,
      'issues.manage': true,
      'reports.export': true,
      'settings.manage': false,
    },
    'BIM Engineer': {
      'admin.dashboard': false,
      'users.manage': false,
      'projects.view_all': false,
      'projects.manage_own': true,
      'models.upload': true,
      'clashes.detect': true,
      'issues.manage': true,
      'reports.export': true,
      'settings.manage': false,
    },
  };
}

function defaultPlans(): PlanRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'plan_starter',
      name: 'Starter Trial',
      maxMembers: 5,
      maxProjects: 10,
      maxFileSizeMb: 25,
      maxStorageMb: 500,
      maxConcurrentJobs: 2,
      monthlyProcessingLimit: 50,
      retentionDays: 90,
      createdAt: now,
    },
    {
      id: 'plan_pro',
      name: 'Professional Coordination',
      maxMembers: 25,
      maxProjects: 50,
      maxFileSizeMb: 100,
      maxStorageMb: 5120,
      maxConcurrentJobs: 5,
      monthlyProcessingLimit: 500,
      retentionDays: 365,
      isDefault: true,
      createdAt: now,
    },
    {
      id: 'plan_enterprise',
      name: 'Enterprise MEP',
      maxMembers: 250,
      maxProjects: 500,
      maxFileSizeMb: 250,
      maxStorageMb: 51200,
      maxConcurrentJobs: 20,
      monthlyProcessingLimit: 5000,
      retentionDays: 1095,
      createdAt: now,
    },
  ];
}

function defaultTenants(): TenantRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'ten_default',
      name: 'Default Coordination Org',
      slug: 'default-coordination-org',
      status: 'Active',
      planId: 'plan_pro',
      legalHold: false,
      billingContactEmail: 'billing@mepclashguard.com',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function defaultSystemSettings() {
  return {
    defaultToleranceMm: 1,
    maxUploadSizeMb: 50,
    allowSelfRegistration: true,
    maintenanceBanner: '',
    logRetentionLimit: 300,
    requireAdminMfa: true,
    sourceIfcRetentionDays: 365,
    derivedGeometryRetentionDays: 180,
    reportsRetentionDays: 365,
    auditLogsRetentionDays: 1095,
  };
}

function buildInitialData(): DatabaseSchema {
  const now = new Date().toISOString();
  return {
    tenants: defaultTenants(),
    plans: defaultPlans(),
    auditEvents: [],
    users: [
      {
        id: 'usr_demo_1',
        name: 'Alex Morgan',
        email: 'alex.morgan@mepclashguard.com',
        passwordHash: hashPassword('password123'),
        role: 'BIM Coordinator',
        status: 'Active',
        tenantId: 'ten_default',
        mfaEnabled: false,
        createdAt: now,
      },
    ],
    projects: [],
    modelVersions: [],
    processingJobs: [],
    modelElements: [],
    clashRuns: [],
    clashes: [],
    issues: [],
    comments: [],
    reports: [],
    activityLogs: [],
    passwordResets: [],
    rolePermissions: defaultRolePermissions(),
    systemSettings: defaultSystemSettings(),
  };
}

// Write to a temp file then rename, so a crash mid-write can never leave a truncated database.json
function writeDbFileAtomic(data: unknown): void {
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// Keep a copy of the current database before it is ever re-initialised (previously registered users were lost silently)
function backupDbFile(reason: string): void {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    const dest = path.resolve(__dirname, `database.backup-${Date.now()}.json`);
    fs.copyFileSync(DB_FILE, dest);
    console.error(`[db] ${reason}. Previous data saved to ${path.basename(dest)} before re-initialising.`);
  } catch (e) {
    console.error('[db] Could not back up database before re-initialising:', e);
  }
}

function readDb(): DatabaseSchema {
  if (!fs.existsSync(DB_FILE)) {
    const fresh = buildInitialData();
    writeDbFileAtomic(fresh);
    return fresh;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    // Upgrade legacy database schema if missing core relational collections or hashed passwords
    if (!Array.isArray(parsed.modelVersions) || !Array.isArray(parsed.activityLogs) || (parsed.users?.[0] && !parsed.users[0].passwordHash)) {
      backupDbFile('database.json uses a legacy/unknown schema');
      const fresh = buildInitialData();
      writeDbFileAtomic(fresh);
      return fresh;
    }
    const db = parsed as DatabaseSchema;
    let mutated = false;
    if (!Array.isArray(db.plans) || db.plans.length === 0) {
      db.plans = defaultPlans();
      mutated = true;
    }
    if (!Array.isArray(db.tenants) || db.tenants.length === 0) {
      db.tenants = defaultTenants();
      mutated = true;
    }
    if (!Array.isArray(db.auditEvents)) {
      db.auditEvents = [];
      mutated = true;
    }
    const userTenantMap = new Map<string, string>();
    for (const u of db.users) {
      if (!u.status) {
        u.status = 'Active';
        mutated = true;
      }
      if (!u.tenantId) {
        u.tenantId = 'ten_default';
        mutated = true;
      }
      if (typeof u.mfaEnabled !== 'boolean') {
        u.mfaEnabled = u.role === 'Admin';
        mutated = true;
      }
      userTenantMap.set(u.id, u.tenantId);
    }
    for (const p of db.projects) {
      if (!p.tenantId) {
        p.tenantId = userTenantMap.get(p.ownerId) || 'ten_default';
        mutated = true;
      }
    }
    for (const j of db.processingJobs) {
      if (!j.correlationId) {
        j.correlationId = `cor_legacy_${j.id}`;
        mutated = true;
      }
      if (!j.jobType) {
        j.jobType = 'IFC_INGEST';
        mutated = true;
      }
      if (!j.tenantId) {
        j.tenantId = userTenantMap.get(j.ownerId) || 'ten_default';
        mutated = true;
      }
      if (typeof j.attempts !== 'number') {
        j.attempts = 1;
        mutated = true;
      }
      if (typeof j.durationMs !== 'number') {
        const startMs = Date.parse(j.createdAt || '');
        const endMs = Date.parse(j.completedAt || '');
        j.durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
        mutated = true;
      }
    }
    if (!db.rolePermissions) {
      db.rolePermissions = defaultRolePermissions();
      mutated = true;
    }
    const baseSettings = defaultSystemSettings();
    if (!db.systemSettings) {
      db.systemSettings = baseSettings;
      mutated = true;
    } else {
      if (typeof db.systemSettings.requireAdminMfa !== 'boolean') {
        db.systemSettings.requireAdminMfa = baseSettings.requireAdminMfa;
        mutated = true;
      }
      if (typeof db.systemSettings.sourceIfcRetentionDays !== 'number') {
        db.systemSettings.sourceIfcRetentionDays = baseSettings.sourceIfcRetentionDays;
        mutated = true;
      }
      if (typeof db.systemSettings.derivedGeometryRetentionDays !== 'number') {
        db.systemSettings.derivedGeometryRetentionDays = baseSettings.derivedGeometryRetentionDays;
        mutated = true;
      }
      if (typeof db.systemSettings.reportsRetentionDays !== 'number') {
        db.systemSettings.reportsRetentionDays = baseSettings.reportsRetentionDays;
        mutated = true;
      }
      if (typeof db.systemSettings.auditLogsRetentionDays !== 'number') {
        db.systemSettings.auditLogsRetentionDays = baseSettings.auditLogsRetentionDays;
        mutated = true;
      }
    }
    if (mutated) {
      writeDbFileAtomic(db);
    }
    return db;
  } catch (err) {
    backupDbFile(`database.json could not be read (${(err as Error)?.message || 'unknown error'})`);
    const fresh = buildInitialData();
    writeDbFileAtomic(fresh);
    return fresh;
  }
}

function writeDb(data: DatabaseSchema): void {
  writeDbFileAtomic(data);
}

function createCorrelationId(): string {
  return `cor_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeErrorMessage(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : (raw as any)?.message || 'Processing operation failed.';
  return String(text)
    .replace(/\/[a-zA-Z0-9_.\-/]+\.(ts|js|ifc|ifczip|json)/gi, '[redacted-path]')
    .replace(/at\s+[^\n]+/g, '')
    .trim()
    .slice(0, 260) || 'Processing operation failed.';
}

function recordAuditEvent(
  db: DatabaseSchema,
  actor: { userId: string; name: string; email: string },
  opts: {
    action: string;
    targetType: AuditEventRecord['targetType'];
    targetId: string;
    targetLabel: string;
    tenantId?: string;
    severity?: 'info' | 'high';
    reason: string;
    correlationId?: string;
  }
): AuditEventRecord {
  if (!Array.isArray(db.auditEvents)) db.auditEvents = [];
  const entry: AuditEventRecord = {
    id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    correlationId: opts.correlationId || createCorrelationId(),
    actorId: actor.userId,
    actorName: actor.name,
    actorEmail: actor.email,
    action: opts.action,
    targetType: opts.targetType,
    targetId: opts.targetId,
    targetLabel: opts.targetLabel,
    tenantId: opts.tenantId,
    severity: opts.severity || 'info',
    reason: opts.reason.trim().slice(0, 280),
    timestamp: new Date().toISOString(),
  };
  db.auditEvents.unshift(entry);
  if (db.auditEvents.length > 2000) {
    db.auditEvents = db.auditEvents.slice(0, 2000);
  }
  return entry;
}

function logActivity(
  db: DatabaseSchema,
  ownerId: string,
  type: DatabaseSchema['activityLogs'][number]['type'],
  message: string,
  projectId?: string
): void {
  db.activityLogs.unshift({
    id: `act_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ownerId,
    projectId,
    type,
    message,
    timestamp: new Date().toISOString(),
  });
  const retention = Math.min(Math.max(db.systemSettings?.logRetentionLimit || 300, 50), 1000);
  if (db.activityLogs.length > retention) {
    db.activityLogs = db.activityLogs.slice(0, retention);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function safeUnlinkUploadedFile(filePath?: string): void {
  if (!filePath) return;
  try {
    const resolved = path.resolve(filePath);
    if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore cleanup failures
  }
}

// Ensure db is initialized cleanly on startup
readDb();

function normalizeEnvVal(val?: string): string {
  const trimmed = (val || '').trim().replace(/^["'](.*)["']$/, '$1').trim();
  const upper = trimmed.toUpperCase();
  if (
    !trimmed ||
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.startsWith('REPLACE_') ||
    upper.startsWith('CHANGE_') ||
    upper === 'ADMIN_EMAIL' ||
    upper === 'ADMIN_PASSWORD' ||
    upper === 'ADMIN_BOOTSTRAP_PASSCODE' ||
    trimmed.startsWith('#') ||
    trimmed === 'undefined' ||
    trimmed === 'null'
  ) {
    return '';
  }
  return trimmed;
}

// Optional server-side environment admin provisioning (no hardcoded credentials)
function ensureEnvAdminProvisioned(): void {
  const envEmail = normalizeEnvVal(process.env.ADMIN_EMAIL).toLowerCase();
  const envPassword = normalizeEnvVal(process.env.ADMIN_PASSWORD);
  if (!envEmail || envPassword.length < 8) return;

  const db = readDb();
  const existing = db.users.find((u) => u.email.toLowerCase() === envEmail);
  if (existing) {
    let changed = false;
    if (existing.role !== 'Admin') {
      existing.role = 'Admin';
      changed = true;
    }
    if (existing.status === 'Suspended') {
      existing.status = 'Active';
      changed = true;
    }
    if (!existing.passwordHash || !existing.passwordHash.includes(':')) {
      existing.passwordHash = hashPassword(envPassword);
      changed = true;
    }
    if (changed) {
      logActivity(db, existing.id, 'admin', `Synchronized server-configured Admin account (${existing.email})`);
      writeDb(db);
    }
    return;
  }

  const adminUser = {
    id: `usr_adm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: 'System Administrator',
    email: envEmail,
    passwordHash: hashPassword(envPassword),
    role: 'Admin',
    status: 'Active' as const,
    tenantId: 'ten_default',
    mfaEnabled: true,
    createdAt: new Date().toISOString(),
  };
  db.users.push(adminUser);
  logActivity(db, adminUser.id, 'admin', `Provisioned server-configured Admin account (${adminUser.email})`);
  writeDb(db);
}
ensureEnvAdminProvisioned();

interface AuthedRequest extends Request {
  authUser?: {
    userId: string;
    email: string;
    name: string;
    role: string;
    tenantId: string;
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice(7).trim();
  const decoded = verifyToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
    return;
  }
  // Always verify live user record, session revocation, role, and tenant status from server database
  const db = readDb();
  const liveUser = db.users.find((u) => u.id === decoded.userId);
  if (!liveUser) {
    res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
    return;
  }
  if (liveUser.status === 'Suspended') {
    res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
    return;
  }
  if (liveUser.sessionValidAfter && (!decoded.iat || decoded.iat < liveUser.sessionValidAfter)) {
    res.status(401).json({ error: 'Your session was revoked by an administrator. Please sign in again.' });
    return;
  }
  const tenantId = liveUser.tenantId || 'ten_default';
  const tenant = (db.tenants || []).find((t) => t.id === tenantId);
  if (liveUser.role !== 'Admin' && tenant && (tenant.status === 'Suspended' || tenant.status === 'Closed')) {
    res.status(403).json({
      error: `Organization "${tenant.name}" is ${tenant.status.toLowerCase()}. Access is blocked under tenant policy.`,
    });
    return;
  }
  req.authUser = {
    userId: liveUser.id,
    email: liveUser.email,
    name: liveUser.name,
    role: liveUser.role,
    tenantId,
  };
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'Admin') {
    res.status(403).json({ error: 'Access Denied — Administrator Permission Required' });
    return;
  }
  next();
}

function safeUserResponse(u: DatabaseSchema['users'][number]) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.status || 'Active',
    tenantId: u.tenantId || 'ten_default',
    mfaEnabled: Boolean(u.mfaEnabled),
    sessionValidAfter: u.sessionValidAfter,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

function getConfiguredPasscode(): string {
  return normalizeEnvVal(process.env.ADMIN_BOOTSTRAP_PASSCODE);
}

// ================= AUTHENTICATION ROUTES =================
app.get('/api/auth/admin-status', (_req, res) => {
  const db = readDb();
  const adminConfigured = db.users.some((u) => u.role === 'Admin' && u.status !== 'Suspended');
  const requiresPasscode = Boolean(getConfiguredPasscode());
  res.json({
    adminConfigured,
    requiresPasscode,
    allowSelfRegistration: db.systemSettings?.allowSelfRegistration ?? true,
    maintenanceBanner: db.systemSettings?.maintenanceBanner || '',
    defaultToleranceMm: db.systemSettings?.defaultToleranceMm ?? 1,
  });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const { name, email, password, passcode } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';
  const providedPasscode = typeof passcode === 'string' ? passcode.trim() : '';

  if (cleanName.length < 2 || cleanName.length > 80) {
    return res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' });
  }
  if (cleanPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }

  const db = readDb();
  const envPasscode = getConfiguredPasscode();
  const hasAdmin = db.users.some((u) => u.role === 'Admin');

  if (envPasscode) {
    const a = Buffer.from(providedPasscode);
    const b = Buffer.from(envPasscode);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).json({ error: 'Invalid administrator setup passcode.' });
    }
  } else if (hasAdmin) {
    return res.status(403).json({
      error: 'Administrator setup is locked. An administrator account already exists.',
    });
  }

  if (db.users.find((u) => u.email.toLowerCase() === cleanEmail)) {
    return res.status(400).json({ error: 'An account with this email is already registered.' });
  }

  const adminUser = {
    id: `usr_adm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(cleanPassword),
    role: 'Admin',
    status: 'Active' as const,
    tenantId: 'ten_default',
    mfaEnabled: true,
    createdAt: new Date().toISOString(),
  };

  db.users.push(adminUser);
  logActivity(db, adminUser.id, 'admin', `Administrator account initialized for ${adminUser.email}`);
  writeDb(db);

  const token = signToken({
    userId: adminUser.id,
    email: adminUser.email,
    name: adminUser.name,
    role: adminUser.role,
  });

  res.status(201).json({ token, user: safeUserResponse(adminUser) });
});

app.post('/api/auth/register', (req, res) => {
  const db = readDb();
  if (db.systemSettings && !db.systemSettings.allowSelfRegistration) {
    return res.status(403).json({ error: 'Self-registration is currently disabled by the system administrator.' });
  }

  const { name, email, password } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';

  if (cleanName.length < 2 || cleanName.length > 80) {
    return res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' });
  }
  if (cleanPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }

  if (cleanEmail.length > 254 || cleanPassword.length > 128) {
    return res.status(400).json({ error: 'Email must be under 254 characters and password under 128 characters.' });
  }

  if (db.users.find((u) => u.email.toLowerCase() === cleanEmail)) {
    return res.status(400).json({ error: 'An account with this email is already registered.' });
  }

  // The server-configured admin email must never be claimable through public sign-up:
  // ensureEnvAdminProvisioned() promotes any existing account with that email to Admin.
  const reservedAdminEmail = normalizeEnvVal(process.env.ADMIN_EMAIL).toLowerCase();
  if (reservedAdminEmail && cleanEmail === reservedAdminEmail) {
    return res.status(400).json({ error: 'An account with this email is already registered.' });
  }

  const defaultTenant = (db.tenants || []).find((t) => t.id === 'ten_default') || db.tenants?.[0];
  if (defaultTenant) {
    const plan = (db.plans || []).find((pl) => pl.id === defaultTenant.planId);
    const memberCount = db.users.filter((u) => (u.tenantId || 'ten_default') === defaultTenant.id).length;
    if (plan && memberCount >= plan.maxMembers) {
      return res.status(400).json({
        error: `Organization "${defaultTenant.name}" has reached its ${plan.name} plan member quota (${plan.maxMembers}).`,
      });
    }
  }

  const newUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(cleanPassword),
    role: 'BIM Engineer',
    status: 'Active' as const,
    tenantId: defaultTenant?.id || 'ten_default',
    mfaEnabled: false,
    createdAt: new Date().toISOString(),
  };

  db.users.push(newUser);
  logActivity(db, newUser.id, 'auth', `Account created for ${newUser.name}`);
  writeDb(db);

  const token = signToken({
    userId: newUser.id,
    email: newUser.email,
    name: newUser.name,
    role: newUser.role,
  });

  res.status(201).json({ token, user: safeUserResponse(newUser) });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';

  if (!cleanEmail || !cleanPassword) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const db = readDb();
  const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user) {
    const hasAdmin = db.users.some((u) => u.role === 'Admin');
    if (!hasAdmin && cleanEmail.startsWith('admin')) {
      return res.status(401).json({
        error: 'Administrator account has not been provisioned yet. Complete First-Run Admin Setup below or configure ADMIN_EMAIL / ADMIN_PASSWORD.',
      });
    }
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (!verifyPassword(cleanPassword, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (user.status === 'Suspended') {
    return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
  }
  const userTenant = (db.tenants || []).find((t) => t.id === (user.tenantId || 'ten_default'));
  if (user.role !== 'Admin' && userTenant && (userTenant.status === 'Suspended' || userTenant.status === 'Closed')) {
    return res.status(403).json({
      error: `Your organization "${userTenant.name}" is ${userTenant.status.toLowerCase()}. Please contact platform support.`,
    });
  }

  user.lastLoginAt = new Date().toISOString();
  writeDb(db);

  const token = signToken({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });

  res.json({ token, user: safeUserResponse(user) });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const { email } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanEmail) {
    return res.status(400).json({ error: 'Email address is required.' });
  }
  const db = readDb();
  const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user) {
    // Do not leak user existence in production, return generic confirmation
    return res.json({
      success: true,
      message: 'If an account matches that email, a password reset code has been generated.',
    });
  }
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  db.passwordResets = db.passwordResets.filter((r) => r.email !== cleanEmail);
  db.passwordResets.push({
    email: cleanEmail,
    token: code,
    expiresAt: Date.now() + 1000 * 60 * 15,
  });
  writeDb(db);

  res.json({
    success: true,
    message: 'Password reset code generated (valid 15 minutes).',
    prototypeResetCode: code,
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, code, newPassword } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!cleanEmail || !cleanCode || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'Valid email, reset code, and password (8+ chars) are required.' });
  }
  const db = readDb();
  const reset = db.passwordResets.find(
    (r) => r.email === cleanEmail && r.token === cleanCode && r.expiresAt > Date.now()
  );
  if (!reset) {
    return res.status(400).json({ error: 'Invalid or expired reset code.' });
  }
  const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user) {
    return res.status(404).json({ error: 'User account not found.' });
  }
  user.passwordHash = hashPassword(newPassword);
  db.passwordResets = db.passwordResets.filter((r) => r.email !== cleanEmail);
  writeDb(db);
  res.json({ success: true, message: 'Password updated successfully. You may now sign in.' });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const user = db.users.find((u) => u.id === req.authUser!.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json({ user: safeUserResponse(user) });
});

// ================= PROJECT ROUTES =================
app.get('/api/projects', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const userProjects = db.projects
    .filter((p) => p.ownerId === req.authUser!.userId)
    .map((p) => ({
      ...p,
      modelCount: db.modelVersions.filter((m) => m.projectId === p.id && m.status === 'Completed').length,
      clashCount: db.clashes.filter((c) => c.projectId === p.id).length,
      openIssueCount: db.issues.filter((i) => i.projectId === p.id && i.status !== 'Resolved').length,
    }));
  res.json(userProjects);
});

app.post('/api/projects', requireAuth, (req: AuthedRequest, res) => {
  const { name, description, buildingType, location, clientName, startDate, status } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 2 || cleanName.length > 120) {
    return res.status(400).json({ error: 'Project name must be between 2 and 120 characters.' });
  }

  const db = readDb();
  const tenantId = req.authUser!.tenantId || 'ten_default';
  const tenant = (db.tenants || []).find((t) => t.id === tenantId);
  const plan = tenant ? (db.plans || []).find((pl) => pl.id === tenant.planId) : undefined;
  const tenantProjectCount = db.projects.filter((p) => (p.tenantId || 'ten_default') === tenantId).length;
  if (plan && tenantProjectCount >= plan.maxProjects) {
    return res.status(400).json({
      error: `Project quota reached (${tenantProjectCount}/${plan.maxProjects}) for organization "${tenant?.name || tenantId}" on ${plan.name}.`,
    });
  }

  const now = new Date().toISOString();
  const newProj = {
    id: `proj_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ownerId: req.authUser!.userId,
    tenantId,
    name: cleanName,
    description: typeof description === 'string' ? description.trim().slice(0, 600) : '',
    buildingType: typeof buildingType === 'string' ? buildingType.trim() : 'Commercial',
    location: typeof location === 'string' ? location.trim().slice(0, 160) : '',
    clientName: typeof clientName === 'string' ? clientName.trim().slice(0, 120) : '',
    startDate: typeof startDate === 'string' && startDate ? startDate : now.slice(0, 10),
    status: (['Active', 'In Review', 'Completed', 'Archived'].includes(status) ? status : 'Active') as
      | 'Active'
      | 'In Review'
      | 'Completed'
      | 'Archived',
    createdAt: now,
    updatedAt: now,
  };

  db.projects.push(newProj);
  logActivity(db, req.authUser!.userId, 'project', `Created project "${newProj.name}"`, newProj.id);
  writeDb(db);
  res.status(201).json(newProj);
});

app.get('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const isAdmin = req.authUser!.role === 'Admin';
  const proj = db.projects.find((p) => p.id === req.params.id && (p.ownerId === req.authUser!.userId || isAdmin));
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const models = db.modelVersions.filter((m) => m.projectId === proj.id);
  const clashes = db.clashes.filter((c) => c.projectId === proj.id);
  const clashRuns = db.clashRuns.filter((r) => r.projectId === proj.id);
  const issues = db.issues
    .filter((i) => i.projectId === proj.id)
    .map((iss) => ({
      ...iss,
      comments: db.comments.filter((c) => c.issueId === iss.id),
    }));
  const reports = db.reports.filter((r) => r.projectId === proj.id);
  const jobs = db.processingJobs.filter((j) => j.projectId === proj.id);

  res.json({ ...proj, models, clashes, clashRuns, issues, reports, jobs });
});

app.put('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const { name, description, buildingType, location, clientName, startDate, status } = req.body || {};
  if (typeof name === 'string' && name.trim().length >= 2) proj.name = name.trim().slice(0, 120);
  if (typeof description === 'string') proj.description = description.trim().slice(0, 600);
  if (typeof buildingType === 'string') proj.buildingType = buildingType.trim();
  if (typeof location === 'string') proj.location = location.trim().slice(0, 160);
  if (typeof clientName === 'string') proj.clientName = clientName.trim().slice(0, 120);
  if (typeof startDate === 'string' && startDate) proj.startDate = startDate;
  if (['Active', 'In Review', 'Completed', 'Archived'].includes(status)) proj.status = status;
  proj.updatedAt = new Date().toISOString();

  logActivity(db, req.authUser!.userId, 'project', `Updated project "${proj.name}"`, proj.id);
  writeDb(db);
  res.json(proj);
});

app.delete('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const pid = proj.id;
  db.projects = db.projects.filter((p) => p.id !== pid);
  db.modelVersions = db.modelVersions.filter((m) => m.projectId !== pid);
  db.processingJobs = db.processingJobs.filter((j) => j.projectId !== pid);
  db.modelElements = db.modelElements.filter((e) => e.projectId !== pid);
  db.clashRuns = db.clashRuns.filter((r) => r.projectId !== pid);
  db.clashes = db.clashes.filter((c) => c.projectId !== pid);
  db.issues = db.issues.filter((i) => i.projectId !== pid);
  db.comments = db.comments.filter((c) => c.projectId !== pid);
  db.reports = db.reports.filter((r) => r.projectId !== pid);

  logActivity(db, req.authUser!.userId, 'project', `Deleted project "${proj.name}"`);
  writeDb(db);
  res.json({ success: true });
});

// ================= IFC UPLOAD, VALIDATION & PARSING =================
function getTenantAndPlan(db: DatabaseSchema, tenantId: string) {
  const tenant = (db.tenants || []).find((t) => t.id === tenantId) || db.tenants?.[0];
  const plan = tenant ? (db.plans || []).find((p) => p.id === tenant.planId) : undefined;
  return { tenant, plan };
}

function getTenantStorageAndMonthlyJobs(db: DatabaseSchema, tenantId: string) {
  const tenantProjIds = new Set(
    db.projects.filter((p) => (p.tenantId || 'ten_default') === tenantId).map((p) => p.id)
  );
  const storageBytes = db.modelVersions
    .filter((m) => tenantProjIds.has(m.projectId))
    .reduce((acc, m) => acc + (m.byteSize || 0), 0);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthlyJobsCount = db.processingJobs.filter(
    (j) => (j.tenantId || 'ten_default') === tenantId && (j.createdAt || '').startsWith(currentMonth)
  ).length;
  return { storageBytes, monthlyJobsCount };
}

async function processAndStoreIfcBuffer(params: {
  db: DatabaseSchema;
  projectId: string;
  ownerId: string;
  tenantId: string;
  filename: string;
  rawBuffer: Buffer;
  isSample: boolean;
}) {
  const { db, projectId, ownerId, tenantId, filename, rawBuffer, isSample } = params;
  const safeBaseName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const jobId = `job_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const modelId = `mod_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const correlationId = createCorrelationId();
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();

  try {
    const { ifcBuffer, sha256 } = await extractIfcBufferFromUpload(rawBuffer, safeBaseName);

    // Check duplicate upload in this project
    const duplicate = db.modelVersions.find(
      (m) => m.projectId === projectId && m.ownerId === ownerId && m.sha256 === sha256 && m.status === 'Completed'
    );
    if (duplicate) {
      throw new Error(`Duplicate IFC model detected: "${duplicate.filename}" with identical content already exists in this project.`);
    }

    // Confine uploaded file safely inside uploads/<projectId>/
    const projUploadDir = path.resolve(UPLOADS_DIR, path.basename(projectId));
    if (!projUploadDir.startsWith(UPLOADS_DIR + path.sep)) {
      throw new Error('Invalid project storage path.');
    }
    if (!fs.existsSync(projUploadDir)) {
      fs.mkdirSync(projUploadDir, { recursive: true });
    }
    const storedFilePath = path.resolve(projUploadDir, `${modelId}_${safeBaseName}`);
    if (!storedFilePath.startsWith(projUploadDir + path.sep)) {
      throw new Error('Invalid file path.');
    }
    fs.writeFileSync(storedFilePath, rawBuffer);

    // Real web-ifc parsing
    const parsed = await parseIfcModel(ifcBuffer, sha256);

    const newModel = {
      id: modelId,
      projectId,
      ownerId,
      filename: safeBaseName,
      safePath: storedFilePath,
      fileSize: formatBytes(rawBuffer.byteLength),
      byteSize: rawBuffer.byteLength,
      sha256,
      schema: parsed.schema,
      isSample,
      status: 'Completed' as const,
      elementCount: parsed.summary.totalElements,
      elementsWithGeometry: parsed.summary.elementsWithGeometry,
      storeys: parsed.storeys,
      categorySummary: parsed.summary.byCategory,
      spatialStructure: parsed.spatialStructure,
      uploadedAt: new Date().toISOString(),
    };

    db.modelVersions.push(newModel);
    db.processingJobs.push({
      id: jobId,
      correlationId,
      tenantId,
      projectId,
      modelId,
      ownerId,
      filename: safeBaseName,
      jobType: 'IFC_INGEST',
      stage: 'READY',
      status: 'Completed',
      attempts: 1,
      durationMs: Math.max(1, Date.now() - startedMs),
      createdAt: startedAt,
      completedAt: new Date().toISOString(),
    });

    for (const el of parsed.elements) {
      db.modelElements.push({
        ...el,
        projectId,
        modelId,
        ownerId,
      });
    }

    logActivity(
      db,
      ownerId,
      'model',
      `Processed ${isSample ? 'sample ' : ''}IFC model "${safeBaseName}" (${parsed.schema}, ${parsed.summary.totalElements} elements)`,
      projectId
    );
    writeDb(db);

    return { model: newModel, summary: parsed.summary, correlationId };
  } catch (err: any) {
    db.processingJobs.push({
      id: jobId,
      correlationId,
      tenantId,
      projectId,
      modelId,
      ownerId,
      filename: safeBaseName,
      jobType: 'IFC_INGEST',
      stage: 'FAILED',
      status: 'Failed',
      attempts: 1,
      durationMs: Math.max(1, Date.now() - startedMs),
      errorMessage: sanitizeErrorMessage(err),
      createdAt: startedAt,
      completedAt: new Date().toISOString(),
    });
    writeDb(db);
    throw err;
  }
}

app.post('/api/projects/:id/upload', requireAuth, async (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const { filename, fileBase64 } = req.body || {};
  if (typeof filename !== 'string' || typeof fileBase64 !== 'string' || !fileBase64) {
    return res.status(400).json({ error: 'A valid IFC file (.ifc or .ifczip) payload is required.' });
  }

  try {
    const rawBuffer = Buffer.from(fileBase64, 'base64');
    const tenantId = proj.tenantId || req.authUser!.tenantId || 'ten_default';
    const { tenant, plan } = getTenantAndPlan(db, tenantId);
    const { storageBytes, monthlyJobsCount } = getTenantStorageAndMonthlyJobs(db, tenantId);

    const globalLimitMb = db.systemSettings?.maxUploadSizeMb || 50;
    const planLimitMb = plan?.maxFileSizeMb || globalLimitMb;
    const effectiveLimitMb = Math.min(globalLimitMb, planLimitMb);
    if (rawBuffer.byteLength > effectiveLimitMb * 1024 * 1024) {
      return res.status(400).json({
        error: `File exceeds the maximum allowed upload size (${effectiveLimitMb} MB for ${plan?.name || 'current settings'}).`,
      });
    }
    if (plan && storageBytes + rawBuffer.byteLength > plan.maxStorageMb * 1024 * 1024) {
      return res.status(400).json({
        error: `Organization "${tenant?.name || tenantId}" storage quota exceeded (${formatBytes(storageBytes)} / ${plan.maxStorageMb} MB).`,
      });
    }
    if (plan && monthlyJobsCount >= plan.monthlyProcessingLimit) {
      return res.status(400).json({
        error: `Monthly processing limit reached (${monthlyJobsCount}/${plan.monthlyProcessingLimit}) for "${tenant?.name || tenantId}".`,
      });
    }

    const result = await processAndStoreIfcBuffer({
      db,
      projectId: proj.id,
      ownerId: req.authUser!.userId,
      tenantId,
      filename,
      rawBuffer,
      isSample: false,
    });
    res.status(201).json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/projects/:id/load-sample', requireAuth, async (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  try {
    const tenantId = proj.tenantId || req.authUser!.tenantId || 'ten_default';
    const sampleText = generateSampleIfcContent();
    const rawBuffer = Buffer.from(sampleText, 'utf-8');
    const result = await processAndStoreIfcBuffer({
      db,
      projectId: proj.id,
      ownerId: req.authUser!.userId,
      tenantId,
      filename: 'Sample_MEP_Coordination_Demo.ifc',
      rawBuffer,
      isSample: true,
    });
    res.status(201).json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/projects/:id/elements', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const isAdmin = req.authUser!.role === 'Admin';
  const proj = db.projects.find((p) => p.id === req.params.id && (p.ownerId === req.authUser!.userId || isAdmin));
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const modelId = typeof req.query.modelId === 'string' ? req.query.modelId : null;
  const elements = db.modelElements.filter(
    (e) => e.projectId === proj.id && (!modelId || e.modelId === modelId)
  );
  res.json(elements);
});

// ================= CLASH DETECTION ENGINE =================
app.post('/api/models/:id/detect-clashes', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const model = db.modelVersions.find((m) => m.id === req.params.id && m.ownerId === req.authUser!.userId);
  if (!model) return res.status(404).json({ error: 'Model not found or access denied.' });

  const proj = db.projects.find((p) => p.id === model.projectId);
  const tenantId = proj?.tenantId || req.authUser!.tenantId || 'ten_default';
  const { tenant, plan } = getTenantAndPlan(db, tenantId);
  const { monthlyJobsCount } = getTenantStorageAndMonthlyJobs(db, tenantId);
  if (plan && monthlyJobsCount >= plan.monthlyProcessingLimit) {
    return res.status(400).json({
      error: `Monthly processing quota reached (${monthlyJobsCount}/${plan.monthlyProcessingLimit}) for "${tenant?.name || tenantId}".`,
    });
  }

  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const correlationId = createCorrelationId();
  const toleranceMeters =
    typeof req.body?.toleranceMeters === 'number' && req.body.toleranceMeters >= 0 && req.body.toleranceMeters <= 0.5
      ? req.body.toleranceMeters
      : 0.001;

  const elements = db.modelElements.filter(
    (e) => e.modelId === model.id && e.ownerId === req.authUser!.userId
  );

  const clashRunId = `run_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const detection = detectBoundingBoxClashes({
    elements,
    projectId: model.projectId,
    modelId: model.id,
    ownerId: req.authUser!.userId,
    clashRunId,
    toleranceMeters,
  });

  // Preserve historical clash runs, store new run + detected clashes + durable processing job
  const runRecord = {
    id: clashRunId,
    correlationId,
    projectId: model.projectId,
    modelId: model.id,
    ownerId: req.authUser!.userId,
    eligibleElementsCount: detection.eligibleElementsCount,
    pairsEvaluated: detection.pairsEvaluated,
    clashesDetected: detection.clashes.length,
    toleranceMeters,
    method: 'Approximate AABB Bounding-Box Overlap',
    createdAt: new Date().toISOString(),
  };

  db.clashRuns.push(runRecord);
  db.clashes.push(...detection.clashes);
  db.processingJobs.push({
    id: `job_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    correlationId,
    tenantId,
    projectId: model.projectId,
    modelId: model.id,
    ownerId: req.authUser!.userId,
    filename: model.filename,
    jobType: 'CLASH_RUN',
    stage: 'READY',
    status: 'Completed',
    attempts: 1,
    durationMs: Math.max(1, Date.now() - startedMs),
    createdAt: startedAt,
    completedAt: new Date().toISOString(),
  });

  logActivity(
    db,
    req.authUser!.userId,
    'clash',
    `Clash run on "${model.filename}" evaluated ${detection.pairsEvaluated} MEP pairs and found ${detection.clashes.length} potential clash candidates`,
    model.projectId
  );
  writeDb(db);

  res.status(201).json({
    success: true,
    run: runRecord,
    count: detection.clashes.length,
    clashes: detection.clashes,
  });
});

app.get('/api/projects/:id/clashes', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const clashes = db.clashes.filter((c) => c.projectId === proj.id && c.ownerId === req.authUser!.userId);
  res.json(clashes);
});

app.put('/api/clashes/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const clash = db.clashes.find((c) => c.id === req.params.id && c.ownerId === req.authUser!.userId);
  if (!clash) return res.status(404).json({ error: 'Clash not found or access denied.' });

  const { status, severity } = req.body || {};
  if (['Open', 'In Progress', 'Resolved', 'Ignored'].includes(status)) {
    clash.status = status;
  }
  if (['Critical', 'High', 'Medium', 'Low'].includes(severity)) {
    clash.severity = severity;
  }

  logActivity(db, req.authUser!.userId, 'clash', `Updated clash ${clash.id} status to ${clash.status}`, clash.projectId);
  writeDb(db);
  res.json(clash);
});

// ================= ISSUE MANAGEMENT =================
app.get('/api/projects/:id/issues', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const issues = db.issues
    .filter((i) => i.projectId === proj.id && i.ownerId === req.authUser!.userId)
    .map((iss) => ({
      ...iss,
      comments: db.comments.filter((c) => c.issueId === iss.id),
    }));
  res.json(issues);
});

app.post('/api/issues', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, clashId, title, description, assignee, priority, dueDate } = req.body || {};
  const db = readDb();
  const proj = db.projects.find((p) => p.id === projectId && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (cleanTitle.length < 3) {
    return res.status(400).json({ error: 'Issue title must be at least 3 characters.' });
  }

  const now = new Date().toISOString();
  const newIssue = {
    id: `ISS-${Date.now().toString(36).toUpperCase()}`,
    projectId: proj.id,
    ownerId: req.authUser!.userId,
    clashId: typeof clashId === 'string' ? clashId : '',
    title: cleanTitle.slice(0, 160),
    description: typeof description === 'string' ? description.trim().slice(0, 800) : '',
    assignee: typeof assignee === 'string' && assignee.trim() ? assignee.trim() : 'Unassigned',
    status: 'Open' as const,
    priority: (['Critical', 'High', 'Medium', 'Low'].includes(priority) ? priority : 'Medium') as
      | 'Critical'
      | 'High'
      | 'Medium'
      | 'Low',
    dueDate: typeof dueDate === 'string' && dueDate ? dueDate : now.slice(0, 10),
    createdAt: now,
    updatedAt: now,
    history: [
      {
        action: 'Issue created with status Open',
        by: req.authUser!.name,
        timestamp: now,
      },
    ],
  };

  db.issues.push(newIssue);
  logActivity(db, req.authUser!.userId, 'issue', `Created issue "${newIssue.title}"`, proj.id);
  writeDb(db);
  res.status(201).json({ ...newIssue, comments: [] });
});

app.put('/api/issues/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const iss = db.issues.find((i) => i.id === req.params.id && i.ownerId === req.authUser!.userId);
  if (!iss) return res.status(404).json({ error: 'Issue not found or access denied.' });

  const { status, assignee, priority, description, title } = req.body || {};
  const now = new Date().toISOString();
  const changes: string[] = [];

  if (['Open', 'In Progress', 'Resolved'].includes(status) && status !== iss.status) {
    changes.push(`Status changed from ${iss.status} to ${status}`);
    iss.status = status;
  }
  if (typeof assignee === 'string' && assignee.trim() && assignee.trim() !== iss.assignee) {
    changes.push(`Assigned to ${assignee.trim()}`);
    iss.assignee = assignee.trim();
  }
  if (['Critical', 'High', 'Medium', 'Low'].includes(priority) && priority !== iss.priority) {
    changes.push(`Priority changed to ${priority}`);
    iss.priority = priority;
  }
  if (typeof title === 'string' && title.trim().length >= 3) iss.title = title.trim().slice(0, 160);
  if (typeof description === 'string') iss.description = description.trim().slice(0, 800);

  iss.updatedAt = now;
  if (changes.length > 0) {
    iss.history.push({
      action: changes.join('; '),
      by: req.authUser!.name,
      timestamp: now,
    });
    logActivity(db, req.authUser!.userId, 'issue', `Updated issue ${iss.id}: ${changes.join(', ')}`, iss.projectId);
  }

  writeDb(db);
  res.json({ ...iss, comments: db.comments.filter((c) => c.issueId === iss.id) });
});

app.post('/api/issues/:id/comments', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const iss = db.issues.find((i) => i.id === req.params.id && i.ownerId === req.authUser!.userId);
  if (!iss) return res.status(404).json({ error: 'Issue not found or access denied.' });

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'Comment text cannot be empty.' });

  const now = new Date().toISOString();
  const comment = {
    id: `cm_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    issueId: iss.id,
    projectId: iss.projectId,
    ownerId: req.authUser!.userId,
    author: req.authUser!.name,
    text: text.slice(0, 1000),
    timestamp: now,
  };
  db.comments.push(comment);
  iss.history.push({
    action: 'Added coordination comment',
    by: req.authUser!.name,
    timestamp: now,
  });
  iss.updatedAt = now;

  logActivity(db, req.authUser!.userId, 'issue', `Commented on issue ${iss.id}`, iss.projectId);
  writeDb(db);
  res.status(201).json(comment);
});

// ================= REPORT HISTORY =================
app.post('/api/reports', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, filename, totalClashes, totalElements } = req.body || {};
  const db = readDb();
  const proj = db.projects.find((p) => p.id === projectId && p.ownerId === req.authUser!.userId);
  if (!proj) return res.status(404).json({ error: 'Project not found or access denied.' });

  const record = {
    id: `rep_${Date.now()}`,
    projectId: proj.id,
    ownerId: req.authUser!.userId,
    filename: typeof filename === 'string' ? filename : 'MEP_ClashGuard_Report.pdf',
    totalClashes: Number(totalClashes) || 0,
    totalElements: Number(totalElements) || 0,
    generatedBy: req.authUser!.name,
    createdAt: new Date().toISOString(),
  };
  db.reports.unshift(record);
  logActivity(db, req.authUser!.userId, 'report', `Generated PDF report "${record.filename}"`, proj.id);
  writeDb(db);
  res.status(201).json(record);
});

// ================= DASHBOARD STATS =================
app.get('/api/dashboard/stats', requireAuth, (req: AuthedRequest, res) => {
  const db = readDb();
  const uid = req.authUser!.userId;

  const userProjects = db.projects.filter((p) => p.ownerId === uid);
  const userModels = db.modelVersions.filter((m) => m.ownerId === uid && m.status === 'Completed');
  const userClashes = db.clashes.filter((c) => c.ownerId === uid);
  const userIssues = db.issues.filter((i) => i.ownerId === uid);
  const userActivities = db.activityLogs.filter((a) => a.ownerId === uid).slice(0, 12);

  const severityDistribution = [
    { name: 'Critical', count: userClashes.filter((c) => c.severity === 'Critical').length, fill: '#dc2626' },
    { name: 'High', count: userClashes.filter((c) => c.severity === 'High').length, fill: '#E64B5B' },
    { name: 'Medium', count: userClashes.filter((c) => c.severity === 'Medium').length, fill: '#F5A623' },
    { name: 'Low', count: userClashes.filter((c) => c.severity === 'Low').length, fill: '#19A974' },
  ];

  const projectStatusOverview = [
    { name: 'Active', count: userProjects.filter((p) => p.status === 'Active').length, fill: '#3978F6' },
    { name: 'In Review', count: userProjects.filter((p) => p.status === 'In Review').length, fill: '#20C8E8' },
    { name: 'Completed', count: userProjects.filter((p) => p.status === 'Completed').length, fill: '#19A974' },
    { name: 'Archived', count: userProjects.filter((p) => p.status === 'Archived').length, fill: '#64748b' },
  ];

  res.json({
    totalProjects: userProjects.length,
    totalModels: userModels.length,
    totalClashes: userClashes.length,
    openIssues: userIssues.filter((i) => i.status !== 'Resolved').length,
    resolvedIssues: userIssues.filter((i) => i.status === 'Resolved').length,
    severityDistribution,
    projectStatusOverview,
    recentProjects: userProjects.slice(-5).reverse(),
    recentClashes: userClashes.slice(-5).reverse(),
    recentActivities: userActivities,
  });
});

// ================= ADMIN PANEL ROUTES (SERVER-SIDE RBAC ENFORCED) =================
function adminActor(req: AuthedRequest) {
  return {
    userId: req.authUser!.userId,
    name: req.authUser!.name,
    email: req.authUser!.email,
  };
}

app.get('/api/admin/overview', requireAuth, requireAdmin, (_req: AuthedRequest, res) => {
  const db = readDb();
  const tenants = db.tenants || defaultTenants();
  const plans = db.plans || defaultPlans();
  const auditEvents = db.auditEvents || [];

  const userById = new Map(db.users.map((u) => [u.id, u]));
  const projectById = new Map(db.projects.map((p) => [p.id, p]));
  const tenantById = new Map(tenants.map((t) => [t.id, t]));
  const planById = new Map(plans.map((p) => [p.id, p]));

  const totalStorageBytes = db.modelVersions.reduce((acc, m) => acc + (m.byteSize || 0), 0);
  const currentMonth = new Date().toISOString().slice(0, 7);

  const severityDistribution = [
    { name: 'Critical', count: db.clashes.filter((c) => c.severity === 'Critical').length, fill: '#dc2626' },
    { name: 'High', count: db.clashes.filter((c) => c.severity === 'High').length, fill: '#E64B5B' },
    { name: 'Medium', count: db.clashes.filter((c) => c.severity === 'Medium').length, fill: '#F5A623' },
    { name: 'Low', count: db.clashes.filter((c) => c.severity === 'Low').length, fill: '#19A974' },
  ];

  const projectStatusOverview = [
    { name: 'Active', count: db.projects.filter((p) => p.status === 'Active').length, fill: '#3978F6' },
    { name: 'In Review', count: db.projects.filter((p) => p.status === 'In Review').length, fill: '#20C8E8' },
    { name: 'Completed', count: db.projects.filter((p) => p.status === 'Completed').length, fill: '#19A974' },
    { name: 'Archived', count: db.projects.filter((p) => p.status === 'Archived').length, fill: '#64748b' },
  ];

  const projectClashBreakdown = db.projects.slice(0, 8).map((p) => ({
    name: p.name.length > 16 ? `${p.name.slice(0, 14)}..` : p.name,
    clashes: db.clashes.filter((c) => c.projectId === p.id).length,
    issues: db.issues.filter((i) => i.projectId === p.id).length,
  }));

  const enrichedTenants = tenants.map((t) => {
    const plan = planById.get(t.planId);
    const tenantProjects = db.projects.filter((p) => (p.tenantId || 'ten_default') === t.id);
    const projIdSet = new Set(tenantProjects.map((p) => p.id));
    const tenantModels = db.modelVersions.filter((m) => projIdSet.has(m.projectId));
    const storageBytes = tenantModels.reduce((sum, m) => sum + (m.byteSize || 0), 0);
    const memberCount = db.users.filter((u) => (u.tenantId || 'ten_default') === t.id).length;
    const monthlyJobsCount = db.processingJobs.filter(
      (j) => (j.tenantId || 'ten_default') === t.id && (j.createdAt || '').startsWith(currentMonth)
    ).length;
    return {
      ...t,
      planName: plan?.name || 'Custom',
      quotas: plan || null,
      memberCount,
      projectCount: tenantProjects.length,
      modelCount: tenantModels.length,
      storageBytes,
      storageFormatted: formatBytes(storageBytes),
      monthlyJobsCount,
    };
  });

  const dbBytes = fs.existsSync(DB_FILE) ? fs.statSync(DB_FILE).size : 0;
  const queueDepth = db.processingJobs.filter((j) => j.status === 'Queued' || j.status === 'Processing').length;
  const failedJobs = db.processingJobs.filter((j) => j.status === 'Failed').length;

  res.json({
    kpis: {
      totalTenants: tenants.length,
      activeTenants: tenants.filter((t) => t.status === 'Active').length,
      trialTenants: tenants.filter((t) => t.status === 'Trial').length,
      suspendedTenants: tenants.filter((t) => t.status === 'Suspended').length,
      closedTenants: tenants.filter((t) => t.status === 'Closed').length,
      totalUsers: db.users.length,
      activeUsers: db.users.filter((u) => u.status !== 'Suspended').length,
      suspendedUsers: db.users.filter((u) => u.status === 'Suspended').length,
      adminCount: db.users.filter((u) => u.role === 'Admin').length,
      totalProjects: db.projects.length,
      totalModels: db.modelVersions.length,
      completedModels: db.modelVersions.filter((m) => m.status === 'Completed').length,
      totalJobs: db.processingJobs.length,
      queueDepth,
      failedJobs,
      totalElements: db.modelElements.length,
      totalClashes: db.clashes.length,
      openClashes: db.clashes.filter((c) => c.status === 'Open').length,
      criticalClashes: db.clashes.filter((c) => c.severity === 'Critical' || c.severity === 'High').length,
      totalIssues: db.issues.length,
      openIssues: db.issues.filter((i) => i.status !== 'Resolved').length,
      resolvedIssues: db.issues.filter((i) => i.status === 'Resolved').length,
      totalReports: db.reports.length,
      totalAuditEvents: auditEvents.length,
      highRiskAuditEvents: auditEvents.filter((a) => a.severity === 'high').length,
      totalStorageBytes,
      totalStorageFormatted: formatBytes(totalStorageBytes),
    },
    serviceHealth: {
      uptimeSeconds: Math.floor(process.uptime()),
      refreshedAt: new Date().toISOString(),
      queueDepth,
      failedJobs,
      storageDirOk: fs.existsSync(UPLOADS_DIR),
      webIfcReady: true,
      dbBytes,
      dbFormatted: formatBytes(dbBytes),
    },
    storageBreakdown: {
      byCategory: [
        {
          category: 'Source IFC Models',
          count: db.modelVersions.length,
          bytes: totalStorageBytes,
          formatted: formatBytes(totalStorageBytes),
          retentionDays: db.systemSettings?.sourceIfcRetentionDays ?? 365,
        },
        {
          category: 'Derived Geometry Elements',
          count: db.modelElements.length,
          bytes: db.modelElements.length * 420,
          formatted: formatBytes(db.modelElements.length * 420),
          retentionDays: db.systemSettings?.derivedGeometryRetentionDays ?? 180,
        },
        {
          category: 'Exported PDF Reports',
          count: db.reports.length,
          bytes: db.reports.length * 65536,
          formatted: formatBytes(db.reports.length * 65536),
          retentionDays: db.systemSettings?.reportsRetentionDays ?? 365,
        },
        {
          category: 'Immutable Security Audit Events',
          count: auditEvents.length,
          bytes: auditEvents.length * 512,
          formatted: formatBytes(auditEvents.length * 512),
          retentionDays: db.systemSettings?.auditLogsRetentionDays ?? 1095,
        },
      ],
      byTenant: enrichedTenants.map((t) => ({
        tenantId: t.id,
        tenantName: t.name,
        status: t.status,
        legalHold: t.legalHold,
        planName: t.planName,
        modelCount: t.modelCount,
        byteSize: t.storageBytes,
        storageFormatted: t.storageFormatted,
        maxStorageMb: t.quotas?.maxStorageMb || 0,
        retentionDays: t.quotas?.retentionDays || db.systemSettings?.sourceIfcRetentionDays || 365,
      })),
    },
    charts: {
      severityDistribution,
      projectStatusOverview,
      projectClashBreakdown,
    },
    tenants: enrichedTenants,
    plans,
    users: db.users.map((u) => {
      const t = tenantById.get(u.tenantId || 'ten_default');
      return {
        ...safeUserResponse(u),
        tenantName: t?.name || 'Default Coordination Org',
        projectCount: db.projects.filter((p) => p.ownerId === u.id).length,
        modelCount: db.modelVersions.filter((m) => m.ownerId === u.id).length,
      };
    }),
    projects: db.projects.map((p) => {
      const owner = userById.get(p.ownerId);
      const t = tenantById.get(p.tenantId || 'ten_default');
      return {
        ...p,
        tenantName: t?.name || 'Default Coordination Org',
        ownerName: owner?.name || 'Unknown User',
        ownerEmail: owner?.email || '',
        modelCount: db.modelVersions.filter((m) => m.projectId === p.id).length,
        clashCount: db.clashes.filter((c) => c.projectId === p.id).length,
        openIssueCount: db.issues.filter((i) => i.projectId === p.id && i.status !== 'Resolved').length,
      };
    }),
    models: db.modelVersions.map((m) => {
      const proj = projectById.get(m.projectId);
      const t = proj ? tenantById.get(proj.tenantId || 'ten_default') : undefined;
      return {
        id: m.id,
        projectId: m.projectId,
        projectName: proj?.name || 'Deleted Project',
        tenantName: t?.name || 'Default Coordination Org',
        ownerName: userById.get(m.ownerId)?.name || 'Unknown',
        filename: m.filename,
        fileSize: m.fileSize,
        byteSize: m.byteSize,
        schema: m.schema,
        isSample: m.isSample,
        status: m.status,
        elementCount: m.elementCount,
        elementsWithGeometry: m.elementsWithGeometry,
        storeys: m.storeys,
        uploadedAt: m.uploadedAt,
      };
    }),
    processingJobs: db.processingJobs.map((j) => {
      const t = tenantById.get(j.tenantId || 'ten_default');
      return {
        ...j,
        tenantName: t?.name || 'Default Coordination Org',
        projectName: projectById.get(j.projectId)?.name || 'Deleted Project',
        ownerName: userById.get(j.ownerId)?.name || 'Unknown',
      };
    }),
    clashes: db.clashes.map((c) => ({
      ...c,
      projectName: projectById.get(c.projectId)?.name || 'Deleted Project',
    })),
    issues: db.issues.map((iss) => ({
      ...iss,
      projectName: projectById.get(iss.projectId)?.name || 'Deleted Project',
      commentCount: db.comments.filter((c) => c.issueId === iss.id).length,
    })),
    reports: db.reports.map((rep) => ({
      ...rep,
      projectName: projectById.get(rep.projectId)?.name || 'Deleted Project',
    })),
    activityLogs: db.activityLogs.map((act) => ({
      ...act,
      actorName: userById.get(act.ownerId)?.name || 'System',
      actorEmail: userById.get(act.ownerId)?.email || '',
      projectName: act.projectId ? projectById.get(act.projectId)?.name || '' : '',
    })),
    auditEvents,
    rolePermissions: db.rolePermissions || defaultRolePermissions(),
    systemSettings: db.systemSettings || defaultSystemSettings(),
  });
});

// ---- Tenants Administration ----
app.post('/api/admin/tenants', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const { name, slug, status, planId, billingContactEmail, legalHold, reason } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof billingContactEmail === 'string' ? billingContactEmail.trim().toLowerCase() : '';
  if (cleanName.length < 2 || cleanName.length > 100) {
    return res.status(400).json({ error: 'Tenant name must be between 2 and 100 characters.' });
  }
  const db = readDb();
  const plans = db.plans || defaultPlans();
  const targetPlan = plans.find((p) => p.id === planId) || plans[0];
  const generatedSlug = (typeof slug === 'string' && slug.trim() ? slug.trim() : cleanName)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

  if (!generatedSlug || (db.tenants || []).some((t) => t.slug === generatedSlug)) {
    return res.status(400).json({ error: 'A tenant with this slug already exists or slug is invalid.' });
  }

  const now = new Date().toISOString();
  const tenant: TenantRecord = {
    id: `ten_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    name: cleanName,
    slug: generatedSlug,
    status: status === 'Trial' ? 'Trial' : 'Active',
    planId: targetPlan.id,
    legalHold: Boolean(legalHold),
    billingContactEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ? cleanEmail : req.authUser!.email,
    createdAt: now,
    updatedAt: now,
  };

  if (!Array.isArray(db.tenants)) db.tenants = [];
  db.tenants.push(tenant);
  recordAuditEvent(db, adminActor(req), {
    action: 'tenant.created',
    targetType: 'tenant',
    targetId: tenant.id,
    targetLabel: tenant.name,
    tenantId: tenant.id,
    severity: 'info',
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : `Provisioned tenant (${tenant.status}) on ${targetPlan.name}`,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Provisioned organization "${tenant.name}"`);
  writeDb(db);
  res.status(201).json({ tenant });
});

app.put('/api/admin/tenants/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const tenant = (db.tenants || []).find((t) => t.id === req.params.id);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });

  const { name, status, planId, legalHold, billingContactEmail, reason } = req.body || {};
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';

  if (['Suspended', 'Closed'].includes(status) && status !== tenant.status) {
    if (cleanReason.length < 3) {
      return res.status(400).json({ error: `A mandatory audit reason (3+ chars) is required to set tenant status to ${status}.` });
    }
    if (status === 'Closed' && tenant.legalHold) {
      return res.status(400).json({ error: 'Controlled closure blocked: tenant has an active Legal Hold.' });
    }
    if (tenant.id === 'ten_default') {
      const hasDefaultAdmin = db.users.some((u) => u.role === 'Admin' && (u.tenantId || 'ten_default') === 'ten_default');
      if (hasDefaultAdmin && status === 'Closed') {
        return res.status(400).json({ error: 'Cannot close the primary platform organization holding active platform administrators.' });
      }
    }
  }

  const changes: string[] = [];
  let highRisk = false;
  if (typeof name === 'string' && name.trim().length >= 2 && name.trim() !== tenant.name) {
    tenant.name = name.trim().slice(0, 100);
    changes.push(`name="${tenant.name}"`);
  }
  if (typeof billingContactEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billingContactEmail.trim())) {
    tenant.billingContactEmail = billingContactEmail.trim().toLowerCase();
    changes.push('billingContact');
  }
  if (typeof planId === 'string' && planId !== tenant.planId) {
    const plan = (db.plans || []).find((p) => p.id === planId);
    if (!plan) return res.status(400).json({ error: 'Selected plan does not exist.' });
    tenant.planId = plan.id;
    changes.push(`plan -> ${plan.name}`);
  }
  if (typeof legalHold === 'boolean' && legalHold !== tenant.legalHold) {
    tenant.legalHold = legalHold;
    highRisk = true;
    changes.push(`legalHold -> ${legalHold}`);
  }
  if (['Active', 'Trial', 'Suspended', 'Closed'].includes(status) && status !== tenant.status) {
    if (tenant.status === 'Closed' && status !== 'Closed') {
      return res.status(400).json({ error: 'Closed organizations cannot be reopened directly.' });
    }
    tenant.status = status;
    if (status === 'Suspended') tenant.suspendedReason = cleanReason;
    if (status === 'Active' || status === 'Trial') tenant.suspendedReason = undefined;
    if (status === 'Closed') tenant.closedAt = new Date().toISOString();
    if (['Suspended', 'Closed', 'Active'].includes(status)) highRisk = true;
    changes.push(`status -> ${status}`);
  }

  if (changes.length > 0) {
    tenant.updatedAt = new Date().toISOString();
    recordAuditEvent(db, adminActor(req), {
      action: status === 'Suspended' ? 'tenant.suspended' : status === 'Closed' ? 'tenant.closed' : 'tenant.updated',
      targetType: 'tenant',
      targetId: tenant.id,
      targetLabel: tenant.name,
      tenantId: tenant.id,
      severity: highRisk ? 'high' : 'info',
      reason: cleanReason || `Updated tenant settings: ${changes.join(', ')}`,
    });
    logActivity(db, req.authUser!.userId, 'admin', `Updated organization "${tenant.name}": ${changes.join(', ')}`);
    writeDb(db);
  }
  res.json({ tenant });
});

// ---- Plans & Quotas Administration ----
app.post('/api/admin/plans', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const { name, maxMembers, maxProjects, maxFileSizeMb, maxStorageMb, maxConcurrentJobs, monthlyProcessingLimit, retentionDays, reason } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName.length < 2 || cleanName.length > 60) {
    return res.status(400).json({ error: 'Plan name must be between 2 and 60 characters.' });
  }
  const db = readDb();
  if (!Array.isArray(db.plans)) db.plans = defaultPlans();
  const plan: PlanRecord = {
    id: `plan_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    name: cleanName,
    maxMembers: Math.min(Math.max(Number(maxMembers) || 10, 1), 10000),
    maxProjects: Math.min(Math.max(Number(maxProjects) || 25, 1), 10000),
    maxFileSizeMb: Math.min(Math.max(Number(maxFileSizeMb) || 50, 5), 1000),
    maxStorageMb: Math.min(Math.max(Number(maxStorageMb) || 2048, 50), 1000000),
    maxConcurrentJobs: Math.min(Math.max(Number(maxConcurrentJobs) || 3, 1), 100),
    monthlyProcessingLimit: Math.min(Math.max(Number(monthlyProcessingLimit) || 200, 1), 100000),
    retentionDays: Math.min(Math.max(Number(retentionDays) || 365, 7), 3650),
    createdAt: new Date().toISOString(),
  };
  db.plans.push(plan);
  recordAuditEvent(db, adminActor(req), {
    action: 'plan.created',
    targetType: 'plan',
    targetId: plan.id,
    targetLabel: plan.name,
    severity: 'info',
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : `Created plan "${plan.name}"`,
  });
  writeDb(db);
  res.status(201).json({ plan });
});

app.put('/api/admin/plans/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const plan = (db.plans || []).find((p) => p.id === req.params.id);
  if (!plan) return res.status(404).json({ error: 'Plan not found.' });

  const { name, maxMembers, maxProjects, maxFileSizeMb, maxStorageMb, maxConcurrentJobs, monthlyProcessingLimit, retentionDays, reason } = req.body || {};
  if (typeof name === 'string' && name.trim().length >= 2) plan.name = name.trim().slice(0, 60);
  if (typeof maxMembers === 'number' && Number.isFinite(maxMembers)) plan.maxMembers = Math.min(Math.max(Math.round(maxMembers), 1), 10000);
  if (typeof maxProjects === 'number' && Number.isFinite(maxProjects)) plan.maxProjects = Math.min(Math.max(Math.round(maxProjects), 1), 10000);
  if (typeof maxFileSizeMb === 'number' && Number.isFinite(maxFileSizeMb)) plan.maxFileSizeMb = Math.min(Math.max(Math.round(maxFileSizeMb), 5), 1000);
  if (typeof maxStorageMb === 'number' && Number.isFinite(maxStorageMb)) plan.maxStorageMb = Math.min(Math.max(Math.round(maxStorageMb), 50), 1000000);
  if (typeof maxConcurrentJobs === 'number' && Number.isFinite(maxConcurrentJobs)) plan.maxConcurrentJobs = Math.min(Math.max(Math.round(maxConcurrentJobs), 1), 100);
  if (typeof monthlyProcessingLimit === 'number' && Number.isFinite(monthlyProcessingLimit)) {
    plan.monthlyProcessingLimit = Math.min(Math.max(Math.round(monthlyProcessingLimit), 1), 100000);
  }
  if (typeof retentionDays === 'number' && Number.isFinite(retentionDays)) plan.retentionDays = Math.min(Math.max(Math.round(retentionDays), 7), 3650);

  recordAuditEvent(db, adminActor(req), {
    action: 'plan.updated',
    targetType: 'plan',
    targetId: plan.id,
    targetLabel: plan.name,
    severity: 'high',
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : `Updated quota entitlements on plan "${plan.name}"`,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Updated plan quotas for "${plan.name}"`);
  writeDb(db);
  res.json({ plan });
});

// ---- Global Users & Sessions ----
app.post('/api/admin/users', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const { name, email, password, role, tenantId, mfaEnabled } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';
  const validRole = ['Admin', 'BIM Coordinator', 'BIM Engineer'].includes(role) ? role : 'BIM Engineer';

  if (cleanName.length < 2 || cleanName.length > 80) {
    return res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' });
  }
  if (cleanPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }

  const db = readDb();
  if (db.users.find((u) => u.email.toLowerCase() === cleanEmail)) {
    return res.status(400).json({ error: 'An account with this email already exists.' });
  }

  const resolvedTenantId =
    typeof tenantId === 'string' && (db.tenants || []).some((t) => t.id === tenantId) ? tenantId : 'ten_default';

  const newUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(cleanPassword),
    role: validRole,
    status: 'Active' as const,
    tenantId: resolvedTenantId,
    mfaEnabled: typeof mfaEnabled === 'boolean' ? mfaEnabled : validRole === 'Admin',
    createdAt: new Date().toISOString(),
  };

  db.users.push(newUser);
  recordAuditEvent(db, adminActor(req), {
    action: 'user.created',
    targetType: 'user',
    targetId: newUser.id,
    targetLabel: newUser.email,
    tenantId: resolvedTenantId,
    severity: validRole === 'Admin' ? 'high' : 'info',
    reason: `Provisioned user account (${validRole})`,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Admin created user ${newUser.email} (${newUser.role})`);
  writeDb(db);
  res.status(201).json({ user: safeUserResponse(newUser) });
});

app.put('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  const { role, status, name, tenantId, mfaEnabled, reason } = req.body || {};
  const activeAdmins = db.users.filter((u) => u.role === 'Admin' && u.status !== 'Suspended');

  if (target.role === 'Admin' && activeAdmins.length <= 1) {
    if ((role && role !== 'Admin') || status === 'Suspended') {
      return res.status(400).json({ error: 'Cannot demote or suspend the last remaining Administrator.' });
    }
  }

  const changes: string[] = [];
  let highRisk = false;
  if (typeof name === 'string' && name.trim().length >= 2 && name.trim() !== target.name) {
    target.name = name.trim().slice(0, 80);
    changes.push(`name="${target.name}"`);
  }
  if (['Admin', 'BIM Coordinator', 'BIM Engineer'].includes(role) && role !== target.role) {
    changes.push(`role ${target.role} -> ${role}`);
    target.role = role;
    highRisk = true;
  }
  if (['Active', 'Suspended'].includes(status) && status !== (target.status || 'Active')) {
    changes.push(`status -> ${status}`);
    target.status = status;
    if (status === 'Suspended') {
      target.sessionValidAfter = Date.now();
    }
    highRisk = true;
  }
  if (typeof tenantId === 'string' && tenantId !== (target.tenantId || 'ten_default')) {
    if (!(db.tenants || []).some((t) => t.id === tenantId)) {
      return res.status(400).json({ error: 'Target tenant does not exist.' });
    }
    target.tenantId = tenantId;
    changes.push(`tenant -> ${tenantId}`);
  }
  if (typeof mfaEnabled === 'boolean' && mfaEnabled !== Boolean(target.mfaEnabled)) {
    target.mfaEnabled = mfaEnabled;
    changes.push(`MFA -> ${mfaEnabled ? 'Enabled' : 'Disabled'}`);
    highRisk = true;
  }

  if (changes.length > 0) {
    recordAuditEvent(db, adminActor(req), {
      action: 'user.updated',
      targetType: 'user',
      targetId: target.id,
      targetLabel: target.email,
      tenantId: target.tenantId || 'ten_default',
      severity: highRisk ? 'high' : 'info',
      reason: typeof reason === 'string' && reason.trim() ? reason.trim() : `Updated account: ${changes.join(', ')}`,
    });
    logActivity(db, req.authUser!.userId, 'admin', `Updated user ${target.email}: ${changes.join(', ')}`);
    writeDb(db);
  }
  res.json({ user: safeUserResponse(target) });
});

app.post('/api/admin/users/:id/revoke-sessions', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  const cleanReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (cleanReason.length < 3) {
    return res.status(400).json({ error: 'Please provide an audit reason (3+ chars) for revoking user sessions.' });
  }

  target.sessionValidAfter = Date.now();
  recordAuditEvent(db, adminActor(req), {
    action: 'user.sessions_revoked',
    targetType: 'user',
    targetId: target.id,
    targetLabel: target.email,
    tenantId: target.tenantId || 'ten_default',
    severity: 'high',
    reason: cleanReason,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Revoked active sessions for ${target.email}`);
  writeDb(db);
  res.json({ success: true, user: safeUserResponse(target) });
});

app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  if (req.params.id === req.authUser!.userId) {
    return res.status(400).json({ error: 'Administrators cannot delete their own active account.' });
  }
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  if (target.role === 'Admin' && db.users.filter((u) => u.role === 'Admin').length <= 1) {
    return res.status(400).json({ error: 'Cannot delete the last remaining Administrator.' });
  }

  const cleanReason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Account removal executed from Admin console';

  // Safely clean up user's projects and stored IFC files
  const ownedProjectIds = new Set(db.projects.filter((p) => p.ownerId === target.id).map((p) => p.id));
  for (const m of db.modelVersions) {
    if (m.ownerId === target.id || ownedProjectIds.has(m.projectId)) {
      safeUnlinkUploadedFile(m.safePath);
    }
  }

  db.users = db.users.filter((u) => u.id !== target.id);
  db.projects = db.projects.filter((p) => p.ownerId !== target.id);
  db.modelVersions = db.modelVersions.filter((m) => m.ownerId !== target.id && !ownedProjectIds.has(m.projectId));
  db.processingJobs = db.processingJobs.filter((j) => j.ownerId !== target.id && !ownedProjectIds.has(j.projectId));
  db.modelElements = db.modelElements.filter((e) => e.ownerId !== target.id && !ownedProjectIds.has(e.projectId));
  db.clashRuns = db.clashRuns.filter((r) => r.ownerId !== target.id && !ownedProjectIds.has(r.projectId));
  db.clashes = db.clashes.filter((c) => c.ownerId !== target.id && !ownedProjectIds.has(c.projectId));
  db.issues = db.issues.filter((i) => i.ownerId !== target.id && !ownedProjectIds.has(i.projectId));
  db.comments = db.comments.filter((c) => c.ownerId !== target.id && !ownedProjectIds.has(c.projectId));
  db.reports = db.reports.filter((r) => r.ownerId !== target.id && !ownedProjectIds.has(r.projectId));

  recordAuditEvent(db, adminActor(req), {
    action: 'user.deleted',
    targetType: 'user',
    targetId: target.id,
    targetLabel: target.email,
    tenantId: target.tenantId || 'ten_default',
    severity: 'high',
    reason: cleanReason,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Deleted user account ${target.email}`);
  writeDb(db);
  res.json({ success: true });
});

// ---- Job Operations Console ----
app.post('/api/admin/jobs/:id/retry', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const db = readDb();
  const job = db.processingJobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Processing job not found.' });

  if (job.status !== 'Failed' && job.status !== 'Cancelled') {
    return res.status(400).json({ error: `Cannot retry job in "${job.status}" state. Only Failed or Cancelled jobs may be retried.` });
  }

  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Manual retry triggered by operations admin';
  const startedMs = Date.now();

  if (job.jobType === 'CLASH_RUN') {
    const model = db.modelVersions.find((m) => m.id === job.modelId);
    if (!model) return res.status(404).json({ error: 'Associated model version no longer exists.' });

    const elements = db.modelElements.filter((e) => e.modelId === model.id);
    const clashRunId = `run_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const detection = detectBoundingBoxClashes({
      elements,
      projectId: model.projectId,
      modelId: model.id,
      ownerId: job.ownerId,
      clashRunId,
      toleranceMeters: (db.systemSettings?.defaultToleranceMm ?? 1) / 1000,
    });
    db.clashRuns.push({
      id: clashRunId,
      correlationId: job.correlationId || createCorrelationId(),
      projectId: model.projectId,
      modelId: model.id,
      ownerId: job.ownerId,
      eligibleElementsCount: detection.eligibleElementsCount,
      pairsEvaluated: detection.pairsEvaluated,
      clashesDetected: detection.clashes.length,
      toleranceMeters: (db.systemSettings?.defaultToleranceMm ?? 1) / 1000,
      method: 'Approximate AABB Bounding-Box Overlap',
      createdAt: new Date().toISOString(),
    });
    db.clashes.push(...detection.clashes);
    job.attempts = (job.attempts || 1) + 1;
    job.status = 'Completed';
    job.stage = 'READY';
    job.errorMessage = undefined;
    job.durationMs = Math.max(1, Date.now() - startedMs);
    job.completedAt = new Date().toISOString();

    recordAuditEvent(db, adminActor(req), {
      action: 'job.retried',
      targetType: 'job',
      targetId: job.id,
      targetLabel: `${job.jobType} • ${job.filename}`,
      tenantId: job.tenantId,
      severity: 'info',
      reason,
      correlationId: job.correlationId,
    });
    writeDb(db);
    return res.json({ success: true, job });
  }

  // IFC_INGEST retry
  const model = db.modelVersions.find((m) => m.id === job.modelId);
  if (!model || !model.safePath || !fs.existsSync(model.safePath)) {
    return res.status(400).json({
      error: 'Source IFC file is not available in storage (initial validation rejected payload). Please ask the owner to re-upload the IFC model.',
    });
  }

  try {
    const rawBuffer = fs.readFileSync(model.safePath);
    const { ifcBuffer, sha256 } = await extractIfcBufferFromUpload(rawBuffer, model.filename);
    const parsed = await parseIfcModel(ifcBuffer, sha256);

    db.modelElements = db.modelElements.filter((e) => e.modelId !== model.id);
    for (const el of parsed.elements) {
      db.modelElements.push({
        ...el,
        projectId: model.projectId,
        modelId: model.id,
        ownerId: model.ownerId,
      });
    }
    model.elementCount = parsed.summary.totalElements;
    model.elementsWithGeometry = parsed.summary.elementsWithGeometry;
    model.storeys = parsed.storeys;
    model.categorySummary = parsed.summary.byCategory;
    model.spatialStructure = parsed.spatialStructure;
    model.status = 'Completed';

    job.attempts = (job.attempts || 1) + 1;
    job.status = 'Completed';
    job.stage = 'READY';
    job.errorMessage = undefined;
    job.durationMs = Math.max(1, Date.now() - startedMs);
    job.completedAt = new Date().toISOString();

    recordAuditEvent(db, adminActor(req), {
      action: 'job.retried',
      targetType: 'job',
      targetId: job.id,
      targetLabel: `${job.jobType || 'IFC_INGEST'} • ${job.filename}`,
      tenantId: job.tenantId,
      severity: 'info',
      reason,
      correlationId: job.correlationId,
    });
    writeDb(db);
    res.json({ success: true, job });
  } catch (err: any) {
    job.attempts = (job.attempts || 1) + 1;
    job.errorMessage = sanitizeErrorMessage(err);
    job.durationMs = Math.max(1, Date.now() - startedMs);
    job.completedAt = new Date().toISOString();
    writeDb(db);
    res.status(400).json({ error: job.errorMessage });
  }
});

app.post('/api/admin/jobs/:id/cancel', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const job = db.processingJobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Processing job not found.' });

  if (job.status !== 'Queued' && job.status !== 'Processing') {
    return res.status(400).json({ error: `Job is already in terminal state "${job.status}" and cannot be cancelled.` });
  }

  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Queued job cancelled by operations admin';
  job.status = 'Cancelled';
  job.stage = 'CANCELLED';
  job.completedAt = new Date().toISOString();

  recordAuditEvent(db, adminActor(req), {
    action: 'job.cancelled',
    targetType: 'job',
    targetId: job.id,
    targetLabel: `${job.jobType || 'IFC_INGEST'} • ${job.filename}`,
    tenantId: job.tenantId,
    severity: 'high',
    reason,
    correlationId: job.correlationId,
  });
  writeDb(db);
  res.json({ success: true, job });
});

// ---- Storage & Retention Cleanup (Respects Legal Hold) ----
app.post('/api/admin/storage/cleanup', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const dryRun = req.body?.dryRun !== false;
  const category = ['all', 'models', 'reports', 'logs'].includes(req.body?.category) ? req.body.category : 'all';
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

  if (!dryRun && reason.length < 3) {
    return res.status(400).json({ error: 'An explicit audit reason (3+ chars) is required to execute retention cleanup.' });
  }

  const tenants = db.tenants || defaultTenants();
  const plans = db.plans || defaultPlans();
  const tenantById = new Map(tenants.map((t) => [t.id, t]));
  const planById = new Map(plans.map((p) => [p.id, p]));
  const projectById = new Map(db.projects.map((p) => [p.id, p]));

  const defaultIfcDays = db.systemSettings?.sourceIfcRetentionDays ?? 365;
  const reportsDays = db.systemSettings?.reportsRetentionDays ?? 365;
  const activityDays = 365;

  const nowMs = Date.now();
  const dayMs = 1000 * 60 * 60 * 24;

  const expiredModelIds = new Set<string>();
  let heldByLegalHoldCount = 0;
  let reclaimableBytes = 0;

  if (category === 'all' || category === 'models') {
    for (const m of db.modelVersions) {
      const proj = projectById.get(m.projectId);
      const tenant = proj ? tenantById.get(proj.tenantId || 'ten_default') : undefined;
      const plan = tenant ? planById.get(tenant.planId) : undefined;
      const retentionDays = plan?.retentionDays || defaultIfcDays;
      const ageDays = (nowMs - Date.parse(m.uploadedAt || '')) / dayMs;
      if (Number.isFinite(ageDays) && ageDays > retentionDays) {
        if (tenant?.legalHold) {
          heldByLegalHoldCount += 1;
        } else {
          expiredModelIds.add(m.id);
          reclaimableBytes += m.byteSize || 0;
        }
      }
    }
  }

  const expiredReportIds = new Set<string>();
  if (category === 'all' || category === 'reports') {
    for (const r of db.reports) {
      const proj = projectById.get(r.projectId);
      const tenant = proj ? tenantById.get(proj.tenantId || 'ten_default') : undefined;
      const ageDays = (nowMs - Date.parse(r.createdAt || '')) / dayMs;
      if (Number.isFinite(ageDays) && ageDays > reportsDays) {
        if (tenant?.legalHold) {
          heldByLegalHoldCount += 1;
        } else {
          expiredReportIds.add(r.id);
          reclaimableBytes += 65536;
        }
      }
    }
  }

  const expiredLogIds = new Set<string>();
  if (category === 'all' || category === 'logs') {
    for (const a of db.activityLogs) {
      const ageDays = (nowMs - Date.parse(a.timestamp || '')) / dayMs;
      if (Number.isFinite(ageDays) && ageDays > activityDays) {
        expiredLogIds.add(a.id);
      }
    }
  }

  if (!dryRun) {
    for (const m of db.modelVersions) {
      if (expiredModelIds.has(m.id)) {
        safeUnlinkUploadedFile(m.safePath);
      }
    }
    db.modelVersions = db.modelVersions.filter((m) => !expiredModelIds.has(m.id));
    db.modelElements = db.modelElements.filter((e) => !expiredModelIds.has(e.modelId));
    db.clashRuns = db.clashRuns.filter((r) => !expiredModelIds.has(r.modelId));
    db.clashes = db.clashes.filter((c) => !expiredModelIds.has(c.modelId));
    db.reports = db.reports.filter((r) => !expiredReportIds.has(r.id));
    db.activityLogs = db.activityLogs.filter((a) => !expiredLogIds.has(a.id));

    recordAuditEvent(db, adminActor(req), {
      action: 'storage.cleanup_executed',
      targetType: 'storage',
      targetId: category,
      targetLabel: `${expiredModelIds.size} models, ${expiredReportIds.size} reports, ${expiredLogIds.size} logs`,
      severity: 'high',
      reason,
    });
    logActivity(
      db,
      req.authUser!.userId,
      'admin',
      `Retention cleanup purged ${expiredModelIds.size} expired models and ${expiredReportIds.size} expired reports (${formatBytes(reclaimableBytes)} reclaimed)`
    );
    writeDb(db);
  }

  res.json({
    dryRun,
    category,
    expiredModels: expiredModelIds.size,
    expiredReports: expiredReportIds.size,
    expiredLogs: expiredLogIds.size,
    heldByLegalHoldCount,
    reclaimableBytes,
    reclaimableFormatted: formatBytes(reclaimableBytes),
  });
});

app.post('/api/admin/audit/export-log', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const format = req.body?.format === 'json' ? 'JSON' : 'CSV';
  const count = Number(req.body?.recordCount) || 0;
  recordAuditEvent(db, adminActor(req), {
    action: 'audit.exported',
    targetType: 'audit',
    targetId: format.toLowerCase(),
    targetLabel: `${format} Export (${count} records)`,
    severity: 'high',
    reason: typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : `Admin downloaded ${format} security audit export`,
  });
  writeDb(db);
  res.json({ success: true });
});

app.put('/api/admin/projects/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id);
  if (!proj) return res.status(404).json({ error: 'Project not found.' });

  const { status, name, buildingType } = req.body || {};
  if (['Active', 'In Review', 'Completed', 'Archived'].includes(status)) {
    proj.status = status;
  }
  if (typeof name === 'string' && name.trim().length >= 2) {
    proj.name = name.trim().slice(0, 120);
  }
  if (typeof buildingType === 'string' && buildingType.trim()) {
    proj.buildingType = buildingType.trim().slice(0, 60);
  }
  proj.updatedAt = new Date().toISOString();

  recordAuditEvent(db, adminActor(req), {
    action: 'project.updated',
    targetType: 'project',
    targetId: proj.id,
    targetLabel: proj.name,
    tenantId: proj.tenantId || 'ten_default',
    severity: 'info',
    reason: `Admin updated project status to ${proj.status}`,
  });
  logActivity(db, req.authUser!.userId, 'admin', `Admin updated project "${proj.name}" (${proj.status})`, proj.id);
  writeDb(db);
  res.json(proj);
});

app.delete('/api/admin/projects/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const proj = db.projects.find((p) => p.id === req.params.id);
  if (!proj) return res.status(404).json({ error: 'Project not found.' });

  const tenant = (db.tenants || []).find((t) => t.id === (proj.tenantId || 'ten_default'));
  if (tenant?.legalHold) {
    return res.status(400).json({ error: `Project deletion blocked: Organization "${tenant.name}" is under Legal Hold.` });
  }

  const pid = proj.id;
  for (const m of db.modelVersions.filter((mv) => mv.projectId === pid)) {
    safeUnlinkUploadedFile(m.safePath);
  }

  db.projects = db.projects.filter((p) => p.id !== pid);
  db.modelVersions = db.modelVersions.filter((m) => m.projectId !== pid);
  db.processingJobs = db.processingJobs.filter((j) => j.projectId !== pid);
  db.modelElements = db.modelElements.filter((e) => e.projectId !== pid);
  db.clashRuns = db.clashRuns.filter((r) => r.projectId !== pid);
  db.clashes = db.clashes.filter((c) => c.projectId !== pid);
  db.issues = db.issues.filter((i) => i.projectId !== pid);
  db.comments = db.comments.filter((c) => c.projectId !== pid);
  db.reports = db.reports.filter((r) => r.projectId !== pid);

  recordAuditEvent(db, adminActor(req), {
    action: 'project.deleted',
    targetType: 'project',
    targetId: pid,
    targetLabel: proj.name,
    tenantId: proj.tenantId || 'ten_default',
    severity: 'high',
    reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Deleted from Admin projects table',
  });
  logActivity(db, req.authUser!.userId, 'admin', `Admin deleted project "${proj.name}"`);
  writeDb(db);
  res.json({ success: true });
});

app.delete('/api/admin/models/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const model = db.modelVersions.find((m) => m.id === req.params.id);
  if (!model) return res.status(404).json({ error: 'IFC model not found.' });

  const proj = db.projects.find((p) => p.id === model.projectId);
  const tenant = (db.tenants || []).find((t) => t.id === (proj?.tenantId || 'ten_default'));
  if (tenant?.legalHold) {
    return res.status(400).json({ error: `Model deletion blocked: Organization "${tenant.name}" is under Legal Hold.` });
  }

  safeUnlinkUploadedFile(model.safePath);
  db.modelVersions = db.modelVersions.filter((m) => m.id !== model.id);
  db.modelElements = db.modelElements.filter((e) => e.modelId !== model.id);
  db.clashRuns = db.clashRuns.filter((r) => r.modelId !== model.id);
  db.clashes = db.clashes.filter((c) => c.modelId !== model.id);
  db.processingJobs = db.processingJobs.filter((j) => j.modelId !== model.id);

  recordAuditEvent(db, adminActor(req), {
    action: 'model.deleted',
    targetType: 'model',
    targetId: model.id,
    targetLabel: model.filename,
    tenantId: proj?.tenantId || 'ten_default',
    severity: 'high',
    reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Removed from Admin IFC model console',
  });
  logActivity(db, req.authUser!.userId, 'admin', `Admin removed IFC model "${model.filename}"`, model.projectId);
  writeDb(db);
  res.json({ success: true });
});

app.put('/api/admin/clashes/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const clash = db.clashes.find((c) => c.id === req.params.id);
  if (!clash) return res.status(404).json({ error: 'Clash not found.' });

  const { status, severity } = req.body || {};
  if (['Open', 'In Progress', 'Resolved', 'Ignored'].includes(status)) clash.status = status;
  if (['Critical', 'High', 'Medium', 'Low'].includes(severity)) clash.severity = severity;

  logActivity(db, req.authUser!.userId, 'admin', `Admin updated clash ${clash.id} (${clash.severity} / ${clash.status})`, clash.projectId);
  writeDb(db);
  res.json(clash);
});

app.put('/api/admin/issues/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const db = readDb();
  const iss = db.issues.find((i) => i.id === req.params.id);
  if (!iss) return res.status(404).json({ error: 'Issue not found.' });

  const { status, priority, assignee } = req.body || {};
  const now = new Date().toISOString();
  const changes: string[] = [];

  if (['Open', 'In Progress', 'Resolved'].includes(status) && status !== iss.status) {
    changes.push(`Status -> ${status}`);
    iss.status = status;
  }
  if (['Critical', 'High', 'Medium', 'Low'].includes(priority) && priority !== iss.priority) {
    changes.push(`Priority -> ${priority}`);
    iss.priority = priority;
  }
  if (typeof assignee === 'string' && assignee.trim() && assignee.trim() !== iss.assignee) {
    changes.push(`Assignee -> ${assignee.trim().slice(0, 80)}`);
    iss.assignee = assignee.trim().slice(0, 80);
  }
  iss.updatedAt = now;
  if (changes.length > 0) {
    iss.history.push({ action: `Admin: ${changes.join('; ')}`, by: req.authUser!.name, timestamp: now });
    logActivity(db, req.authUser!.userId, 'admin', `Admin updated issue ${iss.id}: ${changes.join(', ')}`, iss.projectId);
  }
  writeDb(db);
  res.json(iss);
});

app.put('/api/admin/permissions', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const incoming = req.body?.rolePermissions;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid rolePermissions payload.' });
  }
  const db = readDb();
  const allowedRoles = ['Admin', 'BIM Coordinator', 'BIM Engineer'];
  const allowedKeys = [
    'admin.dashboard',
    'users.manage',
    'projects.view_all',
    'projects.manage_own',
    'models.upload',
    'clashes.detect',
    'issues.manage',
    'reports.export',
    'settings.manage',
  ];

  const nextPerms: Record<string, Record<string, boolean>> = { ...defaultRolePermissions() };
  for (const r of allowedRoles) {
    nextPerms[r] = { ...(db.rolePermissions?.[r] || nextPerms[r]) };
    if (incoming[r] && typeof incoming[r] === 'object') {
      for (const k of allowedKeys) {
        if (typeof incoming[r][k] === 'boolean') {
          nextPerms[r][k] = incoming[r][k];
        }
      }
    }
  }
  // Enforce Admin always retains core admin capabilities
  nextPerms['Admin']['admin.dashboard'] = true;
  nextPerms['Admin']['users.manage'] = true;
  nextPerms['Admin']['settings.manage'] = true;

  db.rolePermissions = nextPerms;
  recordAuditEvent(db, adminActor(req), {
    action: 'permissions.updated',
    targetType: 'permissions',
    targetId: 'rbac_matrix',
    targetLabel: 'Role-Based Access Control Matrix',
    severity: 'high',
    reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Updated platform RBAC permission matrix',
  });
  logActivity(db, req.authUser!.userId, 'admin', 'Updated role & permission matrix');
  writeDb(db);
  res.json({ rolePermissions: db.rolePermissions });
});

app.put('/api/admin/settings', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const {
    defaultToleranceMm,
    maxUploadSizeMb,
    allowSelfRegistration,
    maintenanceBanner,
    logRetentionLimit,
    requireAdminMfa,
    sourceIfcRetentionDays,
    derivedGeometryRetentionDays,
    reportsRetentionDays,
    auditLogsRetentionDays,
    reason,
  } = req.body || {};
  const db = readDb();
  const current = db.systemSettings || defaultSystemSettings();

  if (typeof defaultToleranceMm === 'number' && Number.isFinite(defaultToleranceMm)) {
    current.defaultToleranceMm = Math.min(Math.max(Math.round(defaultToleranceMm), 0), 500);
  }
  if (typeof maxUploadSizeMb === 'number' && Number.isFinite(maxUploadSizeMb)) {
    current.maxUploadSizeMb = Math.min(Math.max(Math.round(maxUploadSizeMb), 5), 250);
  }
  if (typeof allowSelfRegistration === 'boolean') {
    current.allowSelfRegistration = allowSelfRegistration;
  }
  if (typeof maintenanceBanner === 'string') {
    current.maintenanceBanner = maintenanceBanner.trim().slice(0, 240);
  }
  if (typeof logRetentionLimit === 'number' && Number.isFinite(logRetentionLimit)) {
    current.logRetentionLimit = Math.min(Math.max(Math.round(logRetentionLimit), 50), 1000);
  }
  if (typeof requireAdminMfa === 'boolean') {
    current.requireAdminMfa = requireAdminMfa;
  }
  if (typeof sourceIfcRetentionDays === 'number' && Number.isFinite(sourceIfcRetentionDays)) {
    current.sourceIfcRetentionDays = Math.min(Math.max(Math.round(sourceIfcRetentionDays), 7), 3650);
  }
  if (typeof derivedGeometryRetentionDays === 'number' && Number.isFinite(derivedGeometryRetentionDays)) {
    current.derivedGeometryRetentionDays = Math.min(Math.max(Math.round(derivedGeometryRetentionDays), 7), 3650);
  }
  if (typeof reportsRetentionDays === 'number' && Number.isFinite(reportsRetentionDays)) {
    current.reportsRetentionDays = Math.min(Math.max(Math.round(reportsRetentionDays), 7), 3650);
  }
  if (typeof auditLogsRetentionDays === 'number' && Number.isFinite(auditLogsRetentionDays)) {
    current.auditLogsRetentionDays = Math.min(Math.max(Math.round(auditLogsRetentionDays), 30), 3650);
  }

  db.systemSettings = current;
  recordAuditEvent(db, adminActor(req), {
    action: 'settings.updated',
    targetType: 'settings',
    targetId: 'system_settings',
    targetLabel: 'Platform System & Retention Settings',
    severity: 'high',
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Updated system configuration and retention policies',
  });
  logActivity(db, req.authUser!.userId, 'admin', 'Updated platform system settings');
  writeDb(db);
  res.json({ systemSettings: db.systemSettings });
});

// Unknown API routes must answer in JSON, not fall through to the SPA index.html
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Consistent JSON errors (oversized upload, malformed JSON, unexpected exceptions)
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request is too large for the server limit.' });
  }
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'Malformed request body.' });
  }
  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// Vite middleware for development / static serving in production
if (process.env.NODE_ENV !== 'production') {
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: false },
  });
  app.use(vite.middlewares);
} else {
  const distPath = path.resolve(__dirname, 'dist');
  app.use(express.static(distPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`MEP ClashGuard server running at http://localhost:${PORT}`);
});
