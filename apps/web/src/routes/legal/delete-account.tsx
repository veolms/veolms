import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/delete-account");

export const meta = route.meta;

export default route.LegalRoute;
