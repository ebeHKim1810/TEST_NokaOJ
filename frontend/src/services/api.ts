import { BRAND_CONFIG } from '../config/brand';
import { ContestItem } from '../types';

const TOKEN_KEY = 'noka_judge_token';

interface CacheEntry {
  expiresAt: number;
  data: any;
}

const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<any>>();

export function clearApiCache(prefix?: string): void {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.includes(prefix)) responseCache.delete(key);
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  clearApiCache();
}

interface RequestOptions extends RequestInit {
  cacheTtlMs?: number;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { cacheTtlMs = 0, ...fetchOptions } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const token = getStoredToken();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${BRAND_CONFIG.apiBaseUrl}${normalizedPath}`;
  const cacheKey = `${token ? 'auth' : 'anon'}:${url}`;

  if (method === 'GET' && cacheTtlMs > 0) {
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
    const existing = inFlightRequests.get(cacheKey);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const headers: Record<string, string> = {
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!(fetchOptions.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const execute = async (): Promise<T> => {
    const res = await fetch(url, {
      ...fetchOptions,
      headers,
    });

    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      let hasApiDetail = false;
      try {
        const data = await res.json();
        if (typeof data.detail === 'string') {
          msg = data.detail;
          hasApiDetail = true;
        } else if (data.detail?.message) {
          msg = data.detail.message;
          hasApiDetail = true;
        } else if (Array.isArray(data.detail) && data.detail.length > 0) {
          // FastAPI/Pydantic validation errors (422)
          msg = data.detail
            .map((d: any) => {
              const loc = Array.isArray(d?.loc) ? d.loc.filter((x: any) => x !== 'body').join('.') : '';
              return loc ? `${loc}: ${d?.msg ?? ''}` : String(d?.msg ?? '');
            })
            .join('; ');
          hasApiDetail = true;
        }
      } catch {
        // Non-JSON response (e.g. static host 404 when Backend URL is not configured)
      }
      if (!hasApiDetail && res.status === 404 && BRAND_CONFIG.apiBaseUrl.startsWith('/')) {
        msg = `Không tìm thấy API Backend (404 tại ${url}). Hãy kiểm tra Backend đã được deploy online và cấu hình biến môi trường VITE_API_BASE_URL trên Vercel.`;
      }
      throw new Error(msg);
    }

    const parsed = (await res.json()) as T;
    if (method === 'GET' && cacheTtlMs > 0) {
      if (responseCache.size > 200) {
        const firstKey = responseCache.keys().next().value;
        if (firstKey) responseCache.delete(firstKey);
      }
      responseCache.set(cacheKey, { expiresAt: Date.now() + cacheTtlMs, data: parsed });
    } else if (method !== 'GET') {
      clearApiCache();
    }
    return parsed;
  };

  if (method === 'GET' && cacheTtlMs > 0) {
    const promise = execute().finally(() => {
      inFlightRequests.delete(cacheKey);
    });
    inFlightRequests.set(cacheKey, promise);
    return promise;
  }

  return execute();
}

interface ContestLinkInfo {
  id: number;
  status: string;
  has_password?: boolean;
  password_verified?: boolean;
}

const CONTEST_CACHE_TTL_MS = 45_000;

function prefetchContest(c: ContestLinkInfo): void {
  // Upcoming contests need a fresh server_time for the countdown, and locked ones
  // change as soon as the password is entered, so neither may come from an early fetch.
  if (c.status === 'UPCOMING' || (c.has_password && !c.password_verified)) return;
  request<any>(`/contests/${c.id}`, { cacheTtlMs: CONTEST_CACHE_TTL_MS }).catch(() => {});
}

/** Spread onto a contest link to start loading the contest just before it is opened. */
export function contestPrefetchHandlers(c: ContestLinkInfo) {
  const run = () => prefetchContest(c);
  return { onMouseEnter: run, onFocus: run, onTouchStart: run };
}

/** The contest's row from the last loaded contest list, to show while its details load. */
export function peekListedContest(id: string | number): ContestItem | null {
  const key = `${getStoredToken() ? 'auth' : 'anon'}:${BRAND_CONFIG.apiBaseUrl}/contests`;
  const items: ContestItem[] = responseCache.get(key)?.data?.items || [];
  return items.find((c) => String(c.id) === String(id)) || null;
}

export const api = {
  // Lightweight keep-alive / warmup ping (zero DB queries)
  pingHealth: () =>
    fetch(`${BRAND_CONFIG.apiBaseUrl}/health`, { method: 'GET' }).catch(() => undefined),

  // Public config & auth
  getPublicConfig: () =>
    request<{
      site_name: string;
      allow_registration: boolean;
      ui_mode?: 'vip' | 'classic';
      ambient_effect?: 'none' | 'snow' | 'sakura' | 'apricot' | 'stardust';
    }>('/admin/public-config', {
      cacheTtlMs: 180_000,
    }),
  getUiTheme: () =>
    request<{
      ui_mode: 'vip' | 'classic';
      ambient_effect?: 'none' | 'snow' | 'sakura' | 'apricot' | 'stardust';
    }>('/settings/ui-theme', {
      cacheTtlMs: 180_000,
    }),
  updateUiTheme: (payload: {
    ui_mode?: 'vip' | 'classic';
    ambient_effect?: 'none' | 'snow' | 'sakura' | 'apricot' | 'stardust';
  }) =>
    request<{
      updated: boolean;
      ui_mode: 'vip' | 'classic';
      ambient_effect: 'none' | 'snow' | 'sakura' | 'apricot' | 'stardust';
    }>('/admin/settings/ui-theme', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  login: (username: string, password: string) =>
    request<{ access_token: string; user: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (payload: { username: string; email: string; full_name: string; password: string }) =>
    request<{ access_token: string; user: any }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<any>('/auth/me'),
  changePassword: (current_password: string, new_password: string) =>
    request<{ changed: boolean; access_token: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  // Problems
  listProblems: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return request<any>(`/problems?${qs.toString()}`, { cacheTtlMs: 60_000 });
  },
  getProblem: (codeOrId: string | number, contestId?: number | string) => {
    const qs = contestId ? `?contest_id=${encodeURIComponent(String(contestId))}` : '';
    return request<any>(`/problems/${codeOrId}${qs}`, { cacheTtlMs: 90_000 });
  },
  prefetchProblem: (codeOrId: string | number, contestId?: number | string) => {
    const qs = contestId ? `?contest_id=${encodeURIComponent(String(contestId))}` : '';
    request<any>(`/problems/${codeOrId}${qs}`, { cacheTtlMs: 90_000 }).catch(() => {});
  },
  prefetchNavRoute: (path: string) => {
    if (path === '/problems') {
      request<any>('/problems?sort_by=code&sort_dir=asc&page=1&page_size=20', {
        cacheTtlMs: 60_000,
      }).catch(() => {});
      request<any>('/problems/tags/all', { cacheTtlMs: 180_000 }).catch(() => {});
    } else if (path === '/contests') {
      request<any>('/contests', { cacheTtlMs: 45_000 }).catch(() => {});
    }
  },
  listTags: () =>
    request<{ items: Array<{ id: number; name: string; slug: string }> }>('/problems/tags/all', {
      cacheTtlMs: 180_000,
    }),
  createProblem: (payload: any) =>
    request<any>('/problems', { method: 'POST', body: JSON.stringify(payload) }),
  updateProblem: (id: number, payload: any) =>
    request<any>(`/problems/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  getProblemAccess: (id: number) => request<any>(`/problems/${id}/access`),
  updateProblemAccess: (
    id: number,
    payload: {
      visibility?: string;
      allowed_user_ids?: number[];
      submission_retention_mode?: 'latest' | 'best';
    }
  ) => request<any>(`/problems/${id}/access`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteProblem: (id: number) =>
    request<{
      deleted: boolean;
      id: number;
      code?: string;
      deleted_testcases?: number;
      deleted_submissions?: number;
      deleted_storage_files?: number;
    }>(`/problems/${id}`, { method: 'DELETE' }),
  uploadProblemImage: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{
      url: string;
      path: string;
      filename: string;
      storage_key: string;
      size_bytes: number;
      content_type: string;
    }>('/problems/upload-image', {
      method: 'POST',
      body: fd,
    });
  },
  autoImportProblem: (file: File, signal?: AbortSignal) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{
      title: string;
      description: string;
      input_description: string;
      output_description: string;
      constraints: string;
      samples?: Array<{ input: string; output: string; explanation: string }>;
      sample_input: string;
      sample_output: string;
      explanation: string;
      time_limit_ms: number;
      memory_limit_mb: number;
    }>('/problems/auto-import', {
      method: 'POST',
      body: fd,
      signal,
    });
  },

  // Testcases
  listTestcases: (problemId: number) => request<any>(`/testcases/problem/${problemId}`),
  createTestcase: (problemId: number, payload: any) =>
    request<any>(`/testcases/problem/${problemId}`, { method: 'POST', body: JSON.stringify(payload) }),
  updateTestcase: (testcaseId: number, payload: any) =>
    request<any>(`/testcases/${testcaseId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  saveAllTestcases: (problemId: number, items: any[]) =>
    request<any>(`/testcases/problem/${problemId}/save-all`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  deleteTestcase: (testcaseId: number) =>
    request<any>(`/testcases/${testcaseId}`, { method: 'DELETE' }),
  bulkDeleteTestcases: (
    problemId: number,
    payload: { testcase_ids?: number[]; delete_all?: boolean }
  ) =>
    request<{
      deleted_count: number;
      deleted_storage_files: number;
      problem_id: number;
      delete_all: boolean;
    }>(`/problems/${problemId}/testcases/bulk-delete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createTestcaseGroup: (problemId: number, payload: any) =>
    request<any>(`/testcases/problem/${problemId}/groups`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadTestcasesZip: (problemId: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<any>(`/testcases/problem/${problemId}/upload-zip`, {
      method: 'POST',
      body: fd,
    });
  },
  getTestcasesBackupUrl: (problemId: number) =>
    `${BRAND_CONFIG.apiBaseUrl}/testcases/problem/${problemId}/backup`,

  // Advanced Testcase Generator
  getGeneratorTemplates: () => request<any>('/testcase-generator/templates', { cacheTtlMs: 300_000 }),
  generateTestcases: (payload: any) =>
    request<any>('/testcase-generator/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveGeneratedBatch: (batchId: string, payload: any) =>
    request<any>(`/testcase-generator/batches/${batchId}/save`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBatchDownloadUrl: (batchId: string) =>
    `${BRAND_CONFIG.apiBaseUrl}/testcase-generator/batches/${batchId}/download`,

  // Submissions
  listLanguages: () => request<{ items: any[] }>('/submissions/languages', { cacheTtlMs: 300_000 }),
  runSample: (payload: any) =>
    request<any>('/submissions/run-sample', { method: 'POST', body: JSON.stringify(payload) }),
  runCustomCode: async (payload: {
    source_code: string;
    language: string;
    custom_input: string;
    expected_output?: string;
    problem_id?: number;
    contest_id?: number;
  }): Promise<any> => {
    const token = getStoredToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BRAND_CONFIG.apiBaseUrl}/submissions/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = `Chạy thử thất bại (${res.status})`;
      try {
        const err = await res.json();
        if (typeof err?.detail === 'string') msg = err.detail;
      } catch {
        // Ignore non-JSON error
      }
      throw new Error(msg);
    }
    return res.json();
  },
  submitCode: (payload: any) =>
    request<any>('/submissions', { method: 'POST', body: JSON.stringify(payload) }),
  listSubmissions: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return request<any>(`/submissions?${qs.toString()}`, { cacheTtlMs: 10_000 });
  },
  getSubmission: (id: number | string) => request<any>(`/submissions/${id}`),
  getSubmissionQueue: (id: number | string) =>
    request<{ ahead: number | null }>(`/submissions/${id}/queue`),
  rejudgeSubmission: (id: number) =>
    request<any>(`/submissions/${id}/rejudge`, { method: 'POST' }),
  deleteSubmission: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/submissions/${id}`, { method: 'DELETE' }),
  bulkDeleteSubmissions: (params: {
    problem_id?: number;
    problem_code?: string;
    user_id?: number;
    username?: string;
    delete_all?: boolean;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    });
    return request<{ deleted_count: number }>(`/submissions?${qs.toString()}`, {
      method: 'DELETE',
    });
  },

  // Contests
  listContests: () => request<any>('/contests', { cacheTtlMs: 45_000 }),
  createContest: (payload: any) =>
    request<any>('/contests', { method: 'POST', body: JSON.stringify(payload) }),
  getContest: (id: number | string) => request<any>(`/contests/${id}`, { cacheTtlMs: CONTEST_CACHE_TTL_MS }),
  updateContest: (id: number | string, payload: Record<string, any>) =>
    request<any>(`/contests/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteContestSourceCode: (id: number | string, confirm_text: string) =>
    request<{ deleted_count: number }>(`/contests/${id}/source-code`, {
      method: 'DELETE',
      body: JSON.stringify({ confirm_text }),
    }),
  deleteContest: (id: number | string) =>
    request<any>(`/contests/${id}`, { method: 'DELETE' }),
  registerContest: (id: number | string) =>
    request<any>(`/contests/${id}/register`, { method: 'POST' }),
  joinContest: (id: number | string, password: string) =>
    request<{ joined: boolean; contest_id: number; password_verified: boolean }>(`/contests/${id}/join`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  getScoreboard: (id: number | string, forceFresh = false) =>
    request<any>(`/contests/${id}/scoreboard`, { cacheTtlMs: forceFresh ? 0 : 10_000 }),
  getStandings: (id: number | string, forceFresh = false) =>
    request<any>(`/contests/${id}/standings`, { cacheTtlMs: forceFresh ? 0 : 10_000 }),
  getStandingsStreamUrl: (id: number | string) => {
    const token = getStoredToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${BRAND_CONFIG.apiBaseUrl}/contests/${id}/standings/stream${qs}`;
  },
  getContestAccess: (id: number | string) => request<any>(`/contests/${id}/access`),
  addContestUsers: (id: number | string, payload: { user_ids?: number[]; usernames?: string[] }) =>
    request<any>(`/contests/${id}/access/users`, { method: 'POST', body: JSON.stringify(payload) }),
  removeContestUser: (id: number | string, userId: number) =>
    request<any>(`/contests/${id}/access/users/${userId}`, { method: 'DELETE' }),
  addContestClassroom: (id: number | string, classroom_id: number) =>
    request<any>(`/contests/${id}/access/classrooms`, {
      method: 'POST',
      body: JSON.stringify({ classroom_id }),
    }),
  removeContestClassroom: (id: number | string, classroomId: number) =>
    request<any>(`/contests/${id}/access/classrooms/${classroomId}`, { method: 'DELETE' }),
  sendProctoringEvents: async (
    contestId: number | string,
    payload: {
      session_id: string;
      device_fingerprint?: string;
      events: Array<{
        event_type: string;
        duration_seconds?: number;
        details?: string;
        created_at?: string;
      }>;
    },
    options?: { keepalive?: boolean }
  ): Promise<{ accepted: number; multi_device_detected: boolean }> => {
    const token = getStoredToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BRAND_CONFIG.apiBaseUrl}/contests/${contestId}/proctoring/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      keepalive: Boolean(options?.keepalive),
    });
    if (!res.ok) {
      throw new Error(`Proctoring flush failed (${res.status})`);
    }
    return res.json();
  },
  getContestProctoringSummary: (contestId: number | string) =>
    request<any>(`/contests/${contestId}/proctoring/summary`),
  getStudentProctoringTimeline: (contestId: number | string, userId: number | string) =>
    request<any>(`/contests/${contestId}/proctoring/users/${userId}/timeline`),
  deleteContestProctoringLogs: (
    contestId: number | string,
    payload: { password?: string; confirm_text?: string }
  ) =>
    request<{ deleted: boolean; contest_id: number; deleted_count: number }>(
      `/contests/${contestId}/proctoring-logs`,
      {
        method: 'DELETE',
        body: JSON.stringify(payload),
      }
    ),
  downloadContestProctoringReport: async (
    contestId: number | string,
    format: 'xlsx' | 'csv' | 'pdf'
  ): Promise<string> => {
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(
      `${BRAND_CONFIG.apiBaseUrl}/contests/${contestId}/proctoring/export?format=${format}`,
      { method: 'GET', headers }
    );
    if (!res.ok) {
      let msg = `Không thể xuất báo cáo (${res.status})`;
      try {
        const err = await res.json();
        if (typeof err?.detail === 'string') msg = err.detail;
      } catch {
        // Ignore non-JSON error
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `HKKD_BaoCao_KyThi_${contestId}.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return filename;
  },

  // Classrooms & Assignments
  listClassrooms: () => request<any>('/classrooms', { cacheTtlMs: 20_000 }),
  createClassroom: (payload: any) =>
    request<any>('/classrooms', { method: 'POST', body: JSON.stringify(payload) }),
  joinClassroom: (join_code: string) =>
    request<any>('/classrooms/join', { method: 'POST', body: JSON.stringify({ join_code }) }),
  getClassroom: (id: number | string) => request<any>(`/classrooms/${id}`, { cacheTtlMs: 20_000 }),
  addStudent: (classroomId: number, username_or_email: string) =>
    request<any>(`/classrooms/${classroomId}/students`, {
      method: 'POST',
      body: JSON.stringify({ username_or_email }),
    }),
  removeStudent: (classroomId: number, studentId: number) =>
    request<{ removed: boolean; student_id: number }>(`/classrooms/${classroomId}/students/${studentId}`, {
      method: 'DELETE',
    }),
  importStudents: (classroomId: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<any>(`/classrooms/${classroomId}/students/import`, {
      method: 'POST',
      body: fd,
    });
  },
  getClassroomProgress: (classroomId: number | string) =>
    request<any>(`/classrooms/${classroomId}/progress`, { cacheTtlMs: 15_000 }),
  createAssignment: (payload: any) =>
    request<any>('/assignments', { method: 'POST', body: JSON.stringify(payload) }),
  myAssignments: () => request<any>('/assignments/my', { cacheTtlMs: 20_000 }),

  // Admin & Users
  listUsers: (search = '', limit = 500) =>
    request<any>(`/users?search=${encodeURIComponent(search)}&limit=${limit}`),
  listAdminUsers: (search = '', limit = 500) =>
    request<any>(`/admin/users?search=${encodeURIComponent(search)}&limit=${limit}`),
  createUser: (payload: any) =>
    request<any>('/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (
    id: number,
    payload: {
      username?: string;
      full_name?: string;
      email?: string;
      new_password?: string;
      role?: 'admin' | 'teacher' | 'student';
      roles?: Array<'admin' | 'teacher' | 'student'>;
      is_active?: boolean;
    }
  ) => request<any>(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteUser: (id: number) => request<any>(`/users/${id}`, { method: 'DELETE' }),
  getAdminStats: () => request<any>('/admin/stats', { cacheTtlMs: 20_000 }),
  getAdminStorageStats: (refresh = false) =>
    request<any>(`/admin/storage-stats${refresh ? '?refresh=true' : ''}`, {
      cacheTtlMs: refresh ? 0 : 60_000,
    }),
  getAdminSettings: () => request<any>('/admin/settings'),
  updateAdminSettings: (settings: Record<string, string>) =>
    request<any>('/admin/settings', { method: 'PUT', body: JSON.stringify({ settings }) }),
  listAuditLogs: () => request<{ items: any[]; total?: number }>('/admin/audit-logs'),
  deleteAuditLogs: (payload: {
    confirm_text: string;
    delete_all?: boolean;
    older_than_days?: number;
    ids?: number[];
  }) =>
    request<{ deleted: boolean; deleted_count: number; remaining_count: number }>('/admin/audit-logs', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }),
};
