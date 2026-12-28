import { communityGuidelines } from "@veolms/contracts/legal-page-defaults/community-guidelines";
import { createLegalRoute } from "../../legal/legalRoute";

const route = createLegalRoute("/community-guidelines", communityGuidelines);

export const meta = route.meta;

export default route.LegalRoute;
