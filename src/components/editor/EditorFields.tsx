import type { FC, ReactNode } from 'react';
import { useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { GeoLocation } from '../../types';
import { geocodeDetailed } from '../../agents/Geocoder';

export const COLOR_OPTIONS: Array<{ value: string; label: string; dot: string }> = [
  { value: 'rose', label: 'Różowy', dot: 'bg-rose-500' },
  { value: 'cyan', label: 'Błękitny', dot: 'bg-cyan-500' },
  { value: 'amber', label: 'Bursztynowy', dot: 'bg-amber-500' },
  { value: 'violet', label: 'Fioletowy', dot: 'bg-violet-500' },
  { value: 'emerald', label: 'Zielony', dot: 'bg-emerald-500' },
];

export const inputCls =
  'w-full bg-slate-950 border border-slate-700 focus:border-brass-500/70 focus:ring-1 focus:ring-brass-500/30 focus:outline-none rounded-lg px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-600';
export const labelCls = 'block text-[12px] font-medium text-slate-400 mb-1';

export const Field: FC<{
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  hint?: string;
}> = ({ label, value, onChange, placeholder, type = 'text', disabled, hint }) => (
  <div>
    <label className={labelCls}>
      {label}
      {hint && <span className="ml-1 normal-case font-normal text-slate-600">({hint})</span>}
    </label>
    <input
      type={type}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${inputCls} ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    />
  </div>
);

/** `<select>` w stylu formularza (appearance-none i własna strzałka). Otwarta lista opcji jest natywna. */
export const Select: FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}> = ({ label, value, onChange, options }) => (
  <div>
    <label className={labelCls}>{label}</label>
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} appearance-none pr-7 cursor-pointer`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  </div>
);

/** Lokalizacja dowodu: adres wpisuje autor, współrzędne daje tylko geokoder. */
export const EvidenceLocationField: FC<{
  address: string;
  location: GeoLocation | undefined;
  biasCenter?: { lat: number; lng: number };
  onAddressChange: (address: string) => void;
  onResolved: (loc: GeoLocation) => void;
  onClear: () => void;
}> = ({ address, location, biasCenter, onAddressChange, onResolved, onClear }) => {
  const [status, setStatus] = useState<'idle' | 'loading' | 'not_found' | 'error'>('idle');
  const [farInfo, setFarInfo] = useState<{ km: number; address: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const handleGeocode = async () => {
    if (!address.trim()) return;
    setStatus('loading');
    setFarInfo(null);
    const outcome = await geocodeDetailed(address, biasCenter);
    if (outcome.status === 'ok') {
      onResolved(outcome.location);
      setStatus('idle');
    } else if (outcome.status === 'far') {
      // Miejsce znalezione, ale daleko — przyjmujemy i prosimy o potwierdzenie.
      onResolved(outcome.location);
      setStatus('idle');
      setFarInfo({ km: Math.round(outcome.distanceKm), address: outcome.location.address });
    } else if (outcome.status === 'not_found') {
      setStatus('not_found');
    } else {
      setErrorMessage(outcome.message);
      setStatus('error');
    }
  };

  return (
    <div>
      <label className={labelCls}>
        Miejsce dowodu{' '}
        <span className="normal-case font-normal text-slate-600">
          (opcjonalnie — bez geokodowania miejsce zostaje w aktach, ale nie pojawi się na mapie)
        </span>
      </label>
      <div className="flex gap-2 items-center">
        <input
          value={address}
          onChange={(e) => {
            onAddressChange(e.target.value);
            if (status !== 'loading') setStatus('idle');
          }}
          // Geokodowanie po opuszczeniu pola. Ograniczenie ~1 s jest w geokoderze.
          onBlur={() => {
            if (address.trim() && !location && status === 'idle') void handleGeocode();
          }}
          placeholder="np. ul. Grzybowska 62, Warszawa"
          className={`${inputCls} flex-1`}
        />
        <button
          type="button"
          onClick={handleGeocode}
          disabled={!address.trim() || status === 'loading'}
          className="px-3 py-1.5 bg-brass-500/10 hover:bg-brass-500/20 text-brass-300 border border-brass-500/30 rounded-lg text-[11.5px] font-semibold disabled:opacity-30 transition-all shrink-0"
        >
          {status === 'loading' ? 'Szukam…' : location ? 'Ponów' : 'Geokoduj'}
        </button>
        <button
          type="button"
          onClick={() => {
            onClear();
            setFarInfo(null);
            setStatus('idle');
          }}
          disabled={!location}
          className="p-1.5 text-slate-600 hover:text-blood-400 disabled:opacity-30 shrink-0"
          title="Usuń współrzędne (adres zostaje)"
          aria-label="Usuń współrzędne"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
      {location && !farInfo && (
        <p className="text-[11.5px] font-mono text-emerald-500 mt-1">
          ✓ Na mapie: {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
        </p>
      )}
      {location && farInfo && (
        <p className="text-[11.5px] font-mono text-amber-400 mt-1 leading-snug">
          ⚠ Znaleziono {farInfo.km} km od środka mapy sprawy: {farInfo.address}. Czy to właściwe miejsce? Jeśli nie —
          popraw adres i naciśnij „Ponów".
        </p>
      )}
      {!location && address.trim() !== '' && status === 'idle' && (
        <p className="text-[11.5px] font-mono text-slate-500 mt-1">
          Adres zapisany bez współrzędnych — dowód nie pojawi się na mapie.
        </p>
      )}
      {status === 'not_found' && (
        <p className="text-[11.5px] font-mono text-blood-400 mt-1">
          Nie znaleziono tego adresu w bazie OpenStreetMap — spróbuj dokładniejszego zapisu (ulica, numer, miasto).
          Adres zostaje w aktach mimo braku pinezki.
        </p>
      )}
      {status === 'error' && (
        <p className="text-[11.5px] font-mono text-amber-400 mt-1 leading-snug">
          Nie udało się połączyć z geokoderem ({errorMessage || 'błąd sieci'}). To NIE znaczy, że adres jest zły —
          spróbuj ponownie za chwilę.
        </p>
      )}
    </div>
  );
};

export const Area: FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  hint?: string;
}> = ({ label, value, onChange, rows = 3, placeholder, hint }) => (
  <div>
    <label className={labelCls}>
      {label}
      {hint && <span className="ml-1 normal-case font-normal text-slate-600">({hint})</span>}
    </label>
    <textarea
      value={value}
      rows={rows}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${inputCls} resize-y custom-scrollbar`}
    />
  </div>
);

export const Section: FC<{
  icon: ReactNode;
  title: string;
  subtitle?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}> = ({ icon, title, subtitle, open, onToggle, children }) => (
  <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40">
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-800/30 transition-all text-left"
    >
      <span className="text-brass-400">{icon}</span>
      <span className="flex-1">
        <span className="block text-[15px] font-medium font-display text-slate-100">{title}</span>
        {subtitle && <span className="block text-[11.5px] text-slate-500">{subtitle}</span>}
      </span>
      <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <div className="px-4 pb-4 space-y-3 border-t border-slate-800/60 pt-3">{children}</div>}
  </div>
);
