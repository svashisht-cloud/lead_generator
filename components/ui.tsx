import type { ComponentProps, ReactNode } from "react";

// 16px inputs: anything smaller makes iPhones zoom in on focus.
const control =
  "w-full rounded-md border border-line bg-card px-3 py-2.5 text-base text-ink placeholder:text-muted disabled:opacity-60";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-muted">{hint}</span>}
    </label>
  );
}

export const Input = (props: ComponentProps<"input">) => <input {...props} className={control} />;
export const Textarea = (props: ComponentProps<"textarea">) => <textarea {...props} className={control} />;
export const Select = (props: ComponentProps<"select">) => <select {...props} className={control} />;

const styles = {
  primary: "bg-accent text-accent-ink hover:opacity-90",
  secondary: "border border-line bg-card hover:border-muted",
  danger: "text-danger hover:underline",
};

export function Button({ look = "primary", ...props }: ComponentProps<"button"> & { look?: keyof typeof styles }) {
  return (
    <button
      {...props}
      className={`min-h-11 rounded-md px-4 text-sm font-medium transition-opacity disabled:opacity-60 ${styles[look]}`}
    />
  );
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: ReactNode }) {
  return (
    <p
      role={kind === "error" ? "alert" : "status"}
      className={`rounded-md px-3 py-2.5 text-sm ${kind === "error" ? "bg-danger-soft text-danger" : "bg-ok-soft text-ok"}`}
    >
      {children}
    </p>
  );
}

export const Card = ({ children }: { children: ReactNode }) => (
  <section className="rounded-lg border border-line bg-card p-5 sm:p-6">{children}</section>
);

/** Shell for the signed-out pages. */
export function Narrow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </main>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-3">
      <span className="flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-sm text-muted">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="mt-0.5 h-6 w-10 shrink-0 rounded-full border border-muted bg-card p-0.5 transition-colors after:block after:size-4.5 after:rounded-full after:bg-muted after:transition-transform peer-checked:border-accent peer-checked:bg-accent peer-checked:after:translate-x-4 peer-checked:after:bg-accent-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      />
    </label>
  );
}
