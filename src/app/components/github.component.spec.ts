import {GithubComponent,publicProjects} from './github.component';

describe('GitHub repository cards',()=>{
  const repo={owner:{login:'tbiraj8'},private:false,name:'Example',language:'Go',stargazers_count:1,pushed_at:'2026-12-20'};
  it('rejects private, archived, foreign and invalid links',()=>{
    expect(publicProjects([repo,{...repo,private:true},{...repo,archived:true},{...repo,name:'../bad'},{...repo,owner:{login:'other'}}])).toEqual([repo]);
  });
  it('keeps the last working result on API limits',async()=>{
    spyOn(window,'fetch').and.returnValues(Promise.resolve(new Response(JSON.stringify([repo]))),Promise.resolve(new Response('',{status:429})));
    const widget=new GithubComponent();
    await widget.refresh();
    expect(widget.rows).toEqual([repo]);
    await widget.refresh();
    expect(widget.rows).toEqual([repo]);
    expect(widget.status).toContain('unavailable');
  });
});
