import {Component, OnDestroy} from '@angular/core';
import {Navigation} from '../components/navigation';
import {FormsModule} from '@angular/forms';

type Node = [label:string, description:string];
interface System {
  title:string; failure:string; start:Node[]; healthy:Node[]; recovery:Node[];
}
export const systems:System[]=[
  {title:'Global LLM gateway',failure:'Region unavailable',
    start:[['Application','A client sends a model request with a request ID.'],['Gateway','Verify access and identify the regions allowed for this workload.']],
    healthy:[['Region A','The nearest eligible endpoint is healthy and accepts the request.'],['Response','Return the model output and record timing against the request ID.']],
    recovery:[['Region A offline','A health check fails before the request is sent. Remove this endpoint from consideration.'],['Region B','Select a healthy fallback only if the workload permits it. Otherwise fail the request.'],['Response','Return the result and mark the trace as a regional failover.']]},
  {title:'Trade processing',failure:'Duplicate event',
    start:[['Order feed','Publish a synthetic trade with a unique event ID.'],['Queue','Hold the event until a worker can process it.']],
    healthy:[['Validator','Check required fields and business rules.'],['Ledger','Record the event ID and ledger change in one transaction.'],['Acknowledge','Remove the processed message from the queue.']],
    recovery:[['Retry','An acknowledgement was lost. The queue delivers the same event again.'],['Ledger','The event ID is already committed. The worker skips the duplicate write.'],['Acknowledge','Confirm delivery. Only one ledger entry exists for the event.']]},
  {title:'File storage',failure:'Connection lost',
    start:[['Browser','Split a 96 MiB file into six parts and calculate checksums.'],['Amazon S3','Four 16 MiB parts arrive using temporary upload links.']],
    healthy:[['Final parts','Send the remaining 32 MiB and complete the multipart upload.'],['Catalog','Check the object size and save the completed file version.']],
    recovery:[['Disconnected','The transfer stops. Four parts are already in storage.'],['Resume','Reselect the matching file in the same folder within 24 hours. Check the saved parts and upload only the last two.'],['Catalog','Complete the upload, verify its size and record the object version.']]},
  {title:'Agent evaluation',failure:'Regression detected',
    start:[['Test suite','Load the same synthetic tasks for both versions.'],['Replay','Capture responses, tool calls and timings.']],
    healthy:[['Scoring','Every previously passing rule still passes.'],['Report','Publish the results for review with latency and cost comparisons.']],
    recovery:[['Scoring','The new version makes a booking without asking which appointment to change.'],['Release check','Block this example release because a required check failed.'],['Review','Inspect the failed trace, fix the clarification step and repeat the suite.']]}
];

@Component({
  selector:'architecture-lab', imports:[Navigation,FormsModule],styleUrls:['./lab.scss','./architecture.scss'],
  template:`<portfolio-nav/><main>
    <div class="hero"><div class="wrap"><p class="label">Engineering labs / 02</p><h1>Trace a request.</h1>
      <p>Follow a request through four example systems. Introduce a failure to see where the next decision changes.</p></div></div>
    <div class="wrap body">
      <div class="controls">
        <label>System<select [ngModel]="system" (ngModelChange)="switchTo($event)">
          @for (s of systems;track s.title){<option [ngValue]="s">{{s.title}}</option>}
        </select></label>
        <button [attr.aria-pressed]="failed" (click)="toggle()">{{failed?'Restore normal path':'Simulate · '+system.failure}}</button>
        <button class="primary" (click)="play()">{{playing?'Pause':index===path.length-1?'Replay':'Play trace'}}</button>
      </div>
      <article>
        <small>{{failed?system.failure:'Normal path'}} · Step {{index+1}} of {{path.length}}</small>
        <div class="flow">
          @for (node of path;track $index){
            <button [class.reached]="$index<=index" [class.fault]="failed && $index===system.start.length" [attr.aria-current]="$index===index?'step':null" (click)="jump($index)">
              <span>{{ $index+1 }}</span>{{node[0]}}
            </button>
          }
        </div>
        <section aria-live="polite"><h2>{{path[index][0]}}</h2><p>{{path[index][1]}}</p></section>
        <div class="buttons"><button (click)="jump(index-1)" [disabled]="!index">← Previous</button><button (click)="jump(index+1)" [disabled]="index===path.length-1">Next →</button></div>
      </article>
      <p class="note">Illustrative simulations using fictional events. No production requests or employer infrastructure are involved.</p>
      <a href="/labs/agent-evaluation">Try the evaluation playground ↗</a>
    </div></main>`
})
export class ArchitectureComponent implements OnDestroy {
  systems=systems;
  system=systems[0];
  failed=false;
  index=0;
  playing=false;
  timer?:number;
  get path(){return this.system.start.concat(this.failed?this.system.recovery:this.system.healthy);}
  switchTo(system:System){this.system=system;this.failed=false;this.jump(0);}
  toggle(){this.failed=!this.failed;this.jump(this.system.start.length);}
  jump(index:number){this.stop();this.index=index;}
  play(){
    if(this.playing) return this.stop();
    if(this.index===this.path.length-1)this.index=0;
    this.playing=true;
    this.timer=window.setInterval(()=>{if(++this.index===this.path.length-1)this.stop();},2400);
  }
  stop(){clearInterval(this.timer);this.playing=false;}
  ngOnDestroy(){this.stop();}
}
