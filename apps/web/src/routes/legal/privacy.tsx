import { privacy } from "@veolms/contracts/legal-page-defaults/privacy";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/privacy", privacy);

export const meta = route.meta;

export default route.LegalRoute;
