import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Rate } from 'k6/metrics';

// GameTrack controlled load test.
// Uses one distinct PERF-SEED defect per VU and only updates its title.
// Login cookies are kept in each VU's isolated k6 cookie jar.

const BASE_URL = (__ENV.GT_BASE_URL || 'http://localhost:3001').replace(/\/$/, '');
const TEST_EMAIL = __ENV.GT_TEST_EMAIL || '';
const TEST_PASSWORD = __ENV.GT_TEST_PASSWORD || '';
const PROJECT_KEY = __ENV.GT_PROJECT_KEY || 'PERFTEST';
const VUS = Number.parseInt(__ENV.VUS || '1', 10);
const DURATION = __ENV.DURATION || '30s';

const operationErrors = new Rate('gametrack_operation_errors');

export const options = {
  // Keep the VU's authentication cookie between iterations.
  // k6 otherwise clears the cookie jar after each iteration by default.
  noCookiesReset: true,
  scenarios: {
    gametrack_load: {
      executor: 'constant-vus',
      vus: Number.isInteger(VUS) && VUS > 0 ? VUS : 1,
      duration: DURATION,
    },
  },
  thresholds: {
    'http_req_duration{endpoint:bugs_list}': ['p(95)<2000'],
    'http_req_duration{endpoint:bug_detail}': ['p(95)<2000'],
    'http_req_duration{endpoint:bug_update}': ['p(95)<3000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    gametrack_operation_errors: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)'],
};

const jsonParams = {
  headers: { 'Content-Type': 'application/json' },
  timeout: '30s',
};

// Each VU will receive a distinct PERF-SEED row selected once in setup().
let initialized = false;
let projectId = '';
let assignedBugId = '';
let assignedBugTitle = '';

function checkedRequest(response, checks, label) {
  const ok = check(response, checks);
  operationErrors.add(!ok);
  if (!ok) {
    console.error(`${label} failed: HTTP ${response.status}; body=${String(response.body).slice(0, 500)}`);
  }
  return ok;
}

// Setup runs once before VUs start. It discovers seed IDs before any test
// writes occur, so each VU receives a stable, unique bug row.
export function setup() {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    fail('Set GT_TEST_EMAIL and GT_TEST_PASSWORD before running this test.');
  }

  const loginResponse = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    { ...jsonParams, tags: { endpoint: 'setup_login' } },
  );
  if (!check(loginResponse, { 'setup login returns HTTP 200': (r) => r.status === 200 })) {
    fail(`Setup login failed with HTTP ${loginResponse.status}. Check credentials, server and database.`);
  }

  const projectsResponse = http.get(
    `${BASE_URL}/api/projects`,
    { timeout: '30s', tags: { endpoint: 'project_discovery' } },
  );
  if (!check(projectsResponse, { 'project discovery returns HTTP 200': (r) => r.status === 200 })) {
    fail(`Setup could not load projects: HTTP ${projectsResponse.status}.`);
  }

  const projectsPayload = projectsResponse.json();
  const project = projectsPayload.projects?.find((item) => item.project_key === PROJECT_KEY);
  if (!project?.project_id) {
    fail(`Project ${PROJECT_KEY} was not found or is not active.`);
  }

  const seedListResponse = http.get(
    `${BASE_URL}/api/bugs?project_id=${encodeURIComponent(project.project_id)}&page=1&limit=100`,
    { timeout: '30s', tags: { endpoint: 'seed_discovery' } },
  );
  if (!check(seedListResponse, { 'seed list returns HTTP 200': (r) => r.status === 200 })) {
    fail(`Setup could not load PERF-SEED bugs: HTTP ${seedListResponse.status}.`);
  }

  const seedPayload = seedListResponse.json();
  const seedBugs = (seedPayload.bugs || []).filter(
    (bug) => bug.bug_id && String(bug.title || '').startsWith('PERF-SEED-'),
  );

  if (seedBugs.length < VUS) {
    fail(`Need at least ${VUS} PERF-SEED bugs in the first 100 rows; found ${seedBugs.length}.`);
  }

  return {
    projectId: project.project_id,
    seedBugs: seedBugs.slice(0, VUS).map((bug) => ({
      bugId: bug.bug_id,
      title: bug.title,
    })),
  };
}

