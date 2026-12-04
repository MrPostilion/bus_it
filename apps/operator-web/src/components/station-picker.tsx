'use client';
import { useMemo, useState } from 'react';
import { useAuth, useCities, useStations } from '@bus-it/api-client';
import { Input, Select } from '@bus-it/ui';

/**
 * Station picker: shared termini plus the operator's own active stations, grouped by city,
 * with a text filter. Native select keeps it keyboard and screen-reader friendly.
 */
export function StationPicker({
  value,
  onChange,
  label,
  id,
  invalid,
  describedBy,
}: {
  value: string;
  onChange: (stationId: string) => void;
  label: string;
  id?: string;
  invalid?: boolean;
  describedBy?: string | undefined;
}) {
  const { operatorId } = useAuth();
  const stations = useStations({ operatorId });
  const cities = useCities();
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const cityName = new Map((cities.data ?? []).map((c) => [c.id, c.name]));
    const f = filter.trim().toLowerCase();
    const byCity = new Map<string, { id: string; text: string }[]>();
    for (const s of stations.data ?? []) {
      if (s.status !== 'ACTIVE' && s.id !== value) continue;
      const city = cityName.get(s.cityId) ?? s.cityId;
      const text = `${s.name} (${s.code})`;
      if (f && !`${text} ${city}`.toLowerCase().includes(f) && s.id !== value) continue;
      byCity.set(city, [...(byCity.get(city) ?? []), { id: s.id, text }]);
    }
    return [...byCity.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [stations.data, cities.data, filter, value]);

  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-label={`Filter stations for ${label}`}
        placeholder="Filter stations"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className="h-8"
      />
      <Select
        {...(id ? { id } : {})}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{stations.isLoading ? 'Loading stations...' : 'Select station'}</option>
        {groups.map(([city, items]) => (
          <optgroup key={city} label={city}>
            {items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.text}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </div>
  );
}
