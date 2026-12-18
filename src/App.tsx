import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  FileText,
  FolderKanban,
  CheckCircle2,
  AlertTriangle,
  UploadCloud,
  Eye,
  User,
  LogOut,
  Search,
  Plus,
  ChevronRight,
  Activity,
  Wrench,
  RefreshCw,
  MessageSquare,
  Download,
  Lock,
  Mail,
  Cpu,
  Database,
  Compass,
  Edit3,
  Trash2,
  X,
  Clock,
  Info,
  EyeOff,
  ShieldCheck,
} from 'lucide-react';
import { BimViewer3D, type BimElement, type HighlightClash } from './components/BimViewer3D';
import { BrandLogo } from './components/BrandLogo';
import { LandingScrub } from './components/LandingScrub';
import { AdminDashboard } from './components/AdminDashboard';
import { generateClashGuardPdf } from './services/pdfReport';

type AppView =
  | 'landing'
  | 'login'
  | 'register'
  | 'forgot'
  | 'dashboard'
  | 'projects'
  | 'project_detail'
  | 'upload'
  | 'viewer'
  | 'clashes'
  | 'issues'
  | 'reports'
  | 'admin';

function matchesQueries(haystack: string, ...queries: string[]): boolean {
  const h = haystack.toLowerCase();
  return queries.every((q) => {
    const t = q.trim().toLowerCase();
    return !t || h.includes(t);
  });
}

