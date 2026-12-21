import {Component,OnDestroy} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {answer,facts,LocalModel,search} from './answers';

@Component({
  selector:'app-ask',imports:[FormsModule],
  template:`
    <button class="launch" (click)="box.showModal()">✦ Ask Biraj</button>
    <dialog #box aria-labelledby="ask-title" (close)="reset()">
      <div><h2 id="ask-title">Ask Biraj</h2><button aria-label="Close assistant" (click)="box.close()">✕</button></div>
      <p>Explore Biraj’s public experience. Questions stay in this browser. This assistant selects a published answer using on-device AI or local search.</p>
      @for (sample of examples;track sample) {
        <button class="example" [disabled]="loading" (click)="ask(sample)">{{sample}}</button>
      }
      <form (ngSubmit)="ask(question)">
        <input [(ngModel)]="question" name="question" maxlength="300" placeholder="Ask about Biraj’s work…" aria-label="Question about Biraj" autofocus>
        <button [disabled]="loading || !question.trim()">Ask</button>
      </form>
      <section aria-live="polite">
        @if(loading){Finding a source…}
        @else if(result){
          <small>{{result.mode}} · {{submitted}}</small>
          @if(facts[result.index];as fact){
            <p>{{fact.text}}</p><a [href]="fact.href" (click)="box.close()">{{fact.topic}} ↗</a>
          } @else {
            <p>I couldn’t find that in the public portfolio.</p><a href="/#contact" (click)="box.close()">Ask Biraj directly ↗</a>
          }
        }
      </section>
    </dialog>`,
  styles:[`
    button,input{border:0;border-radius:24px;padding:10px 16px;background:#edf3ff;color:#154579;font-size:15px}
    .launch,form button{background:#0069d3;color:white}
    .launch{font-size:16px;margin-top:18px}
    button:hover:enabled{background:#004eae;color:white}
    dialog{width:min(92%,510px);max-height:90dvh;padding:clamp(18px,4vw,32px);border:0;border-radius:26px;color:#171923;overflow-wrap:anywhere}
    dialog::backdrop{background:#06102699;backdrop-filter:blur(8px)}
    div,form{display:flex;align-items:center;justify-content:space-between;gap:8px}
    form{margin:18px 0}
    input{min-width:0;flex:1}
    h2{margin:0;letter-spacing:-.04em}
    .example{margin:4px 0;text-align:left;display:block}
    p{color:#495465;font-size:16px;margin:12px 0}
    small{color:#506284}
    a{color:#005ebf}
  `]
})
export class AskComponent implements OnDestroy {
  readonly examples=['How does Biraj evaluate agents?','What scale has he worked at?','What did he study?'];
  readonly facts=facts;
  question='';
  submitted='';
  loading=false;
  result?:{index:number;mode:string};
  private request?:AbortController;
  async ask(input:string){
    const question=input.trim();
    if(this.loading || !question) return;
    this.question='';
    this.submitted=question;
    this.loading=true;
    const request=this.request=new AbortController();
    let timeout=0;
    const fallback=new Promise<{index:number;mode:string}>(resolve=>{
      const finish=()=>resolve({index:search(question),mode:'Local search'});
      timeout=window.setTimeout(finish,3500);
      request.signal.addEventListener('abort',finish,{once:true});
    });
    const model=(window as Window & {LanguageModel?:LocalModel}).LanguageModel;
    const result=await Promise.race([answer(question,request.signal,model),fallback]);
    clearTimeout(timeout);
    if(request.signal.aborted) return;
    request.abort();
    this.result=result;
    this.loading=false;
  }
  reset(){
    this.request?.abort();
    this.question=this.submitted='';
    this.result=undefined;
    this.loading=false;
  }
  ngOnDestroy(){this.reset();}
}
