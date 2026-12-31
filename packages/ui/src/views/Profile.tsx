import type { Output } from "@piggybenki/api";
import { suggestTimeZone } from "@piggybenki/core";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useAction, useCall } from "../client.ts";
import { Button, FieldRow, Fold, Form, IconButton, Loaded, PageHead, Row, Rows, Section, SelectField, TextField, useNotify, Warning } from "../components.tsx";
import { longDate, useFormat, useUser } from "../session.tsx";

const ZONES = Intl.supportedValuesOf("timeZone");
const CURRENCIES = Intl.supportedValuesOf("currency");
const currencyName = new Intl.DisplayNames("en", { type: "currency" });

export function Profile() {
  const query = useCall("getProfile", {});
  return (
    <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead title="Profile" />
      <Details />
      <Loaded query={query}>{({ addresses }) => <Address key={addresses[0]?.id} addresses={addresses} />}</Loaded>
      <SignInDetails />
    </div>
  );
}

function Details() {
  const user = useUser();
  const update = useAction("updateProfile");
  const notify = useNotify();
  const [fields, setFields] = useState({ name: user.name, timeZone: user.timeZone, currency: user.currency, temperatureUnit: user.temperatureUnit });
  // A saved zone may be an older alias that the browser's list leaves out.
  const zones = ZONES.includes(user.timeZone) ? ZONES : [user.timeZone, ...ZONES];
  return (
    <Section title="About you">
      <Form submit="Save" onSubmit={async () => { await update.mutateAsync(fields); notify({ text: "Profile saved" }); }}>
        <TextField label="Name" autoComplete="name" required value={fields.name} onChange={(e) => setFields({ ...fields, name: e.target.value })} />
        <SelectField label="Time zone" hint="Sets what today means for pay and due dates." value={fields.timeZone} onChange={(e) => setFields({ ...fields, timeZone: e.target.value })}>
          {zones.map((z) => <option key={z} value={z}>{z.replaceAll("_", " ")}</option>)}
        </SelectField>
        <FieldRow>
          <SelectField label="Currency" value={fields.currency} onChange={(e) => setFields({ ...fields, currency: e.target.value })}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c} {currencyName.of(c)}</option>)}
          </SelectField>
          <SelectField label="Temperature" value={fields.temperatureUnit} onChange={(e) => setFields({ ...fields, temperatureUnit: e.target.value as "F" | "C" })}>
            <option value="F">Fahrenheit</option><option value="C">Celsius</option>
          </SelectField>
        </FieldRow>
      </Form>
    </Section>
  );
}

function Address({ addresses }: { addresses: Output<"getProfile">["addresses"] }) {
  const user = useUser();
  const { today } = useFormat();
  const save = useAction("saveAddress");
  const remove = useAction("removeAddress");
  const update = useAction("updateProfile");
  const notify = useNotify();
  const latest = addresses[0];
  const [fields, setFields] = useState({
    street: latest?.street ?? "", city: latest?.city ?? "", region: latest?.region ?? "", postalCode: latest?.postalCode ?? "",
    effectiveDate: latest?.effectiveDate ?? today(),
  });
  const set = (key: keyof typeof fields) => (e: { target: { value: string } }) => setFields({ ...fields, [key]: e.target.value });
  const zone = suggestTimeZone(fields.region);
  return (
    <Section title="Home address" hint="Your street stays in your database. Only the city or postal code is sent out, to look up weather. If you move, enter the new address with the date you moved.">
      <Form submit="Save address" onSubmit={async () => { await save.mutateAsync(fields); notify({ text: "Address saved" }); }}>
        <TextField label="Street (optional)" autoComplete="street-address" value={fields.street} onChange={set("street")} />
        <FieldRow>
          <TextField label="City" autoComplete="address-level2" required value={fields.city} onChange={set("city")} />
          <TextField label="State" autoComplete="address-level1" placeholder="IL" value={fields.region} onChange={set("region")} />
          <TextField label="Postal code" autoComplete="postal-code" value={fields.postalCode} onChange={set("postalCode")} />
        </FieldRow>
        <TextField label="Living here since" type="date" required value={fields.effectiveDate} onChange={set("effectiveDate")} />
        {zone && zone !== user.timeZone && (
          <Warning action={<Button onClick={() => update.mutate({ timeZone: zone })}>Use this time zone</Button>}>Most of {fields.region.toUpperCase()} uses {zone.replaceAll("_", " ")}.</Warning>
        )}
      </Form>
      {addresses.length > 1 && (
        <div className="rounded-lg border"><Rows>
          {addresses.map((a) => (
            <Row key={a.id} action={<IconButton icon={Trash2} label={`Remove the address from ${longDate(a.effectiveDate)}`} onClick={() => remove.mutate({ id: a.id })} />}>
              {[a.street, a.city, a.region, a.postalCode].filter(Boolean).join(", ")} <span className="text-muted-foreground">from {longDate(a.effectiveDate)}</span>
            </Row>
          ))}
        </Rows></div>
      )}
    </Section>
  );
}

function SignInDetails() {
  const user = useUser();
  const changeEmail = useAction("changeEmail");
  const changePassword = useAction("changePassword");
  const notify = useNotify();
  const [email, setEmail] = useState(user.email);
  const [forEmail, setForEmail] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  return (
    <Section title="Sign-in">
      <Fold summary="Change email">
        <Form submit="Change email" onSubmit={async () => { await changeEmail.mutateAsync({ email, currentPassword: forEmail }); setForEmail(""); notify({ text: "Email changed" }); }}>
          <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <TextField label="Current password" type="password" autoComplete="current-password" required value={forEmail} onChange={(e) => setForEmail(e.target.value)} />
        </Form>
      </Fold>
      <Fold summary="Change password">
        <Form submit="Change password" onSubmit={async () => { await changePassword.mutateAsync({ currentPassword: current, newPassword: next }); location.assign("/"); }}>
          <TextField label="Current password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          <TextField label="New password" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} hint="You will be signed out on every device." />
        </Form>
      </Fold>
    </Section>
  );
}
