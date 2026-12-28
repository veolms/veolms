import { about } from "@veolms/contracts/legal-page-defaults/about";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/about", about);

export const meta = route.meta;

export default route.LegalRoute;
