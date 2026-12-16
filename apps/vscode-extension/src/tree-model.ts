import {
  editorCoursesSchema,
  editorOutlineSchema,
  type EditorCourse,
  type EditorOutline,
  type EditorOutlineLab,
} from "@veolms/contracts";
import type { z } from "zod";

import { ApiError } from "./api.ts";
import { id } from "./flavour.ts";
import type { StoredToken } from "./tokens.ts";

type Lesson = EditorOutline["sections"][number]["lessons"][number];
type Section = EditorOutline["sections"][number];

export type TreeNode =
  | { kind: "message"; id: string; label: string; command?: string }
  | { kind: "site"; id: string; site: string; userName: string | undefined }
  | { kind: "course"; id: string; site: string; course: EditorCourse }
  | {
      kind: "section";
      id: string;
      site: string;
      courseId: string;
      section: Section;
    }
  | {
      kind: "lesson";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
    }
  | {
      kind: "child";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
      child: "notes" | "quiz";
    }
  | {
      kind: "lab";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
      lab: EditorOutlineLab;
    };

export interface NodeView {
  id: string;
  label: string;
  description?: string;
  tooltip?: string;
  collapsible: "none" | "collapsed" | "expanded";
  /** What the view's menus match on (`viewItem == ...`). */
  contextValue?: "course" | "course-labs" | "lab";
  command?: { command: string; title: string; arguments?: unknown[] };
}

/** What `open` receives: Task 7 turns it into a panel. */
export interface OpenArgs {
  site: string;
  courseId: string;
  lessonId: string;
  kind: "notes" | "quiz" | "online-lab" | "lab-run";
  quizAssignmentId?: string;
  /** The lab, for `online-lab` and `lab-run`. */
  assignmentId?: string;
}

/** Which lab a command works on. */
export interface LabArgs {
  site: string;
  courseId: string;
  lessonId: string;
  assignmentId: string;
}

/** Labs, setup and examples exist only for a server that sends `labs` on some lesson. */
export function hasLabs(outline: EditorOutline): boolean {
  return outline.sections.some((section) =>
    section.lessons.some((lesson) => lesson.labs !== undefined),
  );
}

/** A lab row's command arguments, also what the row's menu buttons receive. */
export function labArgsOf(node: Extract<TreeNode, { kind: "lab" }>): LabArgs {
  return {
    site: node.site,
    courseId: node.courseId,
    lessonId: node.lesson.id,
    assignmentId: node.lab.assignmentId,
  };
}

/** Local labs: function and node. Web and react labs stay on the website. */
export const isLocalLab = (lab: EditorOutlineLab): boolean =>
  lab.kind === "function" || lab.kind === "node";

export function lockMessage(reason: string | null): string {
  if (reason === "not_in_access") {
    return "This lesson is locked. Open the course on the website to get access.";
  }
  return "This lesson is locked.";
}

export interface TreeDeps {
  sites: { active(): string | undefined };
  tokens: { get(site: string): Promise<StoredToken | undefined> };
  api: {
    get<S extends z.ZodType>(
      site: string,
      path: string,
      schema: S,
    ): Promise<z.infer<S>>;
  };
}

function message(id: string, label: string, command?: string): TreeNode {
  return { kind: "message", id, label, command };
}

function failure(nodeId: string, error: unknown, forbidden: string): TreeNode {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401)
    return message(nodeId, "Signed out. Press Sign in.", id("signIn"));
  if (status === 403) return message(nodeId, forbidden);
  return message(
    nodeId,
    "Could not load. Check your connection, then refresh.",
  );
}

