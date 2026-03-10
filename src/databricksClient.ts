import * as http from "http";
import * as https from "https";

export interface DatabricksJob {
  job_id: number;
  settings: {
    name: string;
  };
}

export interface RunState {
  life_cycle_state: "PENDING" | "RUNNING" | "TERMINATING" | "TERMINATED" | "SKIPPED" | "INTERNAL_ERROR";
  result_state?: "SUCCESS" | "FAILED" | "TIMEDOUT" | "CANCELED";
  state_message?: string;
}

export interface DatabricksRun {
  run_id: number;
  job_id: number;
  start_time?: number;
  state: RunState;
}

interface ListJobsResponse {
  jobs?: DatabricksJob[];
  has_more?: boolean;
  next_page_token?: string;
}

interface GetRunResponse {
  run_id: number;
  state: RunState;
}

export interface JobDetails {
  notebook_task?: {
    base_parameters?: Record<string, string>;
  };
  dbt_task?: {
    workspace_path?: string;
    commands?: string[];
  };
}

export class DatabricksClient {
  constructor(
    private readonly host: string,
    private readonly token: string
  ) {}

  async getJob(jobId: number): Promise<JobDetails> {
    const response = await this.get<{ settings: JobDetails }>(`/api/2.1/jobs/get?job_id=${jobId}`);
    return response.settings;
  }

  async runJob(jobId: number, notebookParams?: Record<string, string>): Promise<number> {
    const body: Record<string, unknown> = { job_id: jobId };
    if (notebookParams && Object.keys(notebookParams).length > 0) {
      body.notebook_params = notebookParams;
    }
    const response = await this.post<{ run_id: number }>("/api/2.1/jobs/run-now", body);
    return response.run_id;
  }

  async cancelRun(runId: number): Promise<void> {
    await this.post<Record<string, never>>("/api/2.1/jobs/runs/cancel", { run_id: runId });
  }

  async listRuns(jobId: number, limit = 5): Promise<DatabricksRun[]> {
    const response = await this.get<{ runs?: DatabricksRun[] }>(
      `/api/2.1/jobs/runs/list?job_id=${jobId}&limit=${limit}`
    );
    return response.runs ?? [];
  }

  async getRunStatus(runId: number): Promise<RunState> {
    const response = await this.get<GetRunResponse>(`/api/2.1/jobs/runs/get?run_id=${runId}`);
    return response.state;
  }

  async listJobs(): Promise<DatabricksJob[]> {
    const jobs: DatabricksJob[] = [];
    let pageToken: string | undefined;

    do {
      const query = pageToken ? `?page_token=${encodeURIComponent(pageToken)}` : "";
      const response = await this.get<ListJobsResponse>(`/api/2.1/jobs/list${query}`);
      if (response.jobs) {
        jobs.push(...response.jobs);
      }
      pageToken = response.has_more ? response.next_page_token : undefined;
    } while (pageToken);

    return jobs;
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.normalizedHost());
      const isHttps = url.protocol === "https:";
      const transport = isHttps ? https : http;
      const payload = JSON.stringify(body);
      const options = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      };

      const req = transport.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const responseBody = Buffer.concat(chunks).toString();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(responseBody) as T);
            } catch {
              reject(new Error(`Failed to parse response: ${responseBody}`));
            }
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${responseBody}`));
          }
        });
      });

      req.on("error", reject);
      req.write(payload);
      req.end();
    });
  }

  private get<T>(path: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.normalizedHost());
      const isHttps = url.protocol === "https:";
      const transport = isHttps ? https : http;
      const options = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
      };

      const req = transport.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(body) as T);
            } catch {
              reject(new Error(`Failed to parse response: ${body}`));
            }
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${body}`));
          }
        });
      });

      req.on("error", reject);
      req.end();
    });
  }

  private normalizedHost(): string {
    const host = this.host.trim();
    return host.startsWith("http") ? host : `https://${host}`;
  }
}
