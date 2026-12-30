/** A few buttons in a row, of which one is chosen. */

type Props<T> = { label: string; options: [value: T, name: string][]; chosen: T; choose: (value: T) => void };

/** A click leaves the cursor in the comment you write. */
export function Switch<T>({ label, options, chosen, choose }: Props<T>) {
  return (
    <div className="switch" role="group" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
      {options.map(([value, name]) => (
        <button key={name} aria-pressed={value === chosen} onClick={() => choose(value)}>{name}</button>
      ))}
    </div>
  );
}
