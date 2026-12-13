import { describe, expect, it } from 'vitest';
import { createStore } from '../src/background/store';
import { eligibilityPlan } from '../src/shared/eligibility';
import { emptyBank, type DetectedField, type PageInfo } from '../src/shared/schema';
import { buildExport, mergeBanks, parseImport } from '../src/shared/storage';
import type { PendingChoice } from '../src/shared/choice-capture';

const page: PageInfo = {url:'https://fixture.test/job',company:'Example',jobTitle:'Graduate',ats:'test',jobCountry:'GB'};
const field: DetectedField = {id:'visa',question:'Will you require visa sponsorship?',kind:'select',
  currentValue:'Yes',options:['Yes','No'],required:true,multiple:false,limit:null,sensitive:'sponsorship'};
function fixture() {
  const data: Record<string,unknown> = {bank:emptyBank()};
  const storage = {
    get: async () => structuredClone(data),
    set: async (values:Record<string,unknown>) => { Object.assign(data,structuredClone(values)); },
  } as unknown as Pick<typeof chrome.storage.local,'get'|'set'>;
  return {data,storage,run:createStore(storage)};
}

describe('recreated manual selections',() => {
  it('serializes conflicting choices from different tabs and restores the pending correction after restart',async () => {
    const {run,storage,data} = fixture();
    const [first] = await Promise.all([
      run({kind:'pageChoice',id:'doc1',choice:{field,page}}),
      run({kind:'pageChoice',id:'doc2',choice:{field:{...field,currentValue:'No'},page}}),
    ]);
    const record = first.bank.scopedAnswers[0];
    const pending = (data.pendingChoices as PendingChoice[])[0];
    expect(record).toMatchObject({scope:'GB',answer:'Yes'});
    expect(pending).toMatchObject({type:'eligibility',before:record});
    const restarted = createStore(storage);
    const {bank} = await restarted({kind:'resolveChoice',pending,approve:true});
    expect(bank.scopedAnswers).toHaveLength(1);
    expect(bank.scopedAnswers[0].answer).toBe('No');
    expect(mergeBanks(emptyBank(),parseImport(buildExport(bank,null)).bank).scopedAnswers).toEqual(bank.scopedAnswers);
  });
  it('holds other countries, filled fields, unavailable options and compound questions',async () => {
    const {run} = fixture();
    const {bank} = await run({kind:'pageChoice',id:'doc',choice:{field,page}});
    const empty = {...field,currentValue:''};
    expect(eligibilityPlan(empty,page,bank)).toMatchObject({status:'ready',option:'Yes'});
    for (const jobCountry of ['US',undefined]) expect(eligibilityPlan(empty,{...page,jobCountry},bank).status).toBe('needsYou');
    for (const changed of [field,{...empty,optionsPartial:true},{...empty,question:'Are you authorised to work and do you need sponsorship?'}]) {
      expect(eligibilityPlan(changed,page,bank).status).toBe('needsYou');
    }
  });
  it('preserves company, application period and the confirmation setting for sensitive families',async () => {
    const {run} = fixture();
    const previous = {...field,question:'Have you applied to us in the last 12 months?',sensitive:'previous_application' as const};
    const {bank} = await run({kind:'pageChoice',id:'a',choice:{field:previous,page}});
    const empty = {...previous,currentValue:''};
    expect(eligibilityPlan(empty,page,bank).status).toBe('ready');
    expect(eligibilityPlan(empty,{...page,company:'Different'},bank).status).toBe('needsYou');
    expect(eligibilityPlan({...empty,question:empty.question.replace('12','6')},page,bank).status).toBe('needsYou');
    const criminal = {...field,question:'Do you have unspent convictions?',sensitive:'criminal' as const};
    const saved = await run({kind:'pageChoice',id:'b',choice:{field:criminal,page}});
    expect(eligibilityPlan({...criminal,currentValue:''},page,saved.bank).status).toBe('needsYou');
    expect(eligibilityPlan({...criminal,currentValue:''},page,saved.bank,undefined,true).status).toBe('ready');
  });
});
