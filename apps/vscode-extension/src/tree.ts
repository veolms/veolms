import * as vscode from "vscode";

import type { TreeModel, TreeNode } from "./tree-model.ts";

const STATES = {
  none: vscode.TreeItemCollapsibleState.None,
  collapsed: vscode.TreeItemCollapsibleState.Collapsed,
  expanded: vscode.TreeItemCollapsibleState.Expanded,
} as const;

/** The editor's side of the tree: all the choices live in tree-model.ts. */
export class CoursesTreeProvider
  implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable
{
  private readonly changed = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly stopListening: () => void;

  private readonly model: TreeModel;

  constructor(model: TreeModel) {
    this.model = model;
    this.stopListening = model.onDidChange((node) => this.changed.fire(node));
  }

  getChildren(node?: TreeNode): Promise<TreeNode[]> {
    return this.model.children(node);
  }

  /** For `reveal`. */
  getParent(node: TreeNode): TreeNode | undefined {
    return node.parent;
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    const view = this.model.describe(node);
    const item = new vscode.TreeItem(view.label, STATES[view.collapsible]);
    item.id = view.id;
    item.description = view.description;
    item.tooltip = view.tooltip;
    item.contextValue = view.contextValue;
    item.command = view.command;
    if (view.icon)
      item.iconPath = new vscode.ThemeIcon(
        view.icon.id,
        view.icon.color ? new vscode.ThemeColor(view.icon.color) : undefined,
      );
    if (view.resourceUri) item.resourceUri = vscode.Uri.parse(view.resourceUri);
    return item;
  }

  dispose(): void {
    this.stopListening();
    this.changed.dispose();
  }
}
