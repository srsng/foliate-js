import '../view.js'
import { EPUB } from '../epub.js'
import { makeComicBook } from '../comic-book.js'
import { isGeneratedPageBook } from '../page-frame-policy.js'
import { getSentences, TTS } from '../tts.js'
import { textWalker } from '../text-walker.js'

const parser = new DOMParser()
const legacyOrder = ['.hidden.jpg', '1.jpg', '10.jpg', '2.jpg', '__MACOSX/._1.jpg']
const naturalOrder = ['1.jpg', '2.jpg', '3.JPG', '10.jpg']
const names = ['10.jpg', '2.jpg', '__MACOSX/._1.jpg', '1.jpg', '.hidden.jpg', '3.JPG',
    'ComicInfo.xml']
const canvas = document.createElement('canvas')
canvas.width = 80
canvas.height = 120
const ctx = canvas.getContext('2d')
ctx.fillStyle = '#b22'
ctx.fillRect(0, 0, canvas.width, canvas.height)
const img = await new Promise(resolve => canvas.toBlob(resolve))
const fixture = {
    entries: names.map(filename => ({ filename })),
    loadBlob: async name => name === 'ComicInfo.xml'
        ? new Blob(['<ComicInfo><Title>Comic title</Title></ComicInfo>']) : img,
    getSize: () => img.size,
    getComment: () => JSON.stringify({
        'ComicBookInfo/1.0': { title: 'Old title', publisher: 'Legacy publisher' },
    }),
}
const comic = await makeComicBook(fixture, { name: 'test.cbz' })
const natural = await makeComicBook(fixture, { name: 'test.cbz' }, { pageOrder: 'natural' })
const sequence = book => book.sections.map(({ id }) => id).join(',')
console.assert(sequence(comic) === legacyOrder.join(','),
    'Old comic-page indices must continue to address the same archived images')
console.assert(sequence(natural) === naturalOrder.join(','),
    'An explicitly selected natural order uses numeric sorting and ignores sidecars')
console.assert(comic.metadata.title === 'Comic title' && comic.metadata.publisher === 'Legacy publisher',
    'ComicInfo title must not erase fields found only in the ZIP comment')
console.assert(comic.resolveHref('10.jpg').index === 2,
    'CBZ resume and table of contents must agree on the zero-based index')
console.assert(isGeneratedPageBook(comic) && !isGeneratedPageBook({ ...comic }),
    'Only actual adapter-created page books may opt into generated frame policy')
natural.destroy()
comic.dir = 'rtl'

const open = async book => {
    const view = document.createElement('foliate-view')
    Object.assign(view.style, { display: 'block', width: '810px', height: '610px' })
    document.body.append(view)
    await view.open(book)
    return view
}
const close = view => {
    view.close()
    view.remove()
}
const comicView = await open(comic)
try {
    comicView.renderer.setAttribute('spread', 'none')
    comicView.renderer.setAttribute('flow', 'scrolled')
    console.assert(!comicView.renderer.scrolled,
        'A previously ignored generic flow preference must not change fixed-layout navigation')
    await comicView.goTo(2)
    console.assert(comicView.lastLocation?.section?.current === 2
        && comicView.renderer.primaryIndex === 2,
    'Single-page renderer must publish the actual zero-based section after a jump')
    const frame = comicView.renderer.getContents()
        .find(x => x.index === 2)?.doc.defaultView.frameElement
    console.assert(frame?.sandbox.contains('allow-same-origin')
        && !frame.sandbox.contains('allow-scripts'),
    'Generated comic pages allow parent DOM access without running document scripts')
    await comicView.goLeft()
    console.assert(comicView.lastLocation?.section?.current === 3,
        'In RTL a physical left turn advances without changing ordinal numbering')
    await comicView.goTo(4)
    console.assert(comicView.lastLocation?.section?.current === 4,
        'Last physical page must still be reachable')
    await comicView.goTo(0)
    console.assert(comicView.lastLocation?.section?.current === 0,
        'First physical page must still be reachable')
    comicView.renderer.setAttribute('enable-fixed-scroll', '')
    console.assert(comicView.renderer.scrolled,
        'A reader can explicitly opt into scrolling generated fixed pages')
    comicView.renderer.removeAttribute('enable-fixed-scroll')
    console.assert(!comicView.renderer.scrolled, 'Removing the opt-in restores pagination')
} finally {
    close(comicView)
    comic.destroy()
}

const markup = name => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${name}</title>
<script src="book.js"></script></head><body><p id="start">${name}</p></body></html>`
const entries = new Map([
    ['META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
        + '<rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/>'
        + '</rootfiles></container>'],
    ['book.opf', '<package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
        + '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Fixture book</dc:title></metadata>'
        + '<manifest><item id="first" href="first.xhtml" media-type="application/xhtml+xml"/>'
        + '<item id="next" href="next.xhtml" media-type="application/xhtml+xml"/>'
        + '<item id="script" href="book.js" media-type="text/javascript"/></manifest>'
        + '<spine><itemref idref="first"/><itemref idref="next"/></spine></package>'],
    ['first.xhtml', markup('First fixture chapter')],
    ['next.xhtml', markup('Second fixture chapter')],
    ['book.js', '// The fixture checks whether the resource is loaded; it has no executable code.'],
])
const epub = await new EPUB({
    entries: [...entries.keys()].map(filename => ({ filename })),
    loadText: path => Promise.resolve(entries.get(path)),
    loadBlob: path => Promise.resolve(new Blob([entries.get(path)])),
    getSize: path => entries.get(path)?.length ?? 0,
}).init()
const remembered = []
epub.transformTarget.addEventListener('load', ({ detail }) => {
    if (detail.isScript) detail.allowScript = false
})
const epubView = await open(epub)
try {
    epubView.addEventListener('load', ({ detail }) => remembered.push(detail.index))
    await epubView.goTo(0)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    console.assert(remembered.join(',') === '0',
        'Opening a chapter must not fire a host load hook for a speculative neighbor')
    const doc = epubView.renderer.getContents().find(x => x.index === 0)?.doc
    console.assert(!doc?.querySelector('script[src^="blob:"]'),
        'The existing host allowScript=false setting must suppress the manifest script resource')
    const saved = epubView.lastLocation?.cfi
    console.assert(saved && epubView.resolveCFI(saved)?.index === 0,
        'The published EPUB CFI must still resolve to the same spine item')
    await epubView.goTo(1)
    console.assert(remembered.join(',') === '0,1',
        'Explicitly navigating is still allowed to deliver the next chapter')
} finally {
    close(epubView)
    epub.destroy()
}

const spoken = parser.parseFromString('<p lang="en">He met Dr. Reed. Then he left.</p>', 'text/html')
const ranges = [...getSentences(spoken, textWalker)].map(({ range }) => String(range).trim())
console.assert(ranges.length === 2 && ranges[0] === 'He met Dr. Reed.',
    'TTS must not treat the abbreviation as the end of a sentence')
console.assert(typeof TTS.prototype.prevMark === 'function' && typeof TTS.prototype.nextMark === 'function',
    'Both synchronous TTS navigation marks remain available')
