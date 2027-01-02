import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(dirname(fileURLToPath(import.meta.url)))
const read = path => readFileSync(path, 'utf8')
const pages = new Map(['index.html', '404.html'].map(name => [name, read(name)]))
const home = pages.get('index.html')
const resources = new Set()

// Only files linked from the public pages may enter the output.
function include(path) {
  path = path.replace(/^\//, '')
  if (!/^((spa|booking[\w-]*)\.(css|js)|assets\/[\w-]+\.(png|jpg))$/.test(path)) {
    throw Error('Unexpected resource: ' + path)
  }
  resources.add(path)
}

for (const [page, html] of pages) {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
  if (new Set(ids).size !== ids.length) throw Error('Duplicate ID in ' + page)
  for (const [, link] of html.matchAll(/\s(?:href|src|data-src)="([^"]+)"/g)) {
    if (/^(https:|mailto:|tel:)/.test(link)) {
      new URL(link)
    } else if (link.startsWith('#') || link.startsWith('/#')) {
      const target = link.startsWith('/') ? home : html
      if (!target.includes(' id="' + link.split('#')[1] + '"')) throw Error('Missing target: ' + link)
    } else if (link !== '/') {
      include(link)
    }
  }
}
for (const [, url] of read('spa.css').matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) include(url)
for (const [, data] of home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(data)
for (const [, items] of home.matchAll(/data-items="([^"]+)"/g)) {
  for (const id of items.split(' ')) {
    if (!home.includes('id="' + id + '"')) throw Error('Unknown menu group: ' + id)
  }
}

// Windows accepts case mismatches that fail on Linux.
for (const file of [...pages.keys(), ...resources]) {
  const [folder, name] = file.includes('/') ? file.split('/') : ['.', file]
  if (!readdirSync(folder).includes(name)) throw Error('Missing file or incorrect case: ' + file)
  const stat = lstatSync(file)
  if (!stat.isFile() || !stat.size) throw Error('Invalid or empty file: ' + file)
}
console.log('Validated ' + pages.size + ' pages and ' + resources.size + ' local resources.')
if (!process.argv.includes('--check')) {
  rmSync('dist', { recursive: true, force: true })
  mkdirSync('dist/assets', { recursive: true })
  for (const file of resources) copyFileSync(file, 'dist/' + file)
  for (const [page, html] of pages) writeFileSync('dist/' + page, html)
  console.log('Static site built in dist/.')
}
