import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactNumber, type ChartDatum } from "../format";
import { KPI_TONE_COLORS, type KpiTone } from "../tones";
import {
  AXIS_TICK_STYLE,
  ChartEmptyState,
  GRID_STROKE,
  ThemedTooltip,
} from "./chartTheme";

/**
 * One series over time as a filled area. Themed through CSS variables so it
 * follows every palette and light/dark mode with no colour logic.
 */
export function TrendChart({
  data,
  height = 260,
  emptyMessage,
  valueFormatter,
  yTickFormatter,
  highlightMax = false,
  showAllXTicks = false,
  showPoints = false,
  tone = "accent",
  name,
}: {
  data: ChartDatum[];
  height?: number;
  emptyMessage?: string;
  valueFormatter?: (value: number) => string;
  /** Axis labels; defaults to a compact number. */
  yTickFormatter?: (value: number) => string;
  /** Mark the tallest point with a dot. */
  highlightMax?: boolean;
  /** Show every label on the time axis, even on a narrow chart. */
  showAllXTicks?: boolean;
  /** Draw a dot on every point, not only the tallest. */
  showPoints?: boolean;
  tone?: KpiTone;
  /** Series name shown in the tooltip. */
  name?: string;
}) {
  const fillId = useId();
  if (data.length === 0) return <ChartEmptyState message={emptyMessage} />;
  const color = KPI_TONE_COLORS[tone];
  const tallest = highlightMax
    ? data.reduce<{ label: string; value: number } | null>((best, point) => {
        if (point.value === null) return best;
        return best === null || point.value > best.value
          ? { label: point.label, value: point.value }
          : best;
      }, null)
    : null;

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.35} />
            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid
          strokeDasharray="3 3"
          stroke={GRID_STROKE}
          vertical={false}
        />
        <XAxis
          dataKey="label"
          tick={AXIS_TICK_STYLE}
          tickLine={false}
          axisLine={false}
          minTickGap={showAllXTicks ? 0 : 24}
          interval={showAllXTicks ? 0 : "preserveEnd"}
          padding={showAllXTicks ? { left: 8, right: 8 } : undefined}
        />
        <YAxis
          tick={AXIS_TICK_STYLE}
          tickLine={false}
          axisLine={false}
          width={44}
          tickFormatter={yTickFormatter ?? formatCompactNumber}
        />
        <Tooltip content={<ThemedTooltip valueFormatter={valueFormatter} />} />
        <Area
          type="monotone"
          dataKey="value"
          name={name}
          stroke={color}
          strokeWidth={2}
          fill={`url(#${fillId})`}
          connectNulls={false}
          dot={
            showPoints
              ? {
                  r: 2.5,
                  fill: color,
                  stroke: "var(--card-surface, var(--surface))",
                  strokeWidth: 1.5,
                }
              : false
          }
        />
        {tallest && tallest.value > 0 ? (
          <ReferenceDot
            x={tallest.label}
            y={tallest.value}
            r={4}
            fill={color}
            stroke="var(--card-surface, var(--surface))"
            strokeWidth={2}
          />
        ) : null}
      </AreaChart>
    </ResponsiveContainer>
  );
}
