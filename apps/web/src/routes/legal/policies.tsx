import { policies } from "@veolms/contracts/legal-page-defaults/policies";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/policies", policies);

export const meta = route.meta;

export default route.LegalRoute;
