import { useState } from "react";
import type { Icon } from "@phosphor-icons/react";
import { FileCodeIcon } from "@phosphor-icons/react/FileCode";
import { FileCssIcon } from "@phosphor-icons/react/FileCss";
import { FileHtmlIcon } from "@phosphor-icons/react/FileHtml";
import { FileJsIcon } from "@phosphor-icons/react/FileJs";
import { FileJsxIcon } from "@phosphor-icons/react/FileJsx";
import { FileTsIcon } from "@phosphor-icons/react/FileTs";
import { FileTsxIcon } from "@phosphor-icons/react/FileTsx";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { CodingFile } from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { Checkbox } from "../../components/Checkbox";
import "../../components/lesson-editor/lesson-editor.css";
import { CodeEditor, languageForPath } from "../editor/CodeEditor";
import { FOCUS_RING, IconAction } from "../shared/ui";

const PATH_PATTERN = /^(?!\/)(?!.*\.\.)[A-Za-z0-9_\-./]+$/;

const FILE_ICONS: [RegExp, Icon][] = [
  [/\.jsx$/u, FileJsxIcon],
  [/\.(?:c|m)?js$/u, FileJsIcon],
  [/\.tsx$/u, FileTsxIcon],
  [/\.ts$/u, FileTsIcon],
  [/\.html?$/u, FileHtmlIcon],
  [/\.css$/u, FileCssIcon],
];

/** A file's small icon, by its kind (JS, TS, HTML, CSS); decorative. */
export function FileGlyph({
  path,
  size = 15,
}: {
  path: string;
  size?: number;
}) {
  const Glyph =
    FILE_ICONS.find(([pattern]) => pattern.test(path))?.[1] ?? FileCodeIcon;
  return (
    <Glyph
      size={size}
      aria-hidden="true"
      className="shrink-0 text-(--status-changes)"
    />
  );
}

/** The thin line above the open file's tab: the tab's own colour. */
const OPEN_TAB_LINE = {
  teal: "before:bg-(--part-resources)",
  green: "before:bg-(--part-practice)",
} as const;

/** The edges between the box's strips, one step lighter than the box. */
const LINE = "border-(--le-field-line)";

/**
 * A set of files: tabs, add, rename, remove, and (for the starter) whether
 * a file is read-only for learners or hidden from them.
 */
