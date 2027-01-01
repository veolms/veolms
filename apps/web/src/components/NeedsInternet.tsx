import { lazy, Suspense } from "react";
import { useSaysNothingKept } from "./nothingKept";

/** The words alone, when the rest of it cannot be loaded any more. */
const Plain = () => (
  <p role="alert" className="py-12 text-center font-semibold text-(--text)">
    This needs the internet
  </p>
);

const loadMessage = () =>
  import("./NeedsInternetMessage").catch(() => ({ default: Plain }));
const Message = lazy(loadMessage);

/** Loads the message while there is internet, once the page is quiet. */
export const prepareNeedsInternet = () => void loadMessage();

/** In a page's place, without the internet, when nothing of it is kept. */
export function NeedsInternet() {
  useSaysNothingKept(true);
  return (
    <Suspense fallback={null}>
      <Message />
    </Suspense>
  );
}
