// Custom dropdowns, step 1: react-select (the real library, v5), rendered in jsdom.
// Fixture provenance: RECREATION — components built from react-select's public API, not a saved page.
import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import Select, { components, type MenuListProps } from 'react-select';
import AsyncSelect from 'react-select/async';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectFields, type RawField } from '../src/content/detect/generic';
import { applyOptionCache, menuFor, readMissingOptions, readOptions, type OptionCache } from '../src/content/dropdown';
import { fillField } from '../src/content/fill';

// Let React schedule renders the way it does in a browser while the helpers poll the DOM.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

type Opt = { value: string; label: string };
const opts = (labels: string[]): Opt[] => labels.map((l) => ({ value: l.toLowerCase().replace(/\W+/g, '-'), label: l }));
const COUNTRIES = opts(['Ireland', 'United Kingdom', 'United States']);

let container: HTMLDivElement;
let root: Root;
let events: string[];
const record = (e: Event) => events.push(`${e.type}:${(e.target as HTMLElement).tagName}`);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  events = [];
  document.addEventListener('input', record, true);
  document.addEventListener('change', record, true);
});
afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  document.removeEventListener('input', record, true);
  document.removeEventListener('change', record, true);
});

const render = async (node: React.ReactNode) => {
  flushSync(() => root.render(node));
  await new Promise((r) => setTimeout(r, 0));
};
const fieldsNow = (): RawField[] => detectFields(document.body, { isVisible: () => true });
const byQuestion = (q: string) => {
  const r = fieldsNow().find((f) => f.field.question === q);
  if (!r) throw new Error(`No field "${q}". Got: ${fieldsNow().map((f) => f.field.question).join(' | ')}`);
  return r;
};
const inputOf = (q: string) => byQuestion(q).el as HTMLInputElement;
const shownValue = (q: string) => byQuestion(q).field.currentValue;

function Labelled({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label id={`${id}-label`}>{label}</label>
      {children}
    </div>
  );
}

/** Lazy list: 20 more options each time the menu is scrolled to the bottom, up to `total`. */
function LazySelect({ total, onChange }: { total: number; onChange?: (v: unknown) => void }) {
  const all = opts(Array.from({ length: total }, (_, i) => `Office ${String(i + 1).padStart(3, '0')}`));
  const [count, setCount] = useState(20);
  return (
    <Labelled id="lazy" label="Preferred office">
      <Select aria-labelledby="lazy-label" captureMenuScroll options={all.slice(0, count)} onMenuScrollToBottom={() => setCount((c) => Math.min(total, c + 20))} onChange={onChange} />
    </Labelled>
  );
}

/** Virtualised list: only a window of 10 rows exists in the DOM; scrolling moves the window. */
function VirtualMenuList(props: MenuListProps<Opt, false>) {
  const rows = Array.isArray(props.children) ? props.children : [props.children];
  const [start, setStart] = useState(0);
  return (
    <components.MenuList {...props}>
      <div className="virtual-scroller" onScroll={() => setStart((s) => Math.min(rows.length - 10, s + 10))} style={{ height: 200, overflowY: 'auto' }}>
        {rows.slice(start, start + 10)}
      </div>
    </components.MenuList>
  );
}

const SCHOOLS = ['University of Leeds', 'Leeds Beckett University', 'University of Bristol', 'University of Manchester', 'Imperial College London'];
const searchSchools = (q: string) =>
  new Promise<Opt[]>((resolve) => setTimeout(() => resolve(opts(SCHOOLS.filter((s) => s.toLowerCase().includes(q.toLowerCase())))), 60));