export function FilesEditor({
  files,
  onChange,
  withFlags,
  label,
  accent = "teal",
}: {
  files: CodingFile[];
  onChange: (files: CodingFile[]) => void;
  withFlags: boolean;
  label: string;
  /** The colour of the line above the open file's tab (its tab's tile). */
  accent?: keyof typeof OPEN_TAB_LINE;
}) {
  const [active, setActive] = useState(files[0]?.path ?? "");
  const [newPath, setNewPath] = useState("");
  const [pathError, setPathError] = useState<string | null>(null);
  const file = files.find((item) => item.path === active) ?? files[0];
  // A TypeScript question suggests a .ts file, not .js.
  const newFileHint = /\.tsx?$/u.test(files[0]?.path ?? "")
    ? "new-file.ts"
    : "new-file.js";

  const addFile = () => {
    const path = newPath.trim();
    if (!PATH_PATTERN.test(path)) {
      setPathError("Use a name like helpers.js or styles/main.css.");
      return;
    }
    if (files.some((item) => item.path === path)) {
      setPathError(`${path} already exists.`);
      return;
    }
    if (files.length >= CODING_LIMITS.maxFiles) {
      setPathError(`At most ${CODING_LIMITS.maxFiles} files.`);
      return;
    }
    onChange([...files, { path, content: "" }]);
    setActive(path);
    setNewPath("");
    setPathError(null);
  };

  return (
    <div
      className={`overflow-hidden rounded-xl border bg-(--le-field) transition-[border-color,box-shadow] duration-150 focus-within:border-(--accent) focus-within:shadow-[0_0_0_3px_var(--accent-shadow)] motion-reduce:transition-none ${LINE}`}
    >
      <div
        className={`flex flex-wrap items-center border-b bg-(--le-strip) pr-2 ${LINE}`}
      >
        <div
          className="flex min-w-0 flex-wrap"
          role="tablist"
          aria-label={`${label} files`}
        >
          {files.map((item) => {
            const open = item.path === file?.path;
            return (
              <button
                key={item.path}
                type="button"
                role="tab"
                aria-selected={open}
                onClick={() => setActive(item.path)}
                className={`relative inline-flex h-9 cursor-pointer items-center gap-2 border-r px-3.5 font-mono! text-xs! transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${LINE} ${
                  open
                    ? `bg-(--le-field) text-(--text) before:absolute before:inset-x-0 before:top-0 before:h-0.5 ${OPEN_TAB_LINE[accent]}`
                    : "text-(--le-text-3) hover:bg-(--hover) hover:text-(--text)"
                }`}
              >
                <FileGlyph path={item.path} size={14} />
                {item.path}
                {item.hidden ? (
                  <span className="font-sans text-[0.6875rem] text-(--le-text-4)">
                    hidden
                  </span>
                ) : null}
                {item.readOnly ? (
                  <span className="font-sans text-[0.6875rem] text-(--le-text-4)">
                    read-only
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <form
          className="ml-auto flex items-center gap-1 py-1 pl-2"
          onSubmit={(event) => {
            event.preventDefault();
            addFile();
          }}
        >
          <input
            value={newPath}
            onChange={(event) => setNewPath(event.target.value)}
            placeholder={newFileHint}
            aria-label="New file name"
            className="le-field h-7 w-36 rounded-lg px-2.5 font-mono! text-base! text-(--text) outline-none placeholder:text-(--le-text-4) sm:text-xs!"
          />
          <IconAction label="Add the file" onClick={addFile}>
            <Plus size={16} weight="bold" aria-hidden="true" />
          </IconAction>
        </form>
      </div>
      {pathError ? (
        <p role="alert" className="px-3 pt-2 text-xs text-(--danger)">
          {pathError}
        </p>
      ) : null}
      {file ? (
        <>
          {withFlags || files.length > 1 ? (
            <div
              className={`flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-3.5 py-2 text-(--le-text-2) ${LINE}`}
            >
              {withFlags ? (
                <>
                  <Checkbox
                    checked={Boolean(file.readOnly)}
                    onCheckedChange={(checked) =>
                      onChange(
                        files.map((item) =>
                          item.path === file.path
                            ? {
                                ...item,
                                readOnly: checked || undefined,
                                hidden: checked ? undefined : item.hidden,
                              }
                            : item,
                        ),
                      )
                    }
                    label="Read-only for learners"
                  />
                  <Checkbox
                    checked={Boolean(file.hidden)}
                    onCheckedChange={(checked) =>
                      onChange(
                        files.map((item) =>
                          item.path === file.path
                            ? {
                                ...item,
                                hidden: checked || undefined,
                                readOnly: checked ? undefined : item.readOnly,
                              }
                            : item,
                        ),
                      )
                    }
                    label="Hidden (used by tests only)"
                  />
                </>
              ) : null}
              {files.length > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    const rest = files.filter(
                      (item) => item.path !== file.path,
                    );
                    onChange(rest);
                    setActive(rest[0]?.path ?? "");
                  }}
                  className={`ml-auto inline-flex cursor-pointer items-center gap-1 rounded text-xs! font-semibold! text-(--danger) ${FOCUS_RING}`}
                >
                  <Trash size={13} aria-hidden="true" />
                  Remove {file.path}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="h-80">
            <CodeEditor
              key={file.path}
              value={file.content}
              onChange={(content) =>
                onChange(
                  files.map((item) =>
                    item.path === file.path ? { ...item, content } : item,
                  ),
                )
              }
              language={languageForPath(file.path)}
              label={`${label}, ${file.path}`}
            />
          </div>
        </>
      ) : (
        <p className="px-3 py-6 text-sm text-(--le-text-3)">
          Add a file to start.
        </p>
      )}
    </div>
  );
}
