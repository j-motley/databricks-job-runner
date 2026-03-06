import * as vscode from "vscode";
import { DatabricksClient, DatabricksJob } from "./databricksClient";

export class JobTreeItem extends vscode.TreeItem {
  constructor(readonly job: DatabricksJob) {
    super(job.settings.name, vscode.TreeItemCollapsibleState.None);
    this.description = `#${job.job_id}`;
    this.tooltip = `Job ID: ${job.job_id}`;
    this.iconPath = new vscode.ThemeIcon("play-circle");
    this.contextValue = "databricksJob";
  }
}

export class JobsTreeProvider implements vscode.TreeDataProvider<JobTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<JobTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private client: DatabricksClient | undefined;

  setClient(client: DatabricksClient | undefined): void {
    this.client = client;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: JobTreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(): Promise<JobTreeItem[]> {
    if (!this.client) {
      return [];
    }

    try {
      const jobs = await this.client.listJobs();
      return jobs
        .sort((a, b) => a.settings.name.localeCompare(b.settings.name))
        .map((job) => new JobTreeItem(job));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Failed to load Databricks jobs: ${message}`);
      return [];
    }
  }
}
