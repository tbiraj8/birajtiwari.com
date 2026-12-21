import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const template = readFileSync(new URL('../infra/site.yaml', import.meta.url), 'utf8');
const block = template.match(/      FunctionCode: !Sub \|\n((?:        .*\n|\n)+)/)?.[1];
assert.ok(block, 'CloudFront function must exist in the deployment template');
const context = vm.createContext({});
vm.runInContext(block.replace(/^        /gm, '').replaceAll('${DomainName}', 'birajtiwari.com'), context);
const handle = (host, uri, querystring = {}) => context.handler({
  request: { headers: { host: { value: host } }, uri, querystring },
});

test('apex redirects to HTTPS www with path and repeated query values', () => {
  const result = handle('birajtiwari.com', '/projects', {
    tag: { multiValue: [{ value: 'aws' }, { value: 'web' }] },
    next: { value: '%2Fabout%3Fx%3D1' },
  });
  assert.equal(result.statusCode, 301);
  assert.equal(result.headers.location.value,
    'https://www.birajtiwari.com/projects?tag=aws&tag=web&next=%2Fabout%3Fx%3D1');
});
test('www homepage and client routes serve Angular', () => {
  for (const path of ['/', '/projects', '/projects/']) {
    assert.equal(handle('www.birajtiwari.com', path).uri, '/index.html');
  }
});
test('private drive and public project receive distinct entry pages', () => {
  for (const slash of ['', '/']) {
    assert.equal(handle('www.birajtiwari.com', '/storage' + slash).uri, '/storage.html');
    assert.equal(handle('www.birajtiwari.com', '/projects/storage' + slash).uri, '/storage-project.html');
  }
});
test('asset paths retain normal S3 missing-file behavior', () => {
  for (const path of ['/main-ABC.js', '/assets/profile.jpg', '/missing.css', '/llm.txt', '/llms.txt', '/robots.txt', '/sitemap.xml', '/favicon.ico']) {
    assert.equal(handle('www.birajtiwari.com', path).uri, path);
  }
});
test('an unexpected host cannot become a redirect destination', () => {
  assert.equal(handle('untrusted.example', '/').statusCode, undefined);
});

test('labs and résumé use dedicated HTML with or without a trailing slash', () => {
  for (const path of ['/resume','/labs/architecture','/labs/agent-evaluation']) {
    for (const slash of ['', '/']) {
      assert.equal(handle('www.birajtiwari.com',path+slash).uri, '/' + path.split('/').pop() + '.html');
    }
  }
});