export default function App() {
  // Navigation & Memory-Only Auth State
  const [currentView, setCurrentView] = useState<AppView>('landing');
  const [user, setUser] = useState<{ id: string; name: string; email: string; role: string } | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Forms for Auth & Password Reset
  const [authForm, setAuthForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [resetForm, setResetForm] = useState({
    email: '',
    code: '',
    newPassword: '',
    step: 'request' as 'request' | 'confirm',
    issuedCode: '',
  });
  const [adminStatus, setAdminStatus] = useState<{
    adminConfigured: boolean;
    requiresPasscode: boolean;
    allowSelfRegistration: boolean;
    maintenanceBanner: string;
    defaultToleranceMm: number;
  }>({
    adminConfigured: true,
    requiresPasscode: false,
    allowSelfRegistration: true,
    maintenanceBanner: '',
    defaultToleranceMm: 1,
  });
  const [showAdminSetup, setShowAdminSetup] = useState(false);
  const [adminSetupForm, setAdminSetupForm] = useState({
    name: '',
    email: '',
    password: '',
    passcode: '',
  });

  // Core Domain State
  const [projects, setProjects] = useState<any[]>([]);
  const [activeProject, setActiveProject] = useState<any | null>(null);
  const [dashboardStats, setDashboardStats] = useState<any>(null);
  const [models, setModels] = useState<any[]>([]);
  const [activeModelId, setActiveModelId] = useState<string>('');
  const [elements, setElements] = useState<BimElement[]>([]);
  const [clashes, setClashes] = useState<any[]>([]);
  const [clashRuns, setClashRuns] = useState<any[]>([]);
  const [issues, setIssues] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [highlightedClash, setHighlightedClash] = useState<HighlightClash | null>(null);

  // UI Filters & Modals
  const [globalSearch, setGlobalSearch] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState('All');

  const [clashSearch, setClashSearch] = useState('');
  const [clashFilterSeverity, setClashFilterSeverity] = useState('All');
  const [clashFilterCategory, setClashFilterCategory] = useState('All');
  const [clashFilterStatus, setClashFilterStatus] = useState('All');
  const [clashSortBy, setClashSortBy] = useState<'severity' | 'date' | 'id'>('severity');

  const [elementSearch, setElementSearch] = useState('');
  const [elementCatFilter, setElementCatFilter] = useState('All');

  const [issueStatusFilter, setIssueStatusFilter] = useState('All');
  const [selectedIssue, setSelectedIssue] = useState<any | null>(null);
  const [newCommentText, setNewCommentText] = useState('');

  // Project Modal (Create / Edit)
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<any | null>(null);
  const [projectForm, setProjectForm] = useState({
    name: '',
    description: '',
    buildingType: 'Commercial',
    location: '',
    clientName: '',
    startDate: new Date().toISOString().slice(0, 10),
    status: 'Active',
  });
  const [deleteTargetProject, setDeleteTargetProject] = useState<any | null>(null);

  // Issue Creation Modal
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueForm, setIssueForm] = useState({
    clashId: '',
    title: '',
    description: '',
    assignee: '',
    priority: 'High',
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });

  // Upload & Processing State
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [processingStage, setProcessingStage] = useState<
    'idle' | 'Uploading' | 'Validating' | 'Parsing IFC' | 'Extracting Elements' | 'Preparing 3D Model' | 'Completed' | 'Failed'
  >('idle');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [toleranceMm, setToleranceMm] = useState(1);
  const [runningClashDetection, setRunningClashDetection] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  // Toast Notification
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  };
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  // Refs mirror the latest state so async handlers never act on stale closures
  const authTokenRef = useRef<string | null>(null);
  authTokenRef.current = authToken;
  const activeProjectRef = useRef<any | null>(null);
  const activeModelIdRef = useRef<string>('');
  const detailsReq = useRef(0);
  const elementsReq = useRef(0);
  const busyRef = useRef({ upload: false, project: false, issue: false });

  // Wipe every piece of per-user state (logout + expired session)
  const resetSession = () => {
    detailsReq.current++;
    elementsReq.current++;
    authTokenRef.current = null;
    activeProjectRef.current = null;
    activeModelIdRef.current = '';
    busyRef.current = { upload: false, project: false, issue: false };
    setAuthToken(null);
    setUser(null);
    setProjects([]);
    setActiveProject(null);
    setDashboardStats(null);
    setModels([]);
    setActiveModelId('');
    setElements([]);
    setClashes([]);
    setClashRuns([]);
    setIssues([]);
    setReports([]);
    setSelectedIssue(null);
    setNewCommentText('');
    setHighlightedClash(null);
    setGlobalSearch('');
    setProjectSearch('');
    setClashSearch('');
    setElementSearch('');
    setSelectedFile(null);
    setProcessingStage('idle');
    setUploadProgress(0);
    setProcessingError(null);
    setProjectModalOpen(false);
    setIssueModalOpen(false);
    setDeleteTargetProject(null);
    setRunningClashDetection(false);
    setGeneratingPdf(false);
    setShowPassword(false);
    setAuthForm({ name: '', email: '', password: '', confirmPassword: '' });
  };

  const SESSION_EXPIRED_MSG = 'Your session has expired. Please sign in again.';

  // Authenticated fetch helper
  const apiFetch = async (url: string, options: RequestInit = {}) => {
    const token = authTokenRef.current;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && token && authTokenRef.current === token) {
        resetSession();
        setCurrentView('login');
        throw new Error(SESSION_EXPIRED_MSG);
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  };

  // Unauthenticated JSON POST used by the auth screens (tolerates non-JSON error pages)
  const authRequest = async (url: string, body: unknown, fallbackError: string) => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('Cannot reach the server. Make sure it is running (npm run dev) and reload the page.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `${fallbackError} (server responded HTTP ${res.status} without details)`);
    }
    return data;
  };

  // Upload with real network progress; resolves with the parsed JSON response
  const apiUpload = (
    url: string,
    body: string,
    onSendProgress: (fraction: number) => void,
    onSendDone: () => void
  ): Promise<any> =>
    new Promise((resolve, reject) => {
      const token = authTokenRef.current;
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) onSendProgress(ev.loaded / ev.total);
      };
      xhr.upload.onload = () => onSendDone();
      xhr.onerror = () => reject(new Error('Network error while uploading the IFC file.'));
      xhr.onabort = () => reject(new Error('Upload was cancelled.'));
      xhr.onload = () => {
        let data: any = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
          return;
        }
        if (xhr.status === 401 && token && authTokenRef.current === token) {
          resetSession();
          setCurrentView('login');
          reject(new Error(SESSION_EXPIRED_MSG));
          return;
        }
        reject(new Error(data.error || `Upload failed (${xhr.status})`));
      };
      xhr.send(body);
    });

  const startSession = (data: { token: string; user: any }) => {
    authTokenRef.current = data.token;
    setAuthToken(data.token);
    setUser(data.user);
    setAuthForm({ name: '', email: '', password: '', confirmPassword: '' });
  };

  const loadAdminStatus = async () => {
    try {
      const res = await fetch('/api/auth/admin-status');
      if (res.ok) {
        const data = await res.json();
        setAdminStatus(data);
        if (typeof data.defaultToleranceMm === 'number') {
          setToleranceMm(data.defaultToleranceMm);
        }
      }
    } catch {
      // Ignore network errors on initial status probe
    }
  };

  useEffect(() => {
    loadAdminStatus();
  }, []);

  useEffect(() => {
    if (authToken) {
      refreshAllWorkspaceData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  // Start every screen at the top and drop transient auth-form state when switching views
  useEffect(() => {
    window.scrollTo(0, 0);
    setAuthError(null);
    setAuthForm((f) => ({ ...f, password: '', confirmPassword: '' }));
    if (currentView !== 'forgot') {
      setResetForm({ email: '', code: '', newPassword: '', step: 'request', issuedCode: '' });
    }
  }, [currentView]);

  // An issue selected in one project must not linger when another project becomes active
  useEffect(() => {
    setSelectedIssue(null);
    setNewCommentText('');
  }, [activeProject?.id]);

  const clearWorkspace = () => {
    detailsReq.current++;
    elementsReq.current++;
    activeProjectRef.current = null;
    activeModelIdRef.current = '';
    setActiveProject(null);
    setActiveModelId('');
    setModels([]);
    setElements([]);
    setClashes([]);
    setClashRuns([]);
    setIssues([]);
    setReports([]);
    setHighlightedClash(null);
  };

  const refreshAllWorkspaceData = async (pref?: { projectId?: string; modelId?: string }) => {
    const token = authTokenRef.current;
    try {
      const [projList, stats] = await Promise.all([
        apiFetch('/api/projects'),
        apiFetch('/api/dashboard/stats'),
      ]);
      if (token !== authTokenRef.current) return; // signed out / switched user mid-flight
      setProjects(projList);
      setDashboardStats(stats);
      if (projList.length > 0) {
        const exists = (id?: string) => !!id && projList.some((p: any) => p.id === id);
        const currentId = activeProjectRef.current?.id;
        const targetId = exists(pref?.projectId)
          ? (pref!.projectId as string)
          : exists(currentId)
            ? (currentId as string)
            : projList[0].id;
        await loadProjectDetails(targetId, pref?.modelId);
      } else {
        clearWorkspace();
      }
    } catch (e: any) {
      notify(e.message || 'Failed to sync workspace', 'error');
    }
  };

  const loadProjectDetails = async (projId: string, preferredModelId?: string) => {
    const reqId = ++detailsReq.current;
    const token = authTokenRef.current;
    try {
      const data = await apiFetch(`/api/projects/${projId}`);
      if (reqId !== detailsReq.current || token !== authTokenRef.current) return;
      const loadedModels = data.models || [];
      const wanted =
        preferredModelId ?? (activeProjectRef.current?.id === projId ? activeModelIdRef.current : '');
      const modelId =
        loadedModels.find((m: any) => m.id === wanted)?.id ||
        loadedModels[loadedModels.length - 1]?.id ||
        '';

      const elData = await apiFetch(
        modelId
          ? `/api/projects/${projId}/elements?modelId=${encodeURIComponent(modelId)}`
          : `/api/projects/${projId}/elements`
      );
      if (reqId !== detailsReq.current || token !== authTokenRef.current) return;

      elementsReq.current++;
      activeProjectRef.current = data;
      activeModelIdRef.current = modelId;
      setActiveProject(data);
      setModels(loadedModels);
      setClashes(data.clashes || []);
      setClashRuns(data.clashRuns || []);
      setIssues(data.issues || []);
      setReports(data.reports || []);
      setActiveModelId(modelId);
      setElements(elData);
    } catch (e: any) {
      notify(e.message || 'Failed to load project details', 'error');
    }
  };

  const handleSelectModel = async (modelId: string) => {
    const proj = activeProjectRef.current;
    if (!proj) return;
    activeModelIdRef.current = modelId;
    setActiveModelId(modelId);
    const reqId = ++elementsReq.current;
    try {
      const elData = await apiFetch(
        `/api/projects/${proj.id}/elements?modelId=${encodeURIComponent(modelId)}`
      );
      if (reqId !== elementsReq.current || activeProjectRef.current?.id !== proj.id) return;
      setElements(elData);
    } catch (e: any) {
      notify(e.message, 'error');
    }
  };

  // ================= AUTH HANDLERS =================
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const data = await authRequest(
        '/api/auth/login',
        { email: authForm.email.trim(), password: authForm.password },
        'Login failed'
      );
      startSession(data);
      setCurrentView(data.user?.role === 'Admin' ? 'admin' : 'dashboard');
      notify(`Welcome back, ${data.user.name}`);
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const data = await authRequest(
        '/api/auth/login',
        { email: 'alex.morgan@mepclashguard.com', password: 'password123' },
        'Demo login failed'
      );
      startSession(data);
      setCurrentView('dashboard');
      notify(`Signed in as ${data.user.name}`);
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthError(null);
    if (!adminStatus.allowSelfRegistration) {
      setAuthError('Self-registration is currently disabled. Please contact your administrator.');
      return;
    }
    if (authForm.password !== authForm.confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    if (authForm.password.length < 8) {
      setAuthError('Password must be at least 8 characters long.');
      return;
    }
    setAuthLoading(true);
    try {
      const data = await authRequest(
        '/api/auth/register',
        {
          name: authForm.name.trim(),
          email: authForm.email.trim(),
          password: authForm.password,
        },
        'Registration failed'
      );
      startSession(data);
      setCurrentView('dashboard');
      notify('Account created successfully');
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      if (resetForm.step === 'request') {
        const data = await authRequest(
          '/api/auth/forgot-password',
          { email: resetForm.email.trim() },
          'Failed to generate reset code'
        );
        setResetForm((prev) => ({
          ...prev,
          step: 'confirm',
          issuedCode: data.prototypeResetCode || '',
        }));
        if (data.message) notify(data.message);
      } else {
        if (resetForm.newPassword.length < 8) {
          throw new Error('Password must be at least 8 characters long.');
        }
        const data = await authRequest(
          '/api/auth/reset-password',
          {
            email: resetForm.email.trim(),
            code: resetForm.code.trim(),
            newPassword: resetForm.newPassword,
          },
          'Failed to reset password'
        );
        if (data.message) notify(data.message);
        setResetForm({ email: '', code: '', newPassword: '', step: 'request', issuedCode: '' });
        setCurrentView('login');
      }
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const data = await authRequest(
        '/api/auth/setup-admin',
        { ...adminSetupForm, email: adminSetupForm.email.trim(), name: adminSetupForm.name.trim() },
        'Administrator setup failed'
      );
      startSession(data);
      setShowAdminSetup(false);
      setAdminSetupForm({ name: '', email: '', password: '', passcode: '' });
      await loadAdminStatus();
      setCurrentView('admin');
      notify(`Administrator account active: ${data.user.name}`);
    } catch (err: any) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    resetSession();
    setCurrentView('landing');
    loadAdminStatus();
    notify('Signed out securely');
  };

  // ================= PROJECT CRUD HANDLERS =================
  const openCreateProjectModal = () => {
    setEditingProject(null);
    setProjectForm({
      name: '',
      description: '',
      buildingType: 'Commercial',
      location: '',
      clientName: '',
      startDate: new Date().toISOString().slice(0, 10),
      status: 'Active',
    });
    setProjectModalOpen(true);
  };

  const openEditProjectModal = (proj: any) => {
    setEditingProject(proj);
    setProjectForm({
      name: proj.name || '',
      description: proj.description || '',
      buildingType: proj.buildingType || 'Commercial',
      location: proj.location || '',
      clientName: proj.clientName || '',
      startDate: String(proj.startDate || new Date().toISOString()).slice(0, 10),
      status: proj.status || 'Active',
    });
    setProjectModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current.project) return;
    const payload = { ...projectForm, name: projectForm.name.trim() };
    if (!payload.name) {
      notify('Project name is required.', 'error');
      return;
    }
    busyRef.current.project = true;
    try {
      let targetId: string | undefined;
      if (editingProject) {
        await apiFetch(`/api/projects/${editingProject.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        targetId = editingProject.id;
        notify('Project updated successfully');
      } else {
        const created = await apiFetch('/api/projects', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        targetId = created?.id;
        notify('Project created successfully');
      }
      setProjectModalOpen(false);
      await refreshAllWorkspaceData({ projectId: targetId });
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      busyRef.current.project = false;
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!deleteTargetProject) return;
    if (busyRef.current.project) return;
    busyRef.current.project = true;
    try {
      await apiFetch(`/api/projects/${deleteTargetProject.id}`, { method: 'DELETE' });
      notify(`Project "${deleteTargetProject.name}" deleted`);
      const deletedActive = activeProjectRef.current?.id === deleteTargetProject.id;
      setDeleteTargetProject(null);
      if (deletedActive) {
        clearWorkspace();
        setCurrentView('projects');
      }
      await refreshAllWorkspaceData();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      busyRef.current.project = false;
    }
  };

  // ================= IFC UPLOAD & PROCESSING =================
  const validateSelectedFile = (file: File): string | null => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.ifc') && !lower.endsWith('.ifczip')) {
      return 'Invalid file type. Only .ifc and .ifczip files are supported.';
    }
    if (file.size === 0) {
      return 'The selected file is empty (0 bytes).';
    }
    if (file.size > 50 * 1024 * 1024) {
      return 'File exceeds the 50 MB upload limit.';
    }
    return null;
  };

  const handleFileChosen = (file: File | null) => {
    if (busyRef.current.upload) return;
    setProcessingError(null);
    setProcessingStage('idle');
    setUploadProgress(0);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const err = validateSelectedFile(file);
    if (err) {
      setSelectedFile(null);
      setProcessingError(err);
      notify(err, 'error');
      return;
    }
    setSelectedFile(file);
  };

  const readFileAsBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to read file from disk.'));
      reader.readAsDataURL(file);
    });
  };

  const isProcessing =
    processingStage !== 'idle' && processingStage !== 'Completed' && processingStage !== 'Failed';

  const handleUploadAndProcess = async () => {
    if (busyRef.current.upload) return;
    const project = activeProjectRef.current;
    if (!project) {
      notify('Please create or select a project before uploading an IFC model.', 'error');
      return;
    }
    if (!selectedFile) {
      notify('Please select an .ifc or .ifczip file first.', 'error');
      return;
    }
    const fileErr = validateSelectedFile(selectedFile);
    if (fileErr) {
      setProcessingError(fileErr);
      notify(fileErr, 'error');
      return;
    }

    busyRef.current.upload = true;
    setProcessingError(null);
    let parseTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      setProcessingStage('Uploading');
      setUploadProgress(8);
      const fileBase64 = await readFileAsBase64(selectedFile);

      const response = await apiUpload(
        `/api/projects/${project.id}/upload`,
        JSON.stringify({ filename: selectedFile.name, fileBase64 }),
        (fraction) => setUploadProgress(Math.round(10 + fraction * 50)),
        () => {
          // Request body fully sent: server now validates, then parses with web-ifc
          setProcessingStage('Validating');
          setUploadProgress(65);
          parseTimer = setTimeout(() => {
            setProcessingStage('Parsing IFC');
            setUploadProgress(75);
          }, 400);
        }
      );
      if (parseTimer) clearTimeout(parseTimer);

      setProcessingStage('Extracting Elements');
      setUploadProgress(88);
      await refreshAllWorkspaceData({ projectId: project.id, modelId: response.model?.id });

      setProcessingStage('Preparing 3D Model');
      setUploadProgress(96);

      setProcessingStage('Completed');
      setUploadProgress(100);
      setSelectedFile(null);
      notify(
        `Parsed ${response.summary?.totalElements ?? 0} elements from ${response.model?.filename ?? selectedFile.name}`
      );
    } catch (err: any) {
      if (parseTimer) clearTimeout(parseTimer);
      setProcessingStage('Failed');
      setUploadProgress(0);
      setProcessingError(err.message || 'IFC parsing failed.');
      notify(err.message || 'IFC processing failed', 'error');
    } finally {
      busyRef.current.upload = false;
    }
  };

  const handleLoadSampleIfc = async () => {
    if (busyRef.current.upload) return;
    const project = activeProjectRef.current;
    if (!project) {
      notify('Please create or select a project first.', 'error');
      return;
    }
    busyRef.current.upload = true;
    setProcessingError(null);
    try {
      setProcessingStage('Validating');
      setUploadProgress(35);
      setProcessingStage('Parsing IFC');
      setUploadProgress(65);
      const response = await apiFetch(`/api/projects/${project.id}/load-sample`, {
        method: 'POST',
      });
      setProcessingStage('Extracting Elements');
      setUploadProgress(90);
      await refreshAllWorkspaceData({ projectId: project.id, modelId: response.model?.id });
      setProcessingStage('Completed');
      setUploadProgress(100);
      notify(`Loaded Sample IFC Demo (${response.summary?.totalElements ?? 0} elements parsed via web-ifc)`);
    } catch (err: any) {
      setProcessingStage('Failed');
      setUploadProgress(0);
      setProcessingError(err.message);
      notify(err.message, 'error');
    } finally {
      busyRef.current.upload = false;
    }
  };

  // ================= CLASH DETECTION =================
  const runClashDetection = async () => {
    if (runningClashDetection) return;
    const project = activeProjectRef.current;
    const targetModelId = activeModelIdRef.current || models[models.length - 1]?.id;
    if (!project || !targetModelId) {
      notify('Please upload or load an IFC model before running clash detection.', 'error');
      setCurrentView('upload');
      return;
    }
    const tolMm = Math.min(500, Math.max(0, Number.isFinite(toleranceMm) ? toleranceMm : 0));
    setRunningClashDetection(true);
    try {
      const data = await apiFetch(`/api/models/${targetModelId}/detect-clashes`, {
        method: 'POST',
        body: JSON.stringify({ toleranceMeters: tolMm / 1000 }),
      });
      setHighlightedClash(null);
      await refreshAllWorkspaceData({ projectId: project.id, modelId: targetModelId });
      setCurrentView('clashes');
      const pairs = data.run?.pairsEvaluated ?? 0;
      notify(
        data.count === 0
          ? `Clash detection finished (${pairs} pairs evaluated): 0 potential clash candidates detected.`
          : `Detected ${data.count} potential clash candidates across ${pairs} MEP pairs.`
      );
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setRunningClashDetection(false);
    }
  };

  const handleUpdateClashStatus = async (clashId: string, status: string) => {
    const project = activeProjectRef.current;
    if (!project) return;
    try {
      await apiFetch(`/api/clashes/${clashId}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      await loadProjectDetails(project.id);
      notify(`Clash ${clashId} marked ${status}`);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // ================= ISSUE MANAGEMENT =================
  const openIssueModalFromClash = (clash?: any) => {
    if (clash) {
      setIssueForm({
        clashId: clash.id,
        title: `Resolve ${clash.pairType}: ${clash.elementAName} vs ${clash.elementBName}`,
        description: `Potential bounding-box overlap (${clash.severity}) detected at ${clash.location}. Overlap volume: ${clash.overlapVolume} m³.`,
        assignee: user?.name || '',
        priority: clash.severity || 'High',
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      });
    } else {
      setIssueForm({
        clashId: '',
        title: '',
        description: '',
        assignee: '',
        priority: 'Medium',
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      });
    }
    setIssueModalOpen(true);
  };

  const handleCreateIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = activeProjectRef.current;
    if (!project || busyRef.current.issue) return;
    const title = issueForm.title.trim();
    if (!title) {
      notify('Issue title is required.', 'error');
      return;
    }
    busyRef.current.issue = true;
    try {
      await apiFetch('/api/issues', {
        method: 'POST',
        body: JSON.stringify({
          projectId: project.id,
          ...issueForm,
          title,
        }),
      });
      setIssueModalOpen(false);
      await refreshAllWorkspaceData({ projectId: project.id });
      notify('Coordination issue created');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      busyRef.current.issue = false;
    }
  };

  const handleUpdateIssue = async (issueId: string, updates: { status?: string; assignee?: string; priority?: string }) => {
    const project = activeProjectRef.current;
    if (!project) return;
    try {
      const updated = await apiFetch(`/api/issues/${issueId}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      setSelectedIssue((prev: any) => (prev?.id === issueId ? updated : prev));
      await refreshAllWorkspaceData({ projectId: project.id });
      notify('Issue updated');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = activeProjectRef.current;
    if (!project || !selectedIssue || !newCommentText.trim()) return;
    const issueId = selectedIssue.id;
    try {
      await apiFetch(`/api/issues/${issueId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ text: newCommentText.trim() }),
      });
      setNewCommentText('');
      const refreshed = await apiFetch(`/api/projects/${project.id}`);
      if (activeProjectRef.current?.id !== project.id) return;
      const refreshedIssues = refreshed.issues || [];
      const updatedIss = refreshedIssues.find((i: any) => i.id === issueId);
      if (updatedIss) setSelectedIssue((prev: any) => (prev?.id === issueId ? updatedIss : prev));
      setIssues(refreshedIssues);
      notify('Comment added');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // ================= PDF REPORT GENERATION (pdf-lib) =================
  const handleDownloadPdfReport = async () => {
    const project = activeProjectRef.current;
    if (!project) {
      notify('Select a project first to generate a report.', 'error');
      return;
    }
    if (generatingPdf) return;
    setGeneratingPdf(true);
    let filename = '';
    let currentModel: any = null;
    try {
      currentModel = models.find((m) => m.id === activeModelId) || models[models.length - 1] || null;
      const result = await generateClashGuardPdf({
        project,
        model: currentModel,
        clashes,
        issues,
        generatedBy: user?.name || 'BIM Engineer',
      });
      filename = result.filename;

      const blob = new Blob([new Uint8Array(result.bytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Revoking immediately can cancel the download in Safari/Firefox
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err: any) {
      notify(err.message || 'Failed to generate PDF report', 'error');
      setGeneratingPdf(false);
      return;
    }

    // Persist the report audit record; the file has already been downloaded at this point
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          projectId: project.id,
          filename,
          totalClashes: clashes.length,
          totalElements: currentModel?.elementCount || elements.length,
        }),
      });
      await refreshAllWorkspaceData({ projectId: project.id });
      notify(`Downloaded ${filename}`);
    } catch (err: any) {
      notify(`Downloaded ${filename}, but it could not be added to the report log: ${err.message}`, 'error');
    } finally {
      setGeneratingPdf(false);
    }
  };

  // ================= DERIVED FILTERS =================
  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (projectStatusFilter !== 'All' && p.status !== projectStatusFilter) return false;
      return matchesQueries(
        [p.name, p.location, p.clientName, p.buildingType].filter(Boolean).join(' '),
        projectSearch,
        globalSearch
      );
    });
  }, [projects, projectStatusFilter, projectSearch, globalSearch]);

  const filteredElements = useMemo(() => {
    return elements.filter((el) => {
      if (elementCatFilter !== 'All' && el.category !== elementCatFilter) return false;
      return matchesQueries(
        [el.name, el.globalId, el.entityType, el.storey].filter(Boolean).join(' '),
        elementSearch,
        globalSearch
      );
    });
  }, [elements, elementCatFilter, elementSearch, globalSearch]);

  const filteredClashes = useMemo(() => {
    const severityOrder: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    return clashes
      .filter((c) => {
        if (clashFilterSeverity !== 'All' && c.severity !== clashFilterSeverity) return false;
        if (clashFilterStatus !== 'All' && c.status !== clashFilterStatus) return false;
        if (
          clashFilterCategory !== 'All' &&
          c.elementACategory !== clashFilterCategory &&
          c.elementBCategory !== clashFilterCategory
        ) {
          return false;
        }
        return matchesQueries(
          [c.id, c.elementAName, c.elementBName, c.location, c.pairType].filter(Boolean).join(' '),
          clashSearch,
          globalSearch
        );
      })
      .sort((a, b) => {
        if (clashSortBy === 'severity') {
          return (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
        }
        if (clashSortBy === 'date') {
          const tb = new Date(b.detectionDate).getTime() || 0;
          const ta = new Date(a.detectionDate).getTime() || 0;
          return tb - ta;
        }
        return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
      });
  }, [clashes, clashFilterSeverity, clashFilterCategory, clashFilterStatus, clashSearch, globalSearch, clashSortBy]);

  const filteredIssues = useMemo(() => {
    return issues.filter((iss) => {
      if (issueStatusFilter !== 'All' && iss.status !== issueStatusFilter) return false;
      return matchesQueries([iss.id, iss.title, iss.assignee].filter(Boolean).join(' '), globalSearch);
    });
  }, [issues, issueStatusFilter, globalSearch]);

  const activeModel = models.find((m) => m.id === activeModelId) || models[models.length - 1] || null;

  return (
    <div
      className={
        currentView === 'landing'
          ? 'min-h-screen font-sans text-[#0d0c0b]'
          : 'min-h-screen bg-[#e9e6e0] text-[#0d0c0b] font-sans flex flex-col relative'
      }
    >
      {/* Subtle Ambient Frosted-Glass Depth Layer for App Views */}
      {currentView !== 'landing' && (
        <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
          <div className="absolute -top-32 -left-24 w-[420px] h-[420px] rounded-full bg-black/[0.07] blur-3xl" />
          <div className="absolute top-1/3 right-[-6%] w-[460px] h-[460px] rounded-full bg-white/75 blur-3xl" />
          <div className="absolute bottom-[-10%] left-1/3 w-[380px] h-[380px] rounded-full bg-zinc-400/20 blur-3xl" />
        </div>
      )}

      {/* Notification Toast */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-[100] px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 backdrop-blur-xl border animate-fade-in ${
            toast.type === 'error'
              ? 'bg-rose-950/90 text-white border-rose-500/40'
              : 'bg-[#09090b]/90 text-white border-white/15'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          )}
          <span className="text-sm font-medium">{toast.msg}</span>
        </div>
      )}

      {/* Auth View Header (Hidden on Landing since LandingScrub renders .chrome) */}
      {!authToken && (currentView === 'login' || currentView === 'register' || currentView === 'forgot') && (
        <header className="glass-surface text-[#0d0c0b] px-6 md:px-11 py-4 flex items-center justify-between border-b border-white/60 sticky top-0 z-30">
          <button
            type="button"
            className="mark"
            onClick={() => setCurrentView('landing')}
          >
            <BrandLogo variant="inline" />
          </button>

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setCurrentView('landing')}
              className="text-sm text-[#0d0c0b]/75 hover:text-[#0d0c0b] transition cursor-pointer"
            >
              Overview
            </button>
            {currentView !== 'login' && (
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setCurrentView('login');
                }}
                className="text-sm text-[#0d0c0b]/85 hover:text-[#0d0c0b] font-medium transition cursor-pointer"
              >
                Login
              </button>
            )}
            {currentView !== 'register' && (
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setCurrentView('register');
                }}
                className="pill"
              >
                Get Started
              </button>
            )}
          </div>
        </header>
      )}

      {/* Authenticated Dashboard Shell */}
      {authToken &&
        currentView !== 'landing' &&
        currentView !== 'login' &&
        currentView !== 'register' &&
        currentView !== 'forgot' && (
          <div className="flex flex-1 min-h-screen relative z-10">
            {/* Black Frosted-Glass Sidebar */}
            <aside className="w-64 bg-[#09090b]/92 backdrop-blur-2xl text-zinc-300 hidden md:flex flex-col border-r border-white/10 shadow-[4px_0_32px_rgba(0,0,0,0.28)] shrink-0">
              <div
                className="px-6 py-7 flex flex-col items-center justify-center border-b border-white/10 cursor-pointer hover:bg-white/[0.03] transition gap-2.5"
                onClick={() => setCurrentView(user?.role === 'Admin' ? 'admin' : 'dashboard')}
              >
                <BrandLogo variant="sidebar" />
                <span
                  className={`px-3 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-[0.2em] border ${
                    user?.role === 'Admin'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                      : 'bg-white/10 text-zinc-200 border-white/15'
                  }`}
                >
                  {user?.role === 'Admin' ? 'Admin Panel' : 'User Panel'}
                </span>
              </div>

              <div className="p-4 border-b border-white/10 bg-white/[0.03] backdrop-blur-md">
                <span className="text-[11px] uppercase tracking-wider text-zinc-400 block mb-1.5 font-medium">
                  Active Project
                </span>
                {projects.length > 0 ? (
                  <select
                    className="w-full bg-white/[0.08] text-white text-xs rounded-xl p-2.5 border border-white/15 outline-none backdrop-blur-md focus:border-white/35 transition"
                    value={activeProject?.id || ''}
                    onChange={(e) => {
                      const proj = projects.find((p) => p.id === e.target.value);
                      if (proj) {
                        setHighlightedClash(null);
                        loadProjectDetails(proj.id);
                      }
                    }}
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#111114] text-white">
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    onClick={openCreateProjectModal}
                    className="w-full py-2.5 px-3 bg-white/[0.09] hover:bg-white/[0.16] text-white rounded-xl text-xs font-semibold border border-white/15 backdrop-blur-md transition cursor-pointer"
                  >
                    + Create First Project
                  </button>
                )}
              </div>

              <nav className="flex-1 p-4 space-y-1.5 text-sm font-medium">
                {[
                  ...(user?.role === 'Admin'
                    ? [{ id: 'admin', label: 'Admin Panel', icon: ShieldCheck }]
                    : []),
                  { id: 'dashboard', label: 'Overview', icon: Activity },
                  { id: 'projects', label: 'Projects', icon: FolderKanban },
                  { id: 'upload', label: 'Model Upload', icon: UploadCloud },
                  { id: 'viewer', label: '3D Model Viewer', icon: Eye },
                  { id: 'clashes', label: 'Clash Detection', icon: ShieldAlert },
                  { id: 'issues', label: 'Issue Management', icon: Wrench },
                  { id: 'reports', label: 'PDF Reports', icon: FileText },
                ].map((item) => {
                  const Icon = item.icon;
                  const active =
                    currentView === item.id || (item.id === 'projects' && currentView === 'project_detail');
                  return (
                    <button
                      key={item.id}
                      onClick={() => setCurrentView(item.id as AppView)}
                      className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition cursor-pointer ${
                        active
                          ? 'bg-white/[0.14] text-white font-semibold border border-white/20 shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-md'
                          : 'hover:bg-white/[0.07] text-zinc-400 hover:text-white border border-transparent'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="p-4 border-t border-white/10 bg-white/[0.02] flex items-center justify-between">
                <div className="flex items-center gap-3 overflow-hidden">
                  <div className="w-9 h-9 rounded-full bg-white/12 text-white border border-white/15 flex items-center justify-center font-bold shrink-0">
                    {user?.name?.[0]?.toUpperCase() || 'U'}
                  </div>
                  <div className="overflow-hidden">
                    <p className="text-xs font-semibold text-white truncate">{user?.name}</p>
                    <p className="text-[10px] text-zinc-400 truncate">{user?.role}</p>
                  </div>
                </div>
                <button
                  onClick={handleLogout}
                  className="text-zinc-400 hover:text-rose-400 p-2 transition cursor-pointer"
                  title="Logout"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </aside>

            {/* Main Content */}
            <main className="flex-1 flex flex-col overflow-y-auto min-w-0">
              {/* Top App Bar */}
              <header className="glass-surface border-b border-white/60 px-6 md:px-8 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20">
                <div>
                  <h2 className="text-lg font-bold text-[#0a0908]">
                    {currentView === 'dashboard' && `Welcome back, ${user?.name || 'Engineer'}`}
                    {currentView === 'projects' && 'Project Management'}
                    {currentView === 'project_detail' && (activeProject?.name || 'Project Details')}
                    {currentView === 'upload' && 'IFC Model Upload & Web-IFC Processing'}
                    {currentView === 'viewer' && 'Interactive 3D BIM Viewer'}
                    {currentView === 'clashes' && 'MEP Clash Detection Results'}
                    {currentView === 'issues' && 'Coordination Issue Management'}
                    {currentView === 'reports' && 'PDF Coordination Reports'}
                    {currentView === 'admin' && 'Admin Panel'}
                  </h2>
                  <p className="text-xs text-[#0d0c0b]/60">
                    {currentView === 'admin'
                      ? `Admin Panel • Signed in as ${user?.name} (${user?.role})`
                      : activeProject
                        ? `User Panel • Active Project: ${activeProject.name} (${activeProject.status})`
                        : 'User Panel • No project selected — create a project to start'}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  {/* Mobile view selector */}
                  <select
                    className="md:hidden glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                    value={currentView}
                    onChange={(e) => setCurrentView(e.target.value as AppView)}
                  >
                    {user?.role === 'Admin' && <option value="admin">Admin Panel</option>}
                    <option value="dashboard">Overview</option>
                    <option value="projects">Projects</option>
                    <option value="upload">Model Upload</option>
                    <option value="viewer">3D Viewer</option>
                    <option value="clashes">Clashes</option>
                    <option value="issues">Issues</option>
                    <option value="reports">Reports</option>
                  </select>

                  <div className="relative hidden sm:block">
                    <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={globalSearch}
                      onChange={(e) => setGlobalSearch(e.target.value)}
                      placeholder="Filter projects, clashes, elements..."
                      className="glass-input pl-9 pr-4 py-2 rounded-xl text-xs w-56 lg:w-64 outline-none transition"
                    />
                  </div>
                  <button
                    onClick={() => refreshAllWorkspaceData()}
                    className="glass-subcard p-2 rounded-xl hover:bg-white/80 text-[#0a0908] transition cursor-pointer"
                    title="Sync data"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </header>

              {adminStatus.maintenanceBanner && (
                <div className="mx-6 md:mx-8 mt-4 px-4 py-2.5 rounded-xl bg-amber-50/85 backdrop-blur-md border border-amber-200 text-xs text-amber-950 font-medium flex items-center gap-2">
                  <Info className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>{adminStatus.maintenanceBanner}</span>
                </div>
              )}

              <div className="p-6 md:p-8 flex-1">
                {/* ================= DASHBOARD VIEW ================= */}
                {currentView === 'dashboard' && (
                  <div className="space-y-8 animate-fade-in">
                    {/* KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
                      {[
                        {
                          label: 'Total Projects',
                          value: dashboardStats?.totalProjects ?? 0,
                          icon: FolderKanban,
                          color: 'text-blue-600',
                          bg: 'bg-blue-500/10',
                        },
                        {
                          label: 'Uploaded IFC Models',
                          value: dashboardStats?.totalModels ?? 0,
                          icon: Database,
                          color: 'text-cyan-600',
                          bg: 'bg-cyan-500/10',
                        },
                        {
                          label: 'Detected Clashes',
                          value: dashboardStats?.totalClashes ?? 0,
                          icon: ShieldAlert,
                          color: 'text-amber-600',
                          bg: 'bg-amber-500/10',
                        },
                        {
                          label: 'Open Issues',
                          value: dashboardStats?.openIssues ?? 0,
                          icon: Wrench,
                          color: 'text-rose-600',
                          bg: 'bg-rose-500/10',
                        },
                        {
                          label: 'Resolved Issues',
                          value: dashboardStats?.resolvedIssues ?? 0,
                          icon: CheckCircle2,
                          color: 'text-emerald-600',
                          bg: 'bg-emerald-500/10',
                        },
                      ].map((stat, idx) => {
                        const Icon = stat.icon;
                        return (
                          <div
                            key={idx}
                            className="glass-surface p-5 rounded-2xl flex items-center justify-between"
                          >
                            <div>
                              <p className="text-xs font-medium text-[#0d0c0b]/60">{stat.label}</p>
                              <h3 className="text-2xl font-bold text-[#0a0908] mt-1">{stat.value}</h3>
                            </div>
                            <div
                              className={`w-11 h-11 rounded-xl ${stat.bg} ${stat.color} flex items-center justify-center border border-white/50 backdrop-blur-sm`}
                            >
                              <Icon className="w-5 h-5" />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Empty State for Brand New Accounts */}
                    {projects.length === 0 ? (
                      <div className="glass-surface rounded-3xl p-12 text-center space-y-5">
                        <div className="w-16 h-16 bg-[#0a0908]/10 text-[#0a0908] rounded-2xl mx-auto flex items-center justify-center border border-black/10">
                          <FolderKanban className="w-8 h-8" />
                        </div>
                        <div className="space-y-2">
                          <h3 className="text-xl font-bold text-[#0a0908]">Your BIM Workspace is Empty</h3>
                          <p className="text-xs text-[#0d0c0b]/60 max-w-md mx-auto">
                            Create your first coordination project to upload IFC building models, classify MEP disciplines, run bounding-box clash detection, and export engineering PDF reports.
                          </p>
                        </div>
                        <div className="flex flex-wrap justify-center gap-3">
                          <button
                            onClick={openCreateProjectModal}
                            className="bg-[#0a0908]/90 hover:bg-black text-white px-6 py-3 rounded-full font-semibold text-sm transition shadow-lg flex items-center gap-2 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" /> Create First Project
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Quick Action Banner */}
                        <div className="glass-dark rounded-3xl p-7 text-white flex flex-col md:flex-row items-center justify-between gap-6">
                          <div>
                            <span className="bg-white/10 text-white/90 border border-white/15 text-xs font-semibold px-3 py-1 rounded-full uppercase tracking-wider">
                              Active Coordination
                            </span>
                            <h3 className="text-2xl font-bold mt-3">{activeProject?.name}</h3>
                            <p className="text-sm text-zinc-300 mt-1 max-w-xl">
                              Upload IFC models (.ifc / .ifczip), inspect classified MEP elements in Three.js, and detect bounding-box interference candidates.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-3">
                            <button
                              onClick={() => setCurrentView('upload')}
                              className="bg-white text-[#0a0908] hover:bg-[#f2f0ec] px-5 py-3 rounded-full font-semibold text-xs transition shadow-lg flex items-center gap-2 cursor-pointer"
                            >
                              <UploadCloud className="w-4 h-4" /> Upload IFC Model
                            </button>
                            <button
                              onClick={() => setCurrentView('viewer')}
                              className="bg-white/10 hover:bg-white/20 text-white px-5 py-3 rounded-full font-semibold text-xs transition border border-white/15 backdrop-blur-md flex items-center gap-2 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" /> Open 3D Viewer
                            </button>
                          </div>
                        </div>

                        {/* Recharts Analytics */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                          <div className="glass-surface p-6 rounded-2xl">
                            <h4 className="font-bold text-[#0a0908] text-base mb-1">
                              Clash Severity Distribution
                            </h4>
                            <p className="text-xs text-[#0d0c0b]/55 mb-4">
                              Live breakdown of detected potential clash candidates across your projects
                            </p>
                            <div className="h-60">
                              <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={dashboardStats?.severityDistribution || []}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,12,11,0.1)" />
                                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                                  <Tooltip />
                                  <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                                    {(dashboardStats?.severityDistribution || []).map((entry: any, i: number) => (
                                      <Cell key={i} fill={entry.fill} />
                                    ))}
                                  </Bar>
                                </BarChart>
                              </ResponsiveContainer>
                            </div>
                          </div>

                          <div className="glass-surface p-6 rounded-2xl">
                            <h4 className="font-bold text-[#0a0908] text-base mb-1">Project Status Overview</h4>
                            <p className="text-xs text-[#0d0c0b]/55 mb-4">
                              Coordination lifecycle distribution across owned projects
                            </p>
                            <div className="h-60">
                              <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={dashboardStats?.projectStatusOverview || []}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(13,12,11,0.1)" />
                                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                                  <Tooltip />
                                  <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                                    {(dashboardStats?.projectStatusOverview || []).map((entry: any, i: number) => (
                                      <Cell key={i} fill={entry.fill} />
                                    ))}
                                  </Bar>
                                </BarChart>
                              </ResponsiveContainer>
                            </div>
                          </div>
                        </div>

                        {/* Recent Projects & Activity Feed */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                          <div className="glass-surface p-6 rounded-2xl">
                            <div className="flex items-center justify-between mb-5">
                              <h4 className="font-bold text-[#0a0908] text-base">Recent Projects</h4>
                              <button
                                onClick={() => setCurrentView('projects')}
                                className="text-xs text-[#0a0908] font-semibold hover:underline cursor-pointer"
                              >
                                View All
                              </button>
                            </div>
                            <div className="space-y-3">
                              {(dashboardStats?.recentProjects || []).map((p: any) => (
                                <div
                                  key={p.id}
                                  className="glass-subcard p-4 rounded-xl hover:bg-white/75 transition flex items-center justify-between"
                                >
                                  <div>
                                    <h5 className="font-semibold text-sm text-[#0a0908]">{p.name}</h5>
                                    <p className="text-xs text-[#0d0c0b]/60 mt-0.5">
                                      {p.buildingType} • {p.location || 'No location'} • {p.status}
                                    </p>
                                  </div>
                                  <button
                                    onClick={async () => {
                                      await loadProjectDetails(p.id);
                                      setCurrentView('project_detail');
                                    }}
                                    className="px-4 py-2 bg-[#0a0908]/90 hover:bg-black text-white text-xs font-semibold rounded-full transition cursor-pointer"
                                  >
                                    Open
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="glass-surface p-6 rounded-2xl">
                            <h4 className="font-bold text-[#0a0908] text-base mb-5">Recent Activities</h4>
                            {(dashboardStats?.recentActivities || []).length === 0 ? (
                              <p className="text-xs text-[#0d0c0b]/45">No recent activities recorded yet.</p>
                            ) : (
                              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                                {(dashboardStats?.recentActivities || []).map((act: any) => (
                                  <div
                                    key={act.id}
                                    className="glass-subcard p-3 rounded-xl flex items-start gap-3 text-xs"
                                  >
                                    <Clock className="w-4 h-4 text-[#0a0908] mt-0.5 shrink-0" />
                                    <div>
                                      <p className="text-[#0a0908] font-medium">{act.message}</p>
                                      <p className="text-[10px] text-[#0d0c0b]/50 mt-0.5">
                                        {new Date(act.timestamp).toLocaleString()}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* ================= PROJECTS LIST VIEW ================= */}
                {currentView === 'projects' && (
                  <div className="space-y-6 animate-fade-in">
                    <div className="flex flex-wrap justify-between items-center gap-4">
                      <div>
                        <h3 className="text-xl font-bold text-[#0a0908]">Coordination Projects</h3>
                        <p className="text-xs text-[#0d0c0b]/60">
                          Manage authorized building projects, models, clash runs, and issue logs.
                        </p>
                      </div>
                      <button
                        onClick={openCreateProjectModal}
                        className="bg-[#0a0908]/90 hover:bg-black text-white px-5 py-2.5 rounded-full font-semibold text-sm transition shadow-md flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" /> Create New Project
                      </button>
                    </div>

                    <div className="glass-surface p-4 rounded-2xl flex flex-wrap gap-3 items-center justify-between">
                      <div className="relative flex-1 min-w-[220px]">
                        <Search className="w-4 h-4 text-[#0d0c0b]/45 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={projectSearch}
                          onChange={(e) => setProjectSearch(e.target.value)}
                          placeholder="Search by name, client, location, or building type..."
                          className="w-full glass-input pl-9 pr-4 py-2 rounded-xl text-xs outline-none"
                        />
                      </div>
                      <select
                        value={projectStatusFilter}
                        onChange={(e) => setProjectStatusFilter(e.target.value)}
                        className="glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                      >
                        <option value="All">All Statuses</option>
                        <option value="Active">Active</option>
                        <option value="In Review">In Review</option>
                        <option value="Completed">Completed</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </div>

                    {filteredProjects.length === 0 ? (
                      <div className="glass-surface p-12 rounded-2xl text-center space-y-3">
                        <p className="text-sm font-semibold text-[#0a0908]">No matching projects found</p>
                        <p className="text-xs text-[#0d0c0b]/60">Create a project or adjust your search filters.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {filteredProjects.map((p) => (
                          <div
                            key={p.id}
                            className="glass-surface p-6 rounded-2xl flex flex-col justify-between hover:bg-white/80 transition"
                          >
                            <div>
                              <div className="flex justify-between items-start mb-3">
                                <span className="bg-[#0a0908]/10 text-[#0a0908] text-[10px] font-bold px-3 py-1 rounded-full uppercase border border-black/10">
                                  {p.buildingType}
                                </span>
                                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full glass-subcard text-[#0d0c0b]/75">
                                  {p.status}
                                </span>
                              </div>
                              <h4 className="font-bold text-base text-[#0a0908]">{p.name}</h4>
                              <p className="text-xs text-[#0d0c0b]/60 mt-2 line-clamp-2">
                                {p.description || 'No description provided.'}
                              </p>
                              <div className="mt-4 space-y-1 text-xs text-[#0d0c0b]/70">
                                <p className="flex items-center gap-1.5">
                                  <Compass className="w-3.5 h-3.5 text-[#0d0c0b]/45" /> {p.location || 'Location unset'}
                                </p>
                                {p.clientName && (
                                  <p className="text-[11px] text-[#0d0c0b]/50">Client: {p.clientName}</p>
                                )}
                              </div>
                              <div className="mt-4 flex gap-3 text-[11px] text-[#0d0c0b]/60">
                                <span>{p.modelCount ?? 0} Models</span>
                                <span>•</span>
                                <span>{p.clashCount ?? 0} Clashes</span>
                                <span>•</span>
                                <span>{p.openIssueCount ?? 0} Open Issues</span>
                              </div>
                            </div>

                            <div className="mt-5 pt-4 border-t border-black/10 flex items-center justify-between">
                              <button
                                onClick={async () => {
                                  await loadProjectDetails(p.id);
                                  setCurrentView('project_detail');
                                }}
                                className="text-xs font-semibold text-[#0a0908] hover:underline flex items-center gap-1 cursor-pointer"
                              >
                                Open Workspace <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                              <div className="flex items-center gap-3">
                                <button
                                  onClick={() => openEditProjectModal(p)}
                                  className="text-xs text-[#0d0c0b]/60 hover:text-[#0a0908] font-medium flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" /> Edit
                                </button>
                                <button
                                  onClick={() => setDeleteTargetProject(p)}
                                  className="text-xs text-rose-600 hover:underline font-medium flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* ================= PROJECT DETAIL VIEW ================= */}
                {currentView === 'project_detail' && activeProject && (
                  <div className="space-y-6 animate-fade-in">
                    <div className="glass-surface p-8 rounded-2xl">
                      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="bg-[#0a0908]/10 text-[#0a0908] border border-black/10 text-xs font-bold px-3 py-1 rounded-full">
                              {activeProject.buildingType}
                            </span>
                            <span className="glass-subcard text-[#0d0c0b]/75 text-xs font-semibold px-3 py-1 rounded-full">
                              {activeProject.status}
                            </span>
                          </div>
                          <h3 className="text-2xl font-bold text-[#0a0908] mt-2">{activeProject.name}</h3>
                          <p className="text-sm text-[#0d0c0b]/65 mt-1">{activeProject.description}</p>
                          <p className="text-xs text-[#0d0c0b]/50 mt-3">
                            Client: {activeProject.clientName || 'N/A'} • Location: {activeProject.location || 'N/A'} • Start: {activeProject.startDate}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-3">
                          <button
                            onClick={() => openEditProjectModal(activeProject)}
                            className="glass-subcard hover:bg-white/80 text-[#0a0908] px-4 py-2.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit Project
                          </button>
                          <button
                            onClick={() => setCurrentView('upload')}
                            className="bg-[#0a0908]/90 hover:bg-black text-white px-5 py-2.5 rounded-full text-xs font-semibold transition shadow-md flex items-center gap-2 cursor-pointer"
                          >
                            <UploadCloud className="w-4 h-4" /> Upload IFC Model
                          </button>
                          <button
                            onClick={() => setCurrentView('viewer')}
                            className="glass-dark hover:bg-black text-white px-5 py-2.5 rounded-full text-xs font-semibold transition flex items-center gap-2 cursor-pointer"
                          >
                            <Eye className="w-4 h-4" /> Launch 3D Viewer
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      {/* Model Versions */}
                      <div className="glass-surface p-6 rounded-2xl">
                        <h4 className="font-bold text-sm text-[#0a0908] mb-4">
                          Processed Model Versions ({models.length})
                        </h4>
                        {models.length === 0 ? (
                          <p className="text-xs text-[#0d0c0b]/50">No IFC models uploaded yet.</p>
                        ) : (
                          <div className="space-y-3">
                            {models.map((m: any) => (
                              <div
                                key={m.id}
                                onClick={() => handleSelectModel(m.id)}
                                className={`p-3 rounded-xl border cursor-pointer transition flex items-center justify-between text-xs ${
                                  activeModelId === m.id
                                    ? 'bg-[#0a0908]/10 border-[#0a0908]/40 backdrop-blur-md'
                                    : 'glass-subcard hover:bg-white/75'
                                }`}
                              >
                                <div className="overflow-hidden">
                                  <p className="font-semibold text-[#0a0908] truncate">{m.filename}</p>
                                  <p className="text-[#0d0c0b]/60 text-[10px] mt-0.5">
                                    {m.schema} • {m.fileSize} • {m.elementCount} Elements
                                  </p>
                                </div>
                                <span className="px-2 py-1 bg-emerald-100/80 text-emerald-800 font-bold text-[10px] rounded-md shrink-0">
                                  {m.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Clash Run Summary */}
                      <div className="glass-surface p-6 rounded-2xl">
                        <h4 className="font-bold text-sm text-[#0a0908] mb-4">
                          Clash Runs ({clashRuns.length}) & Severity
                        </h4>
                        <div className="space-y-2.5 text-xs">
                          <div className="flex justify-between items-center p-2.5 bg-rose-50/80 backdrop-blur-sm text-rose-800 rounded-xl font-medium border border-rose-200/60">
                            <span>Critical / High Severity</span>
                            <span className="font-bold">
                              {clashes.filter((c) => c.severity === 'Critical' || c.severity === 'High').length}
                            </span>
                          </div>
                          <div className="flex justify-between items-center p-2.5 bg-amber-50/80 backdrop-blur-sm text-amber-800 rounded-xl font-medium border border-amber-200/60">
                            <span>Medium Severity</span>
                            <span className="font-bold">
                              {clashes.filter((c) => c.severity === 'Medium').length}
                            </span>
                          </div>
                          <div className="flex justify-between items-center p-2.5 bg-emerald-50/80 backdrop-blur-sm text-emerald-800 rounded-xl font-medium border border-emerald-200/60">
                            <span>Resolved Clashes</span>
                            <span className="font-bold">
                              {clashes.filter((c) => c.status === 'Resolved').length}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Run Clash Engine */}
                      <div className="glass-surface p-6 rounded-2xl flex flex-col justify-between">
                        <div>
                          <h4 className="font-bold text-sm text-[#0a0908] mb-2">
                            AABB Bounding-Box Clash Engine
                          </h4>
                          <p className="text-xs text-[#0d0c0b]/60">
                            Compares Mechanical, Electrical, and Plumbing bounding boxes to identify potential clash candidates.
                          </p>
                        </div>
                        <button
                          onClick={runClashDetection}
                          disabled={runningClashDetection || models.length === 0}
                          className="mt-6 w-full py-3 bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white rounded-full text-xs font-semibold transition shadow-md flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Cpu className="w-4 h-4" />
                          {runningClashDetection ? 'Analyzing Element Pairs...' : 'Run Clash Detection'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* ================= IFC MODEL UPLOAD & CLASSIFICATION VIEW ================= */}
                {currentView === 'upload' && (
                  <div className="space-y-8 animate-fade-in">
                    {!activeProject ? (
                      <div className="glass-surface p-10 rounded-2xl text-center space-y-4">
                        <p className="text-sm font-semibold text-[#0a0908]">No Active Project Selected</p>
                        <button
                          onClick={openCreateProjectModal}
                          className="px-5 py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold cursor-pointer"
                        >
                          Create a Project First
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                          {/* Upload Card */}
                          <div className="glass-surface p-7 rounded-2xl space-y-5">
                            <div className="flex items-center justify-between">
                              <div>
                                <h3 className="text-lg font-bold text-[#0a0908]">Upload IFC Building Model</h3>
                                <p className="text-xs text-[#0d0c0b]/60 mt-0.5">
                                  Supported formats: .ifc, .ifczip (Max 50 MB)
                                </p>
                              </div>
                              <UploadCloud className="w-7 h-7 text-[#0a0908]" />
                            </div>

                            <div
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDragActive(true);
                              }}
                              onDragLeave={() => setDragActive(false)}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragActive(false);
                                const file = e.dataTransfer.files?.[0] || null;
                                handleFileChosen(file);
                              }}
                              className={`border-2 border-dashed rounded-2xl p-8 text-center transition cursor-pointer ${
                                dragActive
                                  ? 'border-[#0a0908] bg-white/75'
                                  : 'border-black/15 hover:border-[#0a0908]/60 glass-subcard'
                              }`}
                            >
                              <input
                                type="file"
                                accept=".ifc,.ifczip"
                                className="hidden"
                                id="ifc-file-input"
                                onChange={(e) => {
                                  handleFileChosen(e.target.files?.[0] || null);
                                  e.target.value = '';
                                }}
                              />
                              <label htmlFor="ifc-file-input" className="cursor-pointer block space-y-2">
                                <p className="text-sm font-semibold text-[#0a0908]">
                                  Drag &amp; drop your .ifc or .ifczip file here, or{' '}
                                  <span className="underline">browse files</span>
                                </p>
                                <p className="text-xs text-[#0d0c0b]/50">
                                  {selectedFile
                                    ? `Selected: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)`
                                    : 'Parsed directly on the server with web-ifc'}
                                </p>
                              </label>
                            </div>

                            {processingError && (
                              <div className="p-3 bg-rose-50/85 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                <span>{processingError}</span>
                              </div>
                            )}

                            <div className="flex flex-wrap gap-3">
                              <button
                                onClick={handleUploadAndProcess}
                                disabled={!selectedFile || isProcessing}
                                className="flex-1 py-3 bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white rounded-full text-xs font-semibold transition shadow-md cursor-pointer"
                              >
                                Upload &amp; Parse with web-ifc
                              </button>
                              <button
                                onClick={handleLoadSampleIfc}
                                disabled={isProcessing}
                                className="glass-subcard px-4 py-3 hover:bg-white/80 disabled:opacity-50 text-[#0a0908] rounded-full text-xs font-semibold transition cursor-pointer"
                              >
                                Load Sample Demo IFC
                              </button>
                            </div>
                          </div>

                          {/* Processing Pipeline Stages */}
                          <div className="glass-surface p-7 rounded-2xl space-y-4">
                            <div className="flex items-center justify-between">
                              <h3 className="text-lg font-bold text-[#0a0908]">IFC Processing Pipeline</h3>
                              <span className="text-xs font-bold text-[#0a0908]">{uploadProgress}%</span>
                            </div>
                            <div className="w-full bg-black/10 h-2 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all duration-300 ${
                                  processingStage === 'Failed' ? 'bg-rose-500' : 'bg-[#0a0908]'
                                }`}
                                style={{ width: `${uploadProgress}%` }}
                              />
                            </div>

                            <div className="space-y-2.5 pt-2">
                              {(
                                [
                                  'Uploading',
                                  'Validating',
                                  'Parsing IFC',
                                  'Extracting Elements',
                                  'Preparing 3D Model',
                                  'Completed',
                                ] as const
                              ).map((stage, idx) => {
                                const stageOrder = [
                                  'Uploading',
                                  'Validating',
                                  'Parsing IFC',
                                  'Extracting Elements',
                                  'Preparing 3D Model',
                                  'Completed',
                                ];
                                const currentIdx = stageOrder.indexOf(processingStage);
                                const isDone = processingStage === 'Completed' || currentIdx > idx;
                                const isActive = processingStage === stage && processingStage !== 'Completed';
                                return (
                                  <div
                                    key={stage}
                                    className={`p-3 rounded-xl flex items-center justify-between text-xs font-medium ${
                                      isDone
                                        ? 'bg-emerald-50/85 border border-emerald-200/70 text-emerald-800'
                                        : isActive
                                          ? 'bg-[#0a0908]/10 border border-black/15 text-[#0a0908]'
                                          : 'glass-subcard text-[#0d0c0b]/45'
                                    }`}
                                  >
                                    <span>{stage}</span>
                                    {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                                    {isActive && (
                                      <div className="w-4 h-4 rounded-full border-2 border-[#0a0908] border-t-transparent animate-spin" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {activeModel && (
                              <div className="pt-2 flex gap-3">
                                <button
                                  onClick={() => setCurrentView('viewer')}
                                  className="flex-1 py-2.5 glass-dark hover:bg-black text-white rounded-full text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  <Eye className="w-4 h-4" /> Open in 3D Viewer
                                </button>
                                <button
                                  onClick={runClashDetection}
                                  className="flex-1 py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  <ShieldAlert className="w-4 h-4" /> Detect Clashes
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Extracted & Classified Elements Table */}
                        {elements.length > 0 && (
                          <div className="glass-surface rounded-2xl overflow-hidden">
                            <div className="p-5 border-b border-black/10 flex flex-wrap items-center justify-between gap-4">
                              <div>
                                <h4 className="font-bold text-sm text-[#0a0908]">
                                  Extracted &amp; Classified BIM Elements ({filteredElements.length} of {elements.length})
                                </h4>
                                <p className="text-xs text-[#0d0c0b]/60">
                                  Model: {activeModel?.filename} ({activeModel?.schema})
                                </p>
                              </div>
                              <div className="flex flex-wrap gap-3">
                                <input
                                  type="text"
                                  value={elementSearch}
                                  onChange={(e) => setElementSearch(e.target.value)}
                                  placeholder="Search GlobalId, name, type..."
                                  className="glass-input px-3 py-2 rounded-xl text-xs outline-none"
                                />
                                <select
                                  value={elementCatFilter}
                                  onChange={(e) => setElementCatFilter(e.target.value)}
                                  className="glass-input px-3 py-2 rounded-xl text-xs font-semibold outline-none"
                                >
                                  <option value="All">All Categories</option>
                                  <option value="Mechanical">Mechanical</option>
                                  <option value="Electrical">Electrical</option>
                                  <option value="Plumbing">Plumbing</option>
                                  <option value="Structural">Structural</option>
                                  <option value="Unclassified">Unclassified</option>
                                </select>
                              </div>
                            </div>

                            <div className="overflow-x-auto max-h-96">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead className="bg-white/60 backdrop-blur-md border-b border-black/10 text-[#0d0c0b]/60 uppercase sticky top-0">
                                  <tr>
                                    <th className="p-3.5">GlobalId</th>
                                    <th className="p-3.5">Element Name</th>
                                    <th className="p-3.5">IFC Type</th>
                                    <th className="p-3.5">MEP Category</th>
                                    <th className="p-3.5">Storey</th>
                                    <th className="p-3.5">Dimensions (m)</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-black/[0.06]">
                                  {filteredElements.slice(0, 150).map((el) => (
                                    <tr key={el.id} className="hover:bg-white/50 transition">
                                      <td className="p-3.5 font-mono text-[11px] text-[#0d0c0b]/70">{el.globalId}</td>
                                      <td className="p-3.5 font-semibold text-[#0a0908]">{el.name}</td>
                                      <td className="p-3.5 text-[#0d0c0b]/70">{el.entityType}</td>
                                      <td className="p-3.5">
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#0a0908]/10 text-[#0a0908]">
                                          {el.category}
                                        </span>
                                      </td>
                                      <td className="p-3.5 text-[#0d0c0b]/70">{el.storey}</td>
                                      <td className="p-3.5 text-[#0d0c0b]/60">
                                        {el.dimensions
                                          ? `${el.dimensions.width} × ${el.dimensions.height} × ${el.dimensions.depth}`
                                          : 'No geometry'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* ================= 3D MODEL VIEWER ================= */}
                {currentView === 'viewer' && (
                  <BimViewer3D
                    elements={elements}
                    activeModel={activeModel}
                    highlightedClash={highlightedClash}
                    onClearClashHighlight={() => setHighlightedClash(null)}
                    onRunClashDetection={runClashDetection}
                    onGoToUpload={() => setCurrentView('upload')}
                    onViewClashes={() => setCurrentView('clashes')}
                  />
                )}

                {/* ================= CLASH DETECTION RESULTS ================= */}
                {currentView === 'clashes' && (
                  <div className="space-y-6 animate-fade-in">
                    {/* Accuracy Limitation Disclosure */}
                    <div className="bg-amber-50/75 backdrop-blur-xl border border-amber-200/80 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-950 shadow-sm">
                      <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">Engineering Accuracy Note (Prototype Detection): </span>
                        Results below are generated using Axis-Aligned Bounding Box (AABB) overlap analysis across extracted IFC MEP elements. Overlapping bounding boxes identify approximate potential clash candidates and are not verified exact solid-geometry intersections.
                      </div>
                    </div>

                    {/* Controls & Filters */}
                    <div className="glass-surface p-5 rounded-2xl flex flex-wrap items-end justify-between gap-4">
                      <div className="flex flex-wrap items-end gap-3">
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">Search</label>
                          <input
                            type="text"
                            value={clashSearch}
                            onChange={(e) => setClashSearch(e.target.value)}
                            placeholder="ID, element, location..."
                            className="glass-input text-xs rounded-xl px-3 py-2 outline-none w-44"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">Severity</label>
                          <select
                            className="glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                            value={clashFilterSeverity}
                            onChange={(e) => setClashFilterSeverity(e.target.value)}
                          >
                            <option value="All">All Severities</option>
                            <option value="Critical">Critical</option>
                            <option value="High">High</option>
                            <option value="Medium">Medium</option>
                            <option value="Low">Low</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">Category</label>
                          <select
                            className="glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                            value={clashFilterCategory}
                            onChange={(e) => setClashFilterCategory(e.target.value)}
                          >
                            <option value="All">All Categories</option>
                            <option value="Mechanical">Mechanical</option>
                            <option value="Electrical">Electrical</option>
                            <option value="Plumbing">Plumbing</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">Status</label>
                          <select
                            className="glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                            value={clashFilterStatus}
                            onChange={(e) => setClashFilterStatus(e.target.value)}
                          >
                            <option value="All">All Statuses</option>
                            <option value="Open">Open</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Resolved">Resolved</option>
                            <option value="Ignored">Ignored</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">Sort By</label>
                          <select
                            className="glass-input text-xs rounded-xl px-3 py-2 font-semibold outline-none"
                            value={clashSortBy}
                            onChange={(e) => setClashSortBy(e.target.value as any)}
                          >
                            <option value="severity">Severity</option>
                            <option value="date">Detection Date</option>
                            <option value="id">Clash ID</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex items-end gap-3">
                        <div>
                          <label className="text-[10px] font-bold text-[#0d0c0b]/50 uppercase block mb-1">
                            Overlap Threshold (mm)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={toleranceMm}
                            onChange={(e) => setToleranceMm(Math.min(500, Math.max(0, Number(e.target.value) || 0)))}
                            className="glass-input text-xs rounded-xl px-3 py-2 w-24 outline-none"
                          />
                        </div>
                        <button
                          onClick={runClashDetection}
                          disabled={runningClashDetection}
                          className="bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white px-5 py-2.5 rounded-full text-xs font-semibold transition shadow-md flex items-center gap-2 cursor-pointer"
                        >
                          <Cpu className="w-4 h-4" />
                          {runningClashDetection ? 'Running...' : 'Run Clash Detection'}
                        </button>
                      </div>
                    </div>

                    {/* Clash Table */}
                    <div className="glass-surface rounded-2xl overflow-x-auto">
                      {filteredClashes.length === 0 ? (
                        <div className="p-12 text-center space-y-2">
                          <p className="text-sm font-semibold text-[#0a0908]">
                            {clashes.length === 0
                              ? 'Zero potential clash candidates detected'
                              : 'No clashes match your active filters'}
                          </p>
                          <p className="text-xs text-[#0d0c0b]/60">
                            {clashes.length === 0
                              ? 'Upload an IFC model and click Run Clash Detection to evaluate MEP element bounding boxes.'
                              : 'Clear or adjust your severity, category, or status filters.'}
                          </p>
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-white/60 backdrop-blur-md border-b border-black/10 text-[#0d0c0b]/60 font-semibold uppercase tracking-wider">
                              <th className="p-4">Clash ID</th>
                              <th className="p-4">Element A</th>
                              <th className="p-4">Element B</th>
                              <th className="p-4">Categories</th>
                              <th className="p-4">Location</th>
                              <th className="p-4">Severity</th>
                              <th className="p-4">Status</th>
                              <th className="p-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/[0.06]">
                            {filteredClashes.map((c: any) => (
                              <tr key={c.id} className="hover:bg-white/50 transition">
                                <td className="p-4 font-mono font-semibold text-[#0a0908]">{c.id}</td>
                                <td className="p-4 font-medium text-[#0a0908]">{c.elementAName}</td>
                                <td className="p-4 font-medium text-[#0a0908]">{c.elementBName}</td>
                                <td className="p-4 text-[#0d0c0b]/70">{c.pairType}</td>
                                <td className="p-4 text-[#0d0c0b]/60">{c.location}</td>
                                <td className="p-4">
                                  <span
                                    className={`px-2.5 py-1 rounded-full font-bold text-[10px] ${
                                      c.severity === 'Critical'
                                        ? 'bg-red-100/90 text-red-800'
                                        : c.severity === 'High'
                                          ? 'bg-rose-100/90 text-rose-700'
                                          : c.severity === 'Medium'
                                            ? 'bg-amber-100/90 text-amber-800'
                                            : 'bg-emerald-100/90 text-emerald-700'
                                    }`}
                                  >
                                    {c.severity}
                                  </span>
                                </td>
                                <td className="p-4">
                                  <select
                                    value={c.status}
                                    onChange={(e) => handleUpdateClashStatus(c.id, e.target.value)}
                                    className="glass-input text-xs font-semibold rounded-lg px-2.5 py-1 outline-none"
                                  >
                                    <option value="Open">Open</option>
                                    <option value="In Progress">In Progress</option>
                                    <option value="Resolved">Resolved</option>
                                    <option value="Ignored">Ignored</option>
                                  </select>
                                </td>
                                <td className="p-4 text-right">
                                  <div className="flex justify-end gap-2">
                                    <button
                                      onClick={() => {
                                        setHighlightedClash(c);
                                        setCurrentView('viewer');
                                      }}
                                      className="glass-subcard px-3 py-1.5 hover:bg-white/85 text-[#0a0908] rounded-full font-semibold transition cursor-pointer"
                                    >
                                      View in 3D
                                    </button>
                                    <button
                                      onClick={() => openIssueModalFromClash(c)}
                                      className="px-3 py-1.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full font-semibold transition cursor-pointer"
                                    >
                                      Open Issue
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

                {/* ================= ISSUE MANAGEMENT VIEW ================= */}
                {currentView === 'issues' && (
                  <div className="space-y-6 animate-fade-in">
                    <div className="flex flex-wrap justify-between items-center gap-4">
                      <div>
                        <h3 className="text-xl font-bold text-[#0a0908]">Coordination Issues</h3>
                        <p className="text-xs text-[#0d0c0b]/60">
                          Track issue assignments, comments, status transitions, and full audit history.
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <select
                          value={issueStatusFilter}
                          onChange={(e) => setIssueStatusFilter(e.target.value)}
                          className="glass-input text-xs rounded-xl px-3 py-2.5 font-semibold outline-none"
                        >
                          <option value="All">All Statuses</option>
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                        </select>
                        <button
                          onClick={() => openIssueModalFromClash()}
                          disabled={!activeProject}
                          className="bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white px-5 py-2.5 rounded-full text-xs font-semibold transition shadow-md flex items-center gap-2 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" /> Create Issue
                        </button>
                      </div>
                    </div>

                    {filteredIssues.length === 0 ? (
                      <div className="glass-surface p-12 rounded-2xl text-center space-y-2">
                        <p className="text-sm font-semibold text-[#0a0908]">No coordination issues yet</p>
                        <p className="text-xs text-[#0d0c0b]/60">
                          Create an issue from a detected clash candidate or use the Create Issue button above.
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="lg:col-span-2 space-y-4">
                          {filteredIssues.map((iss: any) => (
                            <div
                              key={iss.id}
                              onClick={() => setSelectedIssue(iss)}
                              className={`glass-surface p-5 rounded-2xl cursor-pointer transition flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 ${
                                selectedIssue?.id === iss.id
                                  ? 'ring-2 ring-[#0a0908]/50 bg-white/80'
                                  : 'hover:bg-white/75'
                              }`}
                            >
                              <div className="space-y-1">
                                <div className="flex items-center gap-2.5">
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                      iss.priority === 'Critical' || iss.priority === 'High'
                                        ? 'bg-rose-100/90 text-rose-700'
                                        : 'bg-amber-100/90 text-amber-700'
                                    }`}
                                  >
                                    {iss.priority}
                                  </span>
                                  <span className="text-xs text-[#0d0c0b]/45 font-mono">{iss.id}</span>
                                  {iss.clashId && (
                                    <span className="text-[10px] bg-[#0a0908]/10 text-[#0a0908] px-2 py-0.5 rounded-full font-semibold">
                                      Clash: {iss.clashId}
                                    </span>
                                  )}
                                </div>
                                <h4 className="font-bold text-sm text-[#0a0908]">{iss.title}</h4>
                                <p className="text-xs text-[#0d0c0b]/60">
                                  Assignee: <span className="font-semibold text-[#0a0908]">{iss.assignee}</span> • Due:{' '}
                                  {iss.dueDate} • {(iss.comments || []).length} Comments
                                </p>
                              </div>

                              <select
                                value={iss.status}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => handleUpdateIssue(iss.id, { status: e.target.value })}
                                className="glass-input px-3 py-1.5 text-[#0a0908] font-bold text-xs rounded-xl outline-none"
                              >
                                <option value="Open">Open</option>
                                <option value="In Progress">In Progress</option>
                                <option value="Resolved">Resolved</option>
                              </select>
                            </div>
                          ))}
                        </div>

                        {/* Issue Detail, History & Comments Panel */}
                        <div className="glass-surface p-6 rounded-2xl h-fit space-y-5">
                          {selectedIssue ? (
                            <>
                              <div className="border-b border-black/10 pb-4 space-y-1.5">
                                <span className="text-[10px] font-mono text-[#0a0908]/70 font-bold">
                                  {selectedIssue.id}
                                </span>
                                <h4 className="font-bold text-base text-[#0a0908]">{selectedIssue.title}</h4>
                                <p className="text-xs text-[#0d0c0b]/70">{selectedIssue.description}</p>
                              </div>

                              <div className="grid grid-cols-2 gap-3 text-xs">
                                <div>
                                  <label className="text-[10px] text-[#0d0c0b]/50 font-bold uppercase block mb-1">
                                    Status
                                  </label>
                                  <select
                                    value={selectedIssue.status}
                                    onChange={(e) => handleUpdateIssue(selectedIssue.id, { status: e.target.value })}
                                    className="w-full glass-input rounded-xl p-2 font-semibold outline-none"
                                  >
                                    <option value="Open">Open</option>
                                    <option value="In Progress">In Progress</option>
                                    <option value="Resolved">Resolved</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[10px] text-[#0d0c0b]/50 font-bold uppercase block mb-1">
                                    Assignee
                                  </label>
                                  <input
                                    key={`${selectedIssue.id}-${selectedIssue.assignee}`}
                                    type="text"
                                    defaultValue={selectedIssue.assignee}
                                    onBlur={(e) => {
                                      if (e.target.value !== selectedIssue.assignee) {
                                        handleUpdateIssue(selectedIssue.id, { assignee: e.target.value });
                                      }
                                    }}
                                    className="w-full glass-input rounded-xl p-2 outline-none"
                                  />
                                </div>
                              </div>

                              {/* Comments */}
                              <div className="space-y-2.5">
                                <h5 className="text-xs font-bold text-[#0a0908] flex items-center gap-1.5">
                                  <MessageSquare className="w-3.5 h-3.5 text-[#0a0908]" /> Comments
                                </h5>
                                <div className="space-y-2 max-h-40 overflow-y-auto">
                                  {(selectedIssue.comments || []).length === 0 ? (
                                    <p className="text-[11px] text-[#0d0c0b]/45">No comments yet.</p>
                                  ) : (
                                    (selectedIssue.comments || []).map((cm: any) => (
                                      <div key={cm.id} className="p-2.5 glass-subcard rounded-xl text-xs">
                                        <div className="flex justify-between text-[10px] text-[#0d0c0b]/50">
                                          <span className="font-semibold text-[#0a0908]">{cm.author}</span>
                                          <span>{new Date(cm.timestamp).toLocaleDateString()}</span>
                                        </div>
                                        <p className="text-[#0d0c0b]/80 mt-1">{cm.text}</p>
                                      </div>
                                    ))
                                  )}
                                </div>
                                <form onSubmit={handleAddComment} className="flex gap-2">
                                  <input
                                    type="text"
                                    value={newCommentText}
                                    onChange={(e) => setNewCommentText(e.target.value)}
                                    placeholder="Add coordination note..."
                                    className="flex-1 glass-input px-3 py-2 rounded-xl text-xs outline-none"
                                  />
                                  <button
                                    type="submit"
                                    className="px-4 py-2 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold cursor-pointer"
                                  >
                                    Post
                                  </button>
                                </form>
                              </div>

                              {/* Audit History */}
                              <div className="space-y-2 pt-2 border-t border-black/10">
                                <h5 className="text-xs font-bold text-[#0a0908]">Issue History</h5>
                                <div className="space-y-1.5 max-h-32 overflow-y-auto text-[11px] text-[#0d0c0b]/65">
                                  {(selectedIssue.history || []).map((h: any, idx: number) => (
                                    <div key={idx}>
                                      <span className="font-semibold text-[#0a0908]">{h.by}:</span> {h.action}{' '}
                                      <span className="text-[10px] text-[#0d0c0b]/45">
                                        ({new Date(h.timestamp).toLocaleTimeString()})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </>
                          ) : (
                            <p className="text-xs text-[#0d0c0b]/50 text-center py-10">
                              Select an issue on the left to view comments, update assignee, and inspect audit history.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ================= PDF REPORTS VIEW ================= */}
                {currentView === 'reports' && (
                  <div className="max-w-3xl mx-auto space-y-6 animate-fade-in">
                    <div className="glass-surface p-8 rounded-2xl text-center space-y-4">
                      <div className="w-16 h-16 bg-[#0a0908]/10 text-[#0a0908] rounded-2xl mx-auto flex items-center justify-center border border-black/10">
                        <FileText className="w-8 h-8" />
                      </div>
                      <div>
                        <h3 className="text-xl font-bold text-[#0a0908]">PDF Coordination Report Generator</h3>
                        <p className="text-xs text-[#0d0c0b]/60 mt-1">
                          Generates a structured multi-page PDF document using pdf-lib from live project, IFC model, clash, and issue records.
                        </p>
                      </div>

                      {activeProject ? (
                        <>
                          <div className="p-4 glass-subcard rounded-xl text-left space-y-1.5 text-xs">
                            <p className="font-bold text-[#0a0908]">Included Report Payload:</p>
                            <p className="text-[#0d0c0b]/70">Project: {activeProject.name}</p>
                            <p className="text-[#0d0c0b]/70">
                              Active IFC Model: {activeModel ? `${activeModel.filename} (${activeModel.schema})` : 'None uploaded'}
                            </p>
                            <p className="text-[#0d0c0b]/70">Elements Processed: {activeModel?.elementCount ?? 0}</p>
                            <p className="text-[#0d0c0b]/70">Potential Clash Candidates: {clashes.length}</p>
                            <p className="text-[#0d0c0b]/70">Coordination Issues: {issues.length}</p>
                          </div>

                          <button
                            onClick={handleDownloadPdfReport}
                            disabled={generatingPdf}
                            className="w-full py-3.5 bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white rounded-full text-sm font-semibold transition shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                            {generatingPdf ? 'Building PDF Document...' : 'Generate & Download PDF Report'}
                          </button>
                        </>
                      ) : (
                        <p className="text-xs text-[#0d0c0b]/50">Select or create a project first to export reports.</p>
                      )}
                    </div>

                    {reports.length > 0 && (
                      <div className="glass-surface p-6 rounded-2xl space-y-3">
                        <h4 className="font-bold text-sm text-[#0a0908]">Generated Report Log</h4>
                        <div className="space-y-2">
                          {reports.map((rep: any) => (
                            <div
                              key={rep.id}
                              className="p-3 glass-subcard rounded-xl flex items-center justify-between text-xs"
                            >
                              <div>
                                <p className="font-semibold text-[#0a0908]">{rep.filename}</p>
                                <p className="text-[10px] text-[#0d0c0b]/50">
                                  By {rep.generatedBy} • {rep.totalClashes} Clashes • {new Date(rep.createdAt).toLocaleString()}
                                </p>
                              </div>
                              <span className="px-2.5 py-1 bg-emerald-100/90 text-emerald-800 font-bold text-[10px] rounded-full">
                                Exported
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {/* ================= ADMIN DASHBOARD VIEW ================= */}
                {currentView === 'admin' && (
                  <AdminDashboard
                    user={user}
                    apiFetch={apiFetch}
                    notify={notify}
                    onReturnToOverview={() => setCurrentView('dashboard')}
                    onInspectProject={async (projectId) => {
                      await loadProjectDetails(projectId);
                      setCurrentView('project_detail');
                    }}
                    onViewClashIn3D={async (projectId, clash) => {
                      await loadProjectDetails(projectId);
                      setHighlightedClash(clash);
                      setCurrentView('viewer');
                    }}
                    onRefreshGlobalWorkspace={async () => {
                      await refreshAllWorkspaceData();
                      await loadAdminStatus();
                    }}
                  />
                )}
              </div>
            </main>
          </div>
        )}

      {/* ================= LANDING PAGE (CAST & RENDER SCRUB) ================= */}
      {currentView === 'landing' && (
        <LandingScrub
          isAuthenticated={Boolean(authToken)}
          onGoLogin={() => {
            setAuthError(null);
            setCurrentView('login');
          }}
          onGoRegister={() => {
            setAuthError(null);
            setCurrentView('register');
          }}
          onGoDashboard={() => setCurrentView(user?.role === 'Admin' ? 'admin' : 'dashboard')}
          onGoViewer={() => setCurrentView('viewer')}
        />
      )}

      {/* ================= LOGIN VIEW ================= */}
      {currentView === 'login' && !authToken && (
        <div className="flex-1 flex items-center justify-center p-6 md:p-8 relative z-10">
          <div className="max-w-md w-full glass-surface p-8 rounded-3xl space-y-6">
            <div className="text-center space-y-3">
              <BrandLogo variant="auth" />
              <div className="pt-1">
                <h3 className="text-xl font-medium tracking-tight text-[#0d0c0b]">Welcome Back</h3>
                <p className="text-xs text-[#0d0c0b]/60">Sign in to your coordination workspace</p>
              </div>
            </div>

            {authError && (
              <div className="p-3 bg-rose-50/85 border border-rose-200 text-rose-700 text-xs rounded-xl">
                {authError}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type="email"
                    required
                    placeholder="you@company.com"
                    value={authForm.email}
                    onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                    className="w-full glass-input pl-10 pr-4 py-3 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-medium text-[#0d0c0b]/75">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setCurrentView('forgot');
                    }}
                    className="text-[11px] text-[#0d0c0b] font-medium hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={authForm.password}
                    onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                    className="w-full glass-input pl-10 pr-10 py-3 rounded-xl text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-3 text-[#0d0c0b]/45 hover:text-[#0d0c0b]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3.5 bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white rounded-full text-sm font-medium transition cursor-pointer"
              >
                {authLoading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={authLoading}
              className="w-full py-2.5 glass-subcard hover:bg-white/80 text-[#0d0c0b] rounded-full text-xs font-medium transition cursor-pointer"
            >
              Sign In with Demo Engineer Account
            </button>

            {!adminStatus.adminConfigured && (
              <div className="pt-2 border-t border-black/10 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setShowAdminSetup(!showAdminSetup);
                  }}
                  className="w-full py-2 text-xs font-semibold text-[#0a0908] hover:underline flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {showAdminSetup
                    ? 'Hide Administrator Setup'
                    : adminStatus.adminConfigured
                      ? 'Provision Administrator Account (Passcode)'
                      : 'First-Run Setup: Claim Administrator Account'}
                </button>

                {showAdminSetup && (
                  <form onSubmit={handleSetupAdmin} className="glass-subcard p-4 rounded-2xl space-y-3 text-xs">
                    <p className="text-[11px] text-[#0d0c0b]/70">
                      {adminStatus.requiresPasscode
                        ? 'Enter the server administrator passcode to create an Admin account.'
                        : 'No Administrator exists yet. Create the primary Admin account below (locks automatically once claimed).'}
                    </p>
                    <input
                      type="text"
                      required
                      placeholder="Admin Full Name"
                      value={adminSetupForm.name}
                      onChange={(e) => setAdminSetupForm({ ...adminSetupForm, name: e.target.value })}
                      className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                    />
                    <input
                      type="email"
                      required
                      placeholder="admin@company.com"
                      value={adminSetupForm.email}
                      onChange={(e) => setAdminSetupForm({ ...adminSetupForm, email: e.target.value })}
                      className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      placeholder="Password (min 8 chars)"
                      value={adminSetupForm.password}
                      onChange={(e) => setAdminSetupForm({ ...adminSetupForm, password: e.target.value })}
                      className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                    />
                    {adminStatus.requiresPasscode && (
                      <input
                        type="password"
                        required
                        placeholder="Server Admin Passcode"
                        value={adminSetupForm.passcode}
                        onChange={(e) => setAdminSetupForm({ ...adminSetupForm, passcode: e.target.value })}
                        className="w-full glass-input px-3 py-2 rounded-xl outline-none"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="w-full py-2.5 bg-[#0a0908] hover:bg-black text-white rounded-full font-semibold cursor-pointer"
                    >
                      {authLoading ? 'Initializing Admin...' : 'Initialize Administrator Account'}
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="text-center text-xs text-[#0d0c0b]/60 pt-4 border-t border-black/10">
              Don't have an account?{' '}
              <button
                onClick={() => {
                  setAuthError(null);
                  setCurrentView('register');
                }}
                className="text-[#0d0c0b] font-medium hover:underline cursor-pointer"
              >
                Register here
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= REGISTRATION VIEW ================= */}
      {currentView === 'register' && !authToken && (
        <div className="flex-1 flex items-center justify-center p-6 md:p-8 relative z-10">
          <div className="max-w-md w-full glass-surface p-8 rounded-3xl space-y-6">
            <div className="text-center space-y-3">
              <BrandLogo variant="auth" />
              <div className="pt-1">
                <h3 className="text-xl font-medium tracking-tight text-[#0d0c0b]">Create Account</h3>
                <p className="text-xs text-[#0d0c0b]/60">Get started with ClashGuard</p>
              </div>
            </div>

            {authError && (
              <div className="p-3 bg-rose-50/85 border border-rose-200 text-rose-700 text-xs rounded-xl">
                {authError}
              </div>
            )}

            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Full Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    placeholder="Jordan Taylor"
                    value={authForm.name}
                    onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                    className="w-full glass-input pl-10 pr-4 py-3 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type="email"
                    required
                    placeholder="jordan@firm.com"
                    value={authForm.email}
                    onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                    className="w-full glass-input pl-10 pr-4 py-3 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Password (min 8 chars)</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={authForm.password}
                    onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                    className="w-full glass-input pl-10 pr-4 py-3 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Confirm Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#0d0c0b]/40 absolute left-3.5 top-3.5" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={authForm.confirmPassword}
                    onChange={(e) => setAuthForm({ ...authForm, confirmPassword: e.target.value })}
                    className="w-full glass-input pl-10 pr-4 py-3 rounded-xl text-xs outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3.5 bg-[#0a0908]/90 hover:bg-black disabled:opacity-50 text-white rounded-full text-sm font-medium transition cursor-pointer"
              >
                {authLoading ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>

            <div className="text-center text-xs text-[#0d0c0b]/60 pt-4 border-t border-black/10">
              Already have an account?{' '}
              <button
                onClick={() => {
                  setAuthError(null);
                  setCurrentView('login');
                }}
                className="text-[#0d0c0b] font-medium hover:underline cursor-pointer"
              >
                Sign in
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= FORGOT PASSWORD VIEW ================= */}
      {currentView === 'forgot' && !authToken && (
        <div className="flex-1 flex items-center justify-center p-6 md:p-8 relative z-10">
          <div className="max-w-md w-full glass-surface p-8 rounded-3xl space-y-6">
            <div className="text-center space-y-3">
              <BrandLogo variant="auth" />
              <div className="pt-1">
                <h3 className="text-xl font-medium tracking-tight text-[#0d0c0b]">Reset Password</h3>
                <p className="text-xs text-[#0d0c0b]/60">
                  {resetForm.step === 'request'
                    ? 'Enter your account email to generate a reset code'
                    : 'Enter your reset code and new password'}
                </p>
              </div>
            </div>

            {authError && (
              <div className="p-3 bg-rose-50/85 border border-rose-200 text-rose-700 text-xs rounded-xl">
                {authError}
              </div>
            )}

            {resetForm.issuedCode && (
              <div className="p-3 glass-subcard text-[#0d0c0b] text-xs rounded-xl">
                Prototype Reset Code: <span className="font-mono font-bold">{resetForm.issuedCode}</span>
              </div>
            )}

            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={resetForm.email}
                  onChange={(e) => setResetForm({ ...resetForm, email: e.target.value })}
                  className="w-full glass-input px-4 py-3 rounded-xl text-xs outline-none"
                />
              </div>
              {resetForm.step === 'confirm' && (
                <>
                  <div>
                    <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">Reset Code</label>
                    <input
                      type="text"
                      required
                      value={resetForm.code}
                      onChange={(e) => setResetForm({ ...resetForm, code: e.target.value })}
                      className="w-full glass-input px-4 py-3 rounded-xl text-xs outline-none font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[#0d0c0b]/75 block mb-1">New Password (8+ chars)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={resetForm.newPassword}
                      onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })}
                      className="w-full glass-input px-4 py-3 rounded-xl text-xs outline-none"
                    />
                  </div>
                </>
              )}
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-sm font-medium transition cursor-pointer"
              >
                {resetForm.step === 'request' ? 'Send Reset Code' : 'Update Password'}
              </button>
            </form>

            <div className="text-center text-xs text-[#0d0c0b]/60">
              <button onClick={() => setCurrentView('login')} className="text-[#0d0c0b] font-medium hover:underline cursor-pointer">
                Back to Sign In
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALS ================= */}
      {/* Create / Edit Project Modal */}
      {projectModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-surface bg-white/85 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-fade-in">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <h3 className="font-bold text-lg text-[#0a0908]">
                {editingProject ? 'Edit Project' : 'Create New BIM Project'}
              </h3>
              <button onClick={() => setProjectModalOpen(false)} className="text-[#0d0c0b]/50 hover:text-[#0a0908]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProject} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Project Name *</label>
                <input
                  type="text"
                  required
                  value={projectForm.name}
                  onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
                  placeholder="e.g. Apex Commercial Tower MEP"
                  className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Description</label>
                <textarea
                  rows={2}
                  value={projectForm.description}
                  onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
                  placeholder="Scope of MEP coordination..."
                  className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Project Type</label>
                  <select
                    value={projectForm.buildingType}
                    onChange={(e) => setProjectForm({ ...projectForm, buildingType: e.target.value })}
                    className="w-full glass-input px-3 py-2.5 rounded-xl outline-none"
                  >
                    <option value="Commercial">Commercial</option>
                    <option value="Healthcare">Healthcare</option>
                    <option value="Residential">Residential</option>
                    <option value="Industrial">Industrial</option>
                    <option value="Infrastructure">Infrastructure</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Status</label>
                  <select
                    value={projectForm.status}
                    onChange={(e) => setProjectForm({ ...projectForm, status: e.target.value })}
                    className="w-full glass-input px-3 py-2.5 rounded-xl outline-none"
                  >
                    <option value="Active">Active</option>
                    <option value="In Review">In Review</option>
                    <option value="Completed">Completed</option>
                    <option value="Archived">Archived</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Building Location</label>
                  <input
                    type="text"
                    value={projectForm.location}
                    onChange={(e) => setProjectForm({ ...projectForm, location: e.target.value })}
                    placeholder="City / District"
                    className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Client / Organization</label>
                  <input
                    type="text"
                    value={projectForm.clientName}
                    onChange={(e) => setProjectForm({ ...projectForm, clientName: e.target.value })}
                    placeholder="Client org"
                    className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Start Date</label>
                <input
                  type="date"
                  value={projectForm.startDate}
                  onChange={(e) => setProjectForm({ ...projectForm, startDate: e.target.value })}
                  className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setProjectModalOpen(false)}
                  className="glass-subcard px-4 py-2.5 text-[#0a0908] rounded-full font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full font-semibold cursor-pointer"
                >
                  {editingProject ? 'Save Changes' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTargetProject && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-surface bg-white/85 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fade-in">
            <h3 className="font-bold text-lg text-[#0a0908]">Confirm Project Deletion</h3>
            <p className="text-xs text-[#0d0c0b]/70">
              Are you sure you want to permanently delete{' '}
              <span className="font-bold text-[#0a0908]">{deleteTargetProject.name}</span>? All uploaded IFC models, clash runs, and issues for this project will be removed.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={() => setDeleteTargetProject(null)}
                className="glass-subcard px-4 py-2 text-[#0a0908] rounded-full text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDeleteProject}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-semibold cursor-pointer"
              >
                Delete Project
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Issue Modal */}
      {issueModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-surface bg-white/85 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-fade-in">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <h3 className="font-bold text-lg text-[#0a0908]">Create Coordination Issue</h3>
              <button onClick={() => setIssueModalOpen(false)} className="text-[#0d0c0b]/50 hover:text-[#0a0908]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateIssue} className="space-y-4 text-xs">
              {issueForm.clashId && (
                <div className="p-2.5 bg-[#0a0908]/10 text-[#0a0908] rounded-xl font-semibold">
                  Linked Clash Candidate: {issueForm.clashId}
                </div>
              )}
              <div>
                <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Issue Title *</label>
                <input
                  type="text"
                  required
                  value={issueForm.title}
                  onChange={(e) => setIssueForm({ ...issueForm, title: e.target.value })}
                  className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Description</label>
                <textarea
                  rows={3}
                  value={issueForm.description}
                  onChange={(e) => setIssueForm({ ...issueForm, description: e.target.value })}
                  className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Assignee</label>
                  <input
                    type="text"
                    value={issueForm.assignee}
                    onChange={(e) => setIssueForm({ ...issueForm, assignee: e.target.value })}
                    placeholder="Engineer name"
                    className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Priority</label>
                  <select
                    value={issueForm.priority}
                    onChange={(e) => setIssueForm({ ...issueForm, priority: e.target.value })}
                    className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                  >
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#0d0c0b]/75 block mb-1">Due Date</label>
                  <input
                    type="date"
                    value={issueForm.dueDate}
                    onChange={(e) => setIssueForm({ ...issueForm, dueDate: e.target.value })}
                    className="w-full glass-input px-3.5 py-2.5 rounded-xl outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIssueModalOpen(false)}
                  className="glass-subcard px-4 py-2.5 text-[#0a0908] rounded-full font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full font-semibold cursor-pointer"
                >
                  Save Issue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
