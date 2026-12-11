// Site health check: starts the nightly "E2E click test" GitHub workflow on demand and shows its recent runs.
// The test itself runs on GitHub against a throwaway copy of the app (see e2e/crawl.js), never this server's data.
//
//   GITHUB_TOKEN          fine-grained token for the DentCenter repo with "Actions: Read and write"
//   GITHUB_REPO           default kevanaenterprises-bot/DentCenter
//   GITHUB_E2E_WORKFLOW   default e2e.yml
//   GITHUB_E2E_REF        branch to test, default main
const REPO = () => process.env.GITHUB_REPO || 'kevanaenterprises-bot/DentCenter';
const WORKFLOW = () => process.env.GITHUB_E2E_WORKFLOW || 'e2e.yml';
const REF = () => process.env.GITHUB_E2E_REF || 'main';

module.exports = function register({ route, send, readBody, HttpError, ADMIN }) {
  async function gh(method, path, body) {
    const token = process.env.GITHUB_TOKEN;
    if (!token) throw new HttpError(400, 'GITHUB_TOKEN is not set on the server, so the test can\'t be started from here. See the README (Site health check).');
    let res;
    try {
      res = await fetch(`https://api.github.com/repos/${REPO()}/actions/workflows/${WORKFLOW()}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'dentcenter', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
      });
    } catch (e) { throw new HttpError(502, `Couldn't reach GitHub (${e.cause?.code || e.message}). Try again in a minute.`); }
    const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(502, `GitHub said ${res.status}: ${data.message || 'request failed'}`);
    return data;
  }

  route('GET', '/api/admin/e2e', ADMIN, async (req, res) => {
    const base = { configured: !!process.env.GITHUB_TOKEN, repo: REPO(), workflow: WORKFLOW(), branch: REF(),
      actionsUrl: `https://github.com/${REPO()}/actions/workflows/${WORKFLOW()}` };
    if (!base.configured) return send(res, 200, { ...base, runs: [] });
    try {
      const d = await gh('GET', '/runs?per_page=8');
      send(res, 200, { ...base, runs: (d.workflow_runs || []).map(r => ({
        id: r.id, number: r.run_number, status: r.status, conclusion: r.conclusion, event: r.event,
        title: r.display_title, branch: r.head_branch, started: r.run_started_at || r.created_at, updated: r.updated_at, url: r.html_url,
      })) });
    } catch (e) { send(res, 200, { ...base, runs: [], error: e.message }); }
  });

  route('POST', '/api/admin/e2e/run', ADMIN, async (req, res, p, me) => {
    await readBody(req).catch(() => ({}));
    await gh('POST', '/dispatches', { ref: REF(), inputs: { requested_by: me.name || me.username } });
    send(res, 200, { message: 'Test started on GitHub. It takes about 10–20 minutes; this page shows the result when it\'s done.' });
  });
};
