import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from "react";

import { LeaveGuard } from "./LeaveGuard";

type Report = (form: string, unsaved: boolean) => void;

const ReportContext = createContext<Report | null>(null);

/**
 * One leave question for a page of tabs that stay mounted. A router asks only
 * the last registered one, so the forms do not each draw their own: they say
 * what is unsaved with `useUnsavedOnPage`.
 */
export function PageUnsavedGuard({
  id,
  within,
  description,
  children,
}: {
  id: string;
  /** Still on the page: the tabs keep what was typed, so nothing is asked. */
  within: (pathname: string) => boolean;
  description: string;
  children: ReactNode;
}) {
  const [forms, setForms] = useState<ReadonlySet<string>>(() => new Set());
  const report = useCallback<Report>((form, unsaved) => {
    setForms((current) => {
      if (current.has(form) === unsaved) return current;
      const next = new Set(current);
      if (unsaved) next.add(form);
      else next.delete(form);
      return next;
    });
  }, []);
  return (
    <ReportContext value={report}>
      <LeaveGuard
        id={id}
        active={forms.size > 0}
        allows={({ nextLocation }) => within(nextLocation.pathname)}
        title="Leave without saving?"
        description={description}
      />
      {children}
    </ReportContext>
  );
}

export function useUnsavedOnPage(unsaved: boolean) {
  const report = useContext(ReportContext);
  if (!report) {
    throw new Error("useUnsavedOnPage must be used in a PageUnsavedGuard.");
  }
  const form = useId();
  useEffect(() => {
    report(form, unsaved);
    return () => report(form, false);
  }, [form, unsaved, report]);
}
