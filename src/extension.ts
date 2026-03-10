import * as vscode from "vscode";
import { DatabricksClient, RunState, JobDetails } from "./databricksClient";
import { JobsTreeProvider, RunTreeItem } from "./jobsTreeProvider";

const POLL_INTERVAL_MS = 5000;
const TERMINAL_STATES = new Set(["TERMINATED", "SKIPPED", "INTERNAL_ERROR"]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollRunStatus(
  client: DatabricksClient,
  runId: number,
  jobName: string
): Promise<void> {
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Databricks: "${jobName}"`,
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: "starting..." });
      while (true) {
        await sleep(POLL_INTERVAL_MS);
        let state: RunState;
        try {
          state = await client.getRunStatus(runId);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`Failed to get run status: ${message}`);
          return;
        }

        if (TERMINAL_STATES.has(state.life_cycle_state)) {
          if (state.result_state === "SUCCESS") {
            vscode.window.showInformationMessage(`"${jobName}" completed successfully (run #${runId})`);
          } else {
            const reason = state.result_state ?? state.life_cycle_state;
            vscode.window.showErrorMessage(`"${jobName}" ${reason.toLowerCase()} (run #${runId})`);
          }
          return;
        }

        progress.report({ message: state.life_cycle_state.toLowerCase() });
      }
    }
  );
}

const SECRET_KEY_TOKEN = "databricksJobRunner.pat";
const SECRET_KEY_HOST = "databricksJobRunner.host";

async function loadClient(secrets: vscode.SecretStorage): Promise<DatabricksClient | undefined> {
  const host = await secrets.get(SECRET_KEY_HOST);
  const token = await secrets.get(SECRET_KEY_TOKEN);
  if (host && token) {
    return new DatabricksClient(host, token);
  }
  return undefined;
}

async function configure(
  secrets: vscode.SecretStorage,
  provider: JobsTreeProvider
): Promise<void> {
  const host = await vscode.window.showInputBox({
    title: "Databricks Workspace URL",
    prompt: "Enter your Databricks workspace URL",
    placeHolder: "https://your-workspace.azuredatabricks.net",
    value: (await secrets.get(SECRET_KEY_HOST)) ?? "",
  });

  if (host === undefined) {
    return;
  }

  const token = await vscode.window.showInputBox({
    title: "Databricks Personal Access Token",
    prompt: "Enter your Databricks Personal Access Token",
    placeHolder: "dapi...",
    password: true,
  });

  if (token === undefined) {
    return;
  }

  await secrets.store(SECRET_KEY_HOST, host.trim());
  await secrets.store(SECRET_KEY_TOKEN, token.trim());

  const client = new DatabricksClient(host.trim(), token.trim());
  provider.setClient(client);
  vscode.window.showInformationMessage("Databricks credentials saved.");
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const provider = new JobsTreeProvider();

  const treeView = vscode.window.createTreeView("databricksJobRunner", {
    treeDataProvider: provider,
    showCollapseAll: true,
  });
  context.subscriptions.push(treeView);

  const client = await loadClient(context.secrets);
  if (client) {
    provider.setClient(client);
  } else {
    vscode.window.showInformationMessage(
      'Databricks Job Runner: run "Databricks: Configure Credentials" to get started.'
    );
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("databricksJobRunner.configure", () =>
      configure(context.secrets, provider)
    ),
    vscode.commands.registerCommand("databricksJobRunner.refresh", () => provider.refresh()),
    vscode.commands.registerCommand("databricksJobRunner.filterJobs", async () => {
      const input = await vscode.window.showInputBox({
        title: "Filter Jobs",
        prompt: "Filter jobs by name (leave empty to clear)",
        value: provider.getFilter(),
        placeHolder: "Type to filter...",
      });
      if (input === undefined) {
        return;
      }
      provider.setFilter(input);
      treeView.description = input || undefined;
      vscode.commands.executeCommand("setContext", "databricksJobRunner.hasFilter", input.length > 0);
    }),
    vscode.commands.registerCommand("databricksJobRunner.clearFilter", () => {
      provider.setFilter("");
      treeView.description = undefined;
      vscode.commands.executeCommand("setContext", "databricksJobRunner.hasFilter", false);
    }),
    vscode.commands.registerCommand("databricksJobRunner.cancelRun", async (item: RunTreeItem) => {
      const client = await loadClient(context.secrets);
      if (!client) {
        vscode.window.showErrorMessage("Databricks credentials not configured.");
        return;
      }
      try {
        await client.cancelRun(item.run.run_id);
        vscode.window.showInformationMessage(`Run #${item.run.run_id} cancelled.`);
        provider.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to cancel run: ${message}`);
      }
    }),
    vscode.commands.registerCommand("databricksJobRunner.openRun", async (item: RunTreeItem) => {
      const host = await context.secrets.get(SECRET_KEY_HOST);
      if (!host) {
        vscode.window.showErrorMessage("Databricks credentials not configured.");
        return;
      }
      const base = host.startsWith("http") ? host : `https://${host}`;
      const uri = vscode.Uri.parse(`${base}/#job/${item.run.job_id}/run/${item.run.run_id}`);
      vscode.env.openExternal(uri);
    }),
    vscode.commands.registerCommand("databricksJobRunner.runJob", async (item: { job: { job_id: number; settings: { name: string } } }) => {
      const client = await loadClient(context.secrets);
      if (!client) {
        vscode.window.showErrorMessage("Databricks credentials not configured.");
        return;
      }
      const jobDetails: JobDetails = await client.getJob(item.job.job_id).catch(() => ({}));
      const baseParams = jobDetails.notebook_task?.base_parameters;
      const dbtTask = jobDetails.dbt_task;
      let notebookParams: Record<string, string> | undefined;

      if (dbtTask) {
        const defaultCommands = dbtTask.commands?.join("\n") ?? "";
        const commandInput = await vscode.window.showInputBox({
          title: `Run "${item.job.settings.name}"`,
          prompt: `DBT workspace: ${dbtTask.workspace_path ?? "(none)"}. Edit commands or leave as-is.`,
          placeHolder: "dbt run --select my_model.sql",
          value: defaultCommands,
        });
        if (commandInput === undefined) {
          return;
        }
        // Pass dbt commands as notebook_params so the API call still works with the mock
        if (commandInput.trim()) {
          notebookParams = { dbt_commands: commandInput.trim() };
        }
      } else {
        const defaultValue = baseParams && Object.keys(baseParams).length > 0
          ? JSON.stringify(baseParams)
          : "";
        const paramInput = await vscode.window.showInputBox({
          title: `Run "${item.job.settings.name}"`,
          prompt: baseParams
            ? "Parameters pre-filled from job definition. Edit values or clear to run without parameters."
            : "Enter notebook parameters as JSON, or leave empty to run without parameters",
          placeHolder: '{"key": "value"}',
          value: defaultValue,
        });
        if (paramInput === undefined) {
          return;
        }
        if (paramInput.trim()) {
          try {
            notebookParams = JSON.parse(paramInput.trim()) as Record<string, string>;
          } catch {
            vscode.window.showErrorMessage("Invalid JSON parameters. Run cancelled.");
            return;
          }
        }
      }
      try {
        const runId = await client.runJob(item.job.job_id, notebookParams);
        pollRunStatus(client, runId, item.job.settings.name);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to run job: ${message}`);
      }
    })
  );
}

export function deactivate(): void {}
