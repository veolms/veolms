import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import {
  platformInvoiceSettingsSchema,
  type PlatformInvoiceSettings,
} from "@veolms/contracts";
import { useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import {
  fieldClass,
  SettingsSection,
  Switch,
  TextField,
} from "../home-page-settings/homePageSettingsControls";
import { getApiError } from "../lib/api-error";
import {
  usePlatformSettings,
  useUpdatePlatformSettings,
} from "../services/platform";
import { InvoiceLogoField } from "./InvoiceLogoField";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";
import { LeaveGuard } from "../editing/LeaveGuard";

/** The logo is saved by its own upload, not with the form. */
type Field = Exclude<keyof PlatformInvoiceSettings, "logoUrl">;

/**
 * What the academy prints on the invoices students download: the seller's
 * details, how invoice numbers start, and the lines at the foot. Saved
 * together with one button, as the General tab's name and logo are.
 */
export function PlatformInvoiceTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const query = usePlatformSettings();
  // Kept here rather than in the form: the form starts afresh after a save,
  // and the save's notice must still reach the admin.
  const update = useUpdatePlatformSettings();
  const saved = query.data?.settings.invoice;

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Invoice</h2>
          <p>
            The details printed on the PDF invoice a student downloads for a
            paid order. Each invoice is made when the order is paid, so a change
            here applies to orders paid from now on.
          </p>
        </div>
      </header>
      {saved ? (
        <InvoiceForm
          // Not keyed on the save time: an invoice logo upload saves the
          // settings too, and must not discard unsaved details. The form
          // takes what the server stored after its own save instead.
          saved={saved}
          update={update}
          setNotice={setNotice}
        />
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
    </div>
  );
}

/** The first problem with each field, as the API would report it. */
function fieldProblems(
  draft: PlatformInvoiceSettings,
): Partial<Record<Field, string>> {
  const effective: PlatformInvoiceSettings = draft.gstEnabled
    ? draft
    : { ...draft, gstin: "", gstRatePercent: 18 };
  const parsed = platformInvoiceSettingsSchema.safeParse(effective);
  if (parsed.success) return {};
  const problems: Partial<Record<Field, string>> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as Field;
    problems[field] ??= issue.message;
  }
  return problems;
}

