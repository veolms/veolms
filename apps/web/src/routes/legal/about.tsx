import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/about");

export const meta = route.meta;

export default route.LegalRoute;
