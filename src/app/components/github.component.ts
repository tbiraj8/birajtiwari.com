import {Component,OnDestroy} from '@angular/core';
import {DatePipe} from '@angular/common';
import {snapshot} from './repositories';

interface Repo {name:string; language:string|null; stargazers_count:number; pushed_at:string}
export function publicProjects(data:unknown):Repo[]{
  if(!Array.isArray(data))return [];
  return data.filter(r=>r && r.owner?.login==='tbiraj8' && r.private===false && !r.archived && !r.fork &&
    typeof r.name==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(r.name) &&
    (r.language===null || typeof r.language==='string') && Number.isInteger(r.stargazers_count) &&
    Number.isFinite(Date.parse(r.pushed_at))).slice(0,4);
}

@Component({
  selector:'github-projects',imports:[DatePipe],
  template:`
    <div><span role="status">{{status}} · {{at|date:'medium'}}</span>
    <button (click)="refresh()" [disabled]="busy">{{busy?'Checking…':'Refresh from GitHub'}}</button></div>
    <section>@for (r of rows;track r.name) {
      <a [href]="'https://github.com/tbiraj8/'+r.name">
        <strong>{{r.name}} ↗</strong>
        <span>{{r.language || 'Repository'}} · {{r.stargazers_count}} {{r.stargazers_count===1?'star':'stars'}} · Pushed {{r.pushed_at|date}}</span>
      </a>
    }</section>`,
  styles:[`
    div{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:20px}
    button{border:0;background:#e3efff;padding:10px 16px;color:#0056b4;border-radius:24px;cursor:pointer}
    section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:14px}
    a{background:#eff2f8;display:grid;gap:8px;padding:24px;border-radius:20px;color:inherit;text-decoration:none;overflow-wrap:anywhere}
    a:hover{background:#e1ebff}
    strong{font-size:22px;letter-spacing:-.03em}
    span{font-size:15px;color:#4d5769}
  `]
})
export class GithubComponent implements OnDestroy {
  rows:Repo[]=snapshot.rows;
  at=snapshot.at;
  status='Saved GitHub snapshot';
  busy=false;
  private abort=new AbortController();
  async refresh(){
    if(this.busy)return;
    this.busy=true;
    try{
      const response=await fetch('https://api.github.com/users/tbiraj8/repos?type=owner&sort=pushed&per_page=30',{
        credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
        signal:AbortSignal.any([this.abort.signal,AbortSignal.timeout(8000)])
      });
      if(!response.ok)throw Error();
      const rows=publicProjects(await response.json());
      if(!rows.length)throw Error();
      this.rows=rows;
      this.at=new Date().toISOString();
      this.status='Updated from GitHub';
    }catch{this.status='Refresh unavailable. Showing saved data';}
    finally{this.busy=false;}
  }
  ngOnDestroy(){this.abort.abort();}
}
