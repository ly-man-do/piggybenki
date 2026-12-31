import { THEME_BASES, THEME_COLORS } from "@piggybenki/core";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useAction } from "../client.ts";
import { Section, Segments, useNotify } from "../components.tsx";
import { useUser } from "../session.tsx";
import { BASE_SWATCH, COLOR_SWATCH } from "../swatches.ts";
import { showTheme, type Theme } from "../theme.ts";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const MODES = [["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Monitor]] as const;
const title = (name: string) => name[0]!.toUpperCase() + name.slice(1);

/** Each choice shows at once and is saved to the account, so it follows the person to other devices. */
export function Appearance() {
  const { theme, themeColor, themeBase } = useUser();
  const update = useAction("updateProfile");
  const notify = useNotify();
  const change = (next: Partial<Theme>) => {
    showTheme({ theme, themeColor, themeBase, ...next });
    update.mutate(next, { onError: (e) => { showTheme({ theme, themeColor, themeBase }); notify({ text: e.message, error: true }); } });
  };
  return (
    <Section title="Appearance" hint="Saved to your account, so it looks the same on every device.">
      <div className="grid gap-2"><h3>Mode</h3><Segments label="Mode" className="max-md:w-full" value={theme} options={MODES} onChange={(v) => change({ theme: v })} /></div>
      <div className="grid gap-2"><h3>Color</h3><Swatches label="Color" value={themeColor} options={THEME_COLORS} swatch={COLOR_SWATCH} onChange={(v) => change({ themeColor: v })} /></div>
      <div className="grid gap-2"><h3>Gray</h3><Swatches label="Gray" value={themeBase} options={THEME_BASES} swatch={BASE_SWATCH} onChange={(v) => change({ themeBase: v })} /></div>
    </Section>
  );
}

function Swatches<T extends string>({ label, value, options, swatch, onChange }: { label: string; value: T; options: readonly T[]; swatch: Record<T, string>; onChange: (value: T) => void }) {
  return (
    <ToggleGroup aria-label={label} variant="outline" spacing={2} className="grid w-full grid-cols-[repeat(auto-fill,minmax(6.75rem,1fr))]" value={[value]} onValueChange={(v) => { if (v[0]) onChange(v[0] as T); }}>
      {options.map((name) => (
        <ToggleGroupItem key={name} value={name} className="justify-start aria-pressed:border-foreground aria-pressed:bg-muted">
          <span aria-hidden className="grid size-4 place-items-center rounded-full" style={{ background: swatch[name] }}>
            {name === value && <Check className={`size-3! ${name === "yellow" || name === "lime" ? "text-black" : "text-white"}`} strokeWidth={3} />}
          </span>
          {title(name)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
