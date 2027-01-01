import type { CodingFile, CodingLesson } from "@veolms/contracts";
import { useId, useState, type ReactNode } from "react";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { PanelTabs } from "../../coding-practice/shared/ui";
import { LEVELS } from "../home/challengeModel";
import { QuestionPosts, type QuestionPostsProps } from "../posts/QuestionPosts";
import { Facts } from "../shared/bits";
import { HelpTab, type Idea, type OpenHelp } from "./HelpTab";
import { NoTries, TriesTab } from "./TriesTab";

export type SideTab = "problem" | "help" | "discussion" | "tries";

const TABS: { id: SideTab; label: string }[] = [
  { id: "problem", label: "Problem" },
  { id: "help", label: "Help" },
  { id: "discussion", label: "Discussion" },
  { id: "tries", label: "My tries" },
];

/** The left card: the problem, help, what others say and the learner's tries. */
export function ProblemSide({
  assignmentId,
  title,
  statement,
  difficulty,
  minutes,
  patternWords,
  lesson,
  under,
  tab,
  onTab,
  focus,
  help,
  onHelp,
  secret,
  ranked,
  idea,
  answerAt,
  onLoadCode,
}: {
  assignmentId: string;
  title: string;
  statement: string;
  difficulty: keyof typeof LEVELS | null;
  minutes: number | null;
  /** The pattern, or what stands in for a hidden one. */
  patternWords: string | null;
  /** Null before the pattern is picked. */
  lesson: CodingLesson | null;
  /** Under the problem's text. */
  under?: ReactNode;
  tab: SideTab;
  onTab: (tab: SideTab) => void;
  focus: QuestionPostsProps["focus"];
  help: OpenHelp;
  onHelp: (help: OpenHelp) => void;
  secret: boolean;
  ranked: boolean;
  idea: Idea | null;
  answerAt: number | null;
  onLoadCode: (files: CodingFile[]) => void;
}) {
  const id = useId();
  // Once opened it stays, hidden: a half-written post must not be lost.
  const [talked, setTalked] = useState(tab === "discussion");
  if (tab === "discussion" && !talked) setTalked(true);
  const panel =
    "min-h-0 flex-1 overflow-y-auto px-6 pt-5.5 pb-7.5 @max-[47.5rem]:px-4 @max-[47.5rem]:pt-4.5";
  return (
    <>
      <PanelTabs
        look="calm"
        idPrefix={id}
        label="About this problem"
        active={tab}
        onChange={onTab}
        tabs={TABS}
        className="shrink-0"
      />
      {talked ? (
        <div
          id={tab === "discussion" ? `${id}-panel` : undefined}
          role="tabpanel"
          aria-labelledby={`${id}-tab-discussion`}
          hidden={tab !== "discussion"}
          className={panel}
        >
          <QuestionPosts
            assignmentId={assignmentId}
            focus={focus}
            ask={
              lesson?.state.passed
                ? "Share your answer or a tip..."
                : "Ask about this problem..."
            }
          />
        </div>
      ) : null}
      {tab === "discussion" ? null : (
        <div
          // Each tab starts at its top.
          key={tab}
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${tab}`}
          className={panel}
        >
          {tab === "problem" ? (
            <article>
              <h1 className="text-[1.625rem] leading-tight font-bold tracking-[-0.025em] text-balance @max-[47.5rem]:text-[1.4375rem]">
                {title}
              </h1>
              <Facts
                className="mt-1.5 text-[0.9375rem] font-semibold text-(--soft)"
                facts={[
                  difficulty && LEVELS[difficulty],
                  minutes && `${minutes} min`,
                  patternWords,
                ]}
              />
              <div className="mt-4.5 text-base leading-relaxed text-(--text-secondary)">
                <PracticeMarkdown text={statement} label="Problem" calm />
              </div>
              {under}
            </article>
          ) : tab === "help" ? (
            <HelpTab
              lesson={lesson}
              secret={secret}
              ranked={ranked}
              idea={idea}
              answerAt={answerAt}
              open={help}
              onOpen={onHelp}
              onDiscuss={() => onTab("discussion")}
            />
          ) : lesson ? (
            <TriesTab lesson={lesson} onLoadCode={onLoadCode} />
          ) : (
            <NoTries />
          )}
        </div>
      )}
    </>
  );
}
