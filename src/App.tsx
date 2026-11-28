import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import './App.css';

type Role = 'ADMIN' | 'TESTER' | 'DEVELOPER';
type BugStatus = 'NEW' | 'IN_PROGRESS' | 'RETESTING' | 'CLOSED' | 'REOPENED';
type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
type Platform = 'PC' | 'ANDROID' | 'IOS' | 'CONSOLE' | 'OTHER';
type View = 'overview' | 'issues' | 'projects' | 'team';

type User = {
  user_id: string;
  display_name: string;
  email: string;
  role: Role;
};

type DeveloperOption = Pick<User, 'user_id' | 'display_name' | 'email'>;

type Project = {
  project_id: string;
  project_key: string;
  name: string;
  description: string | null;
  created_by: string;
  is_active: boolean;
  created_at: string;
};

type Bug = {
  bug_id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  reporter_id: string;
  reporter_name: string;
  assignee_id: string | null;
  assignee_name: string | null;
  title: string;
  severity: Severity;
  status: BugStatus;
  platform: Platform;
  build_version: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
};

type BugDetail = Bug & {
  description: string;
  steps_to_reproduce: string;
  expected_result: string;
  actual_result: string;
};
type DashboardSummary = {
  totalBugs: number;
  statusCounts: Record<BugStatus, number>;
  severityCounts: Record<Severity, number>;
  openCount: number;
  inProgressCount: number;
  closedCount: number;
};

type DashboardResponse = {
  summary: DashboardSummary;
  recentItems: Bug[];
};
type BugHistory = {
  history_id: string;
  old_status: BugStatus | null;
  new_status: BugStatus;
  change_note: string | null;
  created_at: string;
  changed_by: string;
  changed_by_name: string;
};

type BugComment = {
  comment_id: string;
  bug_id: string;
  author_id: string;
  author_name: string;
  content: string;
  created_at: string;
};

type ApiResponse<T> = T;

const API_BASE_URL =
  window.location.hostname === "localhost"
    ? "http://localhost:3001"
    : "";

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const responseText = await response.text();
  let payload: any = null;
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = { message: responseText };
    }
  }

  if (!response.ok) {
    const message = payload?.error?.message || payload?.message || `Request failed (${response.status})`;
    const error = new Error(message) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = payload?.error?.code;
    throw error;
  }

  return payload as T;
}

const statusLabels: Record<BugStatus, string> = {
  NEW: '待處理',
  IN_PROGRESS: '處理中',
  RETESTING: '等待複測',
  REOPENED: '重新開啟',
  CLOSED: '已結案',
};

const severityLabels: Record<Severity, string> = {
  CRITICAL: '緊急',
  HIGH: '高',
  MEDIUM: '中',
  LOW: '低',
};

const platformLabels: Record<Platform, string> = {
  PC: 'PC',
  ANDROID: 'Android',
  IOS: 'iOS',
  CONSOLE: '主機',
  OTHER: '其他',
};

function statusClass(status: BugStatus): string {
  if (status === 'NEW' || status === 'REOPENED') return 'status-open';
  if (status === 'CLOSED') return 'status-resolved';
  return 'status-in_progress';
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '發生未知錯誤，請稍後再試。';
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [bugs, setBugs] = useState<Bug[]>([]);
  const [dashboardSummary, setDashboardSummary] =
  useState<DashboardSummary | null>(null);

const [dashboardRecentItems, setDashboardRecentItems] =
  useState<Bug[]>([]);
  const [developers, setDevelopers] = useState<DeveloperOption[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');
  const [view, setView] = useState<View>('overview');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BugStatus>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | Severity>('ALL');

  const [showBugDetail, setShowBugDetail] = useState(false);
  const [selectedBug, setSelectedBug] = useState<BugDetail | null>(null);
  const [bugHistory, setBugHistory] = useState<BugHistory[]>([]);
  const [bugComments, setBugComments] = useState<BugComment[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);
  const [assignmentSelection, setAssignmentSelection] = useState('');
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentError, setAssignmentError] = useState('');

  const [showBugModal, setShowBugModal] = useState(false);
  const [formError, setFormError] = useState('');
  const [bugForm, setBugForm] = useState({
    project_id: '',
    title: '',
    description: '',
    steps_to_reproduce: '',
    expected_result: '',
    actual_result: '',
    platform: 'PC' as Platform,
    build_version: '0.1.0',
    severity: 'MEDIUM' as Severity,
  });

  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [projectForm, setProjectForm] = useState({ project_key: '', name: '', description: '' });

  const loadData = useCallback(async (currentUser: User) => {
    setDataLoading(true);
    setDataError('');
    try {
      const projectPath = currentUser.role === 'ADMIN'
        ? '/api/projects?include_inactive=true'
        : '/api/projects';
     const [projectResult, bugResult, dashboardResult] = await Promise.all([
  apiRequest<{ count: number; projects: Project[] }>(projectPath),

  apiRequest<{ count: number; total: number; bugs: Bug[] }>(
    '/api/bugs?limit=100'
  ),

  apiRequest<DashboardResponse>(
    '/api/dashboard/summary'
  ),
]);

setProjects(projectResult.projects || []);
setBugs(bugResult.bugs || []);

setDashboardSummary(dashboardResult.summary);
setDashboardRecentItems(dashboardResult.recentItems || []);
      if (currentUser.role === 'ADMIN') {
        const developerResult = await apiRequest<{ count: number; developers: DeveloperOption[] }>('/api/users/developers');
        setDevelopers(developerResult.developers || []);
      } else {
        setDevelopers([]);
      }
      setBugForm((current) => ({
        ...current,
        project_id: current.project_id || projectResult.projects?.find((project) => project.is_active)?.project_id || '',
      }));
    } catch (error) {
      setDataError(getErrorMessage(error));
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const result = await apiRequest<{ user: User }>('/api/auth/me');
        if (!active) return;
        setUser(result.user);
        await loadData(result.user);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setAuthLoading(false);
      }
    }
    void restoreSession();
    return () => { active = false; };
  }, [loadData]);

  const visibleBugs = useMemo(() => bugs.filter((bug) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || [
      bug.bug_id,
      bug.title,
      bug.project_key,
      bug.project_name,
      bug.reporter_name,
      bug.assignee_name || '',
    ].join(' ').toLowerCase().includes(query);
    const matchesStatus = statusFilter === 'ALL' || bug.status === statusFilter;
    const matchesSeverity = severityFilter === 'ALL' || bug.severity === severityFilter;
    return matchesSearch && matchesStatus && matchesSeverity;
  }), [bugs, search, statusFilter, severityFilter]);

  const totalBugs = dashboardSummary?.totalBugs ?? bugs.length;

