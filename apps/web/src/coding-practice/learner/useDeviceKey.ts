import { useCurrentUser } from "../../services/auth";
import { deviceKey } from "./deviceStore";

/** Where this device keeps the signed-in learner's work on a question. */
export const useDeviceKey = (assignmentId: string) =>
  deviceKey(useCurrentUser().data?.id, assignmentId);
