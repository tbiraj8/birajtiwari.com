// Give link preview clients and search crawlers route-specific metadata before Angular starts.
import {readFileSync, writeFileSync} from 'node:fs';
const dir = new URL('../dist/client/browser/', import.meta.url);
// Re-running the generator should start with an empty Angular shell.
const html = readFileSync(new URL('index.html',dir),'utf8')
  .replace(/<app-root>[\s\S]*?<\/app-root>/, '<app-root></app-root>');

// Angular clears app-root on bootstrap. Until then, serve the same public
// copy and styles as the interactive components, minus JS-only controls.
const source = file => readFileSync(new URL('../src/app/components/' + file, import.meta.url),'utf8');
const home = source('homepage/homepage.component.html')
  .replace(/<form [\s\S]*?<\/form>/, '')
  .replace(/ #(?:motion|sky)/g, '')
  .replace('{{ year }}', String(new Date().getFullYear()));
const shared = source('public-nav.scss') + source('folder.scss');
const project = source('storage-project.component.html')
  .replace(/<!-- interactive -->[\s\S]*?<!-- \/interactive -->/, '<p id="demo">For example, if four of six 16 MiB parts arrived before a connection dropped, the browser only needs to send the remaining 32 MiB.</p>')
  .replace(/<!-- interactive -->[\s\S]*?<!-- \/interactive -->/, '<p>Angular prepares each upload. API Gateway and Lambda check access, S3 stores file parts and DynamoDB tracks the catalog.</p>');
const projectStyle = shared + source('storage-project.component.scss');
function readable(shell, content, css) {
  if (!content.includes('<h1') || /{{|@for|@if|<form/.test(content)) throw Error('Unexpected public page markup');
  const result = shell.replace('<app-root></app-root>',
    '<app-root><style>' + css.replaceAll(':host','app-root') + '</style>' + content + '</app-root>');
  if (!result.includes('<h1')) throw Error('Expected app-root in generated HTML');
  return result;
}
writeFileSync(new URL('index.html',dir),readable(html,home,shared + source('homepage/homepage.component.scss') + source('homepage/story.scss')));

for (const [file,path,title,description] of [
  ['resume','resume','Engineering résumé | Biraj Tiwari','Explore my work on AI agent evaluation, global LLM gateways and a trade processing platform handling over 10 million trades daily. Filter by role or print a résumé.'],
  ['agent-evaluation','labs/agent-evaluation','AI Agent Evaluation Playground | Biraj Tiwari','Compare simulated agents on synthetic tasks. Replay traces and inspect scoring rules, regressions, latency and cost.'],
  ['architecture','labs/architecture','Architecture Explorer | Biraj Tiwari','Step through normal requests and failures in an LLM gateway, trade processing, resumable uploads and agent evaluation.'],
  ['storage-project','projects/storage','Resumable uploads with Amazon S3 | Biraj Tiwari','See how Angular resumes multipart uploads to Amazon S3 using Lambda and DynamoDB. Try an interrupted 96 MiB transfer in a browser simulation.'],
  ['storage','storage','File Storage | Biraj Tiwari','Sign in with an approved Google account to open your private drive.']
]) {
  const url = 'https://www.birajtiwari.com/' + path;
  const page = html.replace(/<title>.*?<\/title>/, '<title>' + title + '</title>')
    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="' + description + '">')
    .replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + url + '">')
    .replace(/<meta property="og:url"[^>]*>/, '<meta property="og:url" content="' + url + '">')
    .replace(/<meta property="og:title"[^>]*>/, '<meta property="og:title" content="' + title + '">')
    .replace(/<meta property="og:description"[^>]*>/, '<meta property="og:description" content="' + description + '">')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, path === 'storage' ? '<meta name="robots" content="noindex">' : '');
  if (!page.includes('href="' + url + '"') || !page.includes('content="' + title + '"')) throw Error('Missing route metadata');
  if (path === 'resume' || path.startsWith('labs/')) {
    const fallback = '<main><a href="/">Biraj Tiwari</a><h1>' + title.split(' | ')[0] + '</h1><p>' + description + '</p>' +
      (path === 'resume' ? '<a href="/Biraj-Tiwari-Resume.pdf">Full résumé PDF</a>' : '<a href="/blog/index.html">Engineering articles</a>') +
      '<noscript><p>Enable JavaScript for the interactive view.</p></noscript></main>';
    writeFileSync(new URL(file + '.html',dir), readable(page, fallback,
      ':host{display:block;background:white;color:#161619;min-height:100vh}main{max-width:760px;margin:auto;padding:10vh 6vw}'));
    continue;
  }
  const article = { '@context':'https://schema.org','@type':'TechArticle', headline:title.split(' | ')[0],
    description, url, author:{'@type':'Person', name:'Biraj Tiwari', url:'https://www.birajtiwari.com/'} };
  const publicPage = page.replace('</head>', '<script type="application/ld+json">' + JSON.stringify(article) + '</script></head>');
  writeFileSync(new URL(file + '.html',dir), path === 'storage' ? page : readable(publicPage,project,projectStyle));
}