/** The tree's data and shape, free of the editor so it can be tested. */
export function createTreeModel({ sites, tokens, api }: TreeDeps) {
  const courses = new Map<string, EditorCourse[]>();
  const outlines = new Map<string, EditorOutline>();
  // Whether each course's outline has labs: kept across refresh, so the row's button does not flicker.
  const hasLabsByCourse = new Map<string, boolean>();
  const courseRows = new Map<string, TreeNode>();
  const listeners = new Set<(node?: TreeNode) => void>();

  async function outline(
    site: string,
    courseId: string,
  ): Promise<EditorOutline> {
    const key = `${site}|${courseId}`;
    const cached = outlines.get(key);
    if (cached) return cached;
    const fresh = await api.get(
      site,
      `/editor/courses/${encodeURIComponent(courseId)}/outline`,
      editorOutlineSchema,
    );
    outlines.set(key, fresh);
    const labs = hasLabs(fresh);
    if ((hasLabsByCourse.get(key) ?? false) !== labs) {
      hasLabsByCourse.set(key, labs);
      // The button shows or goes: draw that one row again.
      const row = courseRows.get(key);
      if (row) for (const listener of listeners) listener(row);
    }
    return fresh;
  }

  async function children(node: TreeNode | undefined): Promise<TreeNode[]> {
    if (!node) {
      const site = sites.active();
      if (!site) return [message("add-site", "Add a site", id("addSite"))];
      return [
        {
          kind: "site",
          id: `site:${site}`,
          site,
          userName: (await tokens.get(site))?.userName,
        },
      ];
    }
    switch (node.kind) {
      case "site": {
        if (!node.userName)
          return [message(`${node.id}:sign-in`, "Sign in", id("signIn"))];
        try {
          let list = courses.get(node.site);
          if (!list) {
            list = (
              await api.get(node.site, "/editor/courses", editorCoursesSchema)
            ).courses;
            courses.set(node.site, list);
          }
          if (list.length === 0)
            return [message(`${node.id}:none`, "No courses yet")];
          return list.map((course) => {
            const row: TreeNode = {
              kind: "course",
              id: `${node.id}/c:${course.id}`,
              site: node.site,
              course,
            };
            courseRows.set(`${node.site}|${course.id}`, row);
            return row;
          });
        } catch (error) {
          return [
            failure(
              `${node.id}:error`,
              error,
              "You do not have access to these courses.",
            ),
          ];
        }
      }
      case "course": {
        try {
          const read = await outline(node.site, node.course.id);
          return read.sections.map((section) => ({
            kind: "section",
            id: `${node.id}/s:${section.id}`,
            site: node.site,
            courseId: node.course.id,
            section,
          }));
        } catch (error) {
          return [
            failure(
              `${node.id}:error`,
              error,
              "You are not enrolled in this course.",
            ),
          ];
        }
      }
      case "section":
        return node.section.lessons.map((lesson) => ({
          kind: "lesson",
          id: `${node.id}/l:${lesson.id}`,
          site: node.site,
          courseId: node.courseId,
          lesson,
        }));
      case "lesson": {
        const kids: TreeNode[] = [];
        const base = {
          site: node.site,
          courseId: node.courseId,
          lesson: node.lesson,
        } as const;
        if (node.lesson.hasNotes)
          kids.push({
            kind: "child",
            id: `${node.id}/notes`,
            child: "notes",
            ...base,
          });
        if (node.lesson.quizAssignmentId)
          kids.push({
            kind: "child",
            id: `${node.id}/quiz`,
            child: "quiz",
            ...base,
          });
        if (!node.lesson.locked)
          for (const lab of node.lesson.labs ?? [])
            kids.push({
              kind: "lab",
              id: `${node.id}/lab:${lab.assignmentId}`,
              lab,
              ...base,
            });
        return kids;
      }
      default:
        return [];
    }
  }

  function describe(node: TreeNode): NodeView {
    switch (node.kind) {
      case "message":
        return {
          id: node.id,
          label: node.label,
          collapsible: "none",
          command: node.command
            ? { command: node.command, title: node.label }
            : undefined,
        };
      case "site":
        return {
          id: node.id,
          label: node.site,
          description: node.userName
            ? `signed in as ${node.userName}`
            : "signed out",
          collapsible: "expanded",
        };
      case "course":
        return {
          id: node.id,
          label: node.course.title,
          collapsible: "collapsed",
          // Only a course known to have labs gets the Set up button.
          contextValue: hasLabsByCourse.get(`${node.site}|${node.course.id}`)
            ? "course-labs"
            : "course",
        };
      case "section":
        return {
          id: node.id,
          label: node.section.title,
          collapsible: "collapsed",
        };
      case "lesson": {
        const { lesson } = node;
        const hasKids =
          lesson.hasNotes ||
          lesson.quizAssignmentId !== null ||
          (!lesson.locked && (lesson.labs?.length ?? 0) > 0);
        const view: NodeView = {
          id: node.id,
          label: lesson.locked
            ? `🔒 ${lesson.title}`
            : lesson.done
              ? `✓ ${lesson.title}`
              : lesson.title,
          collapsible: hasKids ? "collapsed" : "none",
        };
        if (lesson.locked) {
          const text = lockMessage(lesson.lockReason);
          view.tooltip = text;
          view.command = {
            command: id("lockedInfo"),
            title: "Locked",
            arguments: [text],
          };
        }
        return view;
      }
      case "child": {
        const { lesson } = node;
        const label = node.child === "notes" ? "📄 Notes" : "❓ Quiz";
        if (lesson.locked) {
          return {
            id: node.id,
            label,
            collapsible: "none",
            command: {
              command: id("lockedInfo"),
              title: "Locked",
              arguments: [lockMessage(lesson.lockReason)],
            },
          };
        }
        const args: OpenArgs = {
          site: node.site,
          courseId: node.courseId,
          lessonId: lesson.id,
          kind: node.child,
        };
        if (node.child === "quiz" && lesson.quizAssignmentId)
          args.quizAssignmentId = lesson.quizAssignmentId;
        return {
          id: node.id,
          label,
          collapsible: "none",
          command: { command: id("open"), title: "Open", arguments: [args] },
        };
      }
      case "lab": {
        const { lab } = node;
        const local = isLocalLab(lab);
        const label = `${lab.done ? "✓ " : ""}${local ? "🧪" : "🌐"} ${lab.title}${local ? "" : " · Online only"}`;
        const command = local
          ? {
              command: id("openLab"),
              title: "Open lab",
              arguments: [labArgsOf(node)],
            }
          : {
              command: id("open"),
              title: "Open",
              arguments: [
                {
                  site: node.site,
                  courseId: node.courseId,
                  lessonId: node.lesson.id,
                  kind: "online-lab",
                  assignmentId: lab.assignmentId,
                } satisfies OpenArgs,
              ],
            };
        return {
          id: node.id,
          label,
          collapsible: "none",
          contextValue: local ? "lab" : undefined,
          command,
        };
      }
    }
  }

  return {
    outline,
    children,
    describe,
    /** Read one course's outline again (the live stream calls this), or everything when no id is given. */
    refresh(courseId?: string): void {
      if (courseId) {
        for (const key of outlines.keys())
          if (key.endsWith(`|${courseId}`)) outlines.delete(key);
      } else {
        outlines.clear();
        courses.clear();
      }
      for (const listener of listeners) listener();
    },
    onDidChange(listener: (node?: TreeNode) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type TreeModel = ReturnType<typeof createTreeModel>;
