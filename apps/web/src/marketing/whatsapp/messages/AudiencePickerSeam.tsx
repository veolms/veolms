import type { WhatsAppAudience } from "@veolms/contracts";

/**
 * SEAM: "Who gets it" uses the email marketing audience picker, which is on
 * `feat/marketing`. When the branches are joined, replace this component's
 * body with `<MarketingAudiencePicker audience={audience} onChange={onChange} />`
 * (the two audiences have the same shape). Until then every new message
 * goes to everyone who can get it.
 */
export function AudiencePickerSeam({
  audience,
}: {
  audience: WhatsAppAudience;
  onChange: (audience: WhatsAppAudience) => void;
}) {
  return (
    <p className="m-0 text-[13px] text-(--text)">
      {audience.segment.type === "all"
        ? "All students who can get WhatsApp offers."
        : "A chosen group of students."}
    </p>
  );
}
