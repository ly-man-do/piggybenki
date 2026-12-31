import { addDays, addMonths, coolingDegrees, heatingDegrees, periodDays, SERVICES, toFahrenheit, type Service, type Unit } from "@piggybenki/core";
import { useMemo, useState } from "react";
import { useCall } from "../client.ts";
import { axisX, axisY, chartBase, EChart, type ChartColors } from "../chart.tsx";
import { Section, Segments, TextField } from "../components.tsx";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { longDate, monthName, shortMonth, useFormat, useUser } from "../session.tsx";
import { SERVICE_LABEL, type UtilityData } from "./Utilities.tsx";

/** Charts two across where there is room. An odd one out takes the full width. */
const CHARTS = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,26rem),1fr))] items-start gap-4 [&>:last-child:nth-child(odd)]:col-span-full";

interface Reading { month: string; service: Service; unit: Unit; usage: number; costCents: number | null; days: number; meanC: number | null; start: string; end: string; daily: number[] }

export function UtilityCharts({ data }: { data: UtilityData }) {
  const { temperatureUnit } = useUser();
  const { money } = useFormat();
  const show = (celsius: number) => (temperatureUnit === "F" ? toFahrenheit(celsius) : celsius);
  const degrees = (value: number) => `${Math.round(value)}°${temperatureUnit}`;

  const readings = useMemo(() => {
    const means = new Map(data.daily.map((d) => [d.date, d.meanC]));
    return data.statements.flatMap((s): Reading[] => {
      const daily: number[] = [];
      for (let d = s.period.start; d <= s.period.end; d = addDays(d, 1)) { const m = means.get(d); if (m !== undefined) daily.push(m); }
      const days = periodDays(s.period);
      // A period missing much of its weather would give a misleading average.
      const enough = daily.length >= days * 0.9;
      return s.lines.filter((l) => l.usage !== null && l.unit !== null).map((l) => ({
        month: s.anchor.slice(0, 7), service: l.service, unit: l.unit!, usage: l.usage!, costCents: l.costCents, days, start: s.period.start, end: s.period.end,
        meanC: enough ? daily.reduce((t, v) => t + v, 0) / daily.length : null, daily: enough ? daily : [],
      }));
    }).sort((a, b) => (a.end < b.end ? -1 : 1));
  }, [data]);

  const measured = SERVICES.filter((s) => readings.some((r) => r.service === s));
  const [picked, setService] = useState<Service | null>(null);
  const service = picked && measured.includes(picked) ? picked : measured[0];
  // One unit at a time, because different units cannot share an axis.
  const unit = readings.findLast((r) => r.service === service)?.unit;
  const own = readings.filter((r) => r.service === service && r.unit === unit);
  const color = (c: ChartColors) => (service ? c[service] : c.accent);
  const name = service ? SERVICE_LABEL[service] : "";
  const [base, setBase] = useState(temperatureUnit === "F" ? "65" : "18");
  const baseValue = Number(base) || 0;
  const withWeather = own.filter((r) => r.meanC !== null);
  const total = (fn: typeof heatingDegrees) => withWeather.reduce((t, r) => t + r.daily.reduce((n, v) => n + fn(show(v), baseValue), 0), 0);
  const [mode, setMode] = useState<"heating" | "cooling" | null>(null);
  // Starts with whichever there was more of over these periods.
  const heating = mode ? mode === "heating" : total(heatingDegrees) >= total(coolingDegrees);
  const priced = own.filter((r) => r.costCents !== null && r.usage > 0);

  return (
    <>
      {data.statements.length > 0 && <CostByMonth data={data} />}
      {service && unit && (
        <>
          {measured.length > 1 && <Segments label="Service" className="max-md:w-full max-md:flex-wrap" value={service} options={measured.map((s) => [s, SERVICE_LABEL[s]] as const)} onChange={setService} />}
          <div className={CHARTS}>
            <UsageByMonth readings={own} unit={unit} name={name} color={color} />
            {priced.length > 1 && (
              <Section level={3} title={`${name} cost per ${unit}`}>
                <EChart label={`${name} cost per ${unit} over time`} deps={[priced, unit]} option={(c) => ({
                  ...chartBase(c), xAxis: { type: "time", ...axisX(c) }, yAxis: { type: "value", scale: true, ...axisY(c), axisLabel: { color: c.muted, formatter: (v: number) => `$${v.toFixed(2)}` } },
                  tooltip: { ...chartBase(c).tooltip, trigger: "axis", formatter: (p: { dataIndex: number }[]) => { const r = priced[p[0]!.dataIndex]!; return `${longDate(r.end)}<br><b>$${(r.costCents! / 100 / r.usage).toFixed(3)}</b> per ${unit}`; } },
                  series: [{ type: "line", symbol: "circle", symbolSize: 8, lineStyle: { width: 2, color: color(c) }, itemStyle: { color: color(c) }, data: priced.map((r) => [r.end, r.costCents! / 100 / r.usage]) }],
                })} />
              </Section>
            )}
            {withWeather.length > 1 && (
              <Section level={3} title={`${name} per day by average temperature`}>
                <EChart label={`${name} used per day against average temperature`} deps={[withWeather, temperatureUnit]} option={(c) => ({
                  ...chartBase(c), grid: { ...chartBase(c).grid, top: 28 },
                  xAxis: { type: "value", scale: true, ...axisX(c), splitLine: { show: false }, axisLabel: { color: c.muted, formatter: (v: number) => degrees(v) } },
                  yAxis: { type: "value", ...axisY(c), name: `${unit} a day` },
                  tooltip: { ...chartBase(c).tooltip, trigger: "item", formatter: (p: { dataIndex: number }) => { const r = withWeather[p.dataIndex]!; return `${longDate(r.start)} to ${longDate(r.end)}<br><b>${(r.usage / r.days).toFixed(2)} ${unit}</b> a day at ${degrees(show(r.meanC!))}`; } },
                  series: [{ type: "scatter", symbolSize: 11, itemStyle: { color: color(c), borderColor: c.raised, borderWidth: 2 }, data: withWeather.map((r) => [show(r.meanC!), r.usage / r.days]) }],
                })} />
              </Section>
            )}
            {withWeather.length > 1 && (service === "gas" || service === "power") && (
              <Section level={3} title={`${name} and degree days`} action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <NativeSelect aria-label="Show" value={heating ? "heating" : "cooling"} onChange={(e) => setMode(e.target.value as "heating" | "cooling")}><option value="heating">Heating</option><option value="cooling">Cooling</option></NativeSelect>
                  <label className="flex items-center gap-2">Base °{temperatureUnit}<Input type="number" className="w-16" value={base} onChange={(e) => setBase(e.target.value)} /></label>
                </div>
              }>
                <EChart label={`${name} usage above ${heating ? "heating" : "cooling"} degree days for the same periods`} height={300} deps={[withWeather, baseValue, temperatureUnit, heating]} option={(c) => {
                  const fn = heating ? heatingDegrees : coolingDegrees;
                  const dd = withWeather.map((r) => r.daily.reduce((t, v) => t + fn(show(v), baseValue), 0));
                  const labels = withWeather.map((r) => `${shortMonth(r.month)} ${r.month.slice(2, 4)}`);
                  const g = chartBase(c).grid;
                  return {
                    ...chartBase(c),
                    // Two plots with their own scales on one timeline, instead of two scales on one plot.
                    grid: [{ ...g, top: 28, bottom: undefined, height: 95 }, { ...g, top: 175, bottom: undefined, height: 95 }],
                    axisPointer: { link: [{ xAxisIndex: "all" }] },
                    xAxis: [{ type: "category", data: labels, ...axisX(c), axisLabel: { show: false } }, { type: "category", gridIndex: 1, data: labels, ...axisX(c) }],
                    yAxis: [{ type: "value", ...axisY(c), splitNumber: 2, name: unit }, { type: "value", gridIndex: 1, ...axisY(c), splitNumber: 2, name: `${heating ? "Heating" : "Cooling"} degree days` }],
                    tooltip: { ...chartBase(c).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, formatter: (p: { dataIndex: number }[]) => { const i = p[0]!.dataIndex; return `${monthName(withWeather[i]!.month)}<br><b>${withWeather[i]!.usage.toLocaleString()} ${unit}</b><br><b>${Math.round(dd[i]!)}</b> degree days`; } },
                    series: [
                      { type: "bar", barMaxWidth: 22, itemStyle: { color: color(c), borderRadius: [4, 4, 0, 0] }, data: withWeather.map((r) => r.usage) },
                      { type: "bar", xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 22, itemStyle: { color: c.muted, borderRadius: [4, 4, 0, 0] }, data: dd },
                    ],
                  };
                }} />
              </Section>
            )}
          </div>
        </>
      )}
      {data.daily.length > 0 && <Temperature today={data.today} earliest={data.daily[0]!.date} show={show} degrees={degrees} />}
    </>
  );

  function CostByMonth({ data }: { data: UtilityData }) {
    const last = data.statements[0]!.anchor.slice(0, 7);
    const months = Array.from({ length: 24 }, (_, i) => addMonths(`${last}-01`, i - 23).slice(0, 7));
    const first = data.statements.at(-1)!.anchor.slice(0, 7);
    const shown = months.filter((m) => m >= first);
    const cost = new Map<string, number>();
    for (const s of data.statements) {
      const month = s.anchor.slice(0, 7);
      const add = (key: string, cents: number) => cost.set(`${key}:${month}`, (cost.get(`${key}:${month}`) ?? 0) + cents);
      let left = s.totalCents;
      for (const l of s.lines) if (l.costCents !== null) { add(l.service, l.costCents); left -= l.costCents; }
      if (left) add("unsplit", left);
    }
    const keys = [...SERVICES, "unsplit" as const].filter((k) => shown.some((m) => cost.get(`${k}:${m}`)));
    const together = SERVICES.filter((x) => data.statements.some((s) => s.lines.some((l) => l.costCents === null && l.service === x)));
    const combined = together.length === 2 ? `${SERVICE_LABEL[together[0]!]} and ${SERVICE_LABEL[together[1]!].toLowerCase()}` : "Combined";
    const label = (k: (typeof keys)[number]) => (k === "unsplit" ? combined : SERVICE_LABEL[k]);
    return (
      <Section level={3} title="Cost by month">
        <EChart label="Utility cost by month, stacked by service. The statements table has the same totals." height={260} deps={[data]} option={(c) => ({
          ...chartBase(c), grid: { ...chartBase(c).grid, top: keys.length > 1 ? 40 : 16 }, legend: keys.length > 1 ? chartBase(c).legend : undefined,
          xAxis: { type: "category", data: shown.map((m) => `${shortMonth(m)} ${m.slice(2, 4)}`), ...axisX(c) },
          yAxis: { type: "value", ...axisY(c), axisLabel: { color: c.muted, formatter: (v: number) => `$${v}` } },
          tooltip: {
            ...chartBase(c).tooltip, trigger: "axis", axisPointer: { type: "shadow" },
            formatter: (p: { dataIndex: number }[]) => {
              const m = shown[p[0]!.dataIndex]!;
              const parts = keys.map((k) => [label(k), cost.get(`${k}:${m}`) ?? 0] as const).filter(([, v]) => v);
              return `${monthName(m)}<br>${parts.map(([n, v]) => `${n} <b>${money(v)}</b>`).join("<br>")}${parts.length > 1 ? `<br>Total <b>${money(parts.reduce((t, [, v]) => t + v, 0))}</b>` : ""}`;
            },
          },
          series: keys.map((k) => ({
            type: "bar", stack: "cost", name: label(k), barMaxWidth: 28, itemStyle: { color: c[k], borderColor: c.raised, borderWidth: 1 },
            data: shown.map((m) => (cost.get(`${k}:${m}`) ?? 0) / 100),
          })),
        })} />
      </Section>
    );
  }
}

