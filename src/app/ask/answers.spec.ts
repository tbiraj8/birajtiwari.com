import {answer,search,facts} from './answers';
import {AskComponent} from './ask.component';
describe('Ask Biraj',()=>{
  it('selects public facts with an offline fallback',()=>{
    const topics=new AskComponent().examples.map(q=>facts[search(q)].topic);
    expect(topics).toEqual(['AI platforms','Distributed systems','Education']);
    expect(search('What is his favorite dessert?')).toBe(-1);
  });
  it('accepts only a valid answer index and releases the model',async()=>{
    const destroy=jasmine.createSpy();
    const prompt=jasmine.createSpy().and.resolveTo('3');
    const model={availability:async()=>'available',create:async()=>({prompt,destroy})};
    const signal=new AbortController().signal;
    expect((await answer('degree',signal,model)).index).toBe(3);
    prompt.and.resolveTo('<img src=invalid>');
    expect((await answer('Caterpillar',signal,model)).index).toBe(6);
    expect(destroy).toHaveBeenCalledTimes(2);
  });
  it('does not download a model or retain answers after closing',async()=>{
    const create=jasmine.createSpy();
    await answer('skills',new AbortController().signal,{availability:async()=>'downloadable',create});
    expect(create).not.toHaveBeenCalled();
    const box=new AskComponent();
    const pending=box.ask('education');
    box.reset();await pending;
    expect(box.result).toBeUndefined();
  });
});