function InvoiceForm({
  saved,
  update,
  setNotice,
}: {
  saved: PlatformInvoiceSettings;
  update: ReturnType<typeof useUpdatePlatformSettings>;
  setNotice?: (message: string) => void;
}) {
  const [draft, setDraft] = useState(saved);

  // The logo is saved apart from the form, so it never makes the form dirty.
  const isDirty = (Object.keys(saved) as (keyof PlatformInvoiceSettings)[])
    .filter((field): field is Field => field !== "logoUrl")
    .some((field) => draft[field] !== saved[field]);
  const problems = fieldProblems(draft);
  const firstProblem = Object.values(problems)[0] ?? null;
  const saveError = update.isError ? getApiError(update.error).message : null;

  const set = <K extends Field>(
    field: K,
    value: PlatformInvoiceSettings[K],
  ) => {
    update.reset();
    setDraft((current) => ({ ...current, [field]: value }));
  };
  const text = (
    field: Exclude<Field, "showLogo" | "gstEnabled" | "gstRatePercent">,
  ) => ({
    value: draft[field],
    onChange: (value: string) => set(field, value),
  });

  const [gstRateInput, setGstRateInput] = useState(
    String(saved.gstRatePercent),
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (firstProblem || !isDirty || update.isPending) return;
    const { logoUrl: _logo, ...details } = draft;
    const payload = details.gstEnabled
      ? details
      : {
          ...details,
          // Avoid failing server validation if partial GSTIN text was left before toggling off.
          gstin: platformInvoiceSettingsSchema.shape.gstin.safeParse(
            details.gstin,
          ).success
            ? details.gstin
            : "",
        };
    update.mutate(
      { invoice: payload },
      {
        // The draft starts again from what the server stored (trimmed,
        // upper-cased GSTIN and so on).
        onSuccess: (response) => {
          setDraft(response.settings.invoice);
          setGstRateInput(String(response.settings.invoice.gstRatePercent));
          setNotice?.("Invoice details saved.");
        },
      },
    );
  };

  const prefix = draft.numberPrefix.trim();
  const sampleNumber = [prefix, new Date().getFullYear(), "000001"]
    .filter(Boolean)
    .join("/");

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {isDirty || update.isPending ? (
        <LeaveGuard
          id="invoice-unsaved"
          active
          title="Leave without saving?"
          description="What you changed here is not saved yet. If you leave, it is lost."
        />
      ) : null}
      <SettingsSection
        id="platform-invoice-company-heading"
        title="Company details"
        description="Printed at the top of every invoice, under the logo."
      >
        <TextField
          id="platform-invoice-company"
          label="Company name"
          {...text("companyName")}
          maxLength={120}
          placeholder="PROCODRR LABS LLP"
          hint="The seller's legal name. Leave empty to use the academy's name."
        />
        <TextField
          id="platform-invoice-address"
          label="Address"
          {...text("address")}
          maxLength={400}
          multiline
          placeholder="No 235, 2nd Floor, 13th Cross Road, Indiranagar, Bengaluru, Karnataka 560038"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="platform-invoice-email"
            label="Email"
            {...text("email")}
            maxLength={254}
            placeholder="billing@example.com"
            hint={problems.email}
          />
          <TextField
            id="platform-invoice-phone"
            label="Phone"
            {...text("phone")}
            maxLength={30}
            placeholder="+91 99999 99999"
            hint={problems.phone}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        id="platform-invoice-gst-heading"
        title="Tax & GST"
        description="Enable if your academy is registered for GST. When off, GST columns and tax breakdowns are omitted from invoices."
      >
        <label className="flex items-center justify-between gap-4 text-sm font-medium text-(--text)">
          <span>Show GST on invoices</span>
          <Switch
            checked={draft.gstEnabled}
            onChange={(checked) => set("gstEnabled", checked)}
            label="Show GST on invoices"
          />
        </label>
        {draft.gstEnabled ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="platform-invoice-gstin"
              label="GSTIN"
              {...text("gstin")}
              maxLength={15}
              placeholder="29ABCDE1234F1Z5"
              hint={
                problems.gstin ??
                "Optional 15-character GST registration number printed under your address."
              }
            />
            <div className="min-w-0">
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <label
                  htmlFor="platform-invoice-gst-rate"
                  className="text-[13px] font-medium text-(--text)"
                >
                  GST rate (%)
                </label>
                <span className="text-xs text-(--muted)">0–28%</span>
              </div>
              <input
                id="platform-invoice-gst-rate"
                type="number"
                min={0}
                max={28}
                step="0.01"
                value={gstRateInput}
                onChange={(event) => {
                  const raw = event.target.value;
                  setGstRateInput(raw);
                  const numeric = raw.trim() === "" ? Number.NaN : Number(raw);
                  set("gstRatePercent", numeric);
                }}
                placeholder="18"
                aria-invalid={Boolean(problems.gstRatePercent) || undefined}
                aria-describedby="platform-invoice-gst-rate-hint"
                className={`${fieldClass} h-11`}
              />
              <p
                id="platform-invoice-gst-rate-hint"
                className="mt-1.5 text-xs leading-relaxed text-(--muted)"
              >
                {problems.gstRatePercent ??
                  "Applied to split taxable value and GST on generated invoices."}
              </p>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        id="platform-invoice-numbers-heading"
        title="Invoice numbers"
        description="Each paid order gets the next number of its year, counted from 1 every January."
      >
        <TextField
          id="platform-invoice-prefix"
          label="Number prefix"
          {...text("numberPrefix")}
          maxLength={12}
          placeholder="INV"
          hint={
            problems.numberPrefix ??
            `New invoices read ${sampleNumber}. Invoices already issued keep their number.`
          }
        />
      </SettingsSection>

      <SettingsSection
        id="platform-invoice-footer-heading"
        title="Logo and footer"
        description="The invoice is white. If the General tab's logo has light text (for the dark emails), upload a dark-text version here."
      >
        <label className="flex items-center justify-between gap-4 text-sm font-medium text-(--text)">
          <span>Print the academy logo</span>
          <Switch
            checked={draft.showLogo}
            onChange={(checked) => set("showLogo", checked)}
            label="Print the academy logo on invoices"
          />
        </label>
        {draft.showLogo ? (
          <InvoiceLogoField logoUrl={saved.logoUrl} setNotice={setNotice} />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="platform-invoice-signatory"
            label="Signatory line"
            {...text("signatoryLabel")}
            maxLength={60}
            placeholder="Authorised signatory"
            hint="Printed under “For <company name>”."
          />
          <TextField
            id="platform-invoice-footer"
            label="Footer note"
            {...text("footerNote")}
            maxLength={200}
            placeholder="This is computer generated receipt and does not require physical signature"
          />
        </div>
      </SettingsSection>

      {firstProblem && isDirty ? (
        <p className="text-xs text-rose-500" role="alert">
          {firstProblem}
        </p>
      ) : null}
      {saveError ? (
        <p className="text-xs text-rose-500" role="alert">
          {saveError}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        {isDirty ? (
          <button
            type="button"
            className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            onClick={() => {
              update.reset();
              setDraft(saved);
              setGstRateInput(String(saved.gstRatePercent));
            }}
          >
            Discard
          </button>
        ) : null}
        <Button
          type="submit"
          motion="static"
          disabled={!isDirty || Boolean(firstProblem) || update.isPending}
        >
          {update.isPending ? (
            <CircleNotch size={16} className="animate-spin" />
          ) : null}
          Save invoice details
        </Button>
      </div>
    </form>
  );
}
