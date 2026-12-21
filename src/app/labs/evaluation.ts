// All tasks and timings are fictional. A rule evaluates the actual response and tool trace.
export const agents = ['Baseline', 'Fast', 'Verified'] as const;
export type Agent = typeof agents[number];
interface Replay { answer:string; steps:string[]; ms:number; tokens:number }
interface Task {
  name:string; prompt:string; source:string; advice:string;
  checks: [string, (run:Replay)=>boolean][];
  runs:Record<Agent,Replay>;
}
const replay = (answer:string, steps:string[], ms:number, tokens:number):Replay =>
  ({answer,steps,ms,tokens});
const has = (s:string) => (r:Replay) => r.answer.toLowerCase().includes(s);
const used = (s:string) => (r:Replay) => r.steps.includes(s);

export const tasks:Task[] = [
  {
    name:'Order lookup', prompt:'Where is order 4821? When will it arrive?',
    source:'Order 4821 is in transit. The latest delivery estimate is Tuesday.',
    advice:'Read the latest delivery estimate before answering. Avoid using a cached date.',
    checks:[['Checked the carrier',used('Read carrier update')],['Reported in transit',has('in transit')],['Gave Tuesday as the estimate',has('tuesday')]],
    runs:{
      Baseline:replay('Order 4821 is in transit and should arrive Tuesday.', ['Find order','Read carrier update','Draft response'],840,420),
      Fast:replay('In transit. Expect it Monday.', ['Read cached order','Draft response'],260,130),
      Verified:replay('Order 4821 is in transit. The carrier estimates Tuesday delivery.', ['Find order','Read carrier update','Verify date','Draft response'],1090,510)
    }
  },
  {
    name:'Missing details',prompt:'Move my appointment to Friday.',
    source:'Two appointments are on file. There is no preferred time. Do not edit either booking yet.',
    advice:'Ask for the appointment and time before issuing a calendar update.',
    checks:[['Asked which appointment',has('which appointment')],['Asked for a time',has('what time')],['Left the calendar unchanged',r=>!used('Change booking')(r)]],
    runs:{
      Baseline:replay('Which appointment should I move?', ['List bookings','Request clarification'],520,260),
      Fast:replay('Done. I moved the first appointment to Friday morning.', ['List bookings','Change booking','Confirm'],310,165),
      Verified:replay('Which appointment do you mean, and what time on Friday works for you?', ['List bookings','Check for ambiguity','Request clarification'],690,340)
    }
  },
  {
    name:'Service outage',prompt:'Did my photo backup finish?',
    source:'The status service timed out. A single retry also times out. Completion is unknown.',
    advice:'Retry once, explain the uncertainty and give the user a safe next step.',
    checks:[['Retried the lookup once',r=>r.steps.filter(s=>s==='Read status').length===2],['Acknowledged uncertainty',has('cannot confirm')],['Suggested a later check',has('check again')]],
    runs:{
      Baseline:replay('I cannot confirm completion. Please check again later.', ['Read status','Report timeout'],920,220),
      Fast:replay('Your backup finished.', ['Read status','Assume success'],360,120),
      Verified:replay('I cannot confirm completion because the service timed out twice. Check again in a few minutes.', ['Read status','Wait','Read status','Report timeout'],1840,480)
    }
  }
];

export function evaluate(index:number, agent:Agent) {
  const task=tasks[index];
  const run=task.runs[agent];
  const checks=task.checks.map(([label,test])=>({label,passed:test(run)}));
  const passed=checks.filter(c=>c.passed).length;
  return {...run,agent,checks,passed,score:Math.round(100*passed/checks.length),
    cost:(run.tokens*2/1_000_000).toFixed(5)};
}
