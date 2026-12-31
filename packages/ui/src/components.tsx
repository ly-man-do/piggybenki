import { ChevronLeft, ChevronRight, PiggyBank, TriangleAlert, X, type LucideIcon } from "lucide-react";
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ReactNode, type SyntheticEvent,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button as UiButton, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog as UiDialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty as UiEmpty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field as UiField, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const VARIANT = { primary: "default", plain: "outline", danger: "destructive", ghost: "ghost" } as const;
type Variant = keyof typeof VARIANT;

export const Button = ({ icon: Icon, variant = "plain", children, ...props }: Omit<ComponentProps<"button">, "ref"> & { icon?: LucideIcon; variant?: Variant }) => (
  <UiButton type="button" variant={VARIANT[variant]} {...props}>{Icon && <Icon aria-hidden data-icon="inline-start" />}{children}</UiButton>
);
export const LinkButton = ({ icon: Icon, variant = "plain", children, to }: { icon?: LucideIcon; variant?: Variant; children: ReactNode; to: string }) => (
  <Link data-slot="button" className={buttonVariants({ variant: VARIANT[variant] })} to={to}>{Icon && <Icon aria-hidden data-icon="inline-start" />}{children}</Link>
);

/** The app icon, as in favicon.svg. The name beside it says what it is. */
export const Logo = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-[22%] bg-[#171717] text-white ring-1 ring-white/20 [&>svg]:size-[72%]", className)}><PiggyBank /></span>
);

/** An icon with no visible text always has a label for screen readers and a tooltip. */
export const IconButton = ({ icon: Icon, label, render, ...props }: Omit<ComponentProps<"button">, "ref"> & { icon: LucideIcon; label: string; render?: ComponentProps<typeof UiButton>["render"] }) => (
  <Tooltip>
    <TooltipTrigger render={<UiButton type={render ? undefined : "button"} nativeButton={!render} variant="ghost" size="icon" data-icon-only aria-label={label} render={render} {...props} />}><Icon aria-hidden /></TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

type Labelled = { label: string; hint?: ReactNode; className?: string };
export function Field({ label, hint, className, children }: Labelled & { children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  return (
    <UiField className={cn("gap-1.5", className)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id, hint ? `${id}-hint` : undefined)}
      {hint && <FieldDescription id={`${id}-hint`} className="mt-0! text-xs">{hint}</FieldDescription>}
    </UiField>
  );
}
export const TextField = ({ label, hint, className, ...props }: Omit<ComponentProps<"input">, "ref"> & Labelled) => (
  <Field label={label} hint={hint} className={className}>{(id, hintId) => <Input id={id} aria-describedby={hintId} {...props} />}</Field>
);
export const SelectField = ({ label, hint, className, children, ...props }: Omit<ComponentProps<"select">, "size" | "ref"> & Labelled) => (
  <Field label={label} hint={hint} className={className}>{(id, hintId) => <NativeSelect className="w-full" id={id} aria-describedby={hintId} {...props}>{children}</NativeSelect>}</Field>
);
export const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) => (
  <Label className="w-fit py-1 leading-snug font-normal"><Checkbox checked={checked} onCheckedChange={onChange} />{children}</Label>
);
/** Fields side by side where there is room. */
export const FieldRow = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] items-start gap-3">{children}</div>
);
export const Actions = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("flex flex-wrap items-center gap-2", className)}>{children}</div>;

