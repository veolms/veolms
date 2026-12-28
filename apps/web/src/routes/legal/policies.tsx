import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/policies");

export const meta = route.meta;

export default route.LegalRoute;
