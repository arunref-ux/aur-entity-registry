import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function ReasonField({
  value,
  onChange,
  required,
  hint,
}: {
  value: string;
  onChange: (value: string) => void;
  required: boolean;
  hint?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Reason{" "}
        <span className="font-normal text-muted-foreground">
          {required ? "(required)" : "(optional)"}
        </span>
      </label>
      <Textarea
        id={id}
        value={value}
        required={required}
        maxLength={500}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-h-16 bg-card"
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function DateTimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label} <span className="font-normal text-muted-foreground">(Asia/Kolkata)</span>
      </label>
      <Input
        id={id}
        type="datetime-local"
        value={value}
        required
        onChange={(e) => onChange(e.target.value)}
        className="w-60 bg-card"
      />
    </div>
  );
}
