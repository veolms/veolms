import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/terms");

export const meta = route.meta;

export default route.LegalRoute;
