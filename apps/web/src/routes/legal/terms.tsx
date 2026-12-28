import { terms } from "@veolms/contracts/legal-page-defaults/terms";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/terms", terms);

export const meta = route.meta;

export default route.LegalRoute;
