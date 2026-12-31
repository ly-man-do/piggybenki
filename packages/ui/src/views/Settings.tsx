import type { Output } from "@piggybenki/api";
import { DatabaseBackup, Download, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { useAction, useCall } from "../client.ts";
import { Actions, Button, Check, Dialog, Form, IconButton, LinkButton, Loaded, PageHead, Row, Rows, Section, TextField, useNotify, LastFour } from "../components.tsx";
import { Badge } from "@/components/ui/badge";
import { longDate, useFormat, useUser } from "../session.tsx";
import { Appearance } from "./Appearance.tsx";
import { IncomeSources } from "./IncomeSources.tsx";

export function Settings() {
  const user = useUser();
  return (
    <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead title="Settings" />
      <Appearance />
      <IncomeSources />
      <Accounts />
      <Data />
      {user.isAdmin && <><Admin /><Backups /></>}
    </div>
  );
}

function Accounts() {
  const query = useCall("listBills", { year: Number(useFormat().today().slice(0, 4)) });
  const save = useAction("saveAccount");
  const remove = useAction("removeAccount");
  const notify = useNotify();
  const [open, setOpen] = useState<{ id: number | null; name: string; last4: string } | null>(null);
  return (
    <Section title="Accounts" hint="Where your bills are paid from. piggybenki only keeps the last four digits." action={<Button icon={Plus} onClick={() => setOpen({ id: null, name: "", last4: "" })}>Add account</Button>} flush>
      <Loaded query={query}>
        {({ accounts }) => (
          <Rows>{accounts.map((a) => (
            <Row key={a.id} action={<IconButton icon={Trash2} label={`Remove ${a.label}`} onClick={() => remove.mutate({ id: a.id }, { onError: (e) => notify({ text: e.message, error: true }) })} />}>
              <button type="button" className="name-link" onClick={() => setOpen({ id: a.id, name: a.name, last4: a.last4 })}>{a.name}</button>{a.last4 && <span className="text-muted-foreground"> ending {a.last4}</span>}
            </Row>
          ))}</Rows>
        )}
      </Loaded>
      {open && (
        <Dialog title={open.id ? "Edit account" : "Add account"} onClose={() => setOpen(null)}>
          <Form submit="Save" onSubmit={async () => { await save.mutateAsync(open); setOpen(null); }}>
            <TextField label="Nickname" required placeholder="Everyday checking" value={open.name} onChange={(e) => setOpen({ ...open, name: e.target.value })} />
            <LastFour value={open.last4} onChange={(last4) => setOpen({ ...open, last4 })} />
          </Form>
        </Dialog>
      )}
    </Section>
  );
}

function Data() {
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const save = async (kind: "xlsx" | "csv") => {
    setBusy(true);
    try {
      const { downloadExport } = await import("../export.ts");
      await downloadExport(kind);
    } catch (e) {
      notify({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Import and export" hint="Export everything you have entered, or bring in the 2026 budget workbook.">
      <Actions>
        <Button icon={Download} disabled={busy} onClick={() => void save("xlsx")}>Export to Excel</Button>
        <Button icon={Download} disabled={busy} onClick={() => void save("csv")}>Export to CSV</Button>
        <LinkButton icon={Upload} to="/import">Import workbook</LinkButton>
      </Actions>
    </Section>
  );
}

const KIND_LABEL = { nightly: "Nightly", manual: "Made by hand", "pre-migration": "Before an upgrade" };
function Backups() {
  const query = useCall("listBackups", {});
  const now = useAction("backupNow");
  const setKeep = useAction("setBackupKeep");
  const notify = useNotify();
  const { moment } = useFormat();
  const [keep, setKeepText] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  return (
    <Section title="Backups" hint="A backup is made every night. Each one holds every user's data, so keep downloads somewhere safe." flush
      action={<Button icon={DatabaseBackup} disabled={now.isPending} onClick={() => now.mutate({}, { onSuccess: () => notify({ text: "Backup made" }), onError: (e) => notify({ text: e.message, error: true }) })}>Back up now</Button>}>
      <Loaded query={query}>
        {(b) => (
          <div className="divide-y">
            <Rows>
              {(all ? b.files : b.files.slice(0, 5)).map((f) => (
                <Row key={f.name} action={<IconButton icon={Download} label={`Download the backup from ${moment(f.at)}`} render={<a href={`/api/backups/${encodeURIComponent(f.name)}`} download />} />}>
                  {moment(f.at)} <span className="text-muted-foreground">{KIND_LABEL[f.kind]}, {(f.bytes / 1_048_576).toFixed(1)} MB</span>
                </Row>
              ))}
            </Rows>
            {!all && b.files.length > 5 && <div className="p-3"><Button onClick={() => setAll(true)}>Show all {b.files.length}</Button></div>}
            <div className="p-4">
              <Form className="flex flex-wrap items-end gap-3" submit="Save" onSubmit={async () => { await setKeep.mutateAsync({ keep: Number(keep ?? b.keep) }); setKeepText(null); notify({ text: "Saved" }); }}>
                <TextField className="w-52" label="Backups to keep of each kind" type="number" min={1} max={365} required value={keep ?? b.keep} onChange={(e) => setKeepText(e.target.value)} />
              </Form>
            </div>
          </div>
        )}
      </Loaded>
    </Section>
  );
}

function Admin() {
  const query = useCall("adminOverview", {});
  const setSignups = useAction("setSignups");
  const { moment } = useFormat();
  return (
    <Section title="Users" flush>
      <Loaded query={query}>
        {({ users, signupsOpen }) => (
          <div className="divide-y">
            <div className="px-4 py-2"><Check checked={signupsOpen} onChange={(open) => setSignups.mutate({ open })}>Let new people create an account</Check></div>
            <Rows>{users.map((u) => <Row key={u.id} action={u.isAdmin && <Badge variant="secondary" className="mr-2">Administrator</Badge>}>{u.name} <span className="text-muted-foreground">{u.email}, joined {moment(u.createdAt)}</span></Row>)}</Rows>
          </div>
        )}
      </Loaded>
    </Section>
  );
}
