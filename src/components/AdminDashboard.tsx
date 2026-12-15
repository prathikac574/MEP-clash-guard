import React, { useState, useEffect, useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import {
  ShieldAlert,
  ShieldCheck,
  Users,
  FolderKanban,
  Database,
  Wrench,
  FileText,
  Clock,
  KeyRound,
  Settings,
  Activity,
  Search,
  RefreshCw,
  Trash2,
  UserPlus,
  CheckCircle2,
  Lock,
  ArrowLeft,
  Eye,
  Download,
  Save,
  Building2,
  Layers,
  Cpu,
  HardDrive,
  RotateCcw,
  Ban,
  LogOut,
  Plus,
  X,
  AlertTriangle,
} from 'lucide-react';

type AdminTab =
  | 'overview'
  | 'tenants'
  | 'plans'
  | 'users'
  | 'projects'
  | 'models'
  | 'jobs'
  | 'storage'
  | 'clashes'
  | 'issues'
  | 'reports'
  | 'logs'
  | 'permissions'
  | 'settings';

interface AdminDashboardProps {
  user: { id: string; name: string; email: string; role: string } | null;
  apiFetch: (url: string, options?: RequestInit) => Promise<any>;
  notify: (msg: string, type?: 'success' | 'error') => void;
  onReturnToOverview: () => void;
  onInspectProject: (projectId: string) => void;
  onViewClashIn3D: (projectId: string, clash: any) => void;
  onRefreshGlobalWorkspace: () => Promise<void>;
}

interface ConfirmModalState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'primary';
  requireReason: boolean;
  defaultReason?: string;
  onConfirm: (reason: string) => Promise<void>;
}

