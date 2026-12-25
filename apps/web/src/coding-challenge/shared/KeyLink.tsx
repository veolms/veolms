import { ArrowElbowDownLeftIcon as ArrowElbowDownLeft } from "@phosphor-icons/react/ArrowElbowDownLeft";
import { useRef, type ComponentProps } from "react";
import { Link, useNavigate, type LinkProps } from "react-router";
import { Button, buttonClassName } from "../../components/Button";
import { enterKeyClasses } from "../../components/enterKeyClasses";
import { useEnterKeyAction } from "../../home/learner/useEnterKeyAction";
import { cn } from "../../lib/utils";

const SIZE = "h-11.5! gap-2.5 px-5! text-base! font-bold!";
const EnterSign = () => (
  <ArrowElbowDownLeft
    size={18}
    weight="bold"
    aria-hidden="true"
    className="opacity-75"
  />
);

/** The same key for a step that is not a page. */
export function KeyButton({
  className,
  children,
  ...props
}: ComponentProps<typeof Button>) {
  const ref = useRef<HTMLButtonElement>(null);
  // A click, so a disabled button stays one.
  const pressed = useEnterKeyAction(ref, () => ref.current?.click());
  return (
    <Button
      {...props}
      ref={ref}
      data-pressed={pressed || undefined}
      className={cn(SIZE, enterKeyClasses, className)}
    >
      {children}
      <EnterSign />
    </Button>
  );
}

/** The page's one main step, drawn as the home page's Enter key. */
export function KeyLink({
  className,
  children,
  to,
  state,
  replace,
  ...props
}: LinkProps) {
  const ref = useRef<HTMLAnchorElement>(null);
  const navigate = useNavigate();
  const pressed = useEnterKeyAction(
    ref,
    () => void navigate(to, { state, replace }),
  );
  return (
    <Link
      {...props}
      ref={ref}
      to={to}
      state={state}
      replace={replace}
      data-pressed={pressed || undefined}
      className={cn(
        buttonClassName({ className: SIZE }),
        enterKeyClasses,
        className,
      )}
    >
      {children}
      <EnterSign />
    </Link>
  );
}
