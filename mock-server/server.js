// Mock Databricks Jobs API server for local development
// Responds to GET /api/2.1/jobs/list with fake job data
//
// Usage:
//   node mock-server/server.js
//   node mock-server/server.js --port 3000
//
// Then configure the extension with:
//   Host:  http://localhost:3000
//   Token: any-value (e.g. "mock-token")

const http = require("http");
const url = require("url");

const PORT = parseInt(process.argv.find((a) => a.startsWith("--port="))?.split("=")[1] ?? "3000");

const JOBS = require("./jobs.json");

// Split into pages to exercise pagination logic (2 jobs per page)
const PAGE_SIZE = 2;
const PAGES = [];
for (let i = 0; i < JOBS.length; i += PAGE_SIZE) {
  PAGES.push(JOBS.slice(i, i + PAGE_SIZE));
}

function pageIndexFromToken(token) {
  const n = parseInt(token, 10);
  return isNaN(n) ? 0 : n;
}

// Static historical runs per job (offsets in ms from now)
const H = (hours) => Date.now() - hours * 3600000;
const HISTORICAL_RUNS = {
  1: [
    { run_id: 1001, job_id: 1, start_time: H(0.5), state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 1002, job_id: 1, start_time: H(6),   state: { life_cycle_state: "TERMINATED", result_state: "FAILED" } },
    { run_id: 1003, job_id: 1, start_time: H(30),  state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
  ],
  2: [
    { run_id: 2001, job_id: 2, start_time: H(1),   state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 2002, job_id: 2, start_time: H(25),  state: { life_cycle_state: "TERMINATED", result_state: "TIMEDOUT" } },
  ],
  3: [
    { run_id: 3001, job_id: 3, start_time: H(2),   state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 3002, job_id: 3, start_time: H(4),   state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 3003, job_id: 3, start_time: H(10),  state: { life_cycle_state: "TERMINATED", result_state: "CANCELED" } },
  ],
  4: [
    { run_id: 4001, job_id: 4, start_time: H(3),   state: { life_cycle_state: "TERMINATED", result_state: "FAILED" } },
  ],
  5: [],
  6: [
    { run_id: 6001, job_id: 6, start_time: H(1),  state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 6002, job_id: 6, start_time: H(24), state: { life_cycle_state: "TERMINATED", result_state: "FAILED" } },
  ],
  7: [
    { run_id: 7001, job_id: 7, start_time: H(2),  state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
  ],
  8: [
    { run_id: 8001, job_id: 8, start_time: H(3),  state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" } },
    { run_id: 8002, job_id: 8, start_time: H(12), state: { life_cycle_state: "TERMINATED", result_state: "FAILED" } },
  ],
};

// Track active runs: run_id -> { job_id, startTime }
const activeRuns = new Map();

function getSimulatedState(run) {
  if (run.cancelled) {
    return { life_cycle_state: "TERMINATED", result_state: "CANCELED" };
  }
  const elapsed = Date.now() - run.startTime;
  if (elapsed < 3000) {
    return { life_cycle_state: "PENDING" };
  } else if (elapsed < 10000) {
    return { life_cycle_state: "RUNNING" };
  } else {
    return { life_cycle_state: "TERMINATED", result_state: "SUCCESS", state_message: "Run completed." };
  }
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  console.log(`${req.method} ${req.url}`);

  if (req.method === "GET" && parsed.pathname === "/api/2.1/jobs/list") {
    const pageIndex = parsed.query.page_token ? pageIndexFromToken(parsed.query.page_token) : 0;

    if (pageIndex < 0 || pageIndex >= PAGES.length) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Invalid page token" } }));
      return;
    }

    const jobs = PAGES[pageIndex];
    const hasMore = pageIndex + 1 < PAGES.length;
    const body = {
      jobs,
      has_more: hasMore,
      ...(hasMore && { next_page_token: String(pageIndex + 1) }),
    };

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  } else if (req.method === "GET" && parsed.pathname === "/api/2.1/jobs/get") {
    const job_id = parseInt(parsed.query.job_id, 10);
    const job = JOBS.find((j) => j.job_id === job_id);
    if (!job) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: `Job ${job_id} not found` } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(job));
  } else if (req.method === "POST" && parsed.pathname === "/api/2.1/jobs/run-now") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        const { job_id, notebook_params } = JSON.parse(body);
        const run_id = Math.floor(Math.random() * 90000) + 10000;
        activeRuns.set(run_id, { runId: run_id, job_id, startTime: Date.now() });
        console.log(`  -> Triggered job ${job_id}, run_id=${run_id}`);
        if (notebook_params) {
          console.log(`  -> Params: ${JSON.stringify(notebook_params)}`);
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id }));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Invalid request body" } }));
      }
    });
  } else if (req.method === "GET" && parsed.pathname === "/api/2.1/jobs/runs/list") {
    const job_id = parseInt(parsed.query.job_id, 10);
    const limit = parseInt(parsed.query.limit ?? "5", 10);
    const historical = HISTORICAL_RUNS[job_id] ?? [];
    const active = [...activeRuns.values()]
      .filter((r) => r.job_id === job_id)
      .map((r) => ({ run_id: r.runId, job_id, start_time: r.startTime, state: getSimulatedState(r) }));
    const runs = [...active, ...historical].slice(0, limit);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ runs }));
  } else if (req.method === "POST" && parsed.pathname === "/api/2.1/jobs/runs/cancel") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        const { run_id } = JSON.parse(body);
        const run = activeRuns.get(run_id);
        if (run) {
          run.cancelled = true;
          console.log(`  -> Cancelled run ${run_id}`);
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({}));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Invalid request body" } }));
      }
    });
  } else if (req.method === "GET" && parsed.pathname === "/api/2.1/jobs/runs/get") {
    const run_id = parseInt(parsed.query.run_id, 10);
    const run = activeRuns.get(run_id);
    if (!run) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: `Run ${run_id} not found` } }));
      return;
    }
    const state = getSimulatedState(run);
    console.log(`  -> Run ${run_id} state: ${state.life_cycle_state}${state.result_state ? `/${state.result_state}` : ""}`);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id, state }));
  } else {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Not found" } }));
  }
});

server.listen(PORT, () => {
  console.log(`Mock Databricks server running at http://localhost:${PORT}`);
  console.log(`Configure the extension with:`);
  console.log(`  Host:  http://localhost:${PORT}`);
  console.log(`  Token: mock-token`);
});
