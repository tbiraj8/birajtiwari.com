// Give link preview clients and search crawlers route-specific metadata before Angular starts.
import {readFileSync, writeFileSync} from 'node:fs';
const dir = new URL('../dist/client/browser/', import.meta.url);
const html = readFileSync(new URL('index.html',dir),'utf8');

// Angular clears app-root on bootstrap. Until then, serve the same public
// copy and styles as the interactive components, minus JS-only controls.
const source = file => readFileSync(new URL('../src/app/components/' + file, import.meta.url),'utf8');
const home = source('homepage/homepage.component.html')
  .replace(/<form [\s\S]*?<\/form>/, '')
  .replace('{{ year }}', String(new Date().getFullYear()));
const projectSource = source('storage-project.component.ts');
const project = projectSource.match(/<main>[\s\S]*?<\/main>/)[0]
  .replace(/<section aria-labelledby="simulation">[\s\S]*?<p class="detail"[^>]*>.*?<\/p>/,
    '<p>For example, if four of six 16 MiB parts arrived before a connection dropped, the browser only needs to send the remaining 32 MiB.</p>');
const projectStyle = projectSource.match(/styles: \[`([\s\S]*?)`\]/)[1];

function readable(shell, content, css) {
  if (!content.includes('<h1') || /{{|@for|@if|<form/.test(content)) throw Error('Unexpected public page markup');
  const result = shell.replace('<app-root></app-root>',
    '<app-root><style>' + css.replaceAll(':host','app-root') + '</style>' + content + '</app-root>');
  if (!result.includes('<h1')) throw Error('Expected app-root in generated HTML');
  return result;
}
writeFileSync(new URL('index.html',dir),readable(html,home,source('homepage/homepage.component.scss')));

for (const [file,path,title,description] of [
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
  const article = { '@context':'https://schema.org','@type':'TechArticle', headline:title.split(' | ')[0],
    description, url, author:{'@type':'Person', name:'Biraj Tiwari', url:'https://www.birajtiwari.com/'} };
  const publicPage = page.replace('</head>', '<script type="application/ld+json">' + JSON.stringify(article) + '</script></head>');
  writeFileSync(new URL(file + '.html',dir), path === 'storage' ? page : readable(publicPage,project,projectStyle));
}
