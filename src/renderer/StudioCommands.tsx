import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

export interface StudioCommand {
  group: string;
  title: string;
  terms?: string;
  disabled?: boolean;
  run(): void;
}

export function StudioCommands({ commands, close }: { commands: StudioCommand[]; close(): void }) {
  const [query, setQuery] = useState('');
  const [row, setRow] = useState(0);
  const selected = useRef<HTMLButtonElement>(null);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const results = commands.filter(c => !c.disabled && terms.every(term => [c.group, c.title, c.terms].join(' ').toLowerCase().includes(term)));
  const index = Math.min(row, results.length - 1);
  const choose = (command: StudioCommand) => { close(); command.run(); };
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  return <ModalDialog labelledBy="command-title" describedBy="command-keys" onDismiss={close}>
    <section className="commands" onPointerDown={event => event.stopPropagation()}>
      <h2 id="command-title" className="visually-hidden">Find a command</h2>
      <div className="command-search"><Search size={20} />
        <input data-modal-initial-focus role="combobox" aria-label="Search commands" placeholder="Find a command…" autoComplete="off"
          aria-expanded="true" aria-controls="command-results" aria-activedescendant={index >= 0 ? 'command-' + index : undefined}
          value={query} onChange={event => { setQuery(event.target.value); setRow(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) choose(results[index]); }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault(); setRow((index + (event.key === 'ArrowUp' ? -1 : 1) + results.length) % results.length);
            }
          }} />
        <button aria-label="Close commands" onClick={close}><X size={18} /></button>
      </div>
      <div role="listbox" aria-label="Commands" id="command-results">
        {results.map((command, i) => <button type="button" key={command.group + command.title} ref={i === index ? selected : undefined}
          id={'command-' + i} role="option" aria-selected={i === index} tabIndex={-1} onClick={() => choose(command)}>
          <span>{command.group}</span>{command.title}{i === index && <ArrowRight size={15} />}
        </button>)}
      </div>
      {!results.length && <p role="status">No matching commands. Try “project” or “agent”.</p>}
      <footer id="command-keys">↑ ↓ Navigate   ·   ↵ Run command   ·   Esc Close</footer>
    </section>
  </ModalDialog>;
}
