/** Nagłówek mapy: miejsca, przedstawione dowody z lokalizacją i miejsca wymienione w zeznaniach. */

import type { MapSummary } from '../../lib/mapMarkers';
import { pluralize } from '../../lib/plural';
import { cn } from '../../lib/cn';

interface ChipProps {
  value: string;
  label: string;
  detail?: string;
  warn?: boolean;
  title?: string;
}

function Chip({ value, label, detail, warn = false, title }: ChipProps) {
  return (
    <span
      title={title}
      className={cn(
        'flex items-baseline gap-1.5 rounded-md border px-2 py-1 bg-slate-950/85 shadow-sm',
        warn ? 'border-amber-500/40 text-amber-300' : 'border-slate-700/80 text-slate-400'
      )}
    >
      <span className={cn('text-[13px] font-semibold tabular-nums', warn ? 'text-amber-200' : 'text-slate-100')}>
        {value}
      </span>
      <span className="text-[11.5px]">{label}</span>
      {detail && <span className="text-[11px] text-slate-500">{detail}</span>}
    </span>
  );
}

export function MapSummaryBar({ summary }: { summary: MapSummary }) {
  const withoutPin = summary.mentions - summary.mentionsOnMap;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Chip
        value={String(summary.places)}
        label={pluralize(summary.places, 'miejsce na mapie', 'miejsca na mapie', 'miejsc na mapie')}
        detail={
          summary.mentionOnly > 0 ? `${summary.fromRecords} z akt · ${summary.mentionOnly} ze wzmianek` : undefined
        }
      />
      <Chip
        value={`${summary.locatedEvidence}/${summary.presentedEvidence}`}
        label="przedstawionych dowodów z lokalizacją"
        title="Dowody przedstawione w przesłuchaniu, których adres jest na mapie"
      />
      <Chip
        value={String(summary.mentions)}
        label={pluralize(summary.mentions, 'miejsce z zeznań', 'miejsca z zeznań', 'miejsc z zeznań')}
        detail={withoutPin > 0 ? `${withoutPin} bez pinezki` : undefined}
        title="Nazwy miejsc wymienione przez przesłuchiwanych"
      />
      {summary.unresolvedAddresses > 0 && (
        <Chip
          warn
          value={String(summary.unresolvedAddresses)}
          label={pluralize(summary.unresolvedAddresses, 'adres', 'adresy', 'adresów') + ' bez współrzędnych'}
        />
      )}
    </div>
  );
}
