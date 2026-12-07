import { Form, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { site } from "~/lib/site";
import { DRAWING_LIMITS, MIN_AGE, PER_WINNER_LIMIT, PRICE_NOTE } from "~/lib/drawings";
import { ALWAYS_EXCLUDED, STATE_CODES, US_STATES } from "~/lib/states";

export interface DrawingFormDefaults {
  productName: string;
  quantity: string;
  opensAt: string;
  closesAt: string;
  pickupStartsAt: string;
  pickupEndsAt: string;
  excludedStates: string[];
}

/** The rules a shop sets. The fixed ones (price, one per winner, 18+, three states) are shown, not editable. */
export function DrawingForm({
  defaults,
  error,
  timeZone,
  submitLabel,
}: {
  defaults: DrawingFormDefaults;
  error: string | null;
  timeZone: string;
  submitLabel: string;
}) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  const excluded = new Set(defaults.excludedStates);
  const time = (name: "opensAt" | "closesAt" | "pickupStartsAt" | "pickupEndsAt", label: string) => (
    <Field>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <Input id={name} name={name} type="datetime-local" required defaultValue={defaults[name]} />
    </Field>
  );
  return (
    <Form method="post" className="flex max-w-2xl flex-col gap-6">
      <input type="hidden" name="intent" value="save" />
      {error ? (
        <FormAlert tone="error" title="Couldn't save the drawing">
          {error}
        </FormAlert>
      ) : null}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="productName">Product</FieldLabel>
          <Input
            id="productName"
            name="productName"
            required
            maxLength={DRAWING_LIMITS.productName}
            defaultValue={defaults.productName}
            aria-describedby="productName-hint"
          />
          <FieldDescription id="productName-hint">
            What winners can buy, like “Booster box, new set”. Use your own words: no brand logos or art.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="quantity">How many you have</FieldLabel>
          <Input
            id="quantity"
            name="quantity"
            type="number"
            min={1}
            max={DRAWING_LIMITS.maxQuantity}
            required
            defaultValue={defaults.quantity}
            className="max-w-32"
            aria-describedby="quantity-hint"
          />
          <FieldDescription id="quantity-hint">
            One winner per item. Each winner can buy {PER_WINNER_LIMIT}.
          </FieldDescription>
        </Field>
        <p className="text-sm text-muted-foreground">Times are in your shop&apos;s time zone ({timeZone}).</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {time("opensAt", "Entries open")}
          {time("closesAt", "Entries close")}
          {time("pickupStartsAt", "Pickup starts")}
          {time("pickupEndsAt", "Pickup ends")}
        </div>
        <FieldSet>
          <FieldLegend variant="label">States that can&apos;t enter</FieldLegend>
          <FieldDescription>
            {ALWAYS_EXCLUDED.map((code) => US_STATES[code]).join(", ")} are always excluded. You can add more.
          </FieldDescription>
          <details className="rounded-md border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium">Exclude more states</summary>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {STATE_CODES.map((code) => {
                const always = ALWAYS_EXCLUDED.includes(code);
                return (
                  <label key={code} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="excludedStates"
                      value={code}
                      defaultChecked={always || excluded.has(code)}
                      disabled={always}
                      className="size-4 accent-primary"
                    />
                    {US_STATES[code]}
                  </label>
                );
              })}
            </div>
          </details>
        </FieldSet>
      </FieldGroup>
      <div className="rounded-lg border border-border bg-card p-4 text-sm">
        <p className="font-medium">Set by {site.name} for every drawing</p>
        <ul className="mt-2 list-disc pl-5 text-muted-foreground">
          <li>Free to enter: no purchase, payment, deposit, card hold, membership or bonus entries.</li>
          <li>Price: {PRICE_NOTE.toLowerCase()}.</li>
          <li>Entrants must be {MIN_AGE} or older.</li>
          <li>
            One entry per confirmed email address. Entries that share a name are flagged in your list: the rules void a
            second entry by the same person.
          </li>
          <li>The rules can&apos;t change once entries open.</li>
        </ul>
      </div>
      <Button type="submit" size="lg" className="self-start" disabled={submitting}>
        {submitting ? "Saving…" : submitLabel}
      </Button>
    </Form>
  );
}
