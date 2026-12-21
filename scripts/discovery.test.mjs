import {readFileSync, existsSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const dir = new URL('../dist/client/browser/',import.meta.url);
const read = file => readFileSync(new URL(file,dir),'utf8');
const root = 'https://www.birajtiwari.com/';
test('both AI discovery paths match and all local references resolve', () => {
  const content = read('llm.txt');
  assert.equal(content,read('llms.txt'));
  assert.match(content,/^# Biraj Tiwari/);
  assert.doesNotMatch(content,/storage\.json|execute-api|amazonaws\.com|@gmail\.com/);
  const home = read('index.html');
  for (const [,link] of content.matchAll(/\]\((https:[^)]+)\)/g)) {
    const url = new URL(link);
    if (url.origin !== new URL(root).origin) continue;
    if (url.hash) assert.ok(home.includes('id="' + url.hash.slice(1) + '"'));
    if (url.pathname.endsWith('.pdf')) assert.ok(existsSync(new URL(url.pathname.slice(1),dir)));
    else assert.ok(read('sitemap.xml').includes(root + url.pathname.slice(1) + '</loc>'));
  }
});
test('public HTML is readable without JavaScript, with metadata and canonical URLs', () => {
  for (const [file,path,type,copy] of [['index.html','','Person','Vanguard Group'],['storage-project.html','projects/storage','TechArticle','16 MiB']]) {
    const html = read(file);
    assert.ok(html.includes('rel="canonical" href="' + root + path + '"'));
    assert.ok(html.includes('href="/llms.txt"'));
    assert.ok(html.includes(copy));
    assert.match(html, /}\s*<\/style><(?:main|a)/);
    assert.ok(html.includes('<h1'));
    assert.doesNotMatch(html,/{{|@for|@if|<form/);
    assert.equal(JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@type'],type);
  }
  assert.ok(read('robots.txt').includes('Sitemap: ' + root + 'sitemap.xml'));
  assert.doesNotMatch(read('sitemap.xml'),/\.com\/storage/);
  assert.match(read('storage.html'),/name="robots" content="noindex"/);
});

test('blog index links to complete standalone articles in the production build',()=>{
  const index=read('blog/index.html');
  const links=[...index.matchAll(/href="\/(blog\/[^"]+\.html)"/g)].map(m=>m[1]).filter(path=>path!=='blog/index.html');
  assert.equal(new Set(links).size,3);
  for(const path of links){
    const html=read(path);
    assert.ok(html.includes('rel="canonical" href="'+root+path+'"'));
    assert.ok(read('sitemap.xml').includes(root+path));
    assert.match(html, /TechArticle/);
    assert.match(html, /<h1>/);
    assert.match(html, /href="\/(labs|projects)\//);
  }
});

test('each interactive page has a canonical URL and a readable fallback', () => {
  for (const path of ['resume','labs/architecture','labs/agent-evaluation']) {
    const file = path.split('/').pop() + '.html';
    const html = read(file);
    assert.ok(html.includes('rel="canonical" href="' + root + path + '"'));
    assert.ok(html.includes('property="og:url" content="' + root + path + '"'));
    assert.match(html, /<h1>.+<\/h1>/);
    assert.match(html, /<noscript>/);
    assert.ok(readFileSync(new URL('./deploy.sh',import.meta.url),'utf8').includes(file));
  }
});