function UsageByMonth({ readings, unit, name, color }: { readings: Reading[]; unit: Unit; name: string; color: (c: ChartColors) => string }) {
  const years = [...new Set(readings.map((r) => r.month.slice(0, 4)))].sort();
  const [picked, setYear] = useState<string | null>(null);
  const year = picked && years.includes(picked) ? picked : years.at(-1)!;
  const before = String(Number(year) - 1);
  const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
  const used = (y: string) => months.map((m) => { const own = readings.filter((r) => r.month === `${y}-${m}`); return own.length ? own.reduce((t, r) => t + r.usage, 0) : null; });
  const [now, last] = [used(year), used(before)];
  const compare = last.some((v) => v !== null);
  const text = (v: number | null | undefined) => (v == null ? "no reading" : `${v.toLocaleString()} ${unit}`);
  return (
    <Section level={3} title={`${name} used by month`} action={years.length > 1 && <NativeSelect aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</NativeSelect>}>
      <EChart label={`${name} used each month in ${year}${compare ? `, compared with ${before}` : ""}`} deps={[readings, year]} option={(c) => ({
        ...chartBase(c), grid: { ...chartBase(c).grid, top: compare ? 52 : 28 }, legend: compare ? chartBase(c).legend : undefined,
        xAxis: { type: "category", data: months.map((m) => shortMonth(`${year}-${m}`)), ...axisX(c) }, yAxis: { type: "value", ...axisY(c), name: unit },
        tooltip: { ...chartBase(c).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, formatter: (p: { dataIndex: number }[]) => { const i = p[0]!.dataIndex; return `${shortMonth(`${year}-${months[i]}`)}<br>${year} <b>${text(now[i])}</b>${compare ? `<br>${before} <b>${text(last[i])}</b>` : ""}`; } },
        series: [
          ...(compare ? [{ type: "bar", name: before, barMaxWidth: 16, itemStyle: { color: c.unsplit, borderRadius: [4, 4, 0, 0] }, data: last }] : []),
          { type: "bar", name: year, barMaxWidth: 16, itemStyle: { color: color(c), borderRadius: [4, 4, 0, 0] }, data: now },
        ],
      })} />
    </Section>
  );
}

