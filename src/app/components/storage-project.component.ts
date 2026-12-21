import { Component, OnDestroy } from '@angular/core';

@Component({
  selector: 'app-storage-project',
  templateUrl: './storage-project.component.html',
  styleUrls: ['./public-nav.scss', './storage-project.component.scss','./folder.scss']
})
export class StorageProjectComponent implements OnDestroy {
  saved = 4;
  running = false;
  private timer?: number;

  setSaved(value: number) {
    this.stop();
    this.saved = value;
  }

  toggle() {
    if (this.running) return this.stop();
    if (this.saved === 6) return this.setSaved(0);
    this.running = true;
    this.timer = window.setInterval(() => {
      if (++this.saved === 6) this.stop();
    }, 850);
  }

  private stop() {
    clearInterval(this.timer);
    this.running = false;
  }

  ngOnDestroy() { this.stop(); }

  stages = [
    {icon:'code', name:'Angular', title:'Split the file', text:'The browser reads the selected file in 16 MiB parts. It calculates checksums so the drive can recognize a matching file when you select it again.'},
    {icon:'fingerprint', name:'API Gateway', title:'Verify identity', text:'Google sign-in supplies an identity token. API Gateway validates it before forwarding the request to Lambda.'},
    {icon:'bolt', name:'Lambda', title:'Find missing parts', text:'The function checks drive access and asks S3 which parts are already saved. It returns short-lived upload links for the missing parts.'},
    {icon:'cloud-arrow-up', name:'Amazon S3', title:'Upload the bytes', text:'The browser sends file bytes directly to S3. If a connection breaks, selecting the same file in the same folder within 24 hours allows the drive to reuse matching parts.'},
    {icon:'database', name:'DynamoDB', title:'Update the catalog', text:'The catalog tracks pending uploads, folder relationships and the stored version of each completed file. Revision checks catch conflicting edits across tabs.'}
  ];
  selected = this.stages[0];
}
