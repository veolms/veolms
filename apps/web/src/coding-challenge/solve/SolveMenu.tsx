import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  useDropdownMenuDismissThen,
} from "../../components/ui/dropdown-menu";
import { EditorLinks } from "../../quizzes/attempt/DoItInEditorButton";
import type { Work } from "./ResultArea";
import { NOT_ON_PHONE } from "./SolveFrame";
import type { SolvePlan } from "./useSolvePlan";

/** An item that opens another page, once the menu has gone. */
function GoItem({
  to,
  state,
  replace,
  children,
}: {
  to: string;
  state?: unknown;
  replace?: boolean;
  children: ReactNode;
}) {
  const dismissThen = useDropdownMenuDismissThen();
  const navigate = useNavigate();
  return (
    <DropdownMenuItem
      onClick={() => dismissThen(() => void navigate(to, { state, replace }))}
    >
      {children}
    </DropdownMenuItem>
  );
}

/** What is needed now and then: "⋯" on the solving screen. */
export function SolveMenu({
  work,
  plan,
  linkState,
  timed,
  reportPath,
  onShortcuts,
}: {
  work: Work;
  plan: SolvePlan | null;
  linkState: unknown;
  /** The learner's own timer is on show. */
  timed: boolean;
  reportPath: string;
  onShortcuts: () => void;
}) {
  const { editorTarget, timer, layout } = work;
  return (
    <>
      {editorTarget ? (
        <div className={NOT_ON_PHONE}>
          <EditorLinks
            target={editorTarget}
            onChosen={() => work.setEditorChosen(true)}
          />
          <DropdownMenuSeparator />
        </div>
      ) : null}
      {plan?.previous ? (
        <GoItem to={plan.previous.to} state={linkState} replace>
          Previous problem
        </GoItem>
      ) : null}
      {plan?.following ? (
        <GoItem to={plan.following.to} state={linkState} replace>
          Next problem
        </GoItem>
      ) : null}
      {plan?.previous || plan?.following ? <DropdownMenuSeparator /> : null}
      {timed ? (
        <>
          <DropdownMenuItem
            onClick={timer.running ? timer.pause : timer.resume}
          >
            {timer.running
              ? "Pause the timer"
              : timer.started
                ? "Go on with the timer"
                : "Start the timer"}
          </DropdownMenuItem>
          {timer.started ? (
            <DropdownMenuItem onClick={timer.reset}>
              Start the timer again
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
        </>
      ) : null}
      {work.hasCasePanel ? (
        <DropdownMenuItem
          onClick={() => {
            work.setResultsTab("testcase");
            work.setPhoneView("result");
          }}
        >
          Try your own input
        </DropdownMenuItem>
      ) : null}
      <div className={NOT_ON_PHONE}>
        {(
          [
            ["problem", "Only the problem"],
            ["editor", "Only the code"],
            ["results", "Only the result"],
          ] as const
        ).map(([pane, words]) =>
          work.max === pane ? null : (
            <DropdownMenuItem
              key={pane}
              onClick={() => layout.toggleMaximized(pane)}
            >
              {words}
            </DropdownMenuItem>
          ),
        )}
        <DropdownMenuItem onClick={onShortcuts}>
          Keyboard shortcuts
        </DropdownMenuItem>
      </div>
      <GoItem to={reportPath}>Report a mistake</GoItem>
    </>
  );
}
