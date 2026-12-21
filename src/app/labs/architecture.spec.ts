import {fakeAsync,tick} from '@angular/core/testing';
import {ArchitectureComponent,systems} from './architecture.component';
describe('Architecture explorer',()=>{
  it('branches after the shared stages and resets each scenario',()=>{
    const lab=new ArchitectureComponent();
    for(const system of systems){
      lab.switchTo(system);
      expect(lab.failed).toBeFalse();
      expect(lab.path.slice(2)).toEqual(system.healthy);
      lab.toggle();
      expect(lab.path[lab.index]).toBe(system.recovery[0]);
    }
  });
  it('pauses when stepping and terminates on the last node',fakeAsync(()=>{
    const lab=new ArchitectureComponent();
    lab.play();tick(2400);expect(lab.index).toBe(1);
    lab.jump(0);tick(2400);expect(lab.index).toBe(0);
    lab.play();tick(18000);expect(lab.playing).toBeFalse();
    expect(lab.index).toBe(lab.path.length-1);
  }));
});
