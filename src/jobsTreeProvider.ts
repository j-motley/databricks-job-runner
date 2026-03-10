import * as vscode from "vscode";
import { DatabricksClient, DatabricksJob, DatabricksRun } from "./databricksClient";

const TERMINAL_STATES = new Set(["TERMINATED", "SKIPPED", "INTERNAL_ERROR"]);

function iconForRun(run: DatabricksRun): vscode.ThemeIcon {
  const { life_cycle_state, result_state } = run.state;
  if (life_cycle_state === "TERMINATED" || life_cycle_state === "SKIPPED") {
    switch (result_state) {
      case "SUCCESS":  return new vscode.ThemeIcon("pass", new vscode.ThemeColor("testing.iconPassed"));
      case "FAILED":   return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
      case "TIMEDOUT": return new vscode.ThemeIcon("clock", new vscode.ThemeColor("testing.iconFailed"));
      case "CANCELED": return new vscode.ThemeIcon("circle-slash", new vscode.ThemeColor("testing.iconSkipped"));
      default:         return new vscode.ThemeIcon("circle-outline");
    }
  }
  if (life_cycle_state === "INTERNAL_ERROR") {
    return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
  }
  return new vscode.ThemeIcon("sync~spin");
}

function formatTime(epochMs: number): string {
  const diffMins = Math.floor((Date.now() - epochMs) / 60000);
  if (diffMins < 1)  return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

export class RunTreeItem extends vscode.TreeItem {
  constructor(readonly run: DatabricksRun) {
    super(`Run #${run.run_id}`, vscode.TreeItemCollapsibleState.None);
    this.description = run.start_time ? formatTime(run.start_time) : undefined;
    this.tooltip = `State: ${run.state.life_cycle_state}${run.state.result_state ? ` / ${run.state.result_state}` : ""}`;
    this.iconPath = iconForRun(run);
    this.contextValue = TERMINAL_STATES.has(run.state.life_cycle_state)
      ? "databricksRun"
      : "databricksRunActive";
  }
}

export class JobTreeItem extends vscode.TreeItem {
  constructor(readonly job: DatabricksJob, lastRun?: DatabricksRun) {
    super(job.settings.name, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = `#${job.job_id}`;
    this.tooltip = `Job ID: ${job.job_id}`;
    this.iconPath = lastRun ? iconForRun(lastRun) : new vscode.ThemeIcon("play-circle");
    this.contextValue = "databricksJob";
  }
}

export class JobsTreeProvider implements vscode.TreeDataProvider<JobTreeItem | RunTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<JobTreeItem | RunTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private client: DatabricksClient | undefined;
  private filterText = "";

  setFilter(text: string): void {
    this.filterText = text;
    this.refresh();
  }

  getFilter(): string {
    return this.filterText;
  }

  setClient(client: DatabricksClient | undefined): void {
    this.client = client;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: JobTreeItem | RunTreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: JobTreeItem | RunTreeItem): Promise<(JobTreeItem | RunTreeItem)[]> {
    if (!this.client) {
      return [];
    }

    if (!element) {
      try {
        const jobs = await this.client.listJobs();
        const lower = this.filterText.toLowerCase();
        const filtered = jobs
          .sort((a, b) => a.settings.name.localeCompare(b.settings.name))
          .filter((job) => !lower || job.settings.name.toLowerCase().includes(lower));
        const latestRuns = await Promise.all(
          filtered.map((job) =>
            this.client!.listRuns(job.job_id, 1).then((runs) => runs[0]).catch(() => undefined)
          )
        );
        return filtered.map((job, i) => new JobTreeItem(job, latestRuns[i]));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to load Databricks jobs: ${message}`);
        return [];
      }
    }

    if (element instanceof JobTreeItem) {
      try {
        const runs = await this.client.listRuns(element.job.job_id);
        return runs.map((run) => new RunTreeItem(run));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to load runs for "${element.job.settings.name}": ${message}`);
        return [];
      }
    }

    return [];
  }
}
