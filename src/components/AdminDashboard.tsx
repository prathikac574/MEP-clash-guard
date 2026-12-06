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
  AlertTriangle,
  Lock,
  ArrowLeft,
  Eye,
  Download,
  Save,
} from 'lucide-react';

type AdminTab =
  | 'overview'
  | 'users'
  | 'projects'
  | 'models'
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

const PERMISSION_LABELS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'admin.dashboard', label: 'Access Admin Dashboard', desc: 'Open system administration and monitoring panels' },
  { key: 'users.manage', label: 'Manage Users & Roles', desc: 'Create, suspend, promote, or remove user accounts' },
  { key: 'projects.view_all', label: 'Cross-Tenant Project Access', desc: 'Inspect and administer projects owned by any user' },
  { key: 'projects.manage_own', label: 'Create & Edit Projects', desc: 'Manage owned coordination projects and metadata' },
  { key: 'models.upload', label: 'Upload & Parse IFC Models', desc: 'Upload .ifc / .ifczip files into web-ifc pipeline' },
  { key: 'clashes.detect', label: 'Run Clash Detection', desc: 'Execute AABB interference checks across MEP elements' },
  { key: 'issues.manage', label: 'Manage Coordination Issues', desc: 'Create, assign, comment, and resolve coordination issues' },
  { key: 'reports.export', label: 'Export PDF Reports', desc: 'Generate multi-page engineering coordination PDF reports' },
  { key: 'settings.manage', label: 'Modify System Settings', desc: 'Configure upload limits, tolerances, and registration rules' },
];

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

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('All');
  const [projectSearch, setProjectSearch] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState('All');
  const [modelSearch, setModelSearch] = useState('');
  const [clashSeverityFilter, setClashSeverityFilter] = useState('All');
  const [clashStatusFilter, setClashStatusFilter] = useState('All');
  const [issueStatusFilter, setIssueStatusFilter] = useState('All');
  const [logTypeFilter, setLogTypeFilter] = useState('All');
  const [logSearch, setLogSearch] = useState('');

  // Create User Form
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'BIM Engineer',
  });

  // Editable Permissions & Settings State
  const [draftPermissions, setDraftPermissions] = useState<Record<string, Record<string, boolean>>>({});
  const [draftSettings, setDraftSettings] = useState({
    defaultToleranceMm: 1,
    maxUploadSizeMb: 50,
    allowSelfRegistration: true,
    maintenanceBanner: '',
    logRetentionLimit: 300,
  });
  const [savingPerms, setSavingPerms] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const fetchAdminOverview = async () => {
    setLoading(true);
    setAccessDeniedError(null);
    try {
      const data = await apiFetch('/api/admin/overview');
      setAdminData(data);
      setDraftPermissions(data.rolePermissions || {});
      if (data.systemSettings) {
        setDraftSettings(data.systemSettings);
      }
    } catch (err: any) {
      const msg = err?.message || 'Access Denied — Administrator Permission Required';
      setAccessDeniedError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Always verify via server endpoint even if client state looks different
    if (!user || user.role !== 'Admin') {
      // Trigger server verification too so backend enforces 403
      apiFetch('/api/admin/overview').catch(() => {});
      setAccessDeniedError('Access Denied — Administrator Permission Required');
      setLoading(false);
      return;
    }
    fetchAdminOverview();
  }, [user?.id, user?.role]);

  // Filtered lists
  const filteredUsers = useMemo(() => {
    const list = adminData?.users || [];
    return list.filter((u: any) => {
      if (userRoleFilter !== 'All' && u.role !== userRoleFilter) return false;
      const q = userSearch.trim().toLowerCase();
      if (q && !`${u.name} ${u.email} ${u.role}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.users, userRoleFilter, userSearch]);

  const filteredProjects = useMemo(() => {
    const list = adminData?.projects || [];
    return list.filter((p: any) => {
      if (projectStatusFilter !== 'All' && p.status !== projectStatusFilter) return false;
      const q = projectSearch.trim().toLowerCase();
      if (q && !`${p.name} ${p.ownerName} ${p.ownerEmail} ${p.buildingType}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.projects, projectStatusFilter, projectSearch]);

  const filteredModels = useMemo(() => {
    const list = adminData?.models || [];
    const q = modelSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((m: any) =>
      `${m.filename} ${m.projectName} ${m.ownerName} ${m.schema}`.toLowerCase().includes(q)
    );
  }, [adminData?.models, modelSearch]);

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

  const filteredLogs = useMemo(() => {
    const list = adminData?.activityLogs || [];
    return list.filter((act: any) => {
      if (logTypeFilter !== 'All' && act.type !== logTypeFilter) return false;
      const q = logSearch.trim().toLowerCase();
      if (q && !`${act.message} ${act.actorName} ${act.projectName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [adminData?.activityLogs, logTypeFilter, logSearch]);

  // Admin Mutations
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(newUserForm),
      });
      setNewUserForm({ name: '', email: '', password: '', role: 'BIM Engineer' });
      setShowCreateUser(false);
      notify('User account created');
      await fetchAdminOverview();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleUpdateUser = async (userId: string, updates: { role?: string; status?: string }) => {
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

  const handleDeleteUser = async (targetUser: any) => {
    try {
      await apiFetch(`/api/admin/users/${targetUser.id}`, { method: 'DELETE' });
      notify(`Removed user ${targetUser.email}`);
      await fetchAdminOverview();
      await onRefreshGlobalWorkspace();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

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

  const handleDeleteProject = async (proj: any) => {
    try {
      await apiFetch(`/api/admin/projects/${proj.id}`, { method: 'DELETE' });
      notify(`Deleted project "${proj.name}"`);
      await fetchAdminOverview();
      await onRefreshGlobalWorkspace();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteModel = async (model: any) => {
    try {
      await apiFetch(`/api/admin/models/${model.id}`, { method: 'DELETE' });
      notify(`Removed IFC model "${model.filename}"`);
      await fetchAdminOverview();
      await onRefreshGlobalWorkspace();
    } catch (err: any) {
      notify(err.message, 'error');
    }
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
      setDraftSettings(res.systemSettings);
      notify('System settings updated');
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
      ['Project', 'Owner', 'Status', 'Models', 'Clashes', 'Open Issues'],
      ...(adminData.projects || []).map((p: any) => [
        `"${String(p.name).replace(/"/g, '""')}"`,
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

  // ================= ACCESS DENIED SCREEN FOR NON-ADMIN USERS =================
  if (accessDeniedError || !user || user.role !== 'Admin') {
    return (
      <div className="max-w-2xl mx-auto py-12 animate-fade-in">
        <div className="glass-surface rounded-3xl p-10 text-center space-y-6 border border-rose-500/20">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/12 text-rose-600 border border-rose-500/25 mx-auto flex items-center justify-center">
            <Lock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-rose-100/80 text-rose-700 border border-rose-200/80">
              <ShieldAlert className="w-3.5 h-3.5" /> HTTP 403 • Server-Verified RBAC
            </span>
            <h3 className="text-2xl font-bold text-[#0a0908] pt-1">
              Access Denied — Administrator Permission Required
            </h3>
            <p className="text-xs text-[#0d0c0b]/70 max-w-md mx-auto leading-relaxed">
              Your account ({user?.email}) is currently signed in with the{' '}
              <span className="font-bold text-[#0a0908]">{user?.role || 'BIM Engineer'}</span> role. Only users with a verified{' '}
              <span className="font-bold text-[#0a0908]">Admin</span> role in the server database can access system administration, user governance, and cross-project monitoring tools.
            </p>
          </div>
          <div className="flex justify-center gap-3 pt-2">
            <button
              onClick={onReturnToOverview}
              className="px-6 py-3 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition shadow-md flex items-center gap-2 cursor-pointer"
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
        <p className="text-xs font-semibold text-[#0a0908]">Verifying Administrator Permissions & Loading System Telemetry...</p>
      </div>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Admin Overview', icon: Activity },
    { id: 'users', label: 'User Management', icon: Users },
    { id: 'projects', label: 'All Projects', icon: FolderKanban },
    { id: 'models', label: 'IFC Model Monitoring', icon: Database },
    { id: 'clashes', label: 'Clash Monitoring', icon: ShieldAlert },
    { id: 'issues', label: 'Issue Monitoring', icon: Wrench },
    { id: 'reports', label: 'Reports & Analytics', icon: FileText },
    { id: 'logs', label: 'Activity Logs', icon: Clock },
    { id: 'permissions', label: 'Roles & Permissions', icon: KeyRound },
    { id: 'settings', label: 'System Settings', icon: Settings },
  ];

  const kpis = adminData?.kpis || {};

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Admin Header Strip */}
      <div className="glass-dark rounded-3xl p-6 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5" /> Verified Administrator Session
            </span>
            <span className="text-[11px] text-zinc-400">
              {kpis.totalUsers ?? 0} Users • {kpis.totalProjects ?? 0} Projects • {kpis.totalStorageFormatted || '0 B'} IFC Storage
            </span>
          </div>
          <h3 className="text-xl font-bold mt-2">Platform Administration & Coordination Governance</h3>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchAdminOverview}
            className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-full text-xs font-semibold border border-white/15 flex items-center gap-1.5 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            onClick={handleExportAdminCsv}
            className="px-4 py-2 bg-white text-[#0a0908] hover:bg-[#f2f0ec] rounded-full text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export System CSV
          </button>
        </div>
      </div>

      {/* Sub-Navigation Pills */}
      <div className="glass-surface p-2 rounded-2xl flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                active
                  ? 'bg-[#0a0908] text-white shadow-md'
                  : 'text-[#0d0c0b]/70 hover:text-[#0a0908] hover:bg-white/60'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ================= 1. ADMIN OVERVIEW ================= */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Registered Users', value: kpis.totalUsers ?? 0, sub: `${kpis.adminCount ?? 1} Admin • ${kpis.suspendedUsers ?? 0} Suspended`, icon: Users },
              { label: 'System Projects', value: kpis.totalProjects ?? 0, sub: `${kpis.totalModels ?? 0} IFC Models Stored`, icon: FolderKanban },
              { label: 'Total Clashes', value: kpis.totalClashes ?? 0, sub: `${kpis.criticalClashes ?? 0} Critical/High • ${kpis.openClashes ?? 0} Open`, icon: ShieldAlert },
              { label: 'Coordination Issues', value: kpis.totalIssues ?? 0, sub: `${kpis.openIssues ?? 0} Open • ${kpis.resolvedIssues ?? 0} Resolved`, icon: Wrench },
            ].map((card, i) => {
              const Icon = card.icon;
              return (
                <div key={i} className="glass-surface p-5 rounded-2xl flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#0d0c0b]/60">{card.label}</p>
                    <h4 className="text-2xl font-bold text-[#0a0908] mt-1">{card.value}</h4>
                    <p className="text-[11px] text-[#0d0c0b]/55 mt-1">{card.sub}</p>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-[#0a0908]/8 text-[#0a0908] flex items-center justify-center border border-black/10">
                    <Icon className="w-5 h-5" />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-surface p-6 rounded-2xl">
              <h4 className="font-bold text-sm text-[#0a0908] mb-1">System-Wide Clash Severity</h4>
              <p className="text-xs text-[#0d0c0b]/55 mb-4">Aggregated across all user projects</p>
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

            <div className="glass-surface p-6 rounded-2xl">
              <h4 className="font-bold text-sm text-[#0a0908] mb-1">Platform Health & Recent Events</h4>
              <p className="text-xs text-[#0d0c0b]/55 mb-4">
                Storage Used: {kpis.totalStorageFormatted || '0 B'} • Failed IFC Jobs: {kpis.failedJobs ?? 0} • PDF Reports: {kpis.totalReports ?? 0}
              </p>
              <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                {(adminData?.activityLogs || []).slice(0, 8).map((act: any) => (
                  <div key={act.id} className="glass-subcard p-3 rounded-xl flex items-start justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-[#0a0908]">{act.message}</p>
                      <p className="text-[10px] text-[#0d0c0b]/50 mt-0.5">
                        {act.actorName} • {new Date(act.timestamp).toLocaleString()}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#0a0908]/10 text-[#0a0908]">
                      {act.type}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= 2. USER MANAGEMENT ================= */}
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
                  placeholder="Search users by name or email..."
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
            </div>
            <button
              onClick={() => setShowCreateUser(!showCreateUser)}
              className="px-4 py-2 bg-[#0a0908] hover:bg-black text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" /> {showCreateUser ? 'Close Form' : 'Add User'}
            </button>
          </div>

          {showCreateUser && (
            <form onSubmit={handleCreateUser} className="glass-surface p-5 rounded-2xl grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs">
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
                <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
                  <th className="p-4">User</th>
                  <th className="p-4">Role</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Projects / Models</th>
                  <th className="p-4">Joined</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {filteredUsers.map((u: any) => (
                  <tr key={u.id} className="hover:bg-white/50 transition">
                    <td className="p-4">
                      <p className="font-bold text-[#0a0908]">
                        {u.name} {u.id === user.id && <span className="text-[10px] text-emerald-700 font-semibold">(You)</span>}
                      </p>
                      <p className="text-[11px] text-[#0d0c0b]/60">{u.email}</p>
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
                      <select
                        value={u.status || 'Active'}
                        onChange={(e) => handleUpdateUser(u.id, { status: e.target.value })}
                        className={`px-2.5 py-1.5 rounded-lg font-bold outline-none ${
                          u.status === 'Suspended' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        <option value="Active">Active</option>
                        <option value="Suspended">Suspended</option>
                      </select>
                    </td>
                    <td className="p-4 text-[#0d0c0b]/70">
                      {u.projectCount ?? 0} Projects • {u.modelCount ?? 0} Models
                    </td>
                    <td className="p-4 text-[#0d0c0b]/60">{new Date(u.createdAt).toLocaleDateString()}</td>
                    <td className="p-4 text-right">
                      <button
                        disabled={u.id === user.id}
                        onClick={() => handleDeleteUser(u)}
                        className="px-3 py-1.5 rounded-full text-rose-600 hover:bg-rose-50 disabled:opacity-30 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= 3. ALL PROJECTS ================= */}
      {activeTab === 'projects' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Search all projects or owners..."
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
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No projects found across the platform.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
                    <th className="p-4">Project</th>
                    <th className="p-4">Owner</th>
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
                        <p className="font-semibold text-[#0a0908]">{p.ownerName}</p>
                        <p className="text-[10px] text-[#0d0c0b]/55">{p.ownerEmail}</p>
                      </td>
                      <td className="p-4">{p.buildingType}</td>
                      <td className="p-4 text-[#0d0c0b]/70">
                        {p.modelCount} Models • {p.clashCount} Clashes • {p.openIssueCount} Open Issues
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
                            className="glass-subcard px-3 py-1.5 rounded-full font-semibold hover:bg-white text-[#0a0908] cursor-pointer"
                          >
                            Inspect
                          </button>
                          <button
                            onClick={() => handleDeleteProject(p)}
                            className="px-3 py-1.5 rounded-full text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer"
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

      {/* ================= 4. IFC MODEL MONITORING ================= */}
      {activeTab === 'models' && (
        <div className="space-y-5">
          <div className="glass-surface p-4 rounded-2xl flex items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Filter IFC models by filename, schema, or project..."
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>
            <span className="text-xs font-semibold text-[#0d0c0b]/65">
              Total IFC Storage: <span className="text-[#0a0908] font-bold">{kpis.totalStorageFormatted || '0 B'}</span>
            </span>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredModels.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No IFC models uploaded yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
                    <th className="p-4">Model Filename</th>
                    <th className="p-4">Project / Owner</th>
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
                        <p className="text-[10px] text-[#0d0c0b]/55">{m.ownerName}</p>
                      </td>
                      <td className="p-4 font-mono">{m.schema}</td>
                      <td className="p-4">{m.elementCount} ({m.elementsWithGeometry})</td>
                      <td className="p-4">{m.fileSize}</td>
                      <td className="p-4 text-[#0d0c0b]/60">{new Date(m.uploadedAt).toLocaleString()}</td>
                      <td className="p-4 text-right">
                        <button
                          onClick={() => handleDeleteModel(m)}
                          className="px-3 py-1.5 rounded-full text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer"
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

          <div className="glass-surface p-5 rounded-2xl space-y-3">
            <h4 className="font-bold text-sm text-[#0a0908]">Recent IFC Processing Jobs ({(adminData?.processingJobs || []).length})</h4>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {(adminData?.processingJobs || []).slice().reverse().slice(0, 20).map((job: any) => (
                <div key={job.id} className="glass-subcard p-3 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-[#0a0908]">{job.filename} — {job.projectName}</p>
                    <p className="text-[10px] text-[#0d0c0b]/55">
                      {job.ownerName} • {new Date(job.completedAt).toLocaleString()}
                      {job.errorMessage ? ` • Error: ${job.errorMessage}` : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      job.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= 5. CLASH MONITORING ================= */}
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
            <span className="text-xs text-[#0d0c0b]/60 ml-auto">
              Showing {filteredClashes.length} system-wide clash candidates
            </span>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredClashes.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No clashes match the selected filters.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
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
                          className="glass-subcard px-3 py-1.5 rounded-full font-semibold hover:bg-white inline-flex items-center gap-1 cursor-pointer"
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

      {/* ================= 6. ISSUE MONITORING ================= */}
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
            <span className="text-xs text-[#0d0c0b]/60">{filteredIssues.length} Issues across all projects</span>
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredIssues.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No coordination issues recorded yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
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
                      <td className="p-4">{iss.commentCount ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================= 7. REPORTS & ANALYTICS ================= */}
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
              <div className="space-y-2">
                {(adminData?.reports || []).map((rep: any) => (
                  <div key={rep.id} className="glass-subcard p-3.5 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-[#0a0908]">{rep.filename}</p>
                      <p className="text-[11px] text-[#0d0c0b]/60">
                        Project: {rep.projectName} • By {rep.generatedBy} • {rep.totalClashes} Clashes • {new Date(rep.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-bold">
                      Verified PDF
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= 8. ACTIVITY LOGS ================= */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search audit logs by actor, message, or project..."
                className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
              />
            </div>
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
          </div>

          <div className="glass-surface rounded-2xl overflow-x-auto">
            {filteredLogs.length === 0 ? (
              <p className="p-10 text-center text-xs text-[#0d0c0b]/55">No matching activity logs.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
                    <th className="p-4">Timestamp</th>
                    <th className="p-4">Category</th>
                    <th className="p-4">Actor</th>
                    <th className="p-4">Event Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {filteredLogs.map((act: any) => (
                    <tr key={act.id} className="hover:bg-white/50 transition">
                      <td className="p-4 text-[#0d0c0b]/60 whitespace-nowrap">{new Date(act.timestamp).toLocaleString()}</td>
                      <td className="p-4">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#0a0908]/10 text-[#0a0908]">
                          {act.type}
                        </span>
                      </td>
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

      {/* ================= 9. ROLES & PERMISSIONS ================= */}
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
              className="px-5 py-2.5 bg-[#0a0908] hover:bg-black disabled:opacity-50 text-white rounded-full text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> {savingPerms ? 'Saving...' : 'Save Permissions'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-white/60 border-b border-black/10 text-[#0d0c0b]/60 uppercase">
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

      {/* ================= 10. SYSTEM SETTINGS ================= */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="glass-surface p-7 rounded-2xl max-w-2xl space-y-5 text-xs">
          <div>
            <h4 className="font-bold text-base text-[#0a0908]">Platform System Settings</h4>
            <p className="text-xs text-[#0d0c0b]/60 mt-0.5">
              Changes apply across server validation, IFC upload constraints, and workspace registration.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">
                Default Clash Tolerance (mm)
              </label>
              <input
                type="number"
                min={0}
                max={500}
                value={draftSettings.defaultToleranceMm}
                onChange={(e) =>
                  setDraftSettings({ ...draftSettings, defaultToleranceMm: Number(e.target.value) || 0 })
                }
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">
                Max IFC Upload Size (MB)
              </label>
              <input
                type="number"
                min={5}
                max={250}
                value={draftSettings.maxUploadSizeMb}
                onChange={(e) =>
                  setDraftSettings({ ...draftSettings, maxUploadSizeMb: Number(e.target.value) || 50 })
                }
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div>
              <label className="font-semibold text-[#0d0c0b]/75 block mb-1">
                Activity Log Retention Limit
              </label>
              <input
                type="number"
                min={50}
                max={1000}
                value={draftSettings.logRetentionLimit}
                onChange={(e) =>
                  setDraftSettings({ ...draftSettings, logRetentionLimit: Number(e.target.value) || 300 })
                }
                className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
              />
            </div>
            <div className="flex items-center gap-3 pt-5">
              <input
                type="checkbox"
                id="allow-self-reg"
                checked={draftSettings.allowSelfRegistration}
                onChange={(e) =>
                  setDraftSettings({ ...draftSettings, allowSelfRegistration: e.target.checked })
                }
                className="w-4 h-4 accent-[#0a0908] cursor-pointer"
              />
              <label htmlFor="allow-self-reg" className="font-semibold text-[#0a0908] cursor-pointer">
                Allow Engineer Self-Registration
              </label>
            </div>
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
              className="px-6 py-3 bg-[#0a0908] hover:bg-black disabled:opacity-50 text-white rounded-full font-semibold flex items-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {savingSettings ? 'Saving Settings...' : 'Save System Settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