const PERMISSION_LABELS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'admin.dashboard', label: 'Access Admin Dashboard', desc: 'Open system administration and monitoring panels' },
  { key: 'users.manage', label: 'Manage Users & Roles', desc: 'Create, suspend, promote, or remove user accounts' },
  { key: 'projects.view_all', label: 'Cross-Tenant Project Access', desc: 'Inspect and administer projects owned by any user' },
  { key: 'projects.manage_own', label: 'Create & Edit Projects', desc: 'Manage owned coordination projects and metadata' },
  { key: 'models.upload', label: 'Upload & Parse IFC Models', desc: 'Upload .ifc / .ifczip files into web-ifc pipeline' },
  { key: 'clashes.detect', label: 'Run Clash Detection', desc: 'Execute AABB interference checks across MEP elements' },
  { key: 'issues.manage', label: 'Manage Coordination Issues', desc: 'Create, assign, comment, and resolve coordination issues' },
  { key: 'reports.export', label: 'Export PDF Reports', desc: 'Generate multi-page engineering coordination PDF reports' },
  { key: 'settings.manage', label: 'Modify System Settings', desc: 'Configure upload limits, tolerances, and retention rules' },
];

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function statusTextColor(status: string): string {
  if (status === 'Active' || status === 'Completed' || status === 'Resolved') return 'text-emerald-700';
  if (status === 'Trial' || status === 'In Review' || status === 'In Progress' || status === 'Queued' || status === 'Processing') {
    return 'text-amber-700';
  }
  if (status === 'Suspended' || status === 'Closed' || status === 'Failed' || status === 'Cancelled' || status === 'Critical') {
    return 'text-rose-700';
  }
  return 'text-[#0d0c0b]/70';
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  apiFetch,
  notify,
  onReturnToOverview,
  onInspectProject,
  onViewClashIn3D,
  onRefreshGlobalWorkspace,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState<boolean>(true);
  const [accessDeniedError, setAccessDeniedError] = useState<string | null>(null);
  const [adminData, setAdminData] = useState<any>(null);

  // Confirm & Mandatory Audit Reason Modal
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);
  const [auditReasonInput, setAuditReasonInput] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  // Filters
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantStatusFilter, setTenantStatusFilter] = useState('All');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('All');
  const [userStatusFilter, setUserStatusFilter] = useState('All');
  const [projectSearch, setProjectSearch] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState('All');
  const [modelSearch, setModelSearch] = useState('');
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('All');
  const [jobTypeFilter, setJobTypeFilter] = useState('All');
  const [clashSeverityFilter, setClashSeverityFilter] = useState('All');
  const [clashStatusFilter, setClashStatusFilter] = useState('All');
  const [issueStatusFilter, setIssueStatusFilter] = useState('All');
  const [logMode, setLogMode] = useState<'audit' | 'activity'>('audit');
  const [auditSeverityFilter, setAuditSeverityFilter] = useState('All');
  const [logTypeFilter, setLogTypeFilter] = useState('All');
  const [logSearch, setLogSearch] = useState('');

  // Create Tenant Form
  const [showCreateTenant, setShowCreateTenant] = useState(false);
  const [newTenantForm, setNewTenantForm] = useState({
    name: '',
    slug: '',
    status: 'Active',
    planId: 'plan_pro',
    billingContactEmail: '',
    legalHold: false,
  });

  // Create / Edit Plans
  const [showCreatePlan, setShowCreatePlan] = useState(false);
  const [newPlanForm, setNewPlanForm] = useState({
    name: '',
    maxMembers: 20,
    maxProjects: 40,
    maxFileSizeMb: 100,
    maxStorageMb: 4096,
    maxConcurrentJobs: 5,
    monthlyProcessingLimit: 400,
    retentionDays: 365,
  });
  const [planDrafts, setPlanDrafts] = useState<Record<string, any>>({});

  // Create User Form
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'BIM Engineer',
    tenantId: 'ten_default',
    mfaEnabled: false,
  });

  // Storage Retention Preview
  const [cleanupCategory, setCleanupCategory] = useState<'all' | 'models' | 'reports' | 'logs'>('all');
  const [cleanupPreview, setCleanupPreview] = useState<any>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);

  // Editable Permissions & Settings State
  const [draftPermissions, setDraftPermissions] = useState<Record<string, Record<string, boolean>>>({});
  const [draftSettings, setDraftSettings] = useState({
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
  });
  const [savingPerms, setSavingPerms] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const openConfirmModal = (config: ConfirmModalState) => {
    setAuditReasonInput(config.defaultReason || '');
    setConfirmModal(config);
  };

  const executeModalAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmModal) return;
    const trimmed = auditReasonInput.trim();
    if (confirmModal.requireReason && trimmed.length < 3) {
      notify('Please enter a clear audit reason (minimum 3 characters).', 'error');
      return;
    }
    setModalBusy(true);
    try {
      await confirmModal.onConfirm(trimmed || confirmModal.defaultReason || 'Administrator action');
      setConfirmModal(null);
      setAuditReasonInput('');
    } catch (err: any) {
      notify(err?.message || 'Operation failed', 'error');
    } finally {
      setModalBusy(false);
    }
  };

  const fetchAdminOverview = async () => {
    setLoading(true);
    setAccessDeniedError(null);
    try {
      const data = await apiFetch('/api/admin/overview');
      setAdminData(data);
      setDraftPermissions(data.rolePermissions || {});
      if (data.systemSettings) {
        setDraftSettings((prev) => ({ ...prev, ...data.systemSettings }));
      }
      if (Array.isArray(data.plans)) {
        const drafts: Record<string, any> = {};
        for (const p of data.plans) {
          drafts[p.id] = { ...p };
        }
        setPlanDrafts(drafts);
      }
    } catch (err: any) {
      const msg = err?.message || 'Access Denied — Administrator Permission Required';
      setAccessDeniedError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user || user.role !== 'Admin') {
      apiFetch('/api/admin/overview').catch(() => {});
      setAccessDeniedError('Access Denied — Administrator Permission Required');
      setLoading(false);
      return;
    }
    fetchAdminOverview();
  }, [user?.id, user?.role]);

  // Filtered Lists
  const filteredTenants = useMemo(() => {
    const list = adminData?.tenants || [];
    return list.filter((t: any) => {
      if (tenantStatusFilter !== 'All' && t.status !== tenantStatusFilter) return false;
      const q = tenantSearch.trim().toLowerCase();
      if (q && !`${t.name} ${t.slug} ${t.planName} ${t.billingContactEmail}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.tenants, tenantStatusFilter, tenantSearch]);

  const filteredUsers = useMemo(() => {
    const list = adminData?.users || [];
    return list.filter((u: any) => {
      if (userRoleFilter !== 'All' && u.role !== userRoleFilter) return false;
      if (userStatusFilter !== 'All' && (u.status || 'Active') !== userStatusFilter) return false;
      const q = userSearch.trim().toLowerCase();
      if (q && !`${u.name} ${u.email} ${u.role} ${u.tenantName || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.users, userRoleFilter, userStatusFilter, userSearch]);

  const filteredProjects = useMemo(() => {
    const list = adminData?.projects || [];
    return list.filter((p: any) => {
      if (projectStatusFilter !== 'All' && p.status !== projectStatusFilter) return false;
      const q = projectSearch.trim().toLowerCase();
      if (q && !`${p.name} ${p.ownerName} ${p.ownerEmail} ${p.buildingType} ${p.tenantName || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.projects, projectStatusFilter, projectSearch]);

  const filteredModels = useMemo(() => {
    const list = adminData?.models || [];
    const q = modelSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((m: any) =>
      `${m.filename} ${m.projectName} ${m.ownerName} ${m.schema} ${m.tenantName || ''}`.toLowerCase().includes(q)
    );
  }, [adminData?.models, modelSearch]);

  const filteredJobs = useMemo(() => {
    const list = (adminData?.processingJobs || []).slice().reverse();
    return list.filter((j: any) => {
      if (jobStatusFilter !== 'All' && j.status !== jobStatusFilter) return false;
      if (jobTypeFilter !== 'All' && (j.jobType || 'IFC_INGEST') !== jobTypeFilter) return false;
      const q = jobSearch.trim().toLowerCase();
      if (q && !`${j.id} ${j.correlationId || ''} ${j.filename} ${j.projectName} ${j.tenantName || ''} ${j.ownerName}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [adminData?.processingJobs, jobStatusFilter, jobTypeFilter, jobSearch]);

  const filteredClashes = useMemo(() => {
    const list = adminData?.clashes || [];
    return list.filter((c: any) => {
      if (clashSeverityFilter !== 'All' && c.severity !== clashSeverityFilter) return false;
      if (clashStatusFilter !== 'All' && c.status !== clashStatusFilter) return false;
      return true;
    });
  }, [adminData?.clashes, clashSeverityFilter, clashStatusFilter]);

  const filteredIssues = useMemo(() => {
    const list = adminData?.issues || [];
    return list.filter((i: any) => {
      if (issueStatusFilter !== 'All' && i.status !== issueStatusFilter) return false;
      return true;
    });
  }, [adminData?.issues, issueStatusFilter]);

  const filteredAuditEvents = useMemo(() => {
    const list = adminData?.auditEvents || [];
    return list.filter((ev: any) => {
      if (auditSeverityFilter !== 'All' && ev.severity !== auditSeverityFilter) return false;
      const q = logSearch.trim().toLowerCase();
      if (q && !`${ev.action} ${ev.actorName} ${ev.actorEmail} ${ev.targetLabel} ${ev.reason} ${ev.correlationId}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [adminData?.auditEvents, auditSeverityFilter, logSearch]);

  const filteredActivityLogs = useMemo(() => {
    const list = adminData?.activityLogs || [];
    return list.filter((act: any) => {
      if (logTypeFilter !== 'All' && act.type !== logTypeFilter) return false;
      const q = logSearch.trim().toLowerCase();
      if (q && !`${act.message} ${act.actorName} ${act.projectName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.activityLogs, logTypeFilter, logSearch]);

  // Tenant Mutations
  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/tenants', {
        method: 'POST',
        body: JSON.stringify(newTenantForm),
      });
      setNewTenantForm({
        name: '',
        slug: '',
        status: 'Active',
        planId: 'plan_pro',
        billingContactEmail: '',
        legalHold: false,
      });
      setShowCreateTenant(false);
      notify('Organization created and audited');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleUpdateTenant = async (tenant: any, updates: Record<string, any>, requireAuditModal = false, modalTitle = '') => {
    if (requireAuditModal) {
      openConfirmModal({
        title: modalTitle || `Update Organization "${tenant.name}"`,
        description: `This governance action updates tenant "${tenant.name}" (${tenant.slug}) and writes an immutable security audit event.`,
        confirmLabel: 'Confirm Change',
        tone: updates.status === 'Closed' || updates.status === 'Suspended' ? 'danger' : 'primary',
        requireReason: true,
        onConfirm: async (reason) => {
          await apiFetch(`/api/admin/tenants/${tenant.id}`, {
            method: 'PUT',
            body: JSON.stringify({ ...updates, reason }),
          });
          notify(`Updated organization "${tenant.name}"`);
          await fetchAdminOverview();
        },
      });
      return;
    }
    try {
      await apiFetch(`/api/admin/tenants/${tenant.id}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      notify(`Updated organization "${tenant.name}"`);
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // Plan Mutations
  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/plans', {
        method: 'POST',
        body: JSON.stringify(newPlanForm),
      });
      setShowCreatePlan(false);
      setNewPlanForm({
        name: '',
        maxMembers: 20,
        maxProjects: 40,
        maxFileSizeMb: 100,
        maxStorageMb: 4096,
        maxConcurrentJobs: 5,
        monthlyProcessingLimit: 400,
        retentionDays: 365,
      });
      notify('Subscription plan created');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleSavePlan = async (planId: string) => {
    const draft = planDrafts[planId];
    if (!draft) return;
    openConfirmModal({
      title: `Update Plan Quotas — ${draft.name}`,
      description: 'Quota adjustments take effect immediately across API upload and project creation enforcement.',
      confirmLabel: 'Save Plan Quotas',
      tone: 'primary',
      requireReason: true,
      defaultReason: `Updated quota limits for ${draft.name}`,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/plans/${planId}`, {
          method: 'PUT',
          body: JSON.stringify({ ...draft, reason }),
        });
        notify(`Saved quotas for "${draft.name}"`);
        await fetchAdminOverview();
      },
    });
  };

  // User Mutations
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(newUserForm),
      });
      setNewUserForm({ name: '', email: '', password: '', role: 'BIM Engineer', tenantId: 'ten_default', mfaEnabled: false });
      setShowCreateUser(false);
      notify('User account created');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleUpdateUser = async (userId: string, updates: Record<string, any>) => {
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      notify('User account updated');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleRevokeSessions = (targetUser: any) => {
    openConfirmModal({
      title: `Revoke Active Sessions — ${targetUser.email}`,
      description: 'All existing bearer tokens issued before this timestamp will be rejected immediately on the next API request.',
      confirmLabel: 'Revoke Sessions',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/users/${targetUser.id}/revoke-sessions`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        notify(`Revoked sessions for ${targetUser.email}`);
        await fetchAdminOverview();
      },
    });
  };

  const handleDeleteUser = (targetUser: any) => {
    openConfirmModal({
      title: `Delete Account — ${targetUser.email}`,
      description: 'This permanently removes the user account along with their owned projects and uploaded IFC files.',
      confirmLabel: 'Delete Account',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/users/${targetUser.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        });
        notify(`Removed user ${targetUser.email}`);
        await fetchAdminOverview();
        await onRefreshGlobalWorkspace();
      },
    });
  };

  // Job Operations
  const handleRetryJob = (job: any) => {
    openConfirmModal({
      title: `Retry Job — ${job.filename}`,
      description: `Re-execute ${job.jobType || 'IFC_INGEST'} (Correlation ID: ${job.correlationId || job.id}).`,
      confirmLabel: 'Retry Job',
      tone: 'primary',
      requireReason: true,
      defaultReason: 'Operations retry after remediation',
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/jobs/${job.id}/retry`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        notify(`Retried job ${job.id}`);
        await fetchAdminOverview();
        await onRefreshGlobalWorkspace();
      },
    });
  };

  const handleCancelJob = (job: any) => {
    openConfirmModal({
      title: `Cancel Queued Job — ${job.filename}`,
      description: 'Transitions this queued/processing job to CANCELLED and records an operations audit entry.',
      confirmLabel: 'Cancel Job',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/jobs/${job.id}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        notify(`Cancelled job ${job.id}`);
        await fetchAdminOverview();
      },
    });
  };

  // Storage & Retention Cleanup
  const handleDryRunCleanup = async () => {
    setCleanupBusy(true);
    try {
      const res = await apiFetch('/api/admin/storage/cleanup', {
        method: 'POST',
        body: JSON.stringify({ dryRun: true, category: cleanupCategory }),
      });
      setCleanupPreview(res);
      notify('Retention dry-run completed');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleExecuteCleanup = () => {
    openConfirmModal({
      title: `Execute Storage Retention Cleanup (${cleanupCategory})`,
      description: 'Purges expired items outside policy windows. Tenants with active Legal Hold are strictly skipped and preserved.',
      confirmLabel: 'Purge Expired Items',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        const res = await apiFetch('/api/admin/storage/cleanup', {
          method: 'POST',
          body: JSON.stringify({ dryRun: false, category: cleanupCategory, reason }),
        });
        setCleanupPreview(res);
        notify(`Cleanup finished (${res.reclaimableFormatted} reclaimed)`);
        await fetchAdminOverview();
        await onRefreshGlobalWorkspace();
      },
    });
  };

  // Project, Model, Clash, Issue Mutations
  const handleUpdateProjectStatus = async (projectId: string, status: string) => {
    try {
      await apiFetch(`/api/admin/projects/${projectId}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      notify(`Project status updated to ${status}`);
      await fetchAdminOverview();
      await onRefreshGlobalWorkspace();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteProject = (proj: any) => {
    openConfirmModal({
      title: `Delete Project — ${proj.name}`,
      description: 'Permanently removes this project, its IFC versions, clashes, issues, and reports (blocked if organization has Legal Hold).',
      confirmLabel: 'Delete Project',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/projects/${proj.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        });
        notify(`Deleted project "${proj.name}"`);
        await fetchAdminOverview();
        await onRefreshGlobalWorkspace();
      },
    });
  };

  const handleDeleteModel = (model: any) => {
    openConfirmModal({
      title: `Remove IFC Model — ${model.filename}`,
      description: 'Deletes the stored IFC file and derived geometry/clashes (blocked if organization has Legal Hold).',
      confirmLabel: 'Remove Model',
      tone: 'danger',
      requireReason: true,
      onConfirm: async (reason) => {
        await apiFetch(`/api/admin/models/${model.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        });
        notify(`Removed IFC model "${model.filename}"`);
        await fetchAdminOverview();
        await onRefreshGlobalWorkspace();
      },
    });
  };

  const handleUpdateClash = async (clashId: string, updates: { status?: string; severity?: string }) => {
    try {
      await apiFetch(`/api/admin/clashes/${clashId}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      notify('Clash record updated');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleUpdateIssue = async (issueId: string, updates: { status?: string; priority?: string }) => {
    try {
      await apiFetch(`/api/admin/issues/${issueId}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      notify('Issue record updated');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleSavePermissions = async () => {
    setSavingPerms(true);
    try {
      const res = await apiFetch('/api/admin/permissions', {
        method: 'PUT',
        body: JSON.stringify({ rolePermissions: draftPermissions }),
      });
      setDraftPermissions(res.rolePermissions);
      notify('Role & permission matrix saved');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingPerms(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(draftSettings),
      });
      setDraftSettings((prev) => ({ ...prev, ...res.systemSettings }));
      notify('System & retention settings updated');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleExportAdminCsv = () => {
    if (!adminData) return;
    const rows = [
      ['Project', 'Tenant', 'Owner', 'Status', 'Models', 'Clashes', 'Open Issues'],
      ...(adminData.projects || []).map((p: any) => [
        `"${String(p.name).replace(/"/g, '""')}"`,
        `"${String(p.tenantName || '').replace(/"/g, '""')}"`,
        `"${String(p.ownerName).replace(/"/g, '""')}"`,
        p.status,
        p.modelCount,
        p.clashCount,
        p.openIssueCount,
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ClashGuard_Admin_Summary_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify('Exported system summary CSV');
  };

  const handleExportAuditLog = async (format: 'csv' | 'json') => {
    const events = filteredAuditEvents;
    if (format === 'json') {
      const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ClashGuard_Security_Audit_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      const rows = [
        ['Timestamp', 'CorrelationId', 'Severity', 'Action', 'Actor', 'TargetType', 'Target', 'Reason'],
        ...events.map((ev: any) => [
          ev.timestamp,
          ev.correlationId,
          ev.severity,
          ev.action,
          `"${String(ev.actorEmail || ev.actorName).replace(/"/g, '""')}"`,
          ev.targetType,
          `"${String(ev.targetLabel).replace(/"/g, '""')}"`,
          `"${String(ev.reason).replace(/"/g, '""')}"`,
        ]),
      ];
      const csv = rows.map((r) => r.join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ClashGuard_Security_Audit_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    try {
      await apiFetch('/api/admin/audit/export-log', {
        method: 'POST',
        body: JSON.stringify({ format, recordCount: events.length }),
      });
      await fetchAdminOverview();
    } catch {
      // Ignore audit log write failures on export download
    }
    notify(`Exported ${events.length} audit events (${format.toUpperCase()})`);
  };

  // ================= ACCESS DENIED SCREEN FOR NON-ADMIN USERS =================
  if (accessDeniedError || !user || user.role !== 'Admin') {
    return (
      <div className="max-w-2xl mx-auto py-12 animate-fade-in">
        <div className="glass-surface rounded-3xl p-10 text-center space-y-6 border border-rose-500/20">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/12 text-rose-600 border border-rose-500/25 mx-auto flex items-center justify-center">
            <Lock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
              HTTP 403 · Server-Verified RBAC
            </p>
            <h3 className="text-2xl font-bold text-[#0a0908] pt-1">
              Access Denied — Administrator Permission Required
            </h3>
            <p className="text-xs text-[#0d0c0b]/70 max-w-md mx-auto leading-relaxed">
              Your account ({user?.email}) is signed in with the{' '}
              <span className="font-bold text-[#0a0908]">{user?.role || 'BIM Engineer'}</span> role. Only verified{' '}
              <span className="font-bold text-[#0a0908]">Admin</span> accounts can access platform governance, tenant quotas, job operations, and audit logs.
            </p>
          </div>
          <div className="flex justify-center gap-3 pt-2">
            <button
              onClick={onReturnToOverview}
              className="px-6 py-3 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition shadow-md flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" /> Return to Engineer Overview
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !adminData) {
    return (
      <div className="glass-surface rounded-3xl p-12 text-center space-y-3 animate-fade-in">
        <div className="w-8 h-8 rounded-full border-2 border-[#0a0908] border-t-transparent animate-spin mx-auto" />
        <p className="text-xs font-semibold text-[#0a0908]">Verifying Administrator Permissions & Loading Platform Control Plane...</p>
      </div>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'tenants', label: 'Tenants', icon: Building2 },
    { id: 'plans', label: 'Plans & Quotas', icon: Layers },
    { id: 'users', label: 'Users & Sessions', icon: Users },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'models', label: 'IFC Models', icon: Database },
    { id: 'jobs', label: 'Job Ops', icon: Cpu },
    { id: 'storage', label: 'Storage & Retention', icon: HardDrive },
    { id: 'clashes', label: 'Clashes', icon: ShieldAlert },
    { id: 'issues', label: 'Issues', icon: Wrench },
    { id: 'reports', label: 'Reports', icon: FileText },
    { id: 'logs', label: 'Audit Logs', icon: Clock },
    { id: 'permissions', label: 'Permissions', icon: KeyRound },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const kpis = adminData?.kpis || {};
  const health = adminData?.serviceHealth || {};
  const tenantsList = adminData?.tenants || [];
  const plansList = adminData?.plans || [];

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Control Plane Header Strip */}
      <div className="glass-dark rounded-3xl p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
              <ShieldCheck className="w-4 h-4" /> Platform Admin Control Plane
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {kpis.totalTenants ?? 0} Tenants · {kpis.totalUsers ?? 0} Users · {kpis.totalProjects ?? 0} Projects · {kpis.totalStorageFormatted || '0 B'} IFC Storage
            </span>
          </div>
          <h3 className="text-xl font-bold mt-1.5">Multi-Tenant Governance, Quotas, Operations & Audit</h3>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={fetchAdminOverview}
            className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-full text-xs font-semibold border border-white/15 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            onClick={handleExportAdminCsv}
            className="px-4 py-2 bg-white text-[#0a0908] hover:bg-[#f2f0ec] rounded-full text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" /> Export System CSV
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="glass-surface p-2 rounded-2xl flex flex-wrap gap-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#0a0908] text-white shadow-sm'
                  : 'text-[#0d0c0b]/70 hover:text-[#0a0908] hover:bg-white/60'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ================= 1. PLATFORM OVERVIEW & SERVICE HEALTH ================= */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Live Service Health Strip */}
          <div className="glass-surface p-4 rounded-2xl border border-black/10 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex flex-wrap items-center gap-5">
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Parser Kernel</span>
                <span className="font-semibold text-emerald-700">{health.webIfcReady ? 'web-ifc Ready' : 'Degraded'}</span>
              </div>
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Storage Volume</span>
                <span className={`font-semibold ${health.storageDirOk ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {health.storageDirOk ? 'Mounted & Writable' : 'Unavailable'}
                </span>
              </div>
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Queue Depth</span>
                <span className="font-semibold font-mono tabular-nums text-[#0a0908]">{health.queueDepth ?? 0} Active</span>
              </div>
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Failed Jobs</span>
                <span className={`font-semibold font-mono tabular-nums ${(health.failedJobs ?? 0) > 0 ? 'text-rose-700' : 'text-[#0a0908]'}`}>
                  {health.failedJobs ?? 0}
                </span>
              </div>
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Process Uptime</span>
                <span className="font-semibold font-mono tabular-nums text-[#0a0908]">{formatUptime(health.uptimeSeconds ?? 0)}</span>
              </div>
              <div>
                <span className="text-[#0d0c0b]/55 block text-[11px]">Catalog DB</span>
                <span className="font-semibold font-mono tabular-nums text-[#0a0908]">{health.dbFormatted || '0 B'}</span>
              </div>
            </div>
            <div className="text-[11px] text-[#0d0c0b]/55 tabular-nums">
              Refreshed {health.refreshedAt ? new Date(health.refreshedAt).toLocaleTimeString() : 'now'}
            </div>
          </div>

          {/* 8 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'Organizations & Tenants',
                value: kpis.totalTenants ?? 0,
                sub: `${kpis.activeTenants ?? 0} Active · ${kpis.trialTenants ?? 0} Trial · ${kpis.suspendedTenants ?? 0} Susp.`,
                icon: Building2,
              },
              {
                label: 'Global Accounts',
                value: kpis.totalUsers ?? 0,
                sub: `${kpis.adminCount ?? 1} Admin · ${kpis.suspendedUsers ?? 0} Suspended`,
                icon: Users,
              },
              {
                label: 'Projects & IFC Models',
                value: kpis.totalProjects ?? 0,
                sub: `${kpis.totalModels ?? 0} Models · ${kpis.totalElements ?? 0} Elements`,
                icon: FolderKanban,
              },
              {
                label: 'Durable Jobs & Queue',
                value: kpis.totalJobs ?? 0,
                sub: `${kpis.queueDepth ?? 0} Queued · ${kpis.failedJobs ?? 0} Failed`,
                icon: Cpu,
              },
              {
                label: 'Object Storage Used',
                value: kpis.totalStorageFormatted || '0 B',
                sub: `${kpis.completedModels ?? 0} Verified IFC Payloads`,
                icon: HardDrive,
              },
              {
                label: 'Detected Clashes',
                value: kpis.totalClashes ?? 0,
                sub: `${kpis.criticalClashes ?? 0} Critical/High · ${kpis.openClashes ?? 0} Open`,
                icon: ShieldAlert,
              },
              {
                label: 'Coordination Issues',
                value: kpis.totalIssues ?? 0,
                sub: `${kpis.openIssues ?? 0} Open · ${kpis.resolvedIssues ?? 0} Resolved`,
                icon: Wrench,
              },
              {
                label: 'Security Audit Events',
                value: kpis.totalAuditEvents ?? 0,
                sub: `${kpis.highRiskAuditEvents ?? 0} High-Risk · ${kpis.totalReports ?? 0} PDF Reports`,
                icon: ShieldCheck,
              },
            ].map((card, i) => {
              const Icon = card.icon;
              return (
                <div key={i} className="glass-surface p-5 rounded-2xl border border-black/8 flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#0d0c0b]/60">{card.label}</p>
                    <h4 className="text-2xl font-bold text-[#0a0908] mt-1 tabular-nums">{card.value}</h4>
                    <p className="text-[11px] text-[#0d0c0b]/55 mt-1 tabular-nums">{card.sub}</p>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-[#0a0908]/6 text-[#0a0908] flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-surface p-6 rounded-2xl border border-black/8">
              <h4 className="font-bold text-sm text-[#0a0908] mb-1">System-Wide Clash Severity</h4>
              <p className="text-xs text-[#0d0c0b]/55 mb-4">Aggregated across all tenant coordination models</p>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={adminData?.charts?.severityDistribution || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,12,11,0.1)" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                      {(adminData?.charts?.severityDistribution || []).map((entry: any, i: number) => (
                        <Cell key={i} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="glass-surface p-6 rounded-2xl border border-black/8 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="font-bold text-sm text-[#0a0908]">Recent Security Audit & Platform Events</h4>
                  <p className="text-xs text-[#0d0c0b]/55">Immutable trail with actor, correlation ID, and reason</p>
                </div>
                <button
                  onClick={() => setActiveTab('logs')}
                  className="text-xs font-semibold text-[#0a0908] hover:underline cursor-pointer"
                >
                  View All
                </button>
              </div>
              <div className="divide-y divide-black/[0.06] max-h-56 overflow-y-auto pr-1">
                {(adminData?.auditEvents || []).length === 0 ? (
                  <p className="text-xs text-[#0d0c0b]/55 py-6 text-center">
                    No high-privilege audit events recorded yet. Administrative actions will appear here.
                  </p>
                ) : (
                  (adminData?.auditEvents || []).slice(0, 8).map((ev: any) => (
                    <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#0a0908] truncate">
                          {ev.action} · {ev.targetLabel}
                        </p>
                        <p className="text-[11px] text-[#0d0c0b]/60 truncate">
                          {ev.actorName} · {ev.reason}
                        </p>
                      </div>
                      <span className={`text-[11px] font-semibold shrink-0 tabular-nums ${ev.severity === 'high' ? 'text-rose-700' : 'text-[#0d0c0b]/60'}`}>
                        {ev.severity === 'high' ? 'High Risk' : 'Info'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= 2. TENANTS & ORGANIZATIONS ================= */}
      {activeTab === 'tenants' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={tenantSearch}
                  onChange={(e) => setTenantSearch(e.target.value)}
                  placeholder="Search tenants by name, slug, or plan..."
                  className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
                />
              </div>
              <select
                value={tenantStatusFilter}
                onChange={(e) => setTenantStatusFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Trial">Trial</option>
                <option value="Suspended">Suspended</option>
                <option value="Closed">Closed</option>
              </select>
            </div>
            <button
              onClick={() => setShowCreateTenant(!showCreateTenant)}
              className="px-4 py-2 bg-[#0a0908] hover:bg-black text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> {showCreateTenant ? 'Close Form' : 'Create Organization'}
            </button>
          </div>

          {showCreateTenant && (
            <form onSubmit={handleCreateTenant} className="glass-surface p-5 rounded-2xl grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs">
              <div className="md:col-span-2">
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Organization Name</label>
                <input
                  type="text"
                  required
                  value={newTenantForm.name}
                  onChange={(e) => setNewTenantForm({ ...newTenantForm, name: e.target.value })}
                  placeholder="Apex MEP Consultants"
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Slug (optional)</label>
                <input
                  type="text"
                  value={newTenantForm.slug}
                  onChange={(e) => setNewTenantForm({ ...newTenantForm, slug: e.target.value })}
                  placeholder="apex-mep"
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none font-mono"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Plan</label>
                <select
                  value={newTenantForm.planId}
                  onChange={(e) => setNewTenantForm({ ...newTenantForm, planId: e.target.value })}
                  className="w-full glass-input px-3 py-2 rounded-xl font-semibold outline-none"
                >
                  {plansList.map((p: any) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Initial State</label>
                <select
                  value={newTenantForm.status}
                  onChange={(e) => setNewTenantForm({ ...newTenantForm, status: e.target.value })}
                  className="w-full glass-input px-3 py-2 rounded-xl font-semibold outline-none"
                >
                  <option value="Active">Active</option>
                  <option value="Trial">Trial</option>
                </select>
              </div>
              <button type="submit" className="py-2.5 px-4 bg-[#0a0908] text-white rounded-xl font-semibold cursor-pointer whitespace-nowrap">
                Provision Tenant
              </button>
            </form>
          )}

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredTenants.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No organizations match the selected filters.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Organization</th>
                    <th className="p-4">Plan Entitlement</th>
                    <th className="p-4">Quota Utilization</th>
                    <th className="p-4">Legal Hold</th>
                    <th className="p-4">Lifecycle Status</th>
                    <th className="p-4 text-right">Governance Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredTenants.map((t: any) => {
                    const maxProj = t.quotas?.maxProjects || 50;
                    const projPct = Math.min(100, Math.round(((t.projectCount || 0) / maxProj) * 100));
                    const maxStorageBytes = (t.quotas?.maxStorageMb || 5120) * 1024 * 1024;
                    const storagePct = Math.min(100, Math.round(((t.storageBytes || 0) / maxStorageBytes) * 100));
                    return (
                      <tr key={t.id} className="hover:bg-white/50 transition">
                        <td className="p-4">
                          <p className="font-bold text-[#0a0908]">{t.name}</p>
                          <p className="text-[11px] font-mono text-[#0d0c0b]/55">
                            {t.slug} · {t.billingContactEmail}
                          </p>
                        </td>
                        <td className="p-4">
                          <select
                            disabled={t.status === 'Closed'}
                            value={t.planId}
                            onChange={(e) => handleUpdateTenant(t, { planId: e.target.value })}
                            className="glass-input px-2.5 py-1.5 rounded-lg font-semibold outline-none disabled:opacity-50"
                          >
                            {plansList.map((p: any) => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-4 min-w-[200px]">
                          <div className="space-y-1.5 tabular-nums">
                            <div className="flex justify-between text-[11px] text-[#0d0c0b]/70">
                              <span>{t.memberCount} Members · {t.projectCount}/{maxProj} Projects</span>
                              <span>{projPct}%</span>
                            </div>
                            <div className="h-1.5 w-full bg-black/8 rounded-full overflow-hidden">
                              <div className="h-full bg-[#0a0908]" style={{ width: `${projPct}%` }} />
                            </div>
                            <div className="flex justify-between text-[11px] text-[#0d0c0b]/60">
                              <span>{t.storageFormatted} / {t.quotas?.maxStorageMb || 0} MB</span>
                              <span>{t.monthlyJobsCount} Jobs/mo ({storagePct}%)</span>
                            </div>
                          </div>
                        </td>
                        <td className="p-4">
                          <button
                            onClick={() =>
                              handleUpdateTenant(
                                t,
                                { legalHold: !t.legalHold },
                                true,
                                `${!t.legalHold ? 'Enable' : 'Release'} Legal Hold — ${t.name}`
                              )
                            }
                            className={`px-3 py-1 rounded-lg font-semibold border text-[11px] cursor-pointer whitespace-nowrap ${
                              t.legalHold
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-white/60 border-black/10 text-[#0d0c0b]/65 hover:text-[#0a0908]'
                            }`}
                          >
                            {t.legalHold ? 'Hold Active' : 'No Hold'}
                          </button>
                        </td>
                        <td className="p-4">
                          <span className={`font-bold ${statusTextColor(t.status)}`}>{t.status}</span>
                          {t.suspendedReason && (
                            <p className="text-[10px] text-rose-700/80 max-w-[160px] truncate" title={t.suspendedReason}>
                              {t.suspendedReason}
                            </p>
                          )}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-2">
                            {t.status !== 'Suspended' && t.status !== 'Closed' && (
                              <button
                                onClick={() =>
                                  handleUpdateTenant(t, { status: 'Suspended' }, true, `Suspend Organization — ${t.name}`)
                                }
                                className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-50 font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Suspend
                              </button>
                            )}
                            {t.status === 'Suspended' && (
                              <button
                                onClick={() =>
                                  handleUpdateTenant(t, { status: 'Active' }, true, `Reactivate Organization — ${t.name}`)
                                }
                                className="px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Reactivate
                              </button>
                            )}
                            {t.status !== 'Closed' && (
                              <button
                                onClick={() =>
                                  handleUpdateTenant(t, { status: 'Closed' }, true, `Controlled Closure — ${t.name}`)
                                }
                                className="px-3 py-1.5 rounded-lg text-rose-700 hover:bg-rose-50 font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Close
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 3. PLANS, ENTITLEMENTS & QUOTAS ================= */}
      {activeTab === 'plans' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="font-bold text-sm text-[#0a0908]">Subscription Plans & Enforced Platform Quotas</h4>
              <p className="text-xs text-[#0d0c0b]/60">
                Changes immediately govern project creation, member invites, upload sizes, storage caps, and monthly job limits.
              </p>
            </div>
            <button
              onClick={() => setShowCreatePlan(!showCreatePlan)}
              className="px-4 py-2 bg-[#0a0908] hover:bg-black text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> {showCreatePlan ? 'Close Form' : 'New Plan Tier'}
            </button>
          </div>

          {showCreatePlan && (
            <form onSubmit={handleCreatePlan} className="glass-surface p-5 rounded-2xl grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="col-span-2">
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Plan Name</label>
                <input
                  type="text"
                  required
                  value={newPlanForm.name}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, name: e.target.value })}
                  placeholder="Enterprise Regional Tier"
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Max Members</label>
                <input
                  type="number"
                  min={1}
                  value={newPlanForm.maxMembers}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, maxMembers: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Max Projects</label>
                <input
                  type="number"
                  min={1}
                  value={newPlanForm.maxProjects}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, maxProjects: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Max File Size (MB)</label>
                <input
                  type="number"
                  min={5}
                  value={newPlanForm.maxFileSizeMb}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, maxFileSizeMb: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Max Storage (MB)</label>
                <input
                  type="number"
                  min={50}
                  value={newPlanForm.maxStorageMb}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, maxStorageMb: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Monthly Jobs Limit</label>
                <input
                  type="number"
                  min={1}
                  value={newPlanForm.monthlyProcessingLimit}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, monthlyProcessingLimit: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Retention (Days)</label>
                <input
                  type="number"
                  min={7}
                  value={newPlanForm.retentionDays}
                  onChange={(e) => setNewPlanForm({ ...newPlanForm, retentionDays: Number(e.target.value) })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none tabular-nums"
                />
              </div>
              <div className="col-span-2 md:col-span-4 flex justify-end pt-1">
                <button type="submit" className="px-5 py-2.5 bg-[#0a0908] text-white rounded-full font-semibold cursor-pointer">
                  Create Plan Tier
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {plansList.map((plan: any) => {
              const draft = planDrafts[plan.id] || plan;
              const assignedCount = tenantsList.filter((t: any) => t.planId === plan.id).length;
              return (
                <div key={plan.id} className="glass-surface p-6 rounded-2xl border border-black/10 space-y-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h5 className="font-bold text-base text-[#0a0908]">{plan.name}</h5>
                      <p className="text-[11px] text-[#0d0c0b]/55 font-mono tabular-nums">
                        {plan.id} · {assignedCount} {assignedCount === 1 ? 'tenant' : 'tenants'}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 tabular-nums">
                    {[
                      ['maxMembers', 'Max Members'],
                      ['maxProjects', 'Max Projects'],
                      ['maxFileSizeMb', 'Max File (MB)'],
                      ['maxStorageMb', 'Storage Cap (MB)'],
                      ['maxConcurrentJobs', 'Concurrent Jobs'],
                      ['monthlyProcessingLimit', 'Monthly Jobs'],
                      ['retentionDays', 'Retention (Days)'],
                    ].map(([field, label]) => (
                      <div key={field}>
                        <label className="text-[11px] font-semibold text-[#0d0c0b]/65 block mb-1">{label}</label>
                        <input
                          type="number"
                          value={draft[field] ?? 0}
                          onChange={(e) =>
                            setPlanDrafts((prev) => ({
                              ...prev,
                              [plan.id]: { ...draft, [field]: Number(e.target.value) || 0 },
                            }))
                          }
                          className="w-full glass-input px-2.5 py-1.5 rounded-lg outline-none font-mono"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={() => handleSavePlan(plan.id)}
                    className="w-full py-2.5 bg-[#0a0908] hover:bg-black text-white rounded-xl font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Save Quota Entitlements
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= 4. GLOBAL USERS & SESSIONS ================= */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search users by name, email, or tenant..."
                  className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
                />
              </div>
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All Roles</option>
                <option value="Admin">Admin</option>
                <option value="BIM Coordinator">BIM Coordinator</option>
                <option value="BIM Engineer">BIM Engineer</option>
              </select>
              <select
                value={userStatusFilter}
                onChange={(e) => setUserStatusFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All States</option>
                <option value="Active">Active</option>
                <option value="Suspended">Suspended</option>
              </select>
            </div>
            <button
              onClick={() => setShowCreateUser(!showCreateUser)}
              className="px-4 py-2 bg-[#0a0908] hover:bg-black text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" /> {showCreateUser ? 'Close Form' : 'Add User'}
            </button>
          </div>

          {showCreateUser && (
            <form onSubmit={handleCreateUser} className="glass-surface p-5 rounded-2xl grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs">
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newUserForm.name}
                  onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                  placeholder="Jordan Taylor"
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={newUserForm.email}
                  onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                  placeholder="jordan@firm.com"
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Password (8+ chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newUserForm.password}
                  onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                  className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Organization</label>
                <select
                  value={newUserForm.tenantId}
                  onChange={(e) => setNewUserForm({ ...newUserForm, tenantId: e.target.value })}
                  className="w-full glass-input px-3 py-2 rounded-xl font-semibold outline-none"
                >
                  {tenantsList.map((t: any) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/70 block mb-1">Role</label>
                <select
                  value={newUserForm.role}
                  onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value })}
                  className="w-full glass-input px-3 py-2 rounded-xl font-semibold outline-none"
                >
                  <option value="BIM Engineer">BIM Engineer</option>
                  <option value="BIM Coordinator">BIM Coordinator</option>
                  <option value="Admin">Admin</option>
                </select>
              </div>
              <button type="submit" className="py-2.5 px-4 bg-[#0a0908] text-white rounded-xl font-semibold cursor-pointer">
                Create Account
              </button>
            </form>
          )}

          <div className="glass-surface rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                  <th className="p-4">User Identity</th>
                  <th className="p-4">Organization</th>
                  <th className="p-4">Role</th>
                  <th className="p-4">Status & MFA</th>
                  <th className="p-4">Usage & Last Sign-In</th>
                  <th className="p-4 text-right">Session & Account Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {filteredUsers.map((u: any) => (
                  <tr key={u.id} className="hover:bg-white/50 transition">
                    <td className="p-4">
                      <p className="font-bold text-[#0a0908]">
                        {u.name} {u.id === user.id && <span className="text-[11px] text-emerald-700 font-semibold">(You)</span>}
                      </p>
                      <p className="text-[11px] text-[#0d0c0b]/60">{u.email}</p>
                    </td>
                    <td className="p-4">
                      <select
                        value={u.tenantId || 'ten_default'}
                        onChange={(e) => handleUpdateUser(u.id, { tenantId: e.target.value })}
                        className="glass-input px-2.5 py-1.5 rounded-lg font-semibold outline-none max-w-[170px]"
                      >
                        {tenantsList.map((t: any) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-4">
                      <select
                        value={u.role}
                        onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                        className="glass-input px-2.5 py-1.5 rounded-lg font-semibold outline-none"
                      >
                        <option value="Admin">Admin</option>
                        <option value="BIM Coordinator">BIM Coordinator</option>
                        <option value="BIM Engineer">BIM Engineer</option>
                      </select>
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-2">
                        <select
                          value={u.status || 'Active'}
                          onChange={(e) => handleUpdateUser(u.id, { status: e.target.value })}
                          className={`px-2.5 py-1 rounded-lg font-bold outline-none ${
                            u.status === 'Suspended' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          <option value="Active">Active</option>
                          <option value="Suspended">Suspended</option>
                        </select>
                        <button
                          onClick={() => handleUpdateUser(u.id, { mfaEnabled: !u.mfaEnabled })}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                            u.mfaEnabled ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'border-black/10 text-[#0d0c0b]/55'
                          }`}
                        >
                          {u.mfaEnabled ? 'MFA On' : 'MFA Off'}
                        </button>
                      </div>
                    </td>
                    <td className="p-4 text-[#0d0c0b]/70 tabular-nums">
                      <p>{u.projectCount ?? 0} Proj · {u.modelCount ?? 0} Models</p>
                      <p className="text-[10px] text-[#0d0c0b]/50">
                        {u.lastLoginAt ? `Login ${new Date(u.lastLoginAt).toLocaleDateString()}` : `Joined ${new Date(u.createdAt).toLocaleDateString()}`}
                      </p>
                    </td>
                    <td className="p-4 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button
                          disabled={u.id === user.id}
                          onClick={() => handleRevokeSessions(u)}
                          className="px-2.5 py-1.5 rounded-lg border border-black/10 hover:bg-white disabled:opacity-30 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <LogOut className="w-3.5 h-3.5" /> Revoke
                        </button>
                        <button
                          disabled={u.id === user.id}
                          onClick={() => handleDeleteUser(u)}
                          className="px-2.5 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-30 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= 5. ALL PROJECTS ================= */}
      {activeTab === 'projects' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Search all projects, tenants, or owners..."
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>
            <select
              value={projectStatusFilter}
              onChange={(e) => setProjectStatusFilter(e.target.value)}
              className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
            >
              <option value="All">All Statuses</option>
              <option value="Active">Active</option>
              <option value="In Review">In Review</option>
              <option value="Completed">Completed</option>
              <option value="Archived">Archived</option>
            </select>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredProjects.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No projects found across organizations.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Project</th>
                    <th className="p-4">Organization & Owner</th>
                    <th className="p-4">Type</th>
                    <th className="p-4">Metrics</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredProjects.map((p: any) => (
                    <tr key={p.id} className="hover:bg-white/50 transition">
                      <td className="p-4">
                        <p className="font-bold text-[#0a0908]">{p.name}</p>
                        <p className="text-[11px] text-[#0d0c0b]/55">{p.location || 'No location'}</p>
                      </td>
                      <td className="p-4">
                        <p className="font-semibold text-[#0a0908]">{p.tenantName || 'Default Org'}</p>
                        <p className="text-[11px] text-[#0d0c0b]/55">{p.ownerName} · {p.ownerEmail}</p>
                      </td>
                      <td className="p-4">{p.buildingType}</td>
                      <td className="p-4 text-[#0d0c0b]/70 tabular-nums">
                        {p.modelCount} Models · {p.clashCount} Clashes · {p.openIssueCount} Open Issues
                      </td>
                      <td className="p-4">
                        <select
                          value={p.status}
                          onChange={(e) => handleUpdateProjectStatus(p.id, e.target.value)}
                          className="glass-input px-2.5 py-1 rounded-lg font-semibold outline-none"
                        >
                          <option value="Active">Active</option>
                          <option value="In Review">In Review</option>
                          <option value="Completed">Completed</option>
                          <option value="Archived">Archived</option>
                        </select>
                      </td>
                      <td className="p-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => onInspectProject(p.id)}
                            className="glass-subcard px-3 py-1.5 rounded-full font-semibold hover:bg-white text-[#0a0908] cursor-pointer whitespace-nowrap"
                          >
                            Inspect
                          </button>
                          <button
                            onClick={() => handleDeleteProject(p)}
                            className="px-3 py-1.5 rounded-full text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 6. IFC MODEL MONITORING ================= */}
      {activeTab === 'models' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Filter IFC models by filename, schema, tenant, or project..."
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold text-[#0d0c0b]/65 tabular-nums">
                Total IFC Storage: <span className="text-[#0a0908] font-bold">{kpis.totalStorageFormatted || '0 B'}</span>
              </span>
              <button
                onClick={() => setActiveTab('jobs')}
                className="px-3 py-1.5 rounded-full border border-black/15 hover:bg-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Open Job Ops Console
              </button>
            </div>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredModels.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No IFC models uploaded yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Model Filename</th>
                    <th className="p-4">Tenant / Project / Owner</th>
                    <th className="p-4">Schema</th>
                    <th className="p-4">Elements (Geom)</th>
                    <th className="p-4">Size</th>
                    <th className="p-4">Uploaded</th>
                    <th className="p-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredModels.map((m: any) => (
                    <tr key={m.id} className="hover:bg-white/50 transition">
                      <td className="p-4 font-bold text-[#0a0908]">{m.filename}</td>
                      <td className="p-4">
                        <p className="font-semibold text-[#0a0908]">{m.projectName}</p>
                        <p className="text-[11px] text-[#0d0c0b]/55">{m.tenantName || 'Default Org'} · {m.ownerName}</p>
                      </td>
                      <td className="p-4 font-mono">{m.schema}</td>
                      <td className="p-4 tabular-nums">{m.elementCount} ({m.elementsWithGeometry})</td>
                      <td className="p-4 tabular-nums">{m.fileSize}</td>
                      <td className="p-4 text-[#0d0c0b]/60 tabular-nums">{new Date(m.uploadedAt).toLocaleString()}</td>
                      <td className="p-4 text-right">
                        <button
                          onClick={() => handleDeleteModel(m)}
                          className="px-3 py-1.5 rounded-full text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 7. JOB OPERATIONS CONSOLE ================= */}
      {activeTab === 'jobs' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                placeholder="Search by Job ID, Correlation ID, tenant, project, or filename..."
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={jobTypeFilter}
                onChange={(e) => setJobTypeFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All Job Types</option>
                <option value="IFC_INGEST">IFC Ingestion</option>
                <option value="CLASH_RUN">Clash Detection Run</option>
              </select>
              <select
                value={jobStatusFilter}
                onChange={(e) => setJobStatusFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All States</option>
                <option value="Completed">Completed</option>
                <option value="Failed">Failed</option>
                <option value="Queued">Queued</option>
                <option value="Processing">Processing</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredJobs.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No processing jobs match the selected filters.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Job & Correlation ID</th>
                    <th className="p-4">Type & Target</th>
                    <th className="p-4">Tenant / Project</th>
                    <th className="p-4">Attempts & Duration</th>
                    <th className="p-4">State & Diagnostics</th>
                    <th className="p-4 text-right">Operations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredJobs.map((job: any) => {
                    const canRetry = job.status === 'Failed' || job.status === 'Cancelled';
                    const canCancel = job.status === 'Queued' || job.status === 'Processing';
                    return (
                      <tr key={job.id} className="hover:bg-white/50 transition">
                        <td className="p-4">
                          <p className="font-mono font-bold text-[#0a0908]">{job.id}</p>
                          <p className="text-[10px] font-mono text-[#0d0c0b]/55">{job.correlationId || '—'}</p>
                        </td>
                        <td className="p-4">
                          <p className="font-semibold text-[#0a0908]">{job.jobType || 'IFC_INGEST'}</p>
                          <p className="text-[11px] text-[#0d0c0b]/65">{job.filename}</p>
                        </td>
                        <td className="p-4">
                          <p className="font-semibold text-[#0a0908]">{job.tenantName || 'Default Org'}</p>
                          <p className="text-[11px] text-[#0d0c0b]/55">{job.projectName} · {job.ownerName}</p>
                        </td>
                        <td className="p-4 tabular-nums">
                          <p className="font-semibold">{job.attempts ?? 1} attempt{(job.attempts ?? 1) === 1 ? '' : 's'}</p>
                          <p className="text-[11px] text-[#0d0c0b]/55 font-mono">
                            {typeof job.durationMs === 'number' ? `${job.durationMs} ms` : '—'} · {new Date(job.completedAt || job.createdAt).toLocaleString()}
                          </p>
                        </td>
                        <td className="p-4 max-w-[240px]">
                          <p className={`font-bold ${statusTextColor(job.status)}`}>
                            {job.status} ({job.stage})
                          </p>
                          {job.errorMessage && (
                            <p className="text-[11px] text-rose-700 mt-0.5 break-words">{job.errorMessage}</p>
                          )}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-2">
                            {canRetry && (
                              <button
                                onClick={() => handleRetryJob(job)}
                                className="px-3 py-1.5 rounded-lg bg-[#0a0908] text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5" /> Retry
                              </button>
                            )}
                            {canCancel && (
                              <button
                                onClick={() => handleCancelJob(job)}
                                className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Ban className="w-3.5 h-3.5" /> Cancel
                              </button>
                            )}
                            {!canRetry && !canCancel && (
                              <span className="text-[11px] text-[#0d0c0b]/45">Terminal</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 8. STORAGE & RETENTION ADMINISTRATION ================= */}
      {activeTab === 'storage' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-surface p-6 rounded-2xl border border-black/10 space-y-4">
              <div>
                <h4 className="font-bold text-sm text-[#0a0908]">Object Storage by Artifact Category</h4>
                <p className="text-xs text-[#0d0c0b]/55">
                  Source IFC files, derived geometry, exported reports, and security audit trails maintain distinct retention windows.
                </p>
              </div>
              <div className="divide-y divide-black/[0.06] text-xs">
                {(adminData?.storageBreakdown?.byCategory || []).map((row: any) => (
                  <div key={row.category} className="py-3 flex items-center justify-between gap-4 tabular-nums">
                    <div>
                      <p className="font-bold text-[#0a0908]">{row.category}</p>
                      <p className="text-[11px] text-[#0d0c0b]/55">{row.count} records · {row.retentionDays}-day policy</p>
                    </div>
                    <span className="font-mono font-bold text-[#0a0908]">{row.formatted}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="glass-surface p-6 rounded-2xl border border-black/10 space-y-4 text-xs">
              <div>
                <h4 className="font-bold text-sm text-[#0a0908]">Controlled Retention Cleanup & Legal Hold Guard</h4>
                <p className="text-xs text-[#0d0c0b]/55 mt-0.5">
                  Always run a dry-run preview before purging expired objects. Organizations under Legal Hold are strictly exempt.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={cleanupCategory}
                  onChange={(e) => setCleanupCategory(e.target.value as any)}
                  className="glass-input px-3 py-2 rounded-xl font-semibold outline-none"
                >
                  <option value="all">All Eligible Categories</option>
                  <option value="models">Expired Source IFC Models</option>
                  <option value="reports">Expired PDF Reports</option>
                  <option value="logs">Expired Workspace Activity Logs</option>
                </select>
                <button
                  onClick={handleDryRunCleanup}
                  disabled={cleanupBusy}
                  className="px-4 py-2 border border-black/15 bg-white/80 hover:bg-white text-[#0a0908] rounded-full font-semibold cursor-pointer whitespace-nowrap"
                >
                  {cleanupBusy ? 'Scanning...' : 'Run Dry-Run Preview'}
                </button>
                <button
                  onClick={handleExecuteCleanup}
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-full font-semibold cursor-pointer whitespace-nowrap"
                >
                  Execute Cleanup
                </button>
              </div>

              {cleanupPreview && (
                <div className="p-4 rounded-xl bg-white/70 border border-black/10 space-y-1.5 tabular-nums">
                  <p className="font-bold text-[#0a0908]">
                    {cleanupPreview.dryRun ? 'Dry-Run Simulation Result' : 'Executed Cleanup Result'} ({cleanupPreview.category})
                  </p>
                  <p className="text-[#0d0c0b]/75">
                    Expired Models: <strong>{cleanupPreview.expiredModels}</strong> · Expired Reports: <strong>{cleanupPreview.expiredReports}</strong> · Expired Logs: <strong>{cleanupPreview.expiredLogs}</strong>
                  </p>
                  <p className="text-[#0d0c0b]/75">
                    Protected by Legal Hold: <strong>{cleanupPreview.heldByLegalHoldCount}</strong> · Space Reclaimable: <strong>{cleanupPreview.reclaimableFormatted}</strong>
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                  <th className="p-4">Organization</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Legal Hold</th>
                  <th className="p-4">Models</th>
                  <th className="p-4">Storage Used / Quota</th>
                  <th className="p-4">Retention Policy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] tabular-nums">
                {(adminData?.storageBreakdown?.byTenant || []).map((row: any) => (
                  <tr key={row.tenantId} className="hover:bg-white/50 transition">
                    <td className="p-4 font-bold text-[#0a0908]">{row.tenantName}</td>
                    <td className={`p-4 font-semibold ${statusTextColor(row.status)}`}>{row.status}</td>
                    <td className="p-4 font-semibold">{row.legalHold ? 'Active (Protected)' : 'None'}</td>
                    <td className="p-4">{row.modelCount}</td>
                    <td className="p-4 font-mono">{row.storageFormatted} / {row.maxStorageMb} MB</td>
                    <td className="p-4">{row.retentionDays} days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= 9. CLASH MONITORING ================= */}
      {activeTab === 'clashes' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center">
            <select
              value={clashSeverityFilter}
              onChange={(e) => setClashSeverityFilter(e.target.value)}
              className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
            >
              <option value="All">All Severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <select
              value={clashStatusFilter}
              onChange={(e) => setClashStatusFilter(e.target.value)}
              className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
            >
              <option value="All">All Statuses</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
              <option value="Ignored">Ignored</option>
            </select>
            <span className="text-xs text-[#0d0c0b]/60 ml-auto tabular-nums">
              Showing {filteredClashes.length} system-wide clash candidates
            </span>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredClashes.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No clashes match the selected filters.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">ID & Project</th>
                    <th className="p-4">Conflicting Elements</th>
                    <th className="p-4">Location</th>
                    <th className="p-4">Severity</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right">3D View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredClashes.map((c: any) => (
                    <tr key={c.id} className="hover:bg-white/50 transition">
                      <td className="p-4">
                        <p className="font-mono font-bold text-[#0a0908]">{c.id}</p>
                        <p className="text-[11px] text-[#0d0c0b]/55">{c.projectName}</p>
                      </td>
                      <td className="p-4">
                        <p className="font-semibold text-[#0a0908]">{c.elementAName} ↔ {c.elementBName}</p>
                        <p className="text-[10px] text-[#0d0c0b]/55">{c.pairType}</p>
                      </td>
                      <td className="p-4 text-[#0d0c0b]/70">{c.location}</td>
                      <td className="p-4">
                        <select
                          value={c.severity}
                          onChange={(e) => handleUpdateClash(c.id, { severity: e.target.value })}
                          className="glass-input px-2.5 py-1 rounded-lg font-semibold outline-none"
                        >
                          <option value="Critical">Critical</option>
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </td>
                      <td className="p-4">
                        <select
                          value={c.status}
                          onChange={(e) => handleUpdateClash(c.id, { status: e.target.value })}
                          className="glass-input px-2.5 py-1 rounded-lg font-semibold outline-none"
                        >
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                          <option value="Ignored">Ignored</option>
                        </select>
                      </td>
                      <td className="p-4 text-right">
                        <button
                          onClick={() => onViewClashIn3D(c.projectId, c)}
                          className="glass-subcard px-3 py-1.5 rounded-full font-semibold hover:bg-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" /> Inspect 3D
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 10. ISSUE MONITORING ================= */}
      {activeTab === 'issues' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex items-center justify-between">
            <select
              value={issueStatusFilter}
              onChange={(e) => setIssueStatusFilter(e.target.value)}
              className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
            >
              <option value="All">All Issue Statuses</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
            </select>
            <span className="text-xs text-[#0d0c0b]/60 tabular-nums">{filteredIssues.length} Issues across all projects</span>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredIssues.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No coordination issues recorded yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Issue</th>
                    <th className="p-4">Project</th>
                    <th className="p-4">Assignee</th>
                    <th className="p-4">Priority</th>
                    <th className="p-4">Status</th>
                    <th className="p-4">Comments</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredIssues.map((iss: any) => (
                    <tr key={iss.id} className="hover:bg-white/50 transition">
                      <td className="p-4">
                        <p className="font-bold text-[#0a0908]">{iss.title}</p>
                        <p className="text-[10px] font-mono text-[#0d0c0b]/55">{iss.id}</p>
                      </td>
                      <td className="p-4">{iss.projectName}</td>
                      <td className="p-4 font-medium">{iss.assignee}</td>
                      <td className="p-4">
                        <select
                          value={iss.priority}
                          onChange={(e) => handleUpdateIssue(iss.id, { priority: e.target.value })}
                          className="glass-input px-2.5 py-1 rounded-lg font-semibold outline-none"
                        >
                          <option value="Critical">Critical</option>
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </td>
                      <td className="p-4">
                        <select
                          value={iss.status}
                          onChange={(e) => handleUpdateIssue(iss.id, { status: e.target.value })}
                          className="glass-input px-2.5 py-1 rounded-lg font-semibold outline-none"
                        >
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                        </select>
                      </td>
                      <td className="p-4 tabular-nums">{iss.commentCount ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 11. REPORTS & ANALYTICS ================= */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-surface p-6 rounded-2xl">
              <h4 className="font-bold text-sm text-[#0a0908] mb-1">Project Status Breakdown</h4>
              <p className="text-xs text-[#0d0c0b]/55 mb-4">Lifecycle state across all workspace projects</p>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={adminData?.charts?.projectStatusOverview || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,12,11,0.1)" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                      {(adminData?.charts?.projectStatusOverview || []).map((entry: any, i: number) => (
                        <Cell key={i} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="glass-surface p-6 rounded-2xl">
              <h4 className="font-bold text-sm text-[#0a0908] mb-1">Clashes vs Issues per Project</h4>
              <p className="text-xs text-[#0d0c0b]/55 mb-4">Coordination density by project</p>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={adminData?.charts?.projectClashBreakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,12,11,0.1)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="clashes" fill="#E64B5B" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="issues" fill="#0a0908" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="glass-surface p-6 rounded-2xl space-y-3">
            <h4 className="font-bold text-sm text-[#0a0908]">System-Wide Exported PDF Report Log ({(adminData?.reports || []).length})</h4>
            {(adminData?.reports || []).length === 0 ? (
              <p className="text-xs text-[#0d0c0b]/55">No PDF coordination reports have been exported yet.</p>
            ) : (
              <div className="divide-y divide-black/[0.06]">
                {(adminData?.reports || []).map((rep: any) => (
                  <div key={rep.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-[#0a0908]">{rep.filename}</p>
                      <p className="text-[11px] text-[#0d0c0b]/60 tabular-nums">
                        Project: {rep.projectName} · By {rep.generatedBy} · {rep.totalClashes} Clashes · {new Date(rep.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-emerald-700">Verified PDF</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= 12. IMMUTABLE AUDIT LOG & ACTIVITY STREAM ================= */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
            <div className="flex items-center gap-1 p-1 bg-black/5 rounded-xl">
              <button
                onClick={() => setLogMode('audit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  logMode === 'audit' ? 'bg-white text-[#0a0908] shadow-sm' : 'text-[#0d0c0b]/65'
                }`}
              >
                Security Audit Trail ({(adminData?.auditEvents || []).length})
              </button>
              <button
                onClick={() => setLogMode('activity')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  logMode === 'activity' ? 'bg-white text-[#0a0908] shadow-sm' : 'text-[#0d0c0b]/65'
                }`}
              >
                Workspace Activity ({(adminData?.activityLogs || []).length})
              </button>
            </div>

            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder={logMode === 'audit' ? 'Search action, actor, reason, or correlation ID...' : 'Search activity logs...'}
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>

            {logMode === 'audit' ? (
              <div className="flex items-center gap-2">
                <select
                  value={auditSeverityFilter}
                  onChange={(e) => setAuditSeverityFilter(e.target.value)}
                  className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
                >
                  <option value="All">All Severities</option>
                  <option value="high">High Risk Only</option>
                  <option value="info">Informational</option>
                </select>
                <button
                  onClick={() => handleExportAuditLog('csv')}
                  className="px-3 py-2 border border-black/15 bg-white/75 hover:bg-white rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Export CSV
                </button>
                <button
                  onClick={() => handleExportAuditLog('json')}
                  className="px-3 py-2 bg-[#0a0908] text-white rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Export JSON
                </button>
              </div>
            ) : (
              <select
                value={logTypeFilter}
                onChange={(e) => setLogTypeFilter(e.target.value)}
                className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="All">All Event Types</option>
                <option value="admin">Admin</option>
                <option value="auth">Auth</option>
                <option value="project">Project</option>
                <option value="model">Model</option>
                <option value="clash">Clash</option>
                <option value="issue">Issue</option>
                <option value="report">Report</option>
              </select>
            )}
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {logMode === 'audit' ? (
              filteredAuditEvents.length === 0 ? (
                <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No security audit events recorded for the selected filters.</p>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                      <th className="p-4">Timestamp & Correlation ID</th>
                      <th className="p-4">Severity</th>
                      <th className="p-4">Action</th>
                      <th className="p-4">Actor</th>
                      <th className="p-4">Target</th>
                      <th className="p-4">Audit Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06]">
                    {filteredAuditEvents.map((ev: any) => (
                      <tr key={ev.id} className="hover:bg-white/50 transition">
                        <td className="p-4 whitespace-nowrap tabular-nums">
                          <p className="text-[#0a0908] font-medium">{new Date(ev.timestamp).toLocaleString()}</p>
                          <p className="text-[10px] font-mono text-[#0d0c0b]/50">{ev.correlationId}</p>
                        </td>
                        <td className="p-4 font-bold">
                          <span className={ev.severity === 'high' ? 'text-rose-700' : 'text-[#0d0c0b]/65'}>
                            {ev.severity === 'high' ? 'High Risk' : 'Info'}
                          </span>
                        </td>
                        <td className="p-4 font-mono font-semibold text-[#0a0908]">{ev.action}</td>
                        <td className="p-4">
                          <p className="font-semibold text-[#0a0908]">{ev.actorName}</p>
                          <p className="text-[10px] text-[#0d0c0b]/50">{ev.actorEmail}</p>
                        </td>
                        <td className="p-4">
                          <p className="font-semibold text-[#0a0908]">{ev.targetLabel}</p>
                          <p className="text-[10px] text-[#0d0c0b]/50">{ev.targetType} · {ev.targetId}</p>
                        </td>
                        <td className="p-4 text-[#0a0908] max-w-xs">{ev.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : filteredActivityLogs.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No matching activity logs.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                    <th className="p-4">Timestamp</th>
                    <th className="p-4">Category</th>
                    <th className="p-4">Actor</th>
                    <th className="p-4">Event Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredActivityLogs.map((act: any) => (
                    <tr key={act.id} className="hover:bg-white/50 transition">
                      <td className="p-4 text-[#0d0c0b]/60 whitespace-nowrap tabular-nums">{new Date(act.timestamp).toLocaleString()}</td>
                      <td className="p-4 font-semibold uppercase text-[11px] text-[#0a0908]">{act.type}</td>
                      <td className="p-4">
                        <p className="font-semibold text-[#0a0908]">{act.actorName}</p>
                        <p className="text-[10px] text-[#0d0c0b]/50">{act.actorEmail}</p>
                      </td>
                      <td className="p-4 text-[#0a0908]">{act.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 13. ROLES & PERMISSIONS ================= */}
      {activeTab === 'permissions' && (
        <div className="glass-surface p-6 rounded-2xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h4 className="font-bold text-base text-[#0a0908]">Role-Based Access Control Matrix</h4>
              <p className="text-xs text-[#0d0c0b]/60">
                Server-enforced permission matrix persisted in the database. Core Admin governance permissions remain locked.
              </p>
            </div>
            <button
              onClick={handleSavePermissions}
              disabled={savingPerms}
              className="px-5 py-2.5 bg-[#0a0908] hover:bg-black disabled:opacity-50 text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" /> {savingPerms ? 'Saving...' : 'Save Permissions'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60">
                  <th className="p-3.5">Capability</th>
                  <th className="p-3.5 text-center">Admin</th>
                  <th className="p-3.5 text-center">BIM Coordinator</th>
                  <th className="p-3.5 text-center">BIM Engineer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {PERMISSION_LABELS.map((perm) => (
                  <tr key={perm.key} className="hover:bg-white/40 transition">
                    <td className="p-3.5">
                      <p className="font-bold text-[#0a0908]">{perm.label}</p>
                      <p className="text-[11px] text-[#0d0c0b]/55">{perm.desc}</p>
                    </td>
                    {(['Admin', 'BIM Coordinator', 'BIM Engineer'] as const).map((roleName) => {
                      const locked =
                        roleName === 'Admin' &&
                        ['admin.dashboard', 'users.manage', 'settings.manage'].includes(perm.key);
                      const checked = Boolean(draftPermissions?.[roleName]?.[perm.key]);
                      return (
                        <td key={roleName} className="p-3.5 text-center">
                          <input
                            type="checkbox"
                            disabled={locked}
                            checked={checked}
                            onChange={(e) => {
                              setDraftPermissions((prev) => ({
                                ...prev,
                                [roleName]: {
                                  ...(prev[roleName] || {}),
                                  [perm.key]: e.target.checked,
                                },
                              }));
                            }}
                            className="w-4 h-4 accent-[#0a0908] cursor-pointer disabled:opacity-50"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= 14. SYSTEM & RETENTION SETTINGS ================= */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="glass-surface p-7 rounded-2xl max-w-3xl space-y-6 text-xs">
          <div>
            <h4 className="font-bold text-base text-[#0a0908]">Platform System, Security & Retention Policies</h4>
            <p className="text-xs text-[#0d0c0b]/60 mt-0.5">
              Applies across server validation, IFC upload caps, privileged MFA policy, and category retention schedules.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 tabular-nums">
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Default Clash Tolerance (mm)</label>
              <input
                type="number"
                min={0}
                max={500}
                value={draftSettings.defaultToleranceMm}
                onChange={(e) => setDraftSettings({ ...draftSettings, defaultToleranceMm: Number(e.target.value) || 0 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Global Max Upload Size (MB)</label>
              <input
                type="number"
                min={5}
                max={250}
                value={draftSettings.maxUploadSizeMb}
                onChange={(e) => setDraftSettings({ ...draftSettings, maxUploadSizeMb: Number(e.target.value) || 50 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Activity Log Buffer Limit</label>
              <input
                type="number"
                min={50}
                max={1000}
                value={draftSettings.logRetentionLimit}
                onChange={(e) => setDraftSettings({ ...draftSettings, logRetentionLimit: Number(e.target.value) || 300 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Source IFC Retention (Days)</label>
              <input
                type="number"
                min={7}
                max={3650}
                value={draftSettings.sourceIfcRetentionDays}
                onChange={(e) => setDraftSettings({ ...draftSettings, sourceIfcRetentionDays: Number(e.target.value) || 365 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Derived Geometry Retention (Days)</label>
              <input
                type="number"
                min={7}
                max={3650}
                value={draftSettings.derivedGeometryRetentionDays}
                onChange={(e) => setDraftSettings({ ...draftSettings, derivedGeometryRetentionDays: Number(e.target.value) || 180 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Reports Retention (Days)</label>
              <input
                type="number"
                min={7}
                max={3650}
                value={draftSettings.reportsRetentionDays}
                onChange={(e) => setDraftSettings({ ...draftSettings, reportsRetentionDays: Number(e.target.value) || 365 })}
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.allowSelfRegistration}
                onChange={(e) => setDraftSettings({ ...draftSettings, allowSelfRegistration: e.target.checked })}
                className="w-4 h-4 accent-[#0a0908] cursor-pointer"
              />
              <span className="font-semibold text-[#0a0908]">Allow Engineer Self-Registration</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.requireAdminMfa}
                onChange={(e) => setDraftSettings({ ...draftSettings, requireAdminMfa: e.target.checked })}
                className="w-4 h-4 accent-[#0a0908] cursor-pointer"
              />
              <span className="font-semibold text-[#0a0908]">Require MFA Flag for Admin Accounts</span>
            </label>
          </div>

          <div>
            <label className="font-semibold text-[#0d0c0b]/75 block mb-1">
              Workspace Announcement / Maintenance Banner (optional)
            </label>
            <input
              type="text"
              value={draftSettings.maintenanceBanner}
              onChange={(e) => setDraftSettings({ ...draftSettings, maintenanceBanner: e.target.value })}
              placeholder="e.g., Scheduled IFC server maintenance Sunday 02:00 UTC"
              className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-6 py-3 bg-[#0a0908] hover:bg-black disabled:opacity-50 text-white rounded-full font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              {savingSettings ? 'Saving Settings...' : 'Save System Settings'}
            </button>
          </div>
        </form>
      )}

      {/* ================= IN-APP CONFIRMATION & AUDIT REASON MODAL ================= */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={executeModalAction}
            className="glass-surface bg-white/95 rounded-3xl max-w-md w-full p-6 space-y-4 border border-black/15 shadow-2xl text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${confirmModal.tone === 'danger' ? 'bg-rose-100 text-rose-700' : 'bg-[#0a0908]/10 text-[#0a0908]'}`}>
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <h4 className="text-sm font-bold text-[#0a0908]">{confirmModal.title}</h4>
              </div>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="text-[#0d0c0b]/50 hover:text-[#0a0908] cursor-pointer p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[#0d0c0b]/75 leading-relaxed">{confirmModal.description}</p>
            <div>
              <label className="font-semibold text-[#0a0908] block mb-1.5">
                Audit Reason {confirmModal.requireReason ? '(Required)' : '(Optional)'}
              </label>
              <textarea
                rows={3}
                required={confirmModal.requireReason}
                value={auditReasonInput}
                onChange={(e) => setAuditReasonInput(e.target.value)}
                placeholder="State the operational or compliance reason for the immutable security audit log..."
                className="w-full glass-input px-3 py-2 rounded-xl outline-none resize-none"
              />
            </div>
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-full border border-black/15 hover:bg-black/5 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className={`px-5 py-2 rounded-full font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  confirmModal.tone === 'danger' ? 'bg-rose-700 hover:bg-rose-800' : 'bg-[#0a0908] hover:bg-black'
                }`}
              >
                {modalBusy ? 'Processing...' : confirmModal.confirmLabel}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