const openCount = dashboardSummary?.openCount ??
  bugs.filter((bug) => bug.status === 'NEW' || bug.status === 'REOPENED').length;

const inProgressCount = dashboardSummary?.inProgressCount ??
  bugs.filter((bug) => bug.status === 'IN_PROGRESS' || bug.status === 'RETESTING').length;

const closedCount = dashboardSummary?.closedCount ??
  bugs.filter((bug) => bug.status === 'CLOSED').length;
  const activeProjects = projects.filter((project) => project.is_active);
  const isAdmin = user?.role === 'ADMIN';

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const path = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = authMode === 'register'
        ? { display_name: authName.trim(), email: authEmail.trim(), password: authPassword }
        : { email: authEmail.trim(), password: authPassword };
      const result = await apiRequest<{ user: User }>(path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setUser(result.user);
      setAuthPassword('');
      await loadData(result.user);
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      setDataError(getErrorMessage(error));
    } finally {
      setUser(null);
      setProjects([]);
      setBugs([]);
      setDevelopers([]);
      setView('overview');
    }
  }

  async function submitBug(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!bugForm.project_id) {
      setFormError('請先建立或選擇一個啟用中的遊戲專案。');
      return;
    }
    try {
      await apiRequest('/api/bugs', {
        method: 'POST',
        body: JSON.stringify({
          ...bugForm,
          title: bugForm.title.trim(),
          description: bugForm.description.trim(),
          steps_to_reproduce: bugForm.steps_to_reproduce.trim(),
          expected_result: bugForm.expected_result.trim(),
          actual_result: bugForm.actual_result.trim(),
          build_version: bugForm.build_version.trim(),
        }),
      });
      if (user) await loadData(user);
      setBugForm({
        project_id: activeProjects[0]?.project_id || '',
        title: '',
        description: '',
        steps_to_reproduce: '',
        expected_result: '',
        actual_result: '',
        platform: 'PC',
        build_version: '0.1.0',
        severity: 'MEDIUM',
      });
      setShowBugModal(false);
      setView('issues');
      setSearch('');
      setStatusFilter('ALL');
      setSeverityFilter('ALL');
    } catch (error) {
      setFormError(getErrorMessage(error));
    }
  }

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProjectError('');
    try {
      await apiRequest('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          project_key: projectForm.project_key.trim().toUpperCase(),
          name: projectForm.name.trim(),
          description: projectForm.description.trim() || null,
        }),
      });
      if (user) await loadData(user);
      setProjectForm({ project_key: '', name: '', description: '' });
      setShowProjectModal(false);
    } catch (error) {
      setProjectError(getErrorMessage(error));
    }
  }

  async function toggleProject(project: Project) {
    const confirmed = window.confirm(
      project.is_active
        ? `確定停用專案 ${project.project_key}？`
        : `確定重新啟用專案 ${project.project_key}？`
    );
    if (!confirmed) return;
    try {
      await apiRequest(`/api/projects/${project.project_id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !project.is_active }),
      });
      if (user) await loadData(user);
    } catch (error) {
      setDataError(getErrorMessage(error));
    }
  }

  async function openBugDetail(bug: Bug) {
    setShowBugDetail(true);
    setSelectedBug(null);
    setBugHistory([]);
    setBugComments([]);
    setDetailError('');
    setDetailLoading(true);
    setCommentDraft('');
    setStatusNote('');
    setAssignmentSelection(bug.assignee_id || '');
    setAssignmentError('');

    try {
      const [detailResult, historyResult, commentsResult] = await Promise.all([
        apiRequest<{ bug: BugDetail }>(`/api/bugs/${bug.bug_id}`),
        apiRequest<{ count: number; history: BugHistory[] }>(`/api/bugs/${bug.bug_id}/history`),
        apiRequest<{ count: number; comments: BugComment[] }>(`/api/bugs/${bug.bug_id}/comments`),
      ]);
      setSelectedBug(detailResult.bug);
      setAssignmentSelection(detailResult.bug.assignee_id || '');
      setBugHistory(historyResult.history || []);
      setBugComments(commentsResult.comments || []);
    } catch (error) {
      setDetailError(getErrorMessage(error));
    } finally {
      setDetailLoading(false);
    }
  }

  function getAvailableTransitions(bug: BugDetail): BugStatus[] {
    const transitions: Record<BugStatus, BugStatus[]> = {
      NEW: ['IN_PROGRESS'],
      IN_PROGRESS: ['RETESTING'],
      RETESTING: ['CLOSED', 'REOPENED'],
      REOPENED: ['IN_PROGRESS'],
      CLOSED: [],
    };
    const possible = transitions[bug.status];

    if (user?.role === 'ADMIN') return possible;
    if (
      user?.role === 'DEVELOPER' &&
      bug.assignee_id === user.user_id
    ) {
      return possible.filter((status) =>
        status === 'IN_PROGRESS' || status === 'RETESTING'
      );
    }
    if (user?.role === 'TESTER' && bug.status === 'RETESTING') {
      return ['CLOSED', 'REOPENED'];
    }
    return [];
  }

  async function updateSelectedBugAssignee() {
    if (!selectedBug || !isAdmin) return;
    setAssignmentBusy(true);
    setAssignmentError('');
    try {
      await apiRequest(`/api/bugs/${selectedBug.bug_id}/assignee`, {
        method: 'PATCH',
        body: JSON.stringify({
          assignee_id: assignmentSelection || null,
        }),
      });
      if (user) await loadData(user);
      await openBugDetail(selectedBug);
    } catch (error) {
      setAssignmentError(getErrorMessage(error));
    } finally {
      setAssignmentBusy(false);
    }
  }

  async function updateSelectedBugStatus(nextStatus: BugStatus) {
    if (!selectedBug) return;
    setStatusBusy(true);
    setDetailError('');
    try {
      await apiRequest(`/api/bugs/${selectedBug.bug_id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          change_note: statusNote.trim() || `Status changed to ${nextStatus} from GameTrack.`,
        }),
      });
      setStatusNote('');
      if (user) await loadData(user);
      await openBugDetail(selectedBug);
    } catch (error) {
      setDetailError(getErrorMessage(error));
    } finally {
      setStatusBusy(false);
    }
  }

  async function submitBugComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedBug || !commentDraft.trim()) return;
    setCommentBusy(true);
    setDetailError('');
    try {
      await apiRequest(`/api/bugs/${selectedBug.bug_id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentDraft.trim() }),
      });
      const result = await apiRequest<{ count: number; comments: BugComment[] }>(
        `/api/bugs/${selectedBug.bug_id}/comments`
      );
      setBugComments(result.comments || []);
      setCommentDraft('');
    } catch (error) {
      setDetailError(getErrorMessage(error));
    } finally {
      setCommentBusy(false);
    }
  }

  const pageTitle: Record<View, string> = {
    overview: '總覽儀表板',
    issues: '缺陷管理',
    projects: '遊戲專案',
    team: '帳號與角色',
  };

  if (authLoading) {
    return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: '#64748b' }}>正在確認登入狀態…</div>;
  }

  if (!user) {
    return (
      <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f5f6fb' }}>
        <section style={{ width: '100%', maxWidth: 440, background: '#fff', borderRadius: 18, padding: 32, boxShadow: '0 16px 48px rgba(30, 41, 59, 0.10)' }}>
          <div className="brand" style={{ marginBottom: 28 }}>
            <div className="brand-mark">G</div>
            <div><strong>GameTrack</strong><span>GAME QA WORKSPACE</span></div>
          </div>
          <h1 style={{ margin: '0 0 8px', fontSize: 26 }}>{authMode === 'login' ? '登入 GameTrack' : '建立測試帳號'}</h1>
          <p style={{ color: '#64748b', marginBottom: 24 }}>請使用已建立的 GameTrack 帳號繼續。</p>
          <form onSubmit={submitAuth} style={{ display: 'grid', gap: 16 }}>
            {authMode === 'register' && (
              <label style={{ display: 'grid', gap: 6 }}>顯示名稱
                <input value={authName} onChange={(event) => setAuthName(event.target.value)} minLength={2} maxLength={50} required />
              </label>
            )}
            <label style={{ display: 'grid', gap: 6 }}>Email
              <input type="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} maxLength={255} required />
            </label>
            <label style={{ display: 'grid', gap: 6 }}>密碼
              <input type="password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} minLength={8} maxLength={64} required />
            </label>
            {authError && <p className="form-error" role="alert">{authError}</p>}
            <button className="primary-button" type="submit" disabled={authBusy}>
              {authBusy ? '處理中…' : authMode === 'login' ? '登入' : '註冊測試帳號'}
            </button>
          </form>
          <p style={{ marginTop: 20, color: '#64748b', textAlign: 'center' }}>
            {authMode === 'login' ? '還沒有帳號？' : '已經有帳號？'}{' '}
            <button type="button" className="text-button" onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError(''); }}>
              {authMode === 'login' ? '註冊帳號' : '返回登入'}
            </button>
          </p>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div><strong>GameTrack</strong><span>GAME QA WORKSPACE</span></div>
        </div>
        <div className="workspace-label">工作空間</div>
        <nav className="side-nav" aria-label="主要導覽">
          <button className={view === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => setView('overview')}><span className="nav-icon">◫</span>總覽</button>
          <button className={view === 'issues' ? 'nav-item active' : 'nav-item'} onClick={() => setView('issues')}><span className="nav-icon">▤</span>缺陷管理<span className="nav-count">{openCount}</span></button>
          <button className={view === 'projects' ? 'nav-item active' : 'nav-item'} onClick={() => setView('projects')}><span className="nav-icon">▦</span>遊戲專案</button>
          <button className={view === 'team' ? 'nav-item active' : 'nav-item'} onClick={() => setView('team')}><span className="nav-icon">♧</span>帳號與角色</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon">?</div>
            <strong>需要協助嗎？</strong>
            <p>請依照專案規範回報可重現的遊戲缺陷。</p>
          </div>
          <div className="profile-row">
            <div className="avatar avatar-purple">{user.display_name.slice(0, 1)}</div>
            <div className="profile-meta"><strong>{user.display_name}</strong><span>{user.role}</span></div>
            <button className="profile-dots" onClick={() => void logout()} title="登出" aria-label="登出">↪</button>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>工作空間</span><span className="crumb-slash">/</span><strong>{pageTitle[view]}</strong></div>
          <div className="topbar-actions"><span className="environment-pill"><i /> 已連接資料庫</span><div className="avatar avatar-light">{user.display_name.slice(0, 1)}</div></div>
        </header>

        <div className="page-wrap">
          <section className="welcome-row" id="overview">
            <div>
              <div className="eyebrow">GAMETRACK · LIVE DATA</div>
              <h1>{view === 'overview' ? `你好，${user.display_name}！` : pageTitle[view]} <span className="wave">✦</span></h1>
              <p className="page-subtitle">以下資料來自 GameTrack PostgreSQL 資料庫。</p>
            </div>
            <button className="primary-button" onClick={() => { setFormError(''); setShowBugModal(true); }} disabled={activeProjects.length === 0}>
              <span className="plus-symbol">＋</span> 回報新缺陷
            </button>
          </section>

          {dataError && <div className="form-error" role="alert" style={{ marginBottom: 16 }}>{dataError}</div>}
          {dataLoading && <p style={{ color: '#64748b' }}>正在載入資料…</p>}

          {view === 'projects' ? (
            <section className="projects-grid section-space" id="projects">
              <div className="section-heading" style={{ gridColumn: '1 / -1' }}>
                <div><h2>遊戲專案</h2><p>專案資料直接讀取自 PostgreSQL。</p></div>
                {isAdmin && <button className="primary-button" onClick={() => { setProjectError(''); setShowProjectModal(true); }}>＋ 建立專案</button>}
              </div>
              {projects.map((project, index) => {
                const projectBugs = bugs.filter((bug) => bug.project_id === project.project_id);
                const closed = projectBugs.filter((bug) => bug.status === 'CLOSED').length;
                const progress = projectBugs.length ? Math.round((closed / projectBugs.length) * 100) : 0;
                return (
                  <article className={`project-card ${index % 2 === 0 ? 'project-eclipse' : 'project-nova'}`} key={project.project_id}>
                    <div className="project-art">{project.project_key.slice(0, 1)}</div>
                    <div className="project-content">
                      <span className={`project-tag ${project.is_active ? '' : 'tag-teal'}`}>{project.is_active ? '啟用中' : '已停用'}</span>
                      <h2>{project.name}</h2>
                      <p>{project.project_key} · {project.description || 'No description'}</p>
                      <div className="project-progress"><div><span>已結案缺陷比例</span><strong>{progress}%</strong></div><div className="progress-track"><i style={{ width: `${progress}%` }} /></div></div>
                      <button className="text-button" onClick={() => { setView('issues'); setSearch(project.project_key); }}>查看相關缺陷 <span>→</span></button>
                      {isAdmin && <button className="outline-button" style={{ marginLeft: 10 }} onClick={() => void toggleProject(project)}>{project.is_active ? '停用專案' : '重新啟用'}</button>}
                    </div>
                  </article>
                );
              })}
              {projects.length === 0 && <div className="empty-state">目前沒有可顯示的專案。</div>}
            </section>
          ) : view === 'team' ? (
            <section className="team-section section-space" id="team">
              <div className="section-heading"><div><h2>目前登入帳號</h2><p>帳號及角色由後端驗證，不使用前端寫死的示範成員。</p></div></div>
              <div className="team-grid">
                <article className="team-card">
                  <div className="avatar avatar-purple">{user.display_name.slice(0, 1)}</div>
                  <h3>{user.display_name}</h3>
                  <span>{user.role}</span>
                  <p>{user.email}</p>
                </article>
                <article className="team-card"><h3>ADMIN</h3><p>管理遊戲專案、指派缺陷及管理系統資料。</p></article>
                <article className="team-card"><h3>DEVELOPER</h3><p>處理被指派的缺陷、更新修復狀態及回覆留言。</p></article>
                <article className="team-card"><h3>TESTER</h3><p>回報缺陷、追蹤處理進度及驗證修復結果。</p></article>
              </div>
            </section>
          ) : (
            <>
              {view === 'overview' && (
                <section className="stats-grid" aria-label="缺陷統計">
                  <article className="stat-card"><div className="stat-top"><span>全部缺陷</span><span className="stat-icon icon-violet">▤</span></div><div className="stat-number">{totalBugs}</div><div className="stat-foot">資料庫中的缺陷總數</div></article>
                  <article className="stat-card"><div className="stat-top"><span>待處理</span><span className="stat-icon icon-red">◷</span></div><div className="stat-number">{openCount}</div><div className="stat-foot">NEW 或 REOPENED</div><div className="stat-line red-line"><i style={{ width: `${Math.min(100, openCount / Math.max(1, totalBugs) * 100)}%` }} /></div></article>
                  <article className="stat-card"><div className="stat-top"><span>處理中</span><span className="stat-icon icon-blue">⚒</span></div><div className="stat-number">{inProgressCount}</div><div className="stat-foot">IN_PROGRESS 或 RETESTING</div><div className="stat-line blue-line"><i style={{ width: `${Math.min(100, inProgressCount / Math.max(1, bugs.length) * 100)}%` }} /></div></article>
                  <article className="stat-card"><div className="stat-top"><span>已結案</span><span className="stat-icon icon-green">✓</span></div><div className="stat-number">{closedCount}</div><div className="stat-foot">已完成複測並結案</div><div className="stat-line green-line"><i style={{ width: `${Math.min(100, closedCount / Math.max(1, bugs.length) * 100)}%` }} /></div></article>
                </section>
              )}

              {view === 'overview' && (
                <section className="insight-grid section-space">
                  <article className="insight-card">
                    <div className="section-heading"><div><h2>缺陷處理概況</h2><p>依資料庫目前狀態統計</p></div><span className="period-pill">即時資料</span></div>
                    <div className="status-visual">
                      <div className="donut" style={{ background: `conic-gradient(#7065f0 0 ${bugs.length ? closedCount / bugs.length * 100 : 0}%, #4c9cf5 ${bugs.length ? closedCount / bugs.length * 100 : 0}% ${bugs.length ? (closedCount + inProgressCount) / bugs.length * 100 : 0}%, #f3a64a ${bugs.length ? (closedCount + inProgressCount) / bugs.length * 100 : 0}% 100%)` }}><div><strong>{bugs.length}</strong><span>總缺陷</span></div></div>
                      <div className="legend-list"><div><i className="legend-dot dot-violet" /><span>已結案</span><strong>{closedCount}</strong></div><div><i className="legend-dot dot-blue" /><span>處理中</span><strong>{inProgressCount}</strong></div><div><i className="legend-dot dot-orange" /><span>待處理</span><strong>{openCount}</strong></div></div>
                    </div>
                  </article>
                  <article className="insight-card projects-summary">
                    <div className="section-heading"><div><h2>近期專案</h2><p>目前可使用的遊戲專案</p></div><button className="subtle-link" onClick={() => setView('projects')}>全部專案 →</button></div>
                    {activeProjects.slice(0, 4).map((project) => <div className="mini-project" key={project.project_id}><div className="project-thumb thumb-eclipse">{project.project_key.slice(0, 1)}</div><div className="mini-project-info"><strong>{project.name}</strong><span>{project.project_key}</span></div><strong className="progress-value">{bugs.filter((bug) => bug.project_id === project.project_id).length} 件</strong></div>)}
                    {activeProjects.length === 0 && <p>目前沒有啟用中的專案。</p>}
                  </article>
                </section>
              )}

              <section className="issues-section section-space" id="issues">
                <div className="section-heading issues-heading"><div><h2>{view === 'issues' ? '缺陷列表' : '最近回報的缺陷'}</h2><p>追蹤、搜尋並查看資料庫中的遊戲測試問題。</p></div><button className="outline-button" onClick={() => setView('issues')}>查看全部 <span>→</span></button></div>
                <div className="table-toolbar">
                  <div className="filter-tabs">
                    <button className={statusFilter === 'ALL' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('ALL')}>全部 <span>{bugs.length}</span></button>
                    <button className={statusFilter === 'NEW' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('NEW')}>待處理</button>
                    <button className={statusFilter === 'IN_PROGRESS' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('IN_PROGRESS')}>處理中</button>
                    <button className={statusFilter === 'RETESTING' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('RETESTING')}>等待複測</button>
                    <button className={statusFilter === 'CLOSED' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('CLOSED')}>已結案</button>
                    <button className={statusFilter === 'REOPENED' ? 'filter-tab selected' : 'filter-tab'} onClick={() => setStatusFilter('REOPENED')}>重新開啟</button>
                  </div>
                  <label className="search-box"><span>⌕</span><input aria-label="搜尋缺陷" placeholder="搜尋 ID、標題、專案…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                  <select aria-label="依嚴重程度篩選" value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value as 'ALL' | Severity)}><option value="ALL">全部嚴重程度</option><option value="CRITICAL">緊急</option><option value="HIGH">高</option><option value="MEDIUM">中</option><option value="LOW">低</option></select>
                </div>
                <div className="table-scroll">
                  <table className="bug-table">
                    <thead><tr><th>缺陷資訊</th><th>專案 / 平台</th><th>嚴重程度</th><th>狀態</th><th>負責人</th><th>最近更新</th></tr></thead>
                    <tbody>
                      {(view === 'overview' ? dashboardRecentItems : visibleBugs).map((bug) => (
                        <tr key={bug.bug_id}>
                          <td><div className="bug-title-cell"><span className="bug-id">{bug.bug_id.slice(0, 8).toUpperCase()}</span><strong><button type="button" className="text-button" style={{ padding: 0, textAlign: 'left' }} onClick={() => void openBugDetail(bug)}>{bug.title}</button></strong></div></td>
                          <td><div className="project-cell"><strong>{bug.project_key} · {bug.project_name}</strong><span>{platformLabels[bug.platform]} · {bug.build_version}</span></div></td>
                          <td><span className={`severity severity-${bug.severity.toLowerCase()}`}><i />{severityLabels[bug.severity]}</span></td>
                          <td><span className={`status ${statusClass(bug.status)}`}><i />{statusLabels[bug.status]}</span></td>
                          <td><div className="assignee"><span className={`avatar avatar-${bug.assignee_name ? 'blue' : 'purple'}`}>{bug.assignee_name ? bug.assignee_name.slice(0, 1) : '?'}</span><span>{bug.assignee_name || '未指派'}</span></div></td>
                          <td className="updated-cell">{formatDate(bug.updated_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {visibleBugs.length === 0 && <div className="empty-state"><span>⌕</span><strong>找不到符合條件的缺陷</strong><p>請更改搜尋關鍵字或篩選條件。</p><button onClick={() => { setSearch(''); setStatusFilter('ALL'); setSeverityFilter('ALL'); }}>清除篩選</button></div>}
                </div>
                <div className="table-footer"><span>顯示 {visibleBugs.length ? 1 : 0}–{Math.min(visibleBugs.length, view === 'overview' ? 5 : visibleBugs.length)} 筆，共 {visibleBugs.length} 筆</span><span className="demo-note">資料來源：PostgreSQL</span></div>
              </section>
            </>
          )}
          <footer className="page-footer"><span>© 2026 GameTrack · 遊戲測試工作區</span><span><i className="footer-dot" /> PostgreSQL connected</span></footer>
        </div>
      </main>

      {showBugModal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowBugModal(false); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-header"><div><span className="modal-eyebrow">BUG REPORT</span><h2 id="modal-title">回報新缺陷</h2><p>請提供可重現問題的完整資訊。</p></div><button className="modal-close" aria-label="關閉" onClick={() => setShowBugModal(false)}>×</button></div>
            <form onSubmit={submitBug} className="bug-form">
              <label>所屬專案 <span>*</span><select value={bugForm.project_id} onChange={(event) => setBugForm({ ...bugForm, project_id: event.target.value })} required><option value="">請選擇專案</option>{activeProjects.map((project) => <option key={project.project_id} value={project.project_id}>{project.project_key} · {project.name}</option>)}</select></label>
              <label>缺陷標題 <span>*</span><input value={bugForm.title} onChange={(event) => setBugForm({ ...bugForm, title: event.target.value })} minLength={5} maxLength={120} placeholder="例如：Character falls through the floor" required /></label>
              <label>問題描述 <span>*</span><textarea value={bugForm.description} onChange={(event) => setBugForm({ ...bugForm, description: event.target.value })} minLength={20} maxLength={3000} placeholder="Describe the issue and when it occurs." rows={3} required /></label>
              <label>重現步驟 <span>*</span><textarea value={bugForm.steps_to_reproduce} onChange={(event) => setBugForm({ ...bugForm, steps_to_reproduce: event.target.value })} minLength={10} maxLength={3000} placeholder={'1. Launch the game.\n2. Enter the demo level.\n3. Repeat the action.'} rows={3} required /></label>
              <label>預期結果 <span>*</span><textarea value={bugForm.expected_result} onChange={(event) => setBugForm({ ...bugForm, expected_result: event.target.value })} minLength={5} maxLength={1000} rows={2} required /></label>
              <label>實際結果 <span>*</span><textarea value={bugForm.actual_result} onChange={(event) => setBugForm({ ...bugForm, actual_result: event.target.value })} minLength={5} maxLength={1000} rows={2} required /></label>
              <div className="form-two-col">
                <label>平台<select value={bugForm.platform} onChange={(event) => setBugForm({ ...bugForm, platform: event.target.value as Platform })}><option value="PC">PC</option><option value="ANDROID">Android</option><option value="IOS">iOS</option><option value="CONSOLE">Console</option><option value="OTHER">Other</option></select></label>
                <label>Build Version<input value={bugForm.build_version} onChange={(event) => setBugForm({ ...bugForm, build_version: event.target.value })} minLength={1} maxLength={40} required /></label>
              </div>
              <label>嚴重程度<select value={bugForm.severity} onChange={(event) => setBugForm({ ...bugForm, severity: event.target.value as Severity })}><option value="CRITICAL">緊急</option><option value="HIGH">高</option><option value="MEDIUM">中</option><option value="LOW">低</option></select></label>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <div className="modal-actions"><button type="button" className="outline-button" onClick={() => setShowBugModal(false)}>取消</button><button type="submit" className="primary-button">寫入資料庫並建立缺陷 <span>→</span></button></div>
            </form>
          </section>
        </div>
      )}

      {showBugDetail && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowBugDetail(false);
          }}
        >
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bug-detail-title"
            style={{ width: 'min(920px, calc(100vw - 32px))', maxWidth: 920, maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="modal-header">
              <div>
                <span className="modal-eyebrow">BUG DETAILS</span>
                <h2 id="bug-detail-title">{selectedBug?.title || '缺陷詳細資料'}</h2>
                <p>{selectedBug ? `${selectedBug.project_key} · ${selectedBug.project_name}` : '正在載入缺陷資料…'}</p>
              </div>
              <button className="modal-close" aria-label="關閉" onClick={() => setShowBugDetail(false)}>×</button>
            </div>

            {detailLoading && <p style={{ color: '#64748b' }}>正在載入詳細資料、狀態歷史與留言…</p>}
            {detailError && <p className="form-error" role="alert">{detailError}</p>}

            {selectedBug && (
              <div style={{ display: 'grid', gap: 22 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
                  <div className="insight-card"><span style={{ color: '#64748b', fontSize: 12 }}>嚴重程度</span><h3 style={{ margin: '8px 0 0' }}>{severityLabels[selectedBug.severity]}</h3></div>
                  <div className="insight-card"><span style={{ color: '#64748b', fontSize: 12 }}>目前狀態</span><h3 style={{ margin: '8px 0 0' }}>{statusLabels[selectedBug.status]}</h3></div>
                  <div className="insight-card"><span style={{ color: '#64748b', fontSize: 12 }}>回報人</span><h3 style={{ margin: '8px 0 0', fontSize: 16 }}>{selectedBug.reporter_name}</h3></div>
                  <div className="insight-card"><span style={{ color: '#64748b', fontSize: 12 }}>負責人</span><h3 style={{ margin: '8px 0 0', fontSize: 16 }}>{selectedBug.assignee_name || '未指派'}</h3></div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
                  <section className="insight-card">
                    <h3 style={{ marginTop: 0 }}>問題描述</h3>
                    <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{selectedBug.description}</p>
                    <h3>重現步驟</h3>
                    <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{selectedBug.steps_to_reproduce}</p>
                  </section>
                  <section className="insight-card">
                    <h3 style={{ marginTop: 0 }}>預期結果</h3>
                    <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{selectedBug.expected_result}</p>
                    <h3>實際結果</h3>
                    <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{selectedBug.actual_result}</p>
                    <p style={{ color: '#64748b', fontSize: 13 }}>平台：{platformLabels[selectedBug.platform]} · Build：{selectedBug.build_version}</p>
                    <p style={{ color: '#64748b', fontSize: 13 }}>建立：{formatDate(selectedBug.created_at)} · 更新：{formatDate(selectedBug.updated_at)}</p>
                    {selectedBug.closed_at && <p style={{ color: '#64748b', fontSize: 13 }}>結案：{formatDate(selectedBug.closed_at)}</p>}
                  </section>
                </div>

                <section className="insight-card">
                  <h3 style={{ marginTop: 0 }}>負責人指派</h3>
                  <p style={{ color: '#64748b', fontSize: 13 }}>
                    目前負責人：{selectedBug.assignee_name || '未指派'}
                  </p>
                  {isAdmin ? (
                    <div style={{ display: 'grid', gap: 10 }}>
                      <label style={{ display: 'grid', gap: 6 }}>
                        指派給開發人員
                        <select
                          value={assignmentSelection}
                          onChange={(event) => setAssignmentSelection(event.target.value)}
                          disabled={assignmentBusy || selectedBug.status === 'CLOSED'}
                        >
                          <option value="">未指派</option>
                          {developers.map((developer) => (
                            <option key={developer.user_id} value={developer.user_id}>
                              {developer.display_name} ({developer.email})
                            </option>
                          ))}
                        </select>
                      </label>
                      {developers.length === 0 && (
                        <p style={{ color: '#b45309', fontSize: 13, margin: 0 }}>
                          目前沒有啟用中的開發人員帳號。
                        </p>
                      )}
                      {assignmentError && <p className="form-error" role="alert">{assignmentError}</p>}
                      <div>
                        <button
                          type="button"
                          className="primary-button"
                          disabled={assignmentBusy || selectedBug.status === 'CLOSED' || assignmentSelection === (selectedBug.assignee_id || '')}
                          onClick={() => void updateSelectedBugAssignee()}
                        >
                          {assignmentBusy ? '更新中…' : assignmentSelection ? '更新指派' : '解除指派'}
                        </button>
                      </div>
                      {selectedBug.status === 'CLOSED' && (
                        <p style={{ color: '#64748b', fontSize: 12, margin: 0 }}>已結案的缺陷不能變更負責人。</p>
                      )}
                    </div>
                  ) : (
                    <p style={{ color: '#64748b', fontSize: 13, marginBottom: 0 }}>
                      只有管理員可以變更缺陷負責人。
                    </p>
                  )}
                </section>

                <section className="insight-card">
                  <h3 style={{ marginTop: 0 }}>狀態管理</h3>
                  <p style={{ color: '#64748b', fontSize: 13 }}>目前狀態：{statusLabels[selectedBug.status]}（{selectedBug.status}）</p>
                  {getAvailableTransitions(selectedBug).length > 0 ? (
                    <div style={{ display: 'grid', gap: 10 }}>
                      <label style={{ display: 'grid', gap: 6 }}>變更說明（選填）
                        <input value={statusNote} onChange={(event) => setStatusNote(event.target.value)} maxLength={500} placeholder="例如：Fix completed; ready for QA verification." />
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {getAvailableTransitions(selectedBug).map((nextStatus) => (
                          <button
                            key={nextStatus}
                            type="button"
                            className="primary-button"
                            disabled={statusBusy}
                            onClick={() => void updateSelectedBugStatus(nextStatus)}
                          >
                            {statusBusy ? '處理中…' : `轉為：${statusLabels[nextStatus]}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p style={{ color: '#64748b' }}>目前角色或缺陷狀態沒有可執行的狀態轉換。</p>
                  )}
                </section>

                <section className="insight-card">
                  <h3 style={{ marginTop: 0 }}>狀態歷史（{bugHistory.length}）</h3>
                  {bugHistory.length === 0 ? <p>尚無狀態紀錄。</p> : (
                    <div style={{ display: 'grid', gap: 12 }}>
                      {bugHistory.map((item) => (
                        <div key={item.history_id} style={{ borderLeft: '3px solid #7065f0', padding: '2px 0 2px 12px' }}>
                          <strong>{item.old_status || '初始'} → {item.new_status}</strong>
                          <div style={{ color: '#64748b', fontSize: 13 }}>{item.changed_by_name} · {formatDate(item.created_at)}</div>
                          {item.change_note && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{item.change_note}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="insight-card">
                  <h3 style={{ marginTop: 0 }}>討論留言（{bugComments.length}）</h3>
                  <div style={{ display: 'grid', gap: 12, marginBottom: 16 }}>
                    {bugComments.map((comment) => (
                      <article key={comment.comment_id} style={{ background: '#f8fafc', borderRadius: 10, padding: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                          <strong>{comment.author_name}</strong>
                          <span style={{ color: '#64748b', fontSize: 12 }}>{formatDate(comment.created_at)}</span>
                        </div>
                        <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{comment.content}</p>
                      </article>
                    ))}
                    {bugComments.length === 0 && <p>目前沒有留言。</p>}
                  </div>
                  <form onSubmit={submitBugComment} style={{ display: 'grid', gap: 10 }}>
                    <label style={{ display: 'grid', gap: 6 }}>新增留言
                      <textarea value={commentDraft} onChange={(event) => setCommentDraft(event.target.value)} minLength={1} maxLength={2000} rows={3} placeholder="輸入留言內容…" required />
                    </label>
                    <div><button type="submit" className="primary-button" disabled={commentBusy || !commentDraft.trim()}>{commentBusy ? '送出中…' : '送出留言'}</button></div>
                  </form>
                </section>
              </div>
            )}
          </section>
        </div>
      )}

      {showProjectModal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowProjectModal(false); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="project-modal-title">
            <div className="modal-header"><div><span className="modal-eyebrow">GAME PROJECT</span><h2 id="project-modal-title">建立遊戲專案</h2><p>新專案會直接寫入 PostgreSQL。</p></div><button className="modal-close" aria-label="關閉" onClick={() => setShowProjectModal(false)}>×</button></div>
            <form onSubmit={submitProject} className="bug-form">
              <label>Project Key <span>*</span><input value={projectForm.project_key} onChange={(event) => setProjectForm({ ...projectForm, project_key: event.target.value.toUpperCase() })} minLength={2} maxLength={12} pattern="[A-Z0-9_-]{2,12}" placeholder="例如 GT-RPG-01" required /></label>
              <label>專案名稱 <span>*</span><input value={projectForm.name} onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })} minLength={2} maxLength={100} required /></label>
              <label>專案描述<textarea value={projectForm.description} onChange={(event) => setProjectForm({ ...projectForm, description: event.target.value })} maxLength={2000} rows={3} /></label>
              {projectError && <p className="form-error" role="alert">{projectError}</p>}
              <div className="modal-actions"><button type="button" className="outline-button" onClick={() => setShowProjectModal(false)}>取消</button><button type="submit" className="primary-button">建立專案</button></div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
