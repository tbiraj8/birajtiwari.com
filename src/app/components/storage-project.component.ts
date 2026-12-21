import { Component } from '@angular/core';

@Component({
  selector: 'app-storage-project',
  template: `
    <main>
      <header><a href="/">← Biraj Tiwari</a><a href="/storage">Private sign-in ↗</a></header>
      <p class="label">AWS / RESUMABLE FILE UPLOADS</p>
      <h1>Resumable uploads<br> <em>with Amazon S3.</em></h1>
      <p class="intro">I’m Biraj Tiwari. I built a private drive for large photo backups. The interesting part was deciding what the browser could safely reuse after a transfer stopped.</p>
      <section aria-labelledby="simulation">
        <h2 id="simulation">Try an interrupted upload</h2>
        <p>This simulation splits a 96 MiB sample file into six parts. Choose when the connection drops. No files leave your device.</p>
        <label for="parts">Parts saved before interruption · {{ saved }} of 6</label>
        <input id="parts" type="range" min="0" max="6" [value]="saved" (input)="saved = +slider.value" #slider>
        <div class="parts" aria-hidden="true">
          @for (n of [1,2,3,4,5,6]; track n) { <span [class.done]="n <= saved">{{ n }}</span> }
        </div>
        <output for="parts">{{ saved * 16 }} MiB saved · {{ (6 - saved) * 16 }} MiB left to send</output>
      </section>
      <h2>How the pieces fit</h2>
      <p>Choose a step to trace the file from the browser to storage.</p>
      <nav aria-label="Upload architecture">
        @for (stage of stages; track stage.name) {
          <button (click)="selected = stage" [attr.aria-pressed]="stage === selected">{{ stage.name }}</button>
        }
      </nav>
      <p class="detail" aria-live="polite">{{ selected.text }}</p>
      <h2>What happens on a retry?</h2>
      <p>For a file larger than 16 MiB, the browser calculates a checksum for the whole file and one for each part. When you select it again, the drive checks the destination, name, size and checksums against an unexpired upload. It asks S3 which parts are present before requesting fresh links for the rest.</p>
      <p>This saves network traffic, but the browser still reads the file locally. Smaller files use a single request and start over after an interruption. The upload window lasts 24 hours from the first attempt.</p>
      <h2>Why keep a separate catalog?</h2>
      <p>The file has a stable object key. Renaming a folder changes its catalog entry, so the drive can leave every photo inside it in place. The trade-off is that the catalog and the objects can get out of sync.</p>
      <p>To handle that gap, the drive records pending uploads and checks the stored file size before listing a completed file. A scheduled cleanup handles abandoned transfers. Files in the recycle bin stay recoverable for 30 days.</p>
      <footer><a href="/#experience">More of my work ↗</a></footer>
    </main>`,
  styles: [`
    :host {display:block;background:#101820;color:#edf4f9;line-height:1.7}
    main {width:min(840px,89%);margin:auto;padding:32px 0 72px}
    header,nav,.parts {display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
    a,.label,em,output {color:#b3f5ce}
    a {text-underline-offset:5px}
    .label {margin-top:72px;font:13px monospace;letter-spacing:.08em}
    h1 {font-size:clamp(2rem,6vw,4.8rem);line-height:1.07;letter-spacing:-.055em;font-weight:500}
    em {font-family:Georgia,serif;font-weight:400}
    p {max-width:68ch;color:#bdcbd6}
    .intro {font-size:1.15rem}
    section,.detail {background:#192a31;border:1px solid #35504e;border-radius:18px;padding:clamp(16px,4vw,36px);margin:42px 0}
    h2 {font-size:clamp(1.4rem,4vw,2rem);letter-spacing:-.04em;margin:0;line-height:1.2}
    input {display:block;accent-color:#b3f5ce;width:100%;margin:18px 0}
    span,button {border:1px solid #55716d;border-radius:8px;text-align:center;padding:12px 0;flex:1}
    .parts {margin-bottom:18px}
    button {font:inherit;font-size:.88rem;background:transparent;color:inherit;cursor:pointer;flex-basis:130px}
    button[aria-pressed=true],.done {background:#b3f5ce;color:#101820}
    .detail {max-width:none;margin:16px 0 48px}
    footer {margin-top:48px}
  `]
})
export class StorageProjectComponent {
  saved = 4;
  stages = [
    {name:'1 · Angular', text:'The browser reads the selected file in 16 MiB parts. It calculates checksums so the drive can recognize a matching file when you select it again.'},
    {name:'2 · API Gateway', text:'Google sign-in supplies an identity token. API Gateway validates it before forwarding the request to Lambda.'},
    {name:'3 · Lambda', text:'The function checks drive access and asks S3 which parts are already saved. It returns short-lived upload links for the missing parts.'},
    {name:'4 · Amazon S3', text:'The browser sends file bytes directly to S3. If a connection breaks, selecting the same file in the same folder within 24 hours allows the drive to reuse matching parts.'},
    {name:'5 · DynamoDB', text:'The catalog tracks pending uploads, folder relationships and the stored version of each completed file. Revision checks catch conflicting edits across tabs.'}
  ];
  selected = this.stages[0];
}
