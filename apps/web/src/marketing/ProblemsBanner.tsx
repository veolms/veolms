import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";

/** What is still missing before something can be sent or switched on. */
export function ProblemsBanner({
  title,
  problems,
}: {
  title: string;
  problems: readonly string[];
}) {
  if (!problems.length) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] text-(--text)">
      <WarningCircle
        size={18}
        weight="fill"
        className="mt-0.5 shrink-0 text-amber-500"
      />
      <div className="min-w-0">
        <p className="m-0 font-semibold">{title}</p>
        <ul className="m-0 mt-1 list-disc pl-4">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
