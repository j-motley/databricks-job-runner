import * as vscode from "vscode";
import { DatabricksClient } from "./databricksClient";
import { JobsTreeProvider } from "./jobsTreeProvider";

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

  vscode.window.registerTreeDataProvider("databricksJobRunner", provider);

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
    vscode.commands.registerCommand("databricksJobRunner.refresh", () => provider.refresh())
  );
}

export function deactivate(): void {}
