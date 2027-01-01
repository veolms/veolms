import { useState } from "react";
import { flushSync } from "react-dom";

import { createSheetController, type SheetHandle } from "./sheetController";

/*
 * Apart from `Sheet.tsx`: an owner asks for the handle at once, while the
 * sheet itself may be loaded later.
 */
const controllers = new WeakMap<SheetHandle, ReturnType<typeof make>>();

function make() {
  return createSheetController((run) => flushSync(run));
}

/** The controller behind a handle, for `Sheet`. */
export const controllerOf = (handle: SheetHandle) => controllers.get(handle)!;

/** A sheet's handle: stable, holds no state, renders nothing. */
export function useSheet(): SheetHandle {
  return useState(() => {
    const controller = make();
    controllers.set(controller.handle, controller);
    return controller.handle;
  })[0];
}
