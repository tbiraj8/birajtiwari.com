import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { EvaluationComponent } from './evaluation.component';
import { agents, evaluate, tasks } from './evaluation';

describe('Agent evaluation',()=>{
  it('scores every replay against the same task rules',()=>{
    expect(tasks.map((_,i)=>agents.map(a=>evaluate(i,a).passed))).toEqual([[3,1,3],[2,0,3],[2,0,3]]);
    expect(evaluate(0,'Fast').cost).toBe('0.00026');
  });
  it('compares lost checks and cancels a stale run on scenario changes',fakeAsync(()=>{
    const fixture=TestBed.createComponent(EvaluationComponent);
    fixture.detectChanges();
    const c=fixture.componentInstance;
    expect(c.regressions.length).toBe(2);
    fixture.nativeElement.querySelector('.primary').click();
    tick(450);
    expect(c.step).toBe(1);
    c.configure(2,'Verified');
    expect(c.running).toBeFalse();
    expect(c.regressions.length).toBe(0);
    expect(c.delta).toBe(33);
    c.run();
    tick(2000);
    fixture.detectChanges();
    expect(c.running).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('All checks passed');
  }));
});
