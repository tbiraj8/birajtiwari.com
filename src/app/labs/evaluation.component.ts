import {Component,OnDestroy} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {Navigation} from '../components/navigation';
import {Agent,agents,evaluate,tasks} from './evaluation';

@Component({
  selector:'evaluation-lab',imports:[Navigation, FormsModule],
  templateUrl:'./evaluation.component.html',styleUrls:['./lab.scss','./evaluation.component.scss']
})
export class EvaluationComponent implements OnDestroy {
  readonly tasks=tasks;
  readonly agents=agents;
  index=0;
  agent:Agent='Fast';
  rows=[evaluate(0,'Baseline'),evaluate(0,'Fast')];
  running=false;
  step=0;
  private timer?: number;
  get task(){return tasks[this.index];}
  get delta(){return this.rows[1].score-this.rows[0].score;}
  get regressions(){return this.rows[1].checks.filter((c,i)=>!c.passed && this.rows[0].checks[i].passed);}
  get maxSteps(){return Math.max(...this.rows.map(r=>r.steps.length));}

  configure(index:number,agent:Agent) {
    this.stop();
    this.index=index;
    this.agent=agent;
    this.rows=[evaluate(index,'Baseline'),evaluate(index,agent)];
  }
  run(){
    this.stop();
    this.running=true;
    this.step=0;
    this.timer=window.setInterval(()=>{
      if (++this.step>=this.maxSteps) this.stop();
    },440);
  }
  stop(){clearInterval(this.timer);this.running=false;}
  ngOnDestroy(){this.stop();}
}
