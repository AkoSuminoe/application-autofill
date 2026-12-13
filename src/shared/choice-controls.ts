import { h } from './dom';
import { countries } from './eligibility';
import { knockoutInfo } from './knockout';
import type { PendingChoice } from './choice-capture';
import { mutate } from './storage';

const sorted = [...countries].sort((a,b) => a[1].localeCompare(b[1]));
export function countrySelect(selected: string, change: (code:string) => void) {
  return h('select', {'aria-label':'Job country', onchange:(e:Event) => change((e.target as HTMLSelectElement).value)},
    h('option',{value:''},'Choose job country'), sorted.map(([code,name]) => h('option',{value:code,selected:code===selected},name)));
}

export function pendingControls(choice: PendingChoice) {
  const record = choice.type === 'eligibility' ? choice.entry : choice.draft;
  const question = choice.type === 'eligibility' ? choice.entry.sourceQuestion : choice.draft.question;
  const status = h('span',{role:'status'});
  async function resolve(approve:boolean) {
    try { await mutate({kind:'resolveChoice',pending:choice,approve}); }
    catch (e) {status.textContent = (e as Error).message;}
  }
  return h('div',{class:'card'},h('strong',null,question),h('p',null,
    choice.type === 'eligibility' ? knockoutInfo(choice.entry.key).label + ' · ' + (countries.get(choice.entry.scope) ?? choice.entry.scope) : 'Remember this choice'),
    h('p',null,record.answer),h('button',{onclick:()=>resolve(true)},choice.type === 'eligibility' ? 'Update saved answer':'Remember choice'),
    h('button',{onclick:()=>resolve(false)},'Dismiss'),status);
}

export function watchPending(update:(pending:PendingChoice[])=>void): void {
  let changed = false;
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === 'local' && changes.pendingChoices) {changed = true; update(changes.pendingChoices.newValue as PendingChoice[] ?? []);}
  });
  chrome.storage.local?.get('pendingChoices').then(data => {if (!changed) update((data.pendingChoices ?? []) as PendingChoice[]);}).catch(()=>{});
}