const RANGES = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"]] as const;

function Temperature({ today, earliest, show, degrees }: { today: string; earliest: string; show: (c: number) => number; degrees: (v: number) => string }) {
  const [range, setRange] = useState<string>("30");
  const [end, setEnd] = useState(today);
  const to = end || today;
  const from = addDays(to, 1 - Number(range));
  const hours = useCall("weatherHours", { from, to }).data ?? [];
  const days = [...new Set(hours.map((h) => h.date))];
  const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <h2 className="mr-auto self-center max-md:w-full">Hourly temperature</h2>
        <Segments label="Range" value={range} options={RANGES} onChange={setRange} />
        <TextField label="Ending" className="w-auto" type="date" min={earliest} max={today} value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      {!hours.length ? <p className="text-muted-foreground">There is no weather for these days.</p> : (
        <div className={CHARTS}>
          <Section level={3} title="By hour">
            <EChart canvas label={`Hourly temperature from ${longDate(from)} to ${longDate(to)}`} deps={[hours]} option={(c) => ({
              ...chartBase(c), xAxis: { type: "time", ...axisX(c) }, yAxis: { type: "value", scale: true, ...axisY(c), axisLabel: { color: c.muted, formatter: (v: number) => degrees(v) } },
              tooltip: { ...chartBase(c).tooltip, trigger: "axis", formatter: (p: { dataIndex: number }[]) => {
                const h = hours[p[0]!.dataIndex];
                if (!h) return "";
                const extra = [h.humidity !== null && `${Math.round(h.humidity)}% humidity`, h.cloudCover !== null && `${Math.round(h.cloudCover)}% cloud`, h.precipitationMm ? `${h.precipitationMm} mm rain or snow` : "", h.windKmh !== null && `${Math.round(h.windKmh)} km/h wind`, h.solarWm2 !== null && `${Math.round(h.solarWm2)} W/m² sun`].filter(Boolean);
                return `${longDate(h.date)}, ${hourLabel(h.hour)}<br><b>${degrees(show(h.temperatureC))}</b><br>${extra.join("<br>")}`;
              } },
              series: [{ type: "line", showSymbol: false, lineStyle: { width: hours.length > 800 ? 1 : 2, color: c.accent }, itemStyle: { color: c.accent }, data: hours.map((h) => [`${h.date}T${String(h.hour).padStart(2, "0")}:00`, show(h.temperatureC)]) }],
            })} />
          </Section>
          <Section level={3} title="By day and hour">
            <EChart canvas label="Temperature for each hour of each day. Darker or brighter cells are warmer." height={280} deps={[hours]} option={(c) => {
              const values = hours.map((h) => show(h.temperatureC));
              return {
                ...chartBase(c), grid: { ...chartBase(c).grid, bottom: 52 },
                xAxis: { type: "category", data: days.map((d) => `${shortMonth(d.slice(0, 7))} ${Number(d.slice(8))}`), ...axisX(c) },
                yAxis: { type: "category", inverse: true, data: Array.from({ length: 24 }, (_, h) => hourLabel(h)), ...axisX(c), axisLabel: { color: c.muted, interval: 5 } },
                visualMap: { type: "continuous", min: Math.floor(Math.min(...values)), max: Math.ceil(Math.max(...values)), calculable: false, orient: "horizontal", left: "center", bottom: 0, itemWidth: 12, itemHeight: 140, textStyle: { color: c.muted }, formatter: (v: number) => degrees(v), inRange: { color: [c["heat-low"], c["heat-high"]] } },
                tooltip: { ...chartBase(c).tooltip, trigger: "item", formatter: (p: { dataIndex: number }) => { const h = hours[p.dataIndex]!; return `${longDate(h.date)}, ${hourLabel(h.hour)}<br><b>${degrees(show(h.temperatureC))}</b>`; } },
                series: [{ type: "heatmap", data: hours.map((h, i) => [days.indexOf(h.date), h.hour, values[i]]), progressive: 0 }],
              };
            }} />
          </Section>
        </div>
      )}
    </section>
  );
}
