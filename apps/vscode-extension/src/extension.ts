import * as vscode from "vscode";

import { createApi } from "./api.ts";
import { createAuth } from "./auth.ts";
import { SiteList, normaliseSite } from "./sites.ts";
import { createTokenStore } from "./tokens.ts";
import { createTreeModel, type OpenArgs } from "./tree-model.ts";
import { CoursesTreeProvider } from "./tree.ts";

export function activate(context: vscode.ExtensionContext): void {
  const sites = new SiteList(context.globalState);
  const tokens = createTokenStore(context.secrets);
  const api = createApi({
    fetch: (url, init) => fetch(url, init),
    tokens,
    notify: (message) => void vscode.window.showInformationMessage(message),
  });
  const model = createTreeModel({ sites, tokens, api });
  const provider = new CoursesTreeProvider(model);
  const auth = createAuth({
    api,
    tokens,
    sites,
    openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
    confirm: async (message) =>
      (await vscode.window.showWarningMessage(
        message,
        { modal: true },
        "Yes",
      )) === "Yes",
    showError: (message) => void vscode.window.showErrorMessage(message),
    showInfo: (message) => void vscode.window.showInformationMessage(message),
    now: Date.now,
  });

  const signIn = async () => {
    const site = sites.active();
    if (!site) return addSite();
    await auth.startSignIn(site);
  };

  const addSite = async () => {
    const input = await vscode.window.showInputBox({
      title: "Add a site",
      prompt:
        "The address of your VeoLMS site, for example https://learn.example.com",
      validateInput: (value) => {
        try {
          normaliseSite(value);
          return undefined;
        } catch (error) {
          return (error as Error).message;
        }
      },
    });
    if (!input) return;
    const origin = normaliseSite(input);
    await sites.add(origin);
    await sites.setActive(origin);
    model.refresh();
    await auth.startSignIn(origin);
  };

  const switchSite = async () => {
    const list = sites.list();
    if (list.length === 0) return addSite();
    const picked = await vscode.window.showQuickPick(list, {
      title: "Switch site",
      placeHolder: sites.active(),
    });
    if (!picked) return;
    await sites.setActive(picked);
    model.refresh();
  };

  const signOut = async () => {
    const site = sites.active();
    if (!site) return;
    await api.signOut(site);
    model.refresh();
    void vscode.window.showInformationMessage(`Signed out of ${site}`);
  };

  context.subscriptions.push(
    provider,
    vscode.window.registerTreeDataProvider("veolms.courses", provider),
    vscode.window.registerUriHandler({
      handleUri: async (uri) => {
        await auth.handleUri({ path: uri.path, query: uri.query });
        model.refresh();
      },
    }),
    { dispose: api.onSignedOut(() => model.refresh()) },
    vscode.commands.registerCommand("veolms.addSite", addSite),
    vscode.commands.registerCommand("veolms.signIn", signIn),
    vscode.commands.registerCommand("veolms.signOut", signOut),
    vscode.commands.registerCommand("veolms.switchSite", switchSite),
    vscode.commands.registerCommand("veolms.refresh", () => model.refresh()),
    vscode.commands.registerCommand(
      "veolms.lockedInfo",
      (text: string) => void vscode.window.showInformationMessage(text),
    ),
    // Task 7 replaces this with the lesson panel.
    vscode.commands.registerCommand(
      "veolms.open",
      (_args: OpenArgs) =>
        void vscode.window.showInformationMessage(
          "Opening lessons arrives in the next update",
        ),
    ),
  );
}

export function deactivate(): void {}
