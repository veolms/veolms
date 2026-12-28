import { deleteAccount } from "@veolms/contracts/legal-page-defaults/delete-account";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/delete-account", deleteAccount);

export const meta = route.meta;

export default route.LegalRoute;