describe('[recreation] readOptions on react-select', () => {
  it('reads an in-place menu, closes it, restores focus and changes nothing', async () => {
    const onChange = vi.fn();
    await render(
      <>
        <input id="other" aria-label="Other field" />
        <Labelled id="c" label="Country of residence">
          <Select aria-labelledby="c-label" options={COUNTRIES} onChange={onChange} />
        </Labelled>
      </>,
    );
    const other = document.getElementById('other') as HTMLInputElement;
    other.focus();
    const trigger = inputOf('Country of residence');
    const read = await readOptions(trigger);
    expect(read).toEqual({ options: ['Ireland', 'United Kingdom', 'United States'], complete: true, typeahead: false });
    expect(menuFor(trigger)).toBeNull();
    expect(document.activeElement).toBe(other);
    expect(onChange).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(shownValue('Country of residence')).toBe('');
  });

  it('finds a menu portalled to the end of <body>', async () => {
    await render(
      <Labelled id="p" label="Country of residence">
        <Select aria-labelledby="p-label" options={COUNTRIES} menuPortalTarget={document.body} />
      </Labelled>,
    );
    const trigger = inputOf('Country of residence');
    const read = await readOptions(trigger);
    expect(read?.options).toEqual(['Ireland', 'United Kingdom', 'United States']);
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(document.querySelector('[role="listbox"]')).toBeNull(); // closed again
  });

  it('finds a portal menu with no aria link by watching what appears on open', async () => {
    function Bare() {
      const [open, setOpen] = useState(false);
      return (
        <Labelled id="b" label="Notice period">
          <div className="picker__control" role="combobox" aria-labelledby="b-label" tabIndex={0} onMouseDown={() => setOpen(true)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
            Choose
          </div>
          {open && createPortal(<ul role="listbox"><li role="option">Immediately</li><li role="option">1 month</li><li role="option">3 months</li></ul>, document.body)}
        </Labelled>
      );
    }
    await render(<Bare />);
    const read = await readOptions(byQuestion('Notice period').el);
    expect(read?.options).toEqual(['Immediately', '1 month', '3 months']);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('scrolls lazy lists to load every page', async () => {
    const onChange = vi.fn();
    await render(<LazySelect total={60} onChange={onChange} />);
    const read = await readOptions(inputOf('Preferred office'));
    expect(read?.options).toHaveLength(60);
    expect(read?.options.at(-1)).toBe('Office 060');
    expect(read?.complete).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stops at the cap and says the list is partial', async () => {
    await render(<LazySelect total={500} />);
    const read = await readOptions(inputOf('Preferred office'), { maxOptions: 45 });
    expect(read?.options).toHaveLength(45);
    expect(read?.complete).toBe(false);
  });

  it('collects every row of a virtualised list', async () => {
    const many = opts(Array.from({ length: 50 }, (_, i) => `Team ${i + 1}`));
    await render(
      <Labelled id="v" label="Team">
        <Select aria-labelledby="v-label" options={many} components={{ MenuList: VirtualMenuList }} />
      </Labelled>,
    );
    const read = await readOptions(inputOf('Team'));
    expect(read?.options).toHaveLength(50);
    expect(new Set(read?.options).size).toBe(50);
  });

  it('marks search-only dropdowns as typeahead', async () => {
    await render(
      <Labelled id="s" label="Which university do you attend?">
        <AsyncSelect aria-labelledby="s-label" loadOptions={searchSchools} noOptionsMessage={() => 'Type to search'} />
      </Labelled>,
    );
    expect(await readOptions(inputOf('Which university do you attend?'))).toEqual({ options: [], complete: true, typeahead: true });
    expect(events).toEqual([]);
  });
});

describe('[recreation] scan-time option reading', () => {
  it('fills in options once per field and flags typeahead fields', async () => {
    await render(
      <>
        <Labelled id="c" label="Country of residence">
          <Select aria-labelledby="c-label" options={COUNTRIES} menuPortalTarget={document.body} />
        </Labelled>
        <Labelled id="s" label="Which university do you attend?">
          <AsyncSelect aria-labelledby="s-label" loadOptions={searchSchools} />
        </Labelled>
      </>,
    );
    const cache: OptionCache = new Map();
    expect(await readMissingOptions(fieldsNow(), cache, () => false)).toBe(2);
    expect(await readMissingOptions(fieldsNow(), cache, () => false)).toBe(0); // cached
    const raw = fieldsNow();
    applyOptionCache(raw, cache);
    const [country, school] = raw.map((r) => r.field);
    expect(country).toMatchObject({ kind: 'combobox', options: ['Ireland', 'United Kingdom', 'United States'] });
    expect(country.typeahead).toBeUndefined();
    expect(school).toMatchObject({ kind: 'combobox', options: [], typeahead: true });
  });

  it('stops when asked (user started typing)', async () => {
    await render(
      <Labelled id="c" label="Country of residence">
        <Select aria-labelledby="c-label" options={COUNTRIES} />
      </Labelled>,
    );
    expect(await readMissingOptions(fieldsNow(), new Map(), () => true)).toBe(0);
  });
});

describe('[recreation] filling react-select', () => {
  it('clicks the real option in a portal menu and verifies the shown value', async () => {
    const onChange = vi.fn();
    await render(
      <Labelled id="c" label="Country of residence">
        <Select aria-labelledby="c-label" options={COUNTRIES} menuPortalTarget={document.body} onChange={onChange} />
      </Labelled>,
    );
    const target = byQuestion('Country of residence');
    target.field.options = ['Ireland', 'United Kingdom', 'United States'];
    // A saved "UK" is mapped onto the form's own option.
    expect(await fillField(target, 'UK')).toMatchObject({ status: 'ok' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toEqual({ value: 'united-kingdom', label: 'United Kingdom' });
    expect(shownValue('Country of residence')).toBe('United Kingdom');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('types into a typeahead, waits for suggestions and picks the best match', async () => {
    const onChange = vi.fn();
    await render(
      <Labelled id="s" label="Which university do you attend?">
        <AsyncSelect aria-labelledby="s-label" loadOptions={searchSchools} onChange={onChange} />
      </Labelled>,
    );
    const target = byQuestion('Which university do you attend?');
    target.field.typeahead = true;
    expect(await fillField(target, 'University of Leeds')).toMatchObject({ status: 'ok' });
    expect(onChange.mock.calls[0][0]).toMatchObject({ label: 'University of Leeds' });
    expect(shownValue('Which university do you attend?')).toBe('University of Leeds');
  });

  it.each([
    ['nothing matches', 'Hogwarts School of Witchcraft'],
    ['two suggestions match equally', 'Leeds'],
  ])('leaves a typeahead empty for review when %s', async (_why, value) => {
    const onChange = vi.fn();
    await render(
      <Labelled id="s" label="Which university do you attend?">
        <AsyncSelect aria-labelledby="s-label" loadOptions={searchSchools} onChange={onChange} />
      </Labelled>,
    );
    const target = byQuestion('Which university do you attend?');
    target.field.typeahead = true;
    const res = await fillField(target, value);
    expect(res.status).toBe('optionMissing');
    expect(res.detail).toMatch(/Left empty for review/);
    expect(onChange).not.toHaveBeenCalled();
    expect(inputOf('Which university do you attend?').value).toBe('');
    expect(shownValue('Which university do you attend?')).toBe('');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
});

describe('detection', () => {
  it('treats react-select inputs without role="combobox" (v3/v4) as dropdowns', () => {
    document.body.innerHTML = `<div class="field"><label for="react-select-7-input">Pronouns</label>
      <div class="x__control"><input id="react-select-7-input" aria-autocomplete="list" autocomplete="off"></div></div>`;
    expect(fieldsNow()[0].field).toMatchObject({ question: 'Pronouns', kind: 'combobox' });
  });
  it('recognises react-select by its input id alone', () => {
    document.body.innerHTML = `<div class="field"><label for="react-select-long-value-12-input">Pronouns</label>
      <div><input id="react-select-long-value-12-input" autocomplete="off"></div></div>`;
    expect(fieldsNow()[0].field).toMatchObject({ question: 'Pronouns', kind: 'combobox' });
    document.body.innerHTML = `<label for="react-selectx-input">Plain</label><input id="react-selectx-input">`;
    expect(fieldsNow()[0].field.kind).toBe('text');
  });
});
