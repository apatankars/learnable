interface Option<T extends string> {
  id: T;
  label: string;
  sub?: string;
}

export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: Option<T>[];
  value: T | null;
  onChange: (id: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
          {o.sub && <small>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}
