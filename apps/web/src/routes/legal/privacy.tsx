import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/privacy");

export const meta = route.meta;

export default route.LegalRoute;