function initializeVirtualUser(data) {
  // Every VU logs in independently; cookies are isolated per VU.
  const loginResponse = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    { ...jsonParams, tags: { endpoint: 'login' } },
  );
  if (!checkedRequest(loginResponse, { 'VU login returns HTTP 200': (r) => r.status === 200 }, 'VU login')) {
    fail(`VU ${__VU}: login failed; check credentials, server and database.`);
  }

  // Verify that the per-VU cookie jar received the HttpOnly auth cookie.
  // The token itself is never printed.
  const cookieJar = http.cookieJar();
  const authCookies = cookieJar.cookiesForURL(`${BASE_URL}/api/auth/me`);
  if (!authCookies.gametrack_token || authCookies.gametrack_token.length === 0) {
    fail(`VU ${__VU}: login returned 200 but no gametrack_token cookie was stored.`);
  }

  const authProbe = http.get(
    `${BASE_URL}/api/auth/me`,
    { timeout: '30s', tags: { endpoint: 'auth_probe' } },
  );
  if (!checkedRequest(authProbe, { 'VU auth cookie works': (r) => r.status === 200 }, 'VU auth probe')) {
    fail(`VU ${__VU}: auth cookie was not accepted by /api/auth/me.`);
  }

  const seed = data.seedBugs[__VU - 1];
  if (!seed?.bugId) {
    fail(`VU ${__VU}: no dedicated PERF-SEED bug was assigned.`);
  }

  projectId = data.projectId;
  assignedBugId = seed.bugId;
  assignedBugTitle = seed.title;
  initialized = true;
  console.log(`VU ${__VU} assigned PERF-SEED bug ${assignedBugId}`);
}

export default function (data) {
  if (!initialized) {
    initializeVirtualUser(data);
  }

  // 1) Paginated list query.
  const listResponse = http.get(
    `${BASE_URL}/api/bugs?project_id=${encodeURIComponent(projectId)}&page=1&limit=20`,
    { timeout: '30s', tags: { endpoint: 'bugs_list' } },
  );
  checkedRequest(
    listResponse,
    {
      'bug list returns HTTP 200': (r) => r.status === 200,
      'bug list returns at most 20 rows': (r) => {
        try { return (r.json().bugs || []).length <= 20; } catch (_) { return false; }
      },
    },
    'Bug list',
  );

  // 2) Detail query for this VU's dedicated row.
  const detailResponse = http.get(
    `${BASE_URL}/api/bugs/${assignedBugId}`,
    { timeout: '30s', tags: { endpoint: 'bug_detail' } },
  );
  checkedRequest(
    detailResponse,
    {
      'bug detail returns HTTP 200': (r) => r.status === 200,
      'bug detail identifies the assigned seed bug': (r) => {
        try { return r.json().bug?.bug_id === assignedBugId; } catch (_) { return false; }
      },
    },
    'Bug detail',
  );

  // 3) Update only this VU's own PERF-SEED title. Keep PERF-SEED prefix for cleanup.
  const updateTitle = `${assignedBugTitle.slice(0, 72)} - VU${__VU}-I${__ITER}`.slice(0, 120);
  const updateResponse = http.patch(
    `${BASE_URL}/api/bugs/${assignedBugId}`,
    JSON.stringify({ title: updateTitle }),
    { ...jsonParams, tags: { endpoint: 'bug_update' } },
  );
  checkedRequest(
    updateResponse,
    {
      'bug update returns HTTP 200': (r) => r.status === 200,
      'bug update returns the updated title': (r) => {
        try { return r.json().bug?.title === updateTitle; } catch (_) { return false; }
      },
    },
    'Bug update',
  );

  sleep(1);
}
