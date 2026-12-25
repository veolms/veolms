import { useCurrentUser } from "../../services/auth";
import { authStore } from "../../store/auth.store";
import { deviceKey } from "./deviceStore";

/**
 * Whose work this device keeps: the learner signed in here, also after their
 * session ended while they were typing. Only another account changes it.
 */
export const useDeviceAccount = () =>
  useCurrentUser().data?.id ?? authStore.getLastSignedInUserId();

/** Where this device keeps that learner's work on a question. */
export const useDeviceKey = (assignmentId: string) =>
  deviceKey(useDeviceAccount(), assignmentId);
