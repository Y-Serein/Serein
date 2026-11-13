import { cx } from "./classNames";

type SegmentedTabsProps<T extends string> = {
  label: string;
  value: T;
  items: Array<{ id: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
};

export function SegmentedTabs<T extends string>({ label, value, items, onChange, className }: SegmentedTabsProps<T>) {
  return (
    <div className={cx("ui-segmented-tabs", className)} role="tablist" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          tabIndex={value === item.id ? 0 : -1}
          onKeyDown={event => {
            const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            const index = items.findIndex(candidate => candidate.id === item.id);
            const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : direction ? (index + direction + items.length) % items.length : -1;
            if (next < 0) return;
            event.preventDefault();
            onChange(items[next].id);
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}
          className={value === item.id ? "selected" : undefined}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
