import type { Output } from "@piggybenki/api";
import { formatAmount, parseMoney, type LineStatus } from "@piggybenki/core";
import { CircleCheck, CircleDashed, CircleMinus } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { useAction } from "../client.ts";
import { useNotify } from "../components.tsx";

export type Line = Output<"listChecks">["checks"][number]["lines"][number];

const STATUS = {
  pending: { icon: CircleDashed, label: "Pending", next: "done" },
  done: { icon: CircleCheck, label: "Done", next: "skipped" },
  skipped: { icon: CircleMinus, label: "Skipped", next: "pending" },
} as const satisfies Record<LineStatus, unknown>;
const KEYS: Record<string, LineStatus> = { d: "done", s: "skipped", p: "pending" };

function useLineEdit(line: Line, name: string) {
  const update = useAction("updateLine");
  const notify = useNotify();
  return async (change: { actualCents?: number | null; status?: LineStatus }, text: string) => {
    try {
      const { previous } = await update.mutateAsync({ id: line.id, ...change });
      notify({ text: `${name}: ${text}`, undo: () => update.mutateAsync({ id: line.id, ...previous }) });
    } catch (e) {
      notify({ text: (e as Error).message, error: true });
    }
  };
}

/** Moves between grid cells. Left and right only leave a cell when the text cursor is at that end. */
function moveFocus(event: KeyboardEvent<HTMLInputElement>): boolean {
  const input = event.currentTarget;
  const all = input.selectionStart === 0 && input.selectionEnd === input.value.length;
  const step = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], Enter: [event.shiftKey ? -1 : 1, 0],
    ArrowLeft: all || input.selectionEnd === 0 ? [0, -1] : null,
    ArrowRight: all || input.selectionStart === input.value.length ? [0, 1] : null,
  }[event.key];
  const [row, column] = (input.dataset.cell ?? "").split(":").map(Number);
  const table = input.closest("[data-grid]");
  if (!step || !table) return false;
  event.preventDefault();
  const [dr, dc] = step as [number, number];
  // Steps over gaps, where a check has no line for that expense.
  for (let r = row! + dr, c = column! + dc, tries = 0; tries < 400; r += dr, c += dc, tries++) {
    const next = table.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`);
    if (next) {
      next.focus();
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
      return true;
    }
    if (r < 0 || c < 0) break;
  }
  if (event.key === "Enter") input.blur();
  return true;
}

export function LineEditor({ line, name, on, locked, cell }: { line: Line; name: string; on: string; locked: boolean; cell: string }) {
  const edit = useLineEdit(line, name);
  const shown = formatAmount(line.actualCents ?? line.plannedCents);
  const [text, setText] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setText(shown); setInvalid(false); }, [shown]);
  const { icon: Icon, label, next } = STATUS[line.status];
  const differs = line.actualCents !== null && line.actualCents !== line.plannedCents;

  const commit = () => {
    if (text === shown) return;
    if (!text.trim()) {
      setText(shown);
      if (line.actualCents !== null) void edit({ actualCents: null }, "back to the plan");
      return;
    }
    const cents = parseMoney(text);
    if (cents === null) return setInvalid(true);
    setText(formatAmount(cents));
    setInvalid(false);
    void edit({ actualCents: cents }, formatAmount(cents));
  };
  const setStatus = (status: LineStatus) => {
    if (status !== line.status) void edit({ status }, STATUS[status].label.toLowerCase());
  };

  return (
    <div className={`line ${line.status} ${line.actualCents === null ? "planned" : ""}`}>
      <button
        type="button" className="status" tabIndex={-1} disabled={locked} onClick={() => setStatus(next)}
        aria-label={`${name}, ${on}: ${label}. Mark ${STATUS[next].label.toLowerCase()}`} title={label}
      ><Icon aria-hidden size={14} /></button>
      <input
        data-cell={cell} data-dirty={text !== shown || undefined} inputMode="decimal" autoComplete="off" readOnly={locked}
        value={text} aria-label={`${name}, ${on}, ${label.toLowerCase()}`} aria-invalid={invalid}
        title={invalid ? "Enter an amount, such as 125.50" : differs ? `Planned ${formatAmount(line.plannedCents)}` : undefined}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          const status = !e.metaKey && !e.ctrlKey && !e.altKey ? KEYS[e.key.toLowerCase()] : undefined;
          if (status) {
            e.preventDefault();
            if (!locked) setStatus(status);
          } else if (e.key === "Escape") setText(shown);
          else moveFocus(e);
        }}
      />
      {differs && <span className="plan-note text-xs whitespace-nowrap text-muted-foreground">plan {formatAmount(line.plannedCents)}</span>}
    </div>
  );
}
