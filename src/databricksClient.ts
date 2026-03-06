import * as https from "https";

export interface DatabricksJob {
  job_id: number;
  settings: {
    name: string;
  };
}

interface ListJobsResponse {
  jobs?: DatabricksJob[];
  has_more?: boolean;
  next_page_token?: string;
}

export class DatabricksClient {
  constructor(
    private readonly host: string,
    private readonly token: string
  ) {}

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

  private get<T>(path: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.normalizedHost());
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
      };

      const req = https.request(options, (res) => {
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