export function Segments<T extends string>({ label, value, options, onChange, className }: {
  label: string; value: string; options: readonly (readonly [T, string, LucideIcon?])[]; onChange: (value: T) => void; className?: string;
}) {
  return (
    <ToggleGroup aria-label={label} variant="outline" spacing={0} className={className} value={[value]} onValueChange={(v) => { if (v[0]) onChange(v[0] as T); }}>
      {options.map(([v, text, Icon]) => (
        <ToggleGroupItem key={v} value={v} className="aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground max-md:flex-1 max-md:shrink">{Icon && <Icon aria-hidden data-icon="inline-start" />}{text}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A form that shows its own error and blocks a second submit while the first is running. */
export function Form({ onSubmit, submit, children, extra, className }: { onSubmit: () => unknown; submit: string; children: ReactNode; extra?: ReactNode; className?: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const handle = async (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={handle} className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", className)}>
      {children}
      {error && <FieldError>{error}</FieldError>}
      <Actions className="in-data-[slot=dialog-content]:mt-1 in-data-[slot=dialog-content]:flex-row-reverse">
        <Button type="submit" variant="primary" disabled={busy}>{busy && <Spinner aria-hidden data-icon="inline-start" />}{submit}</Button>{extra}
      </Actions>
    </form>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    // A click outside does not close it, so nothing typed is lost by accident.
    <UiDialog open disablePointerDismissal onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto p-5 sm:max-w-md">
        <DialogHeader className="pr-9"><DialogTitle>{title}</DialogTitle></DialogHeader>
        {children}
        <div className="absolute top-3 right-3"><IconButton icon={X} label="Close" onClick={onClose} /></div>
      </DialogContent>
    </UiDialog>
  );
}

export const Empty = ({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children?: ReactNode }) => (
  <UiEmpty className="border py-14">
    <EmptyHeader>
      <EmptyMedia variant="icon"><Icon aria-hidden /></EmptyMedia>
      <EmptyTitle><h2>{title}</h2></EmptyTitle>
      <EmptyDescription>{text}</EmptyDescription>
    </EmptyHeader>
    {children && <EmptyContent>{children}</EmptyContent>}
  </UiEmpty>
);

/** The page title, with controls beside it. The last button moves to the far end. */
export const PageHead = ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
  <header className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 [&>[data-slot=button]:last-child]:ml-auto"><h1>{title}</h1>{children}</header>
);

/** One subject on a page. `flush` lets a list or table run to the edges of the card. */
export function Section({ title, action, hint, flush = false, level = 2, className, children }: {
  title: ReactNode; action?: ReactNode; hint?: ReactNode; flush?: boolean; level?: 2 | 3; className?: string; children?: ReactNode;
}) {
  const id = useId();
  const Heading = `h${level}` as const;
  return (
    <Card role="region" aria-labelledby={id} className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle><Heading id={id}>{title}</Heading></CardTitle>
        {hint && <CardDescription>{hint}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      {children && (flush ? <div className="-mb-(--card-spacing) border-t empty:hidden">{children}</div> : <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">{children}</CardContent>)}
    </Card>
  );
}

/** A list of records. Each row can end with buttons. */
export const Rows = ({ children }: { children: ReactNode }) => <ul className="divide-y empty:hidden">{children}</ul>;
export const Row = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <li className={cn("flex min-h-11 items-center justify-between gap-3 px-4", action ? "py-1.5 pr-2" : "py-2.5")}><div className="min-w-0">{children}</div>{action}</li>
);

export const Warning = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <Alert role="note" className={cn("border-warning/40 bg-warning/10 [&>svg]:text-warning!", action && "[&>svg]:translate-y-2!")}>
    <TriangleAlert aria-hidden />
    <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2 text-foreground"><div>{children}</div>{action}</AlertDescription>
  </Alert>
);
/** Warnings in a list, each with its icon. */
export const Alerts = ({ children }: { children: ReactNode }) => <ul className="grid gap-2">{children}</ul>;
export const AlertItem = ({ children }: { children: ReactNode }) => <li className="flex gap-2"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" /><span>{children}</span></li>;
export const WarnText = ({ children }: { children: ReactNode }) => <span className="sub flex! items-start gap-1 text-warning"><TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />{children}</span>;

export const Figures = ({ items }: { items: { label: ReactNode; value: ReactNode; note?: ReactNode; bad?: boolean }[] }) => (
  <dl className="grid grid-cols-3 divide-x rounded-xl bg-card ring-1 ring-foreground/10">
    {items.map((f, i) => (
      <div key={i} className={cn("min-w-0 px-3 py-3 sm:px-4", f.bad && "text-destructive")}>
        <dt className={cn("flex items-center gap-1 text-xs", !f.bad && "text-muted-foreground")}>{f.bad && <TriangleAlert aria-hidden className="size-3.5" />}{f.label}</dt>
        <dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums max-sm:text-base">{f.value}</dd>
        {f.note && <dd className="sub mt-0.5">{f.note}</dd>}
      </div>
    ))}
  </dl>
);

/** `open` is how it starts. It also opens when a field inside needs fixing, so the message has somewhere to show. */
export const Fold = ({ summary, open, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) => (
  <details className="group/fold" open={open} onInvalidCapture={(e) => { e.currentTarget.open = true; }}>
    <summary className="flex w-fit list-none items-center gap-1.5 rounded-sm py-1 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden"><ChevronRight aria-hidden className="size-4 text-muted-foreground transition-transform group-open/fold:rotate-90" />{summary}</summary>
    <div className="mt-3">{children}</div>
  </details>
);

export const Stepper = ({ unit, onStep, atStart, atEnd, children }: { unit: string; onStep: (by: 1 | -1) => void; atStart: boolean; atEnd: boolean; children: ReactNode }) => (
  <div className="flex items-center gap-1 tabular-nums">
    <IconButton icon={ChevronLeft} label={`Previous ${unit}`} disabled={atStart} onClick={() => onStep(-1)} />
    {children}
    <IconButton icon={ChevronRight} label={`Next ${unit}`} disabled={atEnd} onClick={() => onStep(1)} />
  </div>
);

export const Loading = () => <p className="flex items-center gap-2 p-4 text-muted-foreground"><Spinner aria-hidden />Loading</p>;
/** Shows loading and failure for a query, and the content once there is data. */
export function Loaded<T>({ query, children }: { query: { data: T | undefined; error: Error | null }; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  return query.error ? <p className="text-destructive" role="alert">{query.error.message}</p> : <Loading />;
}

/** Below this width the menu moves to the bottom of the screen. */
export const NARROW = "(max-width: 767px)";
export function useMedia(query: string): boolean {
  const media = useMemo(() => matchMedia(query), [query]);
  return useSyncExternalStore(
    useCallback((notify) => { media.addEventListener("change", notify); return () => media.removeEventListener("change", notify); }, [media]),
    () => media.matches,
  );
}

interface Notice { text: string; error?: boolean; undo?: () => Promise<unknown> }
const NoticeContext = createContext<(notice: Notice) => void>(() => {});
export const useNotify = () => useContext(NoticeContext);

/** One message at a time. The last edit can be undone from it, or with Command or Control Z. */
export function Notices({ children }: { children: ReactNode }) {
  const lastUndo = useRef<Notice["undo"]>(undefined);
  const narrow = useMedia(NARROW);
  const show = useCallback((next: Notice) => {
    if (!next.error) lastUndo.current = next.undo;
    toast.dismiss();
    (next.error ? toast.error : toast)(next.text, { action: next.undo && { label: "Undo", onClick: () => void undo.current() } });
  }, []);
  const undo = useRef(async () => {
    const action = lastUndo.current;
    if (!action) return;
    lastUndo.current = undefined;
    try {
      await action();
      show({ text: "Undone" });
    } catch (e) {
      show({ text: (e as Error).message, error: true });
    }
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z" || !lastUndo.current) return;
      const target = e.target as HTMLElement;
      // While someone is typing, the shortcut belongs to the text they are typing.
      if (target.matches("input:not([data-cell]), textarea, [data-dirty]")) return;
      e.preventDefault();
      void undo.current();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <NoticeContext value={show}>
      {children}
      <Toaster position={narrow ? "bottom-center" : "top-center"} mobileOffset={{ bottom: 84 }} duration={8000} visibleToasts={1} closeButton />
    </NoticeContext>
  );
}

/** The last four digits of an account. Pasting a full number keeps only its last four, and the rest never leaves the box. */
export function LastFour({ label = "Last 4 digits", value, onChange }: { label?: string; value: string; onChange: (last4: string) => void }) {
  return (
    <TextField label={label} inputMode="numeric" autoComplete="off" placeholder="1234" pattern="[0-9]{4}" title="Four digits"
      value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(-4))} />
  );
}
