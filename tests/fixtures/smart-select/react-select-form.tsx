// RECREATION (not a saved page): an application form built with the real react-select v5, bundled by
// tests/smart-select.smoke.mjs. Covers a portalled menu, an async typeahead, a lazy list and a knockout.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';
import AsyncSelect from 'react-select/async';

type Opt = { value: string; label: string };
const opts = (labels: string[]): Opt[] => labels.map((l) => ({ value: l.toLowerCase().replace(/\W+/g, '-'), label: l }));
const SCHOOLS = ['University of Leeds', 'Leeds Beckett University', 'University of Bristol', 'University of Manchester', 'Imperial College London'];
const OFFICES = opts(Array.from({ length: 60 }, (_, i) => `Office ${String(i + 1).padStart(3, '0')}`));

declare global {
  interface Window { __values: Record<string, string>; __submitted?: boolean }
}
window.__values = {};
const record = (key: string) => (v: Opt | null) => { window.__values[key] = v?.label ?? ''; };

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="field" style={{ margin: '16px 0', maxWidth: 420 }}>
      <label id={`${id}-label`}>{label}</label>
      {children}
    </div>
  );
}

function LazyOffices() {
  const [count, setCount] = useState(20);
  return (
    <Select aria-labelledby="office-label" classNamePrefix="office" captureMenuScroll maxMenuHeight={160}
      options={OFFICES.slice(0, count)} onMenuScrollToBottom={() => setCount((c) => Math.min(OFFICES.length, c + 20))} onChange={record('office')} />
  );
}

function App() {
  return (
    <form onSubmit={(e) => { e.preventDefault(); window.__submitted = true; }}>
      <h1>Application questions</h1>
      <Field id="country" label="Preferred working location *">
        <Select aria-labelledby="country-label" menuPortalTarget={document.body} options={opts(['Ireland', 'United Kingdom', 'United States'])} onChange={record('country')} />
      </Field>
      <Field id="school" label="Which university do you attend?">
        <AsyncSelect aria-labelledby="school-label" onChange={record('school')}
          loadOptions={(q: string) => new Promise<Opt[]>((r) => setTimeout(() => r(opts(SCHOOLS.filter((s) => s.toLowerCase().includes(q.toLowerCase())))), 150))} />
      </Field>
      <Field id="office" label="Preferred office">
        <LazyOffices />
      </Field>
      <Field id="sponsor" label="Will you now or in the future require sponsorship to work in the UK? *">
        <Select aria-labelledby="sponsor-label" classNamePrefix="sponsor" options={opts(['Yes', 'No'])} onChange={record('sponsor')} />
      </Field>
      <button type="submit">Submit application</button>
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
