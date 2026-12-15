"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui";

/** A dropdown whose choices are pages: picking one goes there. The links are built on the server. */
export function NavSelect({
  id,
  label,
  value,
  options,
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string; href: string }[];
}) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor={id} className="text-muted">
        {label}
      </label>
      <Select
        id={id}
        defaultValue={value}
        onChange={(e) => {
          const picked = options.find((o) => o.value === e.target.value);
          if (picked) router.push(picked.href);
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
