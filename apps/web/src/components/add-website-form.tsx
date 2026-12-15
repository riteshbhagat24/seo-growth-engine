import { ActionForm, SubmitButton } from "@/components/form";
import { Field, Input, Select } from "@/components/ui";
import { addWebsiteAction } from "@/app/w/[slug]/websites/actions";

/** The "add a website" form: one row on the Websites page, stacked on the first-website screen. */
export function AddWebsiteForm({
  slug,
  isAgency,
  allClients,
  clients,
  preselect = "",
  stacked = false,
  submit = "Add website",
}: {
  slug: string;
  isAgency: boolean;
  /** The member isn't limited to certain clients, so a website may have none. */
  allClients: boolean;
  clients: { id: string; name: string }[];
  preselect?: string;
  stacked?: boolean;
  submit?: string;
}) {
  return (
    <ActionForm
      action={addWebsiteAction.bind(null, slug)}
      className={
        stacked
          ? "flex flex-col gap-4"
          : "grid gap-4 sm:grid-cols-[2fr_1.5fr_1.5fr_auto] sm:items-end"
      }
    >
      <Field label="Website address" htmlFor="url">
        <Input
          id="url"
          name="url"
          required
          placeholder="example.com"
          autoComplete="url"
        />
      </Field>
      {!stacked && (
        <Field label="Display name (optional)" htmlFor="displayName">
          <Input
            id="displayName"
            name="displayName"
            maxLength={120}
            placeholder="Main site"
          />
        </Field>
      )}
      {isAgency ? (
        <Field label="Client" htmlFor="clientId">
          <Select
            id="clientId"
            name="clientId"
            defaultValue={preselect}
            required={!allClients}
          >
            {allClients && <option value="">No client (agency site)</option>}
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        !stacked && <span className="hidden sm:block" />
      )}
      <SubmitButton pending="Adding…">{submit}</SubmitButton>
    </ActionForm>
  );
}
