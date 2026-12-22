import { useId, useRef, useState, type FormEvent } from 'react';
import { Button, Input } from '@pricepilot/ui';
import { SUPPORTED_SHOPS, readPastedUrl } from './wording';

/** Paste a product page's address. `onAdd` throws an error whose message can be shown. */
export function AddPageForm({
  label,
  button,
  onAdd,
  added,
}: {
  label: string;
  button: string;
  onAdd: (url: string) => Promise<void>;
  /** Said once it has worked. */
  added: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  function fail(message: string) {
    setError(message);
    input.current?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setDone(false);
    const read = readPastedUrl(value);
    if (!read.ok) return fail(read.message);
    setError(null);
    setBusy(true);
    try {
      await onAdd(read.url);
      setValue('');
      setDone(true);
      input.current?.focus();
    } catch (e) {
      fail(e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink-strong">
        {label}
      </label>
      <div className="flex flex-wrap items-start gap-2">
        <Input
          ref={input}
          id={id}
          name="page-address"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="https://"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
            setDone(false);
          }}
          error={error}
          hint={`From ${SUPPORTED_SHOPS}.`}
          className="min-w-0 flex-1 basis-60"
        />
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Adding…' : button}
        </Button>
      </div>
      <p role="status" className="text-sm text-ink empty:hidden [&:not(:empty)]:mt-2">
        {done && added}
      </p>
    </form>
  );
}
