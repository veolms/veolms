import { contact } from "@veolms/contracts/legal-page-defaults/contact";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/contact", contact);

export const meta = route.meta;

export default route.LegalRoute;
